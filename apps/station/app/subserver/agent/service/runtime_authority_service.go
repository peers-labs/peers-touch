package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func MigrateRuntimeSnapshotThinkingModes(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("runtime snapshot thinking-mode migration requires database")
	}
	if !db.Migrator().HasTable(&persistence.TurnAttempt{}) {
		return nil
	}

	return db.Transaction(func(tx *gorm.DB) error {
		var attempts []persistence.TurnAttempt
		if err := tx.Where("runtime_snapshot IS NOT NULL").
			Find(&attempts).Error; err != nil {
			return fmt.Errorf("load runtime snapshots for thinking-mode migration: %w", err)
		}
		for index := range attempts {
			if len(attempts[index].RuntimeSnapshot) == 0 {
				continue
			}
			snapshot, err := persistence.UnmarshalRuntimeSnapshot(
				attempts[index].RuntimeSnapshot,
			)
			if err != nil {
				return fmt.Errorf(
					"decode runtime snapshot %s for thinking-mode migration: %w",
					attempts[index].ID,
					err,
				)
			}
			if strings.TrimSpace(snapshot.GetThinkingMode()) != "" {
				continue
			}
			snapshot.ThinkingMode = string(domain.ThinkingModeAuto)
			encoded, err := persistence.MarshalRuntimeSnapshot(snapshot)
			if err != nil {
				return fmt.Errorf(
					"encode runtime snapshot %s for thinking-mode migration: %w",
					attempts[index].ID,
					err,
				)
			}
			hash, err := runtimeSnapshotHash(snapshot)
			if err != nil {
				return fmt.Errorf(
					"hash runtime snapshot %s for thinking-mode migration: %w",
					attempts[index].ID,
					err,
				)
			}
			if err := tx.Model(&persistence.TurnAttempt{}).
				Where("id = ?", attempts[index].ID).
				Updates(map[string]interface{}{
					"runtime_snapshot":      encoded,
					"runtime_snapshot_hash": hash,
				}).Error; err != nil {
				return fmt.Errorf(
					"persist runtime snapshot %s thinking-mode migration: %w",
					attempts[index].ID,
					err,
				)
			}
		}
		return nil
	})
}

func (s *TurnService) persistRuntimeAuthority(
	ctx context.Context,
	config *TurnConfig,
	admission *AdmissionSnapshot,
	readiness *model.CapabilityReadinessSnapshot,
	expectedAgentVersion uint64,
) error {
	if config == nil || admission == nil || readiness == nil ||
		strings.TrimSpace(config.AttemptID) == "" ||
		strings.TrimSpace(readiness.GetSnapshotId()) == "" ||
		expectedAgentVersion == 0 {
		return errcode.New(
			errcode.AgentInvalidRequest,
			http.StatusBadRequest,
			"runtime authority requires turn config, admission, readiness, agent version, and attempt",
			nil,
		)
	}
	if admission.Capabilities == nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"runtime admission returned no capability snapshot",
			nil,
		)
	}
	if config.ExecutionSelection != nil && !proto.Equal(config.ExecutionSelection, admission.ExecutionSelection) {
		return invalidModelSelection("runtime admission differs from its selected execution record", nil)
	}
	if err := validateRuntimeCapabilityProvenance(
		admission.Capabilities,
		time.Now().UTC(),
	); err != nil {
		return err
	}
	if readiness.GetPtid() != config.ActorID ||
		readiness.GetAgentId() != config.AgentID ||
		readiness.GetRuntimeSnapshotId() != admission.SnapshotID {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"capability readiness does not match the admitted turn",
			nil,
		)
	}
	if selectedSessionID := readiness.GetSelectedClientSessionId(); selectedSessionID != "" &&
		selectedSessionID != config.ClientCapabilitySessionID {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"capability readiness selected client session does not match the turn",
			nil,
		)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}

	bindingCreated := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where(
				"id = ? AND actor_ptid = ? AND agent_id = ?",
				config.ConversationID,
				config.ActorID,
				config.AgentID,
			).
			First(&conversation).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return errcode.New(
					errcode.AgentSecurityViolation,
					http.StatusForbidden,
					"runtime binding requires the owned conversation",
					err,
				)
			}
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"load conversation runtime binding", err)
		}

		agentVersion, err := loadAgentConfigVersionTx(tx, config.ActorID, config.AgentID)
		if err != nil {
			return err
		}
		if uint64(agentVersion) != expectedAgentVersion {
			return errcode.New(
				errcode.AgentVersionConflict,
				http.StatusConflict,
				"agent revision changed during turn admission",
				nil,
			)
		}
		snapshot := newRuntimeSnapshot(
			admission,
			fmt.Sprintf("%d", agentVersion),
			config.ThinkingMode,
		)
		snapshot.Budget = cloneRuntimeBudget(config.RuntimeBudget)
		if snapshot.Budget == nil {
			snapshot.Budget = cloneRuntimeBudget(admission.Budget)
		}
		if snapshot.Budget == nil {
			return errcode.New(
				errcode.AgentInvalidSourceState,
				http.StatusConflict,
				"runtime admission returned no effective budget",
				nil,
			)
		}
		snapshot.HookSnapshot, err = agentHooksForAttemptTx(tx, config, snapshot)
		if err != nil {
			return err
		}

		var binding *model.ConversationRuntimeBinding
		if len(conversation.RuntimeBinding) == 0 {
			binding, err = newConversationRuntimeBinding(
				snapshot,
				config.ActorID,
				config.ConversationID,
				time.Now().UTC(),
			)
			if err != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
					"build conversation runtime binding", err)
			}
			if err := installNativeBindingSnapshot(binding, snapshot, config.AttemptID); err != nil {
				return err
			}
			encodedBinding, encodeErr := persistence.MarshalConversationRuntimeBinding(binding)
			if encodeErr != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
					"encode conversation runtime binding", encodeErr)
			}
			result := tx.Model(&persistence.Conversation{}).
				Where(
					"id = ? AND actor_ptid = ? AND (runtime_binding IS NULL OR length(runtime_binding) = 0)",
					conversation.ID,
					conversation.ActorPTID,
				).
				Updates(map[string]interface{}{
					"runtime_binding": encodedBinding,
					"updated_at":      time.Now().UTC(),
				})
			if result.Error != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
					"persist conversation runtime binding", result.Error)
			}
			if result.RowsAffected != 1 {
				return errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
					"conversation runtime binding changed during installation", nil)
			}
			bindingCreated = true
		} else {
			binding, err = persistence.UnmarshalConversationRuntimeBinding(conversation.RuntimeBinding)
			if err != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
					"decode conversation runtime binding", err)
			}
			var renewedBinding *model.ConversationRuntimeBinding
			snapshot, renewedBinding, err = s.reconcileRuntimeAdmissionTx(
				ctx, tx, config, binding, snapshot, admission.ProviderConnectionFingerprint,
			)
			if err != nil {
				return err
			}
			if renewedBinding != nil {
				binding = renewedBinding
				encoded, encodeErr := persistence.MarshalConversationRuntimeBinding(renewedBinding)
				if encodeErr != nil {
					return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
						"encode renewed runtime binding", encodeErr)
				}
				if err := tx.Model(&conversation).Updates(map[string]interface{}{
					"runtime_binding": encoded, "updated_at": time.Now().UTC(),
				}).Error; err != nil {
					return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
						"persist renewed runtime binding", err)
				}
			}
		}

		encodedSnapshot, err := persistence.MarshalRuntimeSnapshot(snapshot)
		if err != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"encode turn attempt runtime snapshot", err)
		}
		snapshotHash, err := runtimeSnapshotHash(snapshot)
		if err != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"hash turn attempt runtime snapshot", err)
		}
		var persistedAttempt persistence.TurnAttempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Table("agent_turn_attempts AS attempts").
			Select("attempts.*").
			Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
			Where(
				"attempts.id = ? AND attempts.turn_id = ? AND turns.conversation_id = ?",
				config.AttemptID,
				config.TurnID,
				conversation.ID,
			).
			First(&persistedAttempt).Error; err != nil {
			return errcode.New(
				errcode.AgentInvalidSourceState,
				http.StatusConflict,
				"turn attempt does not belong to the admitted conversation",
				err,
			)
		}
		if len(persistedAttempt.RuntimeSnapshot) > 0 {
			persistedSnapshot, err := persistence.UnmarshalRuntimeSnapshot(
				persistedAttempt.RuntimeSnapshot,
			)
			if err != nil {
				return errcode.New(
					errcode.AgentInvalidSourceState,
					http.StatusConflict,
					"persisted turn attempt runtime authority is invalid",
					err,
				)
			}
			persistedHash, err := runtimeSnapshotHash(persistedSnapshot)
			if err != nil ||
				persistedAttempt.RuntimeSnapshotHash != persistedHash {
				return errcode.New(
					errcode.AgentInvalidSourceState,
					http.StatusConflict,
					"persisted turn attempt runtime authority failed integrity validation",
					err,
				)
			}
			if persistedHash != snapshotHash ||
				persistedAttempt.ProviderConnectionFingerprint != admission.ProviderConnectionFingerprint ||
				persistedAttempt.ReadinessSnapshotID != readiness.GetSnapshotId() {
				return errcode.New(
					errcode.AgentVersionConflict,
					http.StatusConflict,
					"turn attempt runtime authority is immutable",
					nil,
				)
			}
			return nil
		}
		result := tx.Model(&persistence.TurnAttempt{}).
			Where("id = ? AND runtime_snapshot IS NULL", config.AttemptID).
			Updates(map[string]interface{}{
				"runtime_snapshot":                encodedSnapshot,
				"runtime_snapshot_hash":           snapshotHash,
				"provider_connection_fingerprint": admission.ProviderConnectionFingerprint,
				"readiness_snapshot_id":           readiness.GetSnapshotId(),
			})
		if result.Error != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"persist turn attempt runtime snapshot", result.Error)
		}
		if result.RowsAffected != 1 {
			return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
				"turn attempt does not belong to the admitted conversation", nil)
		}
		return nil
	})
	if err == nil {
		config.ExecutionSelection = cloneExecutionSelection(admission.ExecutionSelection)
		if admission.ProviderRuntimeKind == providerRuntimeCLI {
			config.ContextWindowSize = 0
		}
	}
	if err == nil && bindingCreated &&
		admission.RuntimeKind == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT &&
		s.externalRuntime != nil {
		s.externalRuntime.RecordBindingCreated(config.ActorID)
	}
	return err
}

func (s *TurnService) validatePinnedRuntimeAuthority(
	ctx context.Context,
	config *TurnConfig,
) error {
	return s.validatePinnedRuntimeAuthorityWithMode(
		ctx,
		config,
		providerRuntimeAuthorityCurrent,
	)
}

func (s *TurnService) validatePinnedContinuationRuntimeAuthority(
	ctx context.Context,
	config *TurnConfig,
) error {
	return s.validatePinnedRuntimeAuthorityWithMode(
		ctx,
		config,
		providerRuntimeAuthorityCommittedToolContinuation,
	)
}

func (s *TurnService) validateProviderCallRuntimeAuthority(
	ctx context.Context,
	config *TurnConfig,
) error {
	if config != nil &&
		config.ProviderAuthorityMode ==
			providerRuntimeAuthorityCommittedToolContinuation {
		return s.validatePinnedContinuationRuntimeAuthority(ctx, config)
	}
	return s.validatePinnedRuntimeAuthority(ctx, config)
}

func (s *TurnService) validatePinnedRuntimeAuthorityWithMode(
	ctx context.Context,
	config *TurnConfig,
	mode providerRuntimeAuthorityMode,
) error {
	if config == nil ||
		strings.TrimSpace(config.AttemptID) == "" ||
		strings.TrimSpace(config.ActorID) == "" ||
		strings.TrimSpace(config.Provider) == "" ||
		(strings.TrimSpace(config.Model) == "" && !isNativeCLISelection(config.ExecutionSelection)) {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"provider execution requires a pinned runtime authority",
			nil,
		)
	}
	if mode != providerRuntimeAuthorityCurrent &&
		mode != providerRuntimeAuthorityCommittedToolContinuation {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"provider execution authority mode is unsupported",
			nil,
		)
	}
	if s.admissionResolver == nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"runtime admission authority is unavailable for provider execution",
			nil,
		)
	}

	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return s.validatePinnedRuntimeAuthorityWithDB(ctx, db, config, mode)
}

func (s *TurnService) validatePinnedRuntimeAuthorityWithDB(
	ctx context.Context, db *gorm.DB, config *TurnConfig, mode providerRuntimeAuthorityMode,
) error {
	if _, err := loadProcessSourceTx(db.WithContext(ctx), config, time.Now().UTC()); err != nil {
		return err
	}
	if s.admissionResolver == nil {
		return invalidToolState("runtime admission authority is unavailable")
	}
	resolver := s.admissionResolver.withDB(db)
	var attempt persistence.TurnAttempt
	query := db.WithContext(ctx).
		Table("agent_turn_attempts AS attempts").
		Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS conversations ON conversations.id = turns.conversation_id").
		Where(
			"attempts.id = ? AND attempts.turn_id = ? AND conversations.actor_ptid = ?",
			config.AttemptID,
			config.TurnID,
			config.ActorID,
		).
		First(&attempt)
	if query.Error != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"pinned runtime attempt is unavailable for provider execution",
			query.Error,
		)
	}
	pinned, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"pinned runtime snapshot is invalid",
			err,
		)
	}
	pinnedHash, err := runtimeSnapshotHash(pinned)
	if err != nil || strings.TrimSpace(attempt.RuntimeSnapshotHash) == "" ||
		attempt.RuntimeSnapshotHash != pinnedHash {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"pinned runtime snapshot integrity check failed",
			err,
		)
	}
	config.reviewRuntimeSnapshot = proto.Clone(pinned).(*model.RuntimeSnapshot)
	if err := validateRuntimeCapabilityProvenance(
		pinned.GetCapabilities(),
		time.Now().UTC(),
	); err != nil {
		return err
	}
	if pinned.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL &&
		pinned.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"provider execution runtime kind is unsupported",
			nil,
		)
	}
	if pinned.GetProviderId() != config.Provider ||
		pinned.GetModelId() != config.Model ||
		!proto.Equal(pinned.GetExecutionSelection(), config.ExecutionSelection) ||
		pinned.GetRuntimeProfileId() != modernChatAgentProfileID {
		return errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"provider execution runtime tuple differs from the pinned snapshot",
			nil,
		)
	}
	if pinned.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		if mode != providerRuntimeAuthorityCurrent || s.externalRuntime == nil {
			return errcode.New(
				errcode.AgentInvalidSourceState,
				http.StatusConflict,
				"external runtime execution authority is unavailable",
				nil,
			)
		}
		if err := s.externalRuntime.validatePinnedBindingWithDB(
			ctx,
			db,
			config.ActorID,
			config.ConversationID,
			pinned,
		); err != nil {
			return err
		}
		current, err := s.resolveSelectedRuntimeWithResolver(ctx, config, resolver)
		if err != nil {
			return err
		}
		if current.RuntimeKind != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
			current.ProviderConfigVersion != pinned.GetProviderConfigVersion() ||
			current.SnapshotID != pinned.GetCapabilities().GetSnapshotId() {
			return errcode.New(
				errcode.AgentVersionConflict,
				http.StatusConflict,
				"external runtime capability provenance is stale",
				nil,
			)
		}
		config.ProviderConfigVersion = pinned.GetProviderConfigVersion()
		config.CapabilitySourceVersion =
			pinned.GetCapabilities().GetProvenance().GetSourceVersion()
		return nil
	}
	if config.RuntimeBudget == nil ||
		!proto.Equal(config.RuntimeBudget, pinned.GetBudget()) {
		return errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"provider execution budget differs from the pinned snapshot",
			nil,
		)
	}
	var current *AdmissionSnapshot
	if pinned.GetExecutionSelection() == nil {
		// Historical attempt bytes are immutable. Resolve without hydrating
		// the active config, then qualify identity through its original anchor.
		current, err = resolver.Resolve(ctx, config.ActorID, config.Provider, config.Model)
		if err != nil {
			return err
		}
		candidate := newRuntimeSnapshot(current, pinned.GetAgentConfigVersion(), domain.ThinkingMode(pinned.GetThinkingMode()))
		qualified := qualifyLegacyHTTPRuntimeSnapshot(pinned, candidate,
			attempt.ProviderConnectionFingerprint, current.ProviderConnectionFingerprint)
		if current.ExecutionSelection == nil ||
			!proto.Equal(qualified.GetExecutionSelection(), current.ExecutionSelection) ||
			qualified.GetProviderRecordId() != current.ProviderRecordID ||
			qualified.GetProviderRuntimeKind() != current.ProviderRuntimeKind ||
			qualified.GetProviderAdapterVersion() != current.ProviderAdapterVersion {
			return invalidModelSelection("historical execution record cannot be verified from its original connection", nil)
		}
	}
	if mode == providerRuntimeAuthorityCommittedToolContinuation {
		// Use the same effective owner as admission and dispatch. Keep pinned
		// capabilities for committed tools, but recheck current access grants.
		var provider *persistence.AgentProvider
		var err error
		if selection := pinned.GetExecutionSelection(); selection != nil {
			provider, err = resolver.providers.ResolveExecutionSelection(ctx, config.ActorID, selection)
		} else {
			provider, err = resolver.providers.ResolveForActor(ctx, config.ActorID, config.Provider, config.Model)
		}
		if err != nil {
			return err
		}
		if provider.Name != pinned.GetProviderId() ||
			(pinned.GetProviderRecordId() != "" && provider.ID != pinned.GetProviderRecordId()) ||
			fmt.Sprintf("%d", provider.Version) != pinned.GetProviderConfigVersion() {
			return errcode.New(
				errcode.AgentVersionConflict,
				http.StatusConflict,
				"pinned continuation provider authority is stale",
				nil,
			)
		}
		config.ProviderConfigVersion = pinned.GetProviderConfigVersion()
		config.CapabilitySourceVersion =
			pinned.GetCapabilities().GetProvenance().GetSourceVersion()
		return nil
	}

	if current == nil {
		current, err = s.resolveSelectedRuntimeWithResolver(ctx, config, resolver)
		if err != nil {
			return errcode.New(
				errcode.AgentInvalidSourceState,
				http.StatusConflict,
				"runtime capability source is unavailable before provider execution",
				err,
			)
		}
	}
	if err := validateRuntimeCapabilityProvenance(
		current.Capabilities,
		time.Now().UTC(),
	); err != nil {
		return err
	}
	pinnedSemanticHash, err := runtimeCapabilitySemanticHash(pinned.GetCapabilities())
	if err != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"failed to hash pinned runtime capabilities",
			err,
		)
	}
	currentSemanticHash, err := runtimeCapabilitySemanticHash(current.Capabilities)
	if err != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"failed to hash current runtime capabilities",
			err,
		)
	}
	if current.ProviderConfigVersion != pinned.GetProviderConfigVersion() ||
		current.SnapshotID != pinned.GetCapabilities().GetSnapshotId() ||
		currentSemanticHash != pinnedSemanticHash {
		return errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"runtime capability provenance is stale",
			nil,
		)
	}
	config.ProviderConfigVersion = pinned.GetProviderConfigVersion()
	config.CapabilitySourceVersion = pinned.GetCapabilities().GetProvenance().GetSourceVersion()
	return nil
}

func validateRuntimeCapabilityProvenance(
	snapshot *model.RuntimeCapabilitySnapshot,
	now time.Time,
) error {
	if snapshot == nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"runtime capability provenance is incomplete",
			nil,
		)
	}
	provenance := snapshot.GetProvenance()
	if provenance == nil ||
		provenance.GetDiscoverySource() != runtimeCapabilityDiscoverySource ||
		strings.TrimSpace(provenance.GetSourceVersion()) == "" ||
		provenance.GetObservedAt() == nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"runtime capability provenance is incomplete",
			nil,
		)
	}
	if err := provenance.GetObservedAt().CheckValid(); err != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"runtime capability observation timestamp is invalid",
			err,
		)
	}
	if provenance.GetObservedAt().AsTime().After(now) {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"runtime capability observation timestamp is in the future",
			nil,
		)
	}
	return nil
}

func loadAgentConfigVersionTx(tx *gorm.DB, ptid string, agentID string) (int64, error) {
	var agent persistence.Agent
	if err := tx.Select("version").
		Where("id = ? AND owner_actor_ptid = ?", agentID, ptid).
		First(&agent).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return 0, errcode.New(
				errcode.AgentSecurityViolation,
				http.StatusForbidden,
				"runtime snapshot requires the owned agent",
				err,
			)
		}
		return 0, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"load agent config version", err)
	}
	return agent.Version, nil
}

func newRuntimeSnapshot(
	admission *AdmissionSnapshot,
	agentConfigVersion string,
	thinkingMode domain.ThinkingMode,
) *model.RuntimeSnapshot {
	capabilities := proto.Clone(admission.Capabilities).(*model.RuntimeCapabilitySnapshot)
	runtimeKind := admission.RuntimeKind
	if runtimeKind == model.RuntimeKind_RUNTIME_KIND_UNSPECIFIED {
		runtimeKind = model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL
	}
	runtimeProfileID := strings.TrimSpace(admission.RuntimeProfileID)
	if runtimeProfileID == "" {
		runtimeProfileID = modernChatAgentProfileID
	}
	externalSessionEpoch := uint64(0)
	if runtimeKind == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		externalSessionEpoch = 1
	}
	return &model.RuntimeSnapshot{
		RuntimeKind:            runtimeKind,
		ProviderId:             admission.ProviderID,
		ModelId:                admission.ModelID,
		RuntimeProfileId:       runtimeProfileID,
		Capabilities:           capabilities,
		ProviderConfigVersion:  admission.ProviderConfigVersion,
		ProviderRecordId:       admission.ProviderRecordID,
		ProviderAdapterVersion: admission.ProviderAdapterVersion,
		ProviderRuntimeKind:    admission.ProviderRuntimeKind,
		ExecutionSelection:     cloneExecutionSelection(admission.ExecutionSelection),
		AgentConfigVersion:     agentConfigVersion,
		ExternalSessionId:      "",
		ExternalSessionEpoch:   externalSessionEpoch,
		ThinkingMode:           string(thinkingMode),
		Budget:                 cloneRuntimeBudget(admission.Budget),
	}
}

func newDirectRuntimeSnapshot(
	admission *AdmissionSnapshot,
	agentConfigVersion string,
	thinkingMode domain.ThinkingMode,
) *model.RuntimeSnapshot {
	directAdmission := *admission
	directAdmission.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL
	directAdmission.RuntimeProfileID = modernChatAgentProfileID
	return newRuntimeSnapshot(
		&directAdmission,
		agentConfigVersion,
		thinkingMode,
	)
}

func newConversationRuntimeBinding(
	snapshot *model.RuntimeSnapshot,
	actorPTID string,
	conversationID string,
	boundAt time.Time,
) (*model.ConversationRuntimeBinding, error) {
	binding, err := runtimeBindingProjection(snapshot, boundAt)
	if err != nil {
		return nil, err
	}
	if snapshot.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		homeRef, err := runtimeBindingHomeRef(actorPTID, conversationID, snapshot.GetExternalSessionEpoch(),
			snapshot.GetExecutionSelection(), binding.GetConfigSnapshotHash())
		if err != nil {
			return nil, err
		}
		binding.RuntimeHomeRef = homeRef
		binding.State = model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_READY
		binding.UpdatedAt = timestamppb.New(boundAt)
	}
	return binding, nil
}

func runtimeBindingProjection(snapshot *model.RuntimeSnapshot, boundAt time.Time) (*model.ConversationRuntimeBinding, error) {
	capabilityHash, err := runtimeCapabilitySnapshotHash(snapshot.GetCapabilities())
	if err != nil {
		return nil, err
	}
	configHash, err := canonicalJSONHash(map[string]interface{}{
		"agentConfigVersion":    snapshot.GetAgentConfigVersion(),
		"providerConfigVersion": snapshot.GetProviderConfigVersion(),
	})
	if err != nil {
		return nil, err
	}
	binding := &model.ConversationRuntimeBinding{
		RuntimeKind:            snapshot.GetRuntimeKind(),
		ProviderId:             snapshot.GetProviderId(),
		ModelId:                snapshot.GetModelId(),
		ExecutionSelection:     cloneExecutionSelection(snapshot.GetExecutionSelection()),
		RuntimeProfileId:       snapshot.GetRuntimeProfileId(),
		ExternalSessionId:      "",
		ExternalSessionEpoch:   snapshot.GetExternalSessionEpoch(),
		RuntimeHomeRef:         "",
		CapabilitySnapshotHash: capabilityHash,
		ConfigSnapshotHash:     configHash,
		BoundAt:                timestamppb.New(boundAt),
	}
	return binding, nil
}

// boundRuntimeTupleExists reports whether the actor still has an enabled
// provider/model matching the binding identity. A missing tuple means the
// bound runtime was retired by an operational provider rebuild, which is
// recoverable through an explicit conversation runtime rebind rather than a
// permanent config/capability version conflict.
func (s *TurnService) boundRuntimeTupleExists(
	ctx context.Context,
	actorPTID string,
	binding *model.ConversationRuntimeBinding,
) (bool, error) {
	providers := NewProviderConfigService()
	var runtimeModels *RuntimeModelCatalog
	if s.admissionResolver != nil {
		providers = s.admissionResolver.providers
		runtimeModels = s.admissionResolver.runtimeModels
	}
	db, err := providers.getDB(ctx)
	if err != nil {
		return false, err
	}
	// Minimal fixtures cannot prove retirement without the catalog schema.
	if !db.Migrator().HasTable(&persistence.AgentProvider{}) ||
		!db.Migrator().HasTable(&persistence.AgentModel{}) {
		return true, nil
	}
	var provider *persistence.AgentProvider
	if selection := binding.GetExecutionSelection(); selection != nil {
		provider, err = providers.ResolveExecutionSelection(ctx, actorPTID, selection)
	} else {
		provider, err = providers.ResolveForActor(ctx, actorPTID, binding.GetProviderId(), binding.GetModelId())
	}
	if err != nil {
		return runtimeTupleResolutionExists(err)
	}
	definition, err := providers.effectiveProviderCatalog(ctx, provider, runtimeModels)
	if err != nil {
		return false, err
	}
	if definition == nil {
		definition = &catalog.CatalogProvider{ID: provider.Name}
	}
	models, err := NewModelConfigService().ListOwned(ctx, providerOwner(provider), provider.Name)
	if err != nil {
		return false, err
	}
	effective, err := ResolveEffectiveProviderModels(definition, models, parseHiddenModels(provider.HiddenModels))
	if err != nil {
		return false, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
			"bound runtime model metadata is invalid", err)
	}
	for _, candidate := range effective {
		if candidate.ID == binding.GetModelId() && candidate.Enabled && candidate.Type == "chat" {
			return true, nil
		}
	}
	return false, nil
}

func (s *TurnService) reconcileBoundRuntimeSnapshot(
	ctx context.Context,
	actorPTID string,
	binding *model.ConversationRuntimeBinding,
	boundSnapshot *model.RuntimeSnapshot,
	candidate *model.RuntimeSnapshot,
) (*model.RuntimeSnapshot, error) {
	candidateConfigHash, err := canonicalJSONHash(map[string]interface{}{
		"agentConfigVersion":    candidate.GetAgentConfigVersion(),
		"providerConfigVersion": candidate.GetProviderConfigVersion(),
	})
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"hash candidate runtime config", err)
	}
	boundCapabilityHash, err := runtimeCapabilitySemanticHash(boundSnapshot.GetCapabilities())
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"hash bound runtime capabilities", err)
	}
	candidateCapabilityHash, err := runtimeCapabilitySemanticHash(candidate.GetCapabilities())
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"hash candidate runtime capabilities", err)
	}
	if binding.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		candidate.ExternalSessionId = binding.GetExternalSessionId()
		candidate.ExternalSessionEpoch = binding.GetExternalSessionEpoch()
	}
	if binding.GetRuntimeKind() != candidate.GetRuntimeKind() ||
		binding.GetProviderId() != candidate.GetProviderId() ||
		binding.GetModelId() != candidate.GetModelId() ||
		binding.GetRuntimeProfileId() != candidate.GetRuntimeProfileId() ||
		binding.GetExternalSessionId() != candidate.GetExternalSessionId() ||
		binding.GetExternalSessionEpoch() != candidate.GetExternalSessionEpoch() ||
		!proto.Equal(binding.GetExecutionSelection(), candidate.GetExecutionSelection()) ||
		binding.GetConfigSnapshotHash() != candidateConfigHash ||
		boundCapabilityHash != candidateCapabilityHash {
		// A retired bound provider/model (operational rebuild) is a stale
		// identity the client can repair with an explicit rebind. A still
		// catalog-present tuple only drifting in config/capability hashes keeps
		// the stricter version conflict so model downgrades can't pass silently.
		identityMismatch := binding.GetProviderId() != candidate.GetProviderId() ||
			binding.GetModelId() != candidate.GetModelId() ||
			!proto.Equal(binding.GetExecutionSelection(), candidate.GetExecutionSelection())
		if identityMismatch && binding.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
			exists, existsErr := s.boundRuntimeTupleExists(ctx, actorPTID, binding)
			if existsErr != nil {
				return nil, existsErr
			}
			if !exists {
				return nil, errcode.NewRuntimeBindingStale(
					binding.GetProviderId(),
					binding.GetModelId(),
				)
			}
		}
		return nil, errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"conversation runtime binding conflicts with the admitted runtime tuple",
			nil,
		)
	}

	candidate.Capabilities = proto.Clone(boundSnapshot.GetCapabilities()).(*model.RuntimeCapabilitySnapshot)
	return candidate, nil
}

func runtimeSnapshotHash(snapshot *model.RuntimeSnapshot) (string, error) {
	return canonicalJSONHash(portableRuntimeSnapshot(snapshot))
}

func runtimeCapabilitySnapshotHash(snapshot *model.RuntimeCapabilitySnapshot) (string, error) {
	return canonicalJSONHash(portableRuntimeCapabilities(snapshot, true))
}

func runtimeCapabilitySemanticHash(snapshot *model.RuntimeCapabilitySnapshot) (string, error) {
	return canonicalJSONHash(portableRuntimeCapabilities(snapshot, false))
}

func canonicalJSONHash(value interface{}) (string, error) {
	encoded, err := json.Marshal(value)
	if err != nil {
		return "", fmt.Errorf("marshal canonical JSON: %w", err)
	}
	var normalized interface{}
	if err := json.Unmarshal(encoded, &normalized); err != nil {
		return "", fmt.Errorf("normalize canonical JSON: %w", err)
	}
	canonical, err := json.Marshal(normalized)
	if err != nil {
		return "", fmt.Errorf("marshal normalized canonical JSON: %w", err)
	}
	sum := sha256.Sum256(canonical)
	return hex.EncodeToString(sum[:]), nil
}

func portableRuntimeSnapshot(snapshot *model.RuntimeSnapshot) map[string]interface{} {
	portable := map[string]interface{}{
		"runtimeKind":           portableRuntimeKind(snapshot.GetRuntimeKind()),
		"providerId":            snapshot.GetProviderId(),
		"modelId":               snapshot.GetModelId(),
		"runtimeProfileId":      snapshot.GetRuntimeProfileId(),
		"capabilities":          portableRuntimeCapabilities(snapshot.GetCapabilities(), true),
		"providerConfigVersion": snapshot.GetProviderConfigVersion(),
		"agentConfigVersion":    snapshot.GetAgentConfigVersion(),
		"externalSessionId":     snapshot.GetExternalSessionId(),
		"externalSessionEpoch":  snapshot.GetExternalSessionEpoch(),
		"thinkingMode":          snapshot.GetThinkingMode(),
		"budget":                snapshot.GetBudget(),
	}
	if recovery := snapshot.GetToolApprovalRecovery(); recovery != nil {
		portable["toolApprovalRecovery"] = recovery
	}
	if hooks := snapshot.GetHookSnapshot(); hooks != nil {
		portable["hookSnapshot"] = hooks
	}
	if snapshot.GetProviderRecordId() != "" {
		portable["providerRecordId"] = snapshot.GetProviderRecordId()
		portable["providerAdapterVersion"] = snapshot.GetProviderAdapterVersion()
		portable["providerRuntimeKind"] = snapshot.GetProviderRuntimeKind()
	}
	if selection := snapshot.GetExecutionSelection(); selection != nil {
		portable["executionSelection"] = map[string]interface{}{
			"kind":     selection.GetKind().String(),
			"recordId": selection.GetRecordId(),
			"modelId":  selection.GetModelId(),
			"targetId": selection.GetTargetId(),
		}
	}
	return portable
}

func portableRuntimeCapabilities(
	snapshot *model.RuntimeCapabilitySnapshot,
	includeObservation bool,
) map[string]interface{} {
	if snapshot == nil {
		return map[string]interface{}{}
	}
	resolution := make([]map[string]interface{}, 0, len(snapshot.GetResolution()))
	for _, capability := range snapshot.GetResolution() {
		resolution = append(resolution, map[string]interface{}{
			"capabilityId": capability.GetCapabilityId(),
			"resolution":   portableCapabilityResolution(capability.GetResolution()),
			"reasonCode":   capability.GetReasonCode(),
		})
	}
	provenance := map[string]interface{}{
		"discoverySource": snapshot.GetProvenance().GetDiscoverySource(),
		"sourceVersion":   snapshot.GetProvenance().GetSourceVersion(),
	}
	if includeObservation {
		observedAt := ""
		if snapshot.GetProvenance().GetObservedAt() != nil {
			observedAt = snapshot.GetProvenance().GetObservedAt().AsTime().UTC().
				Format("2006-01-02T15:04:05.000Z")
		}
		provenance["observedAt"] = observedAt
	}
	return map[string]interface{}{
		"input": map[string]interface{}{
			"text":  snapshot.GetInput().GetText(),
			"image": snapshot.GetInput().GetImage(),
			"file":  snapshot.GetInput().GetFile(),
			"audio": snapshot.GetInput().GetAudio(),
		},
		"output": map[string]interface{}{
			"text":       snapshot.GetOutput().GetText(),
			"image":      snapshot.GetOutput().GetImage(),
			"structured": snapshot.GetOutput().GetStructured(),
		},
		"runtime": map[string]interface{}{
			"streaming":      snapshot.GetRuntime().GetStreaming(),
			"reasoning":      snapshot.GetRuntime().GetReasoning(),
			"promptCache":    snapshot.GetRuntime().GetPromptCache(),
			"externalResume": snapshot.GetRuntime().GetExternalResume(),
		},
		"agentic": map[string]interface{}{
			"nativeTools":   snapshot.GetAgentic().GetNativeTools(),
			"parallelTools": snapshot.GetAgentic().GetParallelTools(),
			"localBridge":   snapshot.GetAgentic().GetLocalBridge(),
		},
		"limits": map[string]interface{}{
			"contextTokens":   snapshot.GetLimits().GetContextTokens(),
			"outputTokens":    snapshot.GetLimits().GetOutputTokens(),
			"attachmentCount": snapshot.GetLimits().GetAttachmentCount(),
			"attachmentBytes": snapshot.GetLimits().GetAttachmentBytes(),
		},
		"resolution": resolution,
		"provenance": provenance,
	}
}

func portableRuntimeKind(kind model.RuntimeKind) string {
	switch kind {
	case model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL:
		return "direct_model"
	case model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT:
		return "external_agent"
	default:
		return "unspecified"
	}
}

func portableCapabilityResolution(resolution model.RuntimeCapabilityResolution) string {
	switch resolution {
	case model.RuntimeCapabilityResolution_RUNTIME_CAPABILITY_RESOLUTION_NATIVE:
		return "native"
	case model.RuntimeCapabilityResolution_RUNTIME_CAPABILITY_RESOLUTION_BRIDGED:
		return "bridged"
	case model.RuntimeCapabilityResolution_RUNTIME_CAPABILITY_RESOLUTION_DEGRADED:
		return "degraded"
	case model.RuntimeCapabilityResolution_RUNTIME_CAPABILITY_RESOLUTION_REJECTED:
		return "rejected"
	default:
		return "unspecified"
	}
}
