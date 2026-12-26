// tool_dispatch_service.go owns Station policy, decision, targeted dispatch,
// receipt validation, and ToolBatch continuation admission.
package service

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	defaultCapabilityLeaseTTL = 5 * time.Minute
	defaultToolDeadline       = 2 * time.Minute
	defaultReconciliationTTL  = 10 * time.Minute
	maxCapabilityPullLimit    = 100
	maxContinuationRecovery   = 100
	// maxToolDenialReasonBytes bounds the optional user reason carried on a
	// non-clarification denial and injected into the recovery denial note.
	maxToolDenialReasonBytes = 4000
)

type ToolPolicy string

const (
	ToolPolicyAuto   ToolPolicy = "auto"
	ToolPolicyManual ToolPolicy = "manual"
	ToolPolicyDeny   ToolPolicy = "deny"
)

type ToolRiskLevel string

const (
	ToolRiskLow    ToolRiskLevel = "low"
	ToolRiskMedium ToolRiskLevel = "medium"
	ToolRiskHigh   ToolRiskLevel = "high"
)

// normalizeToolCallRisk projects capability-manifest risk labels into the
// bounded vocabulary stored by agent_tool_calls.risk_class. Capability
// manifests may carry domain labels such as persistent-schedule-write; an
// unknown label fails closed as high rather than overflowing the ToolCall
// column or silently downgrading the write.
func normalizeToolCallRisk(raw string) ToolRiskLevel {
	switch ToolRiskLevel(raw) {
	case ToolRiskLow, ToolRiskMedium, ToolRiskHigh:
		return ToolRiskLevel(raw)
	default:
		return ToolRiskHigh
	}
}

type AuthorizedToolProposal struct {
	ToolCallID      string
	ToolName        string
	CapabilityID    string
	SchemaVersion   string
	BindingID       string
	BindingRevision uint64
	ExecutionOwner  model.ToolExecutionOwner
	Arguments       []byte
	ResourceRefs    []*model.ClientResourceRef
	PermissionMode  string // normalized desktop posture; empty = legacy client
	approvalContext string
	hookInput       *model.AgentHookToolInput
}

type ToolBatchProposal struct {
	ActorID                   string
	TurnID                    string
	AttemptID                 string
	ToolBatchID               string
	ConversationID            string
	AgentID                   string
	Provider                  string
	Model                     string
	Effort                    string
	ThinkingMode              string
	SystemPrompt              string
	Iteration                 uint32
	MaxRetries                uint32
	ContextWindowSize         uint32
	DelegationDepth           uint32
	RestrictedTools           []string
	TaskID                    string
	StepID                    string
	ClientCapabilitySessionID string
	ReadinessSnapshotID       string
	ResultConsumer            string
	HookRunID                 string
	// WorkspaceRoot is the host-known canonical workspace root for this turn.
	// It is the preferred root for grant matching; the model never supplies
	// the containment fence. Empty when the host has not reported one.
	WorkspaceRoot      string
	PermissionMode     string // normalized desktop posture for the batch; empty = legacy
	Deadline           time.Time
	Calls              []AuthorizedToolProposal
	agentHookAdmission *agentHookToolAdmission
}

type ProposalDecision struct {
	ToolCallID        string
	ToolName          string
	Arguments         string
	ApprovalID        string
	DecisionRevision  uint64
	ExpiresAt         time.Time
	Status            string
	ExecutionOwner    string
	Reason            string
	FencingToken      uint64
	AdditionalContext string
}

type ToolDispatchService struct {
	now                 func() time.Time
	capabilityProof     *ClientCapabilityProofService
	conversations       *ConversationService
	browserHandoff      *TurnService
	revisions           *RevisionService
	acceptanceScenarios *CapabilityAcceptanceScenarioService
	terminalSessions    *TerminalSessionService
	nativeAuthority     func(context.Context, *gorm.DB, *persistence.ToolCall) error
	pluginAuthority     *CapabilityAuthorityService
	pluginRegistry      *ToolRegistryService
	hookCallersMu       sync.Mutex
	hookCallers         map[string]*executionLifecycle
}

func NewToolDispatchService() *ToolDispatchService {
	return &ToolDispatchService{now: func() time.Time { return time.Now().UTC() }}
}

func (s *ToolDispatchService) SetTerminalSessionService(terminal *TerminalSessionService) {
	s.terminalSessions = terminal
}

func (s *ToolDispatchService) SetCapabilityProofService(proof *ClientCapabilityProofService) {
	s.capabilityProof = proof
}

func (s *ToolDispatchService) SetConversationService(conversations *ConversationService) {
	s.conversations = conversations
}

func (s *ToolDispatchService) SetRevisionService(revisions *RevisionService) {
	s.revisions = revisions
}

func (s *ToolDispatchService) SetAcceptanceScenarioService(
	scenarios *CapabilityAcceptanceScenarioService,
) {
	s.acceptanceScenarios = scenarios
}

func (s *ToolDispatchService) reachAcceptanceBarrier(
	ctx context.Context,
	actorPTID string,
	barrier string,
) (bool, error) {
	if s.acceptanceScenarios == nil {
		return false, nil
	}
	return s.acceptanceScenarios.ReachStationBarrier(
		ctx,
		actorPTID,
		model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
		barrier,
	)
}

func (s *ToolDispatchService) matchesAcceptanceBarrier(
	actorPTID string,
	barrier string,
) bool {
	return s.acceptanceScenarios != nil &&
		s.acceptanceScenarios.MatchesStationBarrier(
			actorPTID,
			model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
			barrier,
		)
}

func (s *ToolDispatchService) reachAcceptanceTupleBarrier(
	ctx context.Context,
	actorPTID string,
	cell string,
	ordering string,
) (bool, error) {
	return s.reachAcceptanceTupleBarrierForFamily(
		ctx,
		actorPTID,
		model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
		cell,
		ordering,
	)
}

func (s *ToolDispatchService) reachAcceptanceTupleBarrierForFamily(
	ctx context.Context,
	actorPTID string,
	family model.CapabilityAcceptanceScenarioFamily,
	cell string,
	ordering string,
) (bool, error) {
	if s.acceptanceScenarios == nil {
		return false, nil
	}
	return s.acceptanceScenarios.ReachStationTupleBarrier(
		ctx,
		actorPTID,
		family,
		cell,
		ordering,
	)
}

func (s *ToolDispatchService) reachAcceptanceToolCallTupleBarrierForFamily(
	ctx context.Context,
	actorPTID string,
	family model.CapabilityAcceptanceScenarioFamily,
	cell string,
	ordering string,
	toolCallID string,
) (bool, error) {
	if s.acceptanceScenarios == nil {
		return false, nil
	}
	if err := s.acceptanceScenarios.BindToolCall(
		actorPTID,
		family,
		cell,
		ordering,
		toolCallID,
	); err != nil {
		return false, err
	}
	return s.acceptanceScenarios.ReachStationTupleBarrier(
		ctx,
		actorPTID,
		family,
		cell,
		ordering,
	)
}

func (s *ToolDispatchService) matchesAcceptanceTuple(
	actorPTID string,
	cell string,
	ordering string,
) bool {
	return s.acceptanceScenarios != nil &&
		s.acceptanceScenarios.MatchesStationTuple(
			actorPTID,
			model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
			cell,
			ordering,
		)
}

func (s *ToolDispatchService) acceptanceScenarioToolCall(
	ctx context.Context,
	actorPTID string,
) (*persistence.ToolCall, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var call persistence.ToolCall
	if err := db.WithContext(ctx).
		Where(
			"actor_id = ? AND status IN ?",
			strings.TrimSpace(actorPTID),
			[]string{
				persistence.ToolCallStatusWaitingApproval,
				persistence.ToolCallStatusApproved,
				persistence.ToolCallStatusDispatchCommitted,
				persistence.ToolCallStatusPrepared,
			},
		).
		Order("created_at DESC, tool_call_id DESC").
		First(&call).Error; err != nil {
		return nil, notFoundToolError("acceptance scenario ToolCall", err)
	}
	return &call, nil
}

func (s *ToolDispatchService) acceptanceScenarioBinding(
	ctx context.Context,
	actorPTID string,
	toolCallID string,
) (string, uint64, error) {
	if strings.TrimSpace(toolCallID) == "" {
		call, err := s.acceptanceScenarioToolCall(ctx, actorPTID)
		if err != nil {
			return "", 0, err
		}
		return call.BindingID, call.BindingRevision, nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return "", 0, err
	}
	var call persistence.ToolCall
	if err := db.WithContext(ctx).
		Where(
			"actor_id = ? AND tool_call_id = ?",
			strings.TrimSpace(actorPTID),
			strings.TrimSpace(toolCallID),
		).
		First(&call).Error; err != nil {
		return "", 0, notFoundToolError(
			"acceptance scenario ToolCall",
			err,
		)
	}
	return call.BindingID, call.BindingRevision, nil
}

func (s *ToolDispatchService) revokeAcceptanceScenarioSession(
	ctx context.Context,
	actorPTID string,
	expirePreparedReconciliation bool,
) error {
	call, err := s.acceptanceScenarioToolCall(ctx, actorPTID)
	if err != nil {
		return err
	}
	sessionID := call.CapabilitySessionID
	if sessionID == "" {
		db, openErr := s.getDB(ctx)
		if openErr != nil {
			return openErr
		}
		var batch persistence.ToolBatch
		if loadErr := db.WithContext(ctx).
			Where("id = ? AND actor_id = ?", call.ToolBatchID, call.ActorID).
			First(&batch).Error; loadErr != nil {
			return notFoundToolError("acceptance scenario ToolBatch", loadErr)
		}
		sessionID = batch.CapabilitySessionID
	}
	if sessionID == "" {
		return nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	now := s.now()
	result := db.WithContext(ctx).
		Model(&persistence.ClientCapabilityLease{}).
		Where(
			"session_id = ? AND actor_id = ? AND revoked_at IS NULL",
			sessionID,
			call.ActorID,
		).
		Updates(map[string]interface{}{
			"lease_revision": gorm.Expr("lease_revision + ?", 1),
			"revoked_at":     now,
			"revoke_reason": int32(
				model.ClientCapabilityLeaseRevokeReason_CLIENT_CAPABILITY_LEASE_REVOKE_REASON_WORKER_SHUTDOWN,
			),
			"updated_at": now,
		})
	if result.Error != nil {
		return internalToolError(
			"revoke acceptance scenario capability lease",
			result.Error,
		)
	}
	if expirePreparedReconciliation &&
		call.ExecutionOwner == persistence.ToolOwnerClientCapability &&
		call.Status == persistence.ToolCallStatusPrepared {
		if err := db.WithContext(ctx).
			Model(&persistence.ToolCall{}).
			Where(
				"id = ? AND status = ?",
				call.ID,
				persistence.ToolCallStatusPrepared,
			).
			Updates(map[string]interface{}{
				"reconciliation_deadline": now,
				"updated_at":              now,
			}).Error; err != nil {
			return internalToolError(
				"expire revoked prepared ToolCall reconciliation",
				err,
			)
		}
	}
	return nil
}

func (s *ToolDispatchService) expireAcceptanceScenarioLease(
	ctx context.Context,
	actorPTID string,
) error {
	call, err := s.acceptanceScenarioToolCall(ctx, actorPTID)
	if err != nil {
		return err
	}
	sessionID := call.CapabilitySessionID
	if sessionID == "" {
		var batch persistence.ToolBatch
		db, openErr := s.getDB(ctx)
		if openErr != nil {
			return openErr
		}
		if loadErr := db.WithContext(ctx).
			Where("id = ? AND actor_id = ?", call.ToolBatchID, call.ActorID).
			First(&batch).Error; loadErr != nil {
			return notFoundToolError("acceptance scenario ToolBatch", loadErr)
		}
		sessionID = batch.CapabilitySessionID
	}
	if sessionID == "" {
		if call.ExecutionOwner != persistence.ToolOwnerStation ||
			call.Status != persistence.ToolCallStatusPrepared {
			return nil
		}
		db, err := s.getDB(ctx)
		if err != nil {
			return err
		}
		result := db.WithContext(ctx).
			Model(&persistence.ToolCall{}).
			Where(
				"id = ? AND status = ? AND executor_lease_id = ?",
				call.ID,
				persistence.ToolCallStatusPrepared,
				call.ExecutorLeaseID,
			).
			Updates(map[string]interface{}{
				"executor_lease_id": generateID("station_executor_expired"),
				"updated_at":        s.now(),
			})
		if result.Error != nil {
			return internalToolError(
				"expire acceptance Station executor lease",
				result.Error,
			)
		}
		if result.RowsAffected != 1 {
			return invalidToolState(
				"acceptance Station executor lease changed",
			)
		}
		return nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	expiredAt := s.now().Add(-time.Microsecond)
	if err := db.WithContext(ctx).
		Model(&persistence.ClientCapabilityLease{}).
		Where("session_id = ? AND actor_id = ?", sessionID, call.ActorID).
		Updates(map[string]interface{}{
			"expires_at": expiredAt,
			"updated_at": s.now(),
		}).Error; err != nil {
		return internalToolError(
			"expire acceptance scenario capability lease",
			err,
		)
	}
	return nil
}

func (s *ToolDispatchService) expireAcceptanceScenarioDeadlines(
	ctx context.Context,
	actorPTID string,
) error {
	call, err := s.acceptanceScenarioToolCall(ctx, actorPTID)
	if err != nil {
		return err
	}
	expiredAt := s.now().Add(-time.Microsecond)
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	if err := db.WithContext(ctx).
		Model(&persistence.ToolCall{}).
		Where("id = ? AND status = ?", call.ID, persistence.ToolCallStatusPrepared).
		Updates(map[string]interface{}{
			"execution_deadline": expiredAt,
			"updated_at":         s.now(),
		}).Error; err != nil {
		return internalToolError(
			"expire acceptance scenario ToolCall deadlines",
			err,
		)
	}
	return nil
}

func (s *ToolDispatchService) expireAcceptanceScenarioRecoveryCredential(
	ctx context.Context,
	actorPTID string,
) error {
	call, err := s.acceptanceScenarioToolCall(ctx, actorPTID)
	if err != nil {
		return err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	expiredAt := s.now().Add(-time.Microsecond)
	if call.ReceiptRecoveryCredentialID != "" {
		if err := db.WithContext(ctx).
			Model(&persistence.ReceiptRecoveryCredential{}).
			Where(
				"id = ? AND tool_call_id = ?",
				call.ReceiptRecoveryCredentialID,
				call.ToolCallID,
			).
			Updates(map[string]interface{}{
				"expires_at": expiredAt,
			}).Error; err != nil {
			return internalToolError(
				"expire acceptance receipt recovery credential",
				err,
			)
		}
		return nil
	}
	if call.ExecutionOwner != persistence.ToolOwnerStation ||
		call.Status != persistence.ToolCallStatusPrepared ||
		call.ExecutionDeadline == nil ||
		call.ReconciliationDeadline == nil {
		return invalidToolState(
			"acceptance receipt recovery credential requires a prepared ToolCall",
		)
	}
	credentialID := generateID("station_receipt_recovery")
	credential := &persistence.ReceiptRecoveryCredential{
		ID:                     credentialID,
		ActorID:                call.ActorID,
		DeviceID:               "station-executor",
		DeviceSigningKeyID:     "station-internal",
		RequestID:              "station-" + call.ToolCallID,
		ToolCallID:             call.ToolCallID,
		ExecutionClaimID:       call.ExecutionClaimID,
		FencingToken:           call.FencingToken,
		PayloadHash:            call.PayloadHash,
		ReplayPolicy:           call.ReplayPolicy,
		ExecutionDeadline:      call.ExecutionDeadline.UTC(),
		ReconciliationDeadline: call.ReconciliationDeadline.UTC(),
		ScopeHash:              hashString("station-scope:" + call.ToolCallID),
		NonceHash:              hashString("station-nonce:" + call.ToolCallID),
		IssuedAt:               s.now(),
		ExpiresAt:              expiredAt,
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(credential).Error; err != nil {
			return internalToolError(
				"persist Station receipt recovery credential",
				err,
			)
		}
		result := tx.Model(&persistence.ToolCall{}).
			Where(
				"id = ? AND status = ? AND receipt_recovery_credential_id = ''",
				call.ID,
				persistence.ToolCallStatusPrepared,
			).
			Update("receipt_recovery_credential_id", credentialID)
		if result.Error != nil {
			return internalToolError(
				"bind Station receipt recovery credential",
				result.Error,
			)
		}
		if result.RowsAffected != 1 {
			return invalidToolState(
				"Station receipt recovery credential binding changed",
			)
		}
		return nil
	})
}

func (s *ToolDispatchService) advanceAcceptanceScenarioFence(
	ctx context.Context,
	actorPTID string,
) error {
	call, err := s.acceptanceScenarioToolCall(ctx, actorPTID)
	if err != nil {
		return err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	result := db.WithContext(ctx).
		Model(&persistence.ToolCall{}).
		Where(
			"id = ? AND status = ? AND fencing_token = ?",
			call.ID,
			persistence.ToolCallStatusPrepared,
			call.FencingToken,
		).
		Updates(map[string]interface{}{
			"fencing_token": call.FencingToken + 1,
			"updated_at":    s.now(),
		})
	if result.Error != nil {
		return internalToolError(
			"advance acceptance scenario ToolCall fence",
			result.Error,
		)
	}
	if result.RowsAffected != 1 {
		return invalidToolState("acceptance ToolCall fence changed")
	}
	return nil
}

func (s *ToolDispatchService) settleAcceptanceRejectedReceipt(
	ctx context.Context,
	actorPTID string,
	toolCallID string,
	rejectionCode string,
) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var call persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where(
				"actor_id = ? AND tool_call_id = ?",
				strings.TrimSpace(actorPTID),
				strings.TrimSpace(toolCallID),
			).
			First(&call).Error; err != nil {
			return notFoundToolError("rejected acceptance ToolCall", err)
		}
		if call.Status == persistence.ToolCallStatusUnknownSideEffect {
			if call.ErrorCode == "" || call.ErrorCode == "tool_deadline_expired" {
				if err := tx.Model(&persistence.ToolCall{}).
					Where(
						"id = ? AND status = ? AND error_code = ?",
						call.ID,
						persistence.ToolCallStatusUnknownSideEffect,
						call.ErrorCode,
					).
					Update("error_code", rejectionCode).Error; err != nil {
					return internalToolError(
						"record rejected ToolCall outcome",
						err,
					)
				}
			}
			return nil
		}
		if call.Status != persistence.ToolCallStatusPrepared {
			return invalidToolState(
				"rejected acceptance ToolCall is not reconcilable",
			)
		}
		now := s.now()
		expiredAt := now.Add(-time.Microsecond)
		if err := tx.Model(&persistence.ToolCall{}).
			Where("id = ? AND status = ?", call.ID, persistence.ToolCallStatusPrepared).
			Update("reconciliation_deadline", expiredAt).Error; err != nil {
			return internalToolError(
				"expire rejected ToolCall reconciliation",
				err,
			)
		}
		return commitUnknownToolSideEffectTx(
			tx,
			&call,
			rejectionCode,
			now,
		)
	})
}

func (s *ToolDispatchService) getDB(ctx context.Context) (*gorm.DB, error) {
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return nil, fmt.Errorf("open agent db: %w", err)
	}
	return db, nil
}

func (s *ToolDispatchService) RegisterCapabilityLease(
	ctx context.Context,
	actorID string,
	authSessionID string,
	deviceID string,
	request *model.RegisterClientCapabilityLeaseRequest,
) (*model.RegisterClientCapabilityLeaseResponse, error) {
	if request == nil || request.GetAdvertisement() == nil {
		return nil, invalidToolRequest("capability advertisement is required")
	}
	actorID = strings.TrimSpace(actorID)
	authSessionID = strings.TrimSpace(authSessionID)
	deviceID = strings.TrimSpace(deviceID)
	if actorID == "" || authSessionID == "" || deviceID == "" {
		return nil, invalidToolRequest("authenticated actor, session, and device are required")
	}
	leasePTID := actorID
	if s.capabilityProof != nil {
		leasePTID = s.capabilityProof.ResolveActorPTID(ctx, actorID)
	}
	if s.capabilityProof == nil {
		return nil, internalToolError("verify capability command", fmt.Errorf("proof service is not configured"))
	}
	verified, err := s.capabilityProof.Verify(
		ctx,
		actorID,
		deviceID,
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REGISTER_LEASE,
		request,
		request.GetCommandProof(),
	)
	if err != nil {
		var proofErr *ClientCapabilityCommandProofError
		if errors.As(err, &proofErr) {
			return &model.RegisterClientCapabilityLeaseResponse{ErrorCode: proofErr.Code}, nil
		}
		return nil, err
	}
	input := request.GetAdvertisement()
	if len(input.GetCapabilities()) == 0 {
		return nil, invalidToolRequest("at least one client capability is required")
	}
	if err := validateClientCapabilityAdvertisement(input.GetCapabilities()); err != nil {
		return nil, err
	}

	now := s.now()
	expiresAt := now.Add(defaultCapabilityLeaseTTL)
	capabilityBytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(
		&model.ClientCapabilityLease{Capabilities: input.GetCapabilities()},
	)
	if err != nil {
		return nil, internalToolError("encode capability advertisement", err)
	}
	lease := &model.ClientCapabilityLease{
		CapabilitySessionId: generateID("capability_session"),
		Ptid:                leasePTID,
		DeviceId:            deviceID,
		Platform:            input.GetPlatform(),
		Capabilities:        input.GetCapabilities(),
		ExpiresAt:           timestamppb.New(expiresAt),
		ConnectionId:        input.GetConnectionId(),
		LeaseId:             generateID("capability_lease"),
		LeaseRevision:       1,
		CapabilitySetHash:   hashBytes(capabilityBytes),
		DeviceSigningKeyId:  input.GetDeviceSigningKeyId(),
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(lease)
	if err != nil {
		return nil, internalToolError("encode capability lease", err)
	}

	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	response := &model.RegisterClientCapabilityLeaseResponse{Lease: lease}
	responseBytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(response)
	if err != nil {
		return nil, internalToolError("encode capability lease response", err)
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		command, replayed, err := bindCapabilityCommandTx(
			tx,
			actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REGISTER_LEASE,
			verified,
			now,
		)
		if err != nil {
			return err
		}
		if replayed {
			if len(command.ResponseRef) == 0 {
				return invalidToolState("capability registration replay has no response")
			}
			return proto.Unmarshal(command.ResponseRef, response)
		}
		if err := s.registerPluginDefinitionsTx(tx, leasePTID, input.GetCapabilities()); err != nil {
			return err
		}
		row := &persistence.ClientCapabilityLease{
			SessionID:          lease.GetCapabilitySessionId(),
			ActorID:            actorID,
			AuthSessionID:      authSessionID,
			DeviceID:           deviceID,
			PlatformKind:       int32(lease.GetPlatform()),
			ConnectionID:       lease.GetConnectionId(),
			LeaseID:            lease.GetLeaseId(),
			LeaseRevision:      lease.GetLeaseRevision(),
			CapabilitySetHash:  lease.GetCapabilitySetHash(),
			DeviceSigningKeyID: lease.GetDeviceSigningKeyId(),
			LeasePayload:       encoded,
			DispatchSequence:   0,
			ExpiresAt:          expiresAt,
			CreatedAt:          now,
			UpdatedAt:          now,
		}
		if err := tx.Create(row).Error; err != nil {
			return internalToolError("persist capability lease", err)
		}
		if _, err := s.takeOverPreparedCallsForLeaseTx(tx, row, now); err != nil {
			return err
		}
		return storeCapabilityCommandOutcomeTx(
			tx,
			command.CommandID,
			0,
			lease.GetLeaseId(),
			lease.GetLeaseRevision(),
			responseBytes,
		)
	})
	if err == nil {
		err = s.projectPluginDefinitions(response.GetLease().GetPtid(), response.GetLease().GetCapabilities())
	}
	return response, err
}

func (s *ToolDispatchService) ListCapabilitySessions(
	ctx context.Context,
	actorID string,
) (*model.ListClientCapabilitySessionsResponse, error) {
	actorID = strings.TrimSpace(actorID)
	if actorID == "" {
		return nil, invalidToolRequest("authenticated actor is required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var rows []persistence.ClientCapabilityLease
	if err := db.WithContext(ctx).
		Where(
			"actor_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
				persistence.ActiveLeaseParentAuthSessionCondition,
			actorID,
			now,
			now,
		).
		Order("created_at ASC").
		Find(&rows).Error; err != nil {
		return nil, internalToolError("list active capability sessions", err)
	}
	sessions := make([]*model.ClientCapabilitySession, 0, len(rows))
	for _, row := range rows {
		var lease model.ClientCapabilityLease
		if err := proto.Unmarshal(row.LeasePayload, &lease); err != nil {
			return nil, internalToolError("decode capability session", err)
		}
		sessions = append(sessions, capabilitySessionFromLeaseRow(&row, &lease))
	}
	return &model.ListClientCapabilitySessionsResponse{Sessions: sessions}, nil
}

func (s *ToolDispatchService) GetActiveCapabilitySession(
	ctx context.Context,
	actorID string,
	sessionID string,
) (*model.ClientCapabilitySession, error) {
	actorID = strings.TrimSpace(actorID)
	sessionID = strings.TrimSpace(sessionID)
	if actorID == "" || sessionID == "" {
		return nil, invalidToolRequest("authenticated actor and capability session are required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var row persistence.ClientCapabilityLease
	queryErr := db.WithContext(ctx).
		Where(
			"actor_id = ? AND session_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
				persistence.ActiveLeaseParentAuthSessionCondition,
			actorID,
			sessionID,
			now,
			now,
		).
		First(&row).Error
	if errors.Is(queryErr, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if queryErr != nil {
		return nil, internalToolError("get active capability session", queryErr)
	}
	var lease model.ClientCapabilityLease
	if err := proto.Unmarshal(row.LeasePayload, &lease); err != nil {
		return nil, internalToolError("decode capability session", err)
	}
	return capabilitySessionFromLeaseRow(&row, &lease), nil
}

func capabilitySessionFromLeaseRow(
	row *persistence.ClientCapabilityLease,
	lease *model.ClientCapabilityLease,
) *model.ClientCapabilitySession {
	return &model.ClientCapabilitySession{
		SessionId:         row.SessionID,
		Ptid:              lease.GetPtid(),
		DeviceId:          row.DeviceID,
		PlatformKind:      model.ClientPlatform(row.PlatformKind),
		TypedCapabilities: lease.GetCapabilities(),
		ExpiresAt:         timestamppb.New(row.ExpiresAt),
		ConnectionId:      row.ConnectionID,
		LeaseId:           lease.GetLeaseId(),
		LeaseRevision:     lease.GetLeaseRevision(),
	}
}

func (s *ToolDispatchService) RenewCapabilityLease(
	ctx context.Context,
	actorID string,
	authSessionID string,
	deviceID string,
	request *model.RenewClientCapabilityLeaseRequest,
) (*model.RenewClientCapabilityLeaseResponse, error) {
	if request == nil || s.capabilityProof == nil {
		return nil, invalidToolRequest("renew request and proof service are required")
	}
	verified, err := s.capabilityProof.Verify(
		ctx,
		actorID,
		deviceID,
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_RENEW_LEASE,
		request,
		request.GetCommandProof(),
	)
	if err != nil {
		var proofErr *ClientCapabilityCommandProofError
		if errors.As(err, &proofErr) {
			return &model.RenewClientCapabilityLeaseResponse{ErrorCode: proofErr.Code}, nil
		}
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	response := &model.RenewClientCapabilityLeaseResponse{}
	now := s.now()
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		command, replayed, err := bindCapabilityCommandTx(
			tx,
			actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_RENEW_LEASE,
			verified,
			now,
		)
		if err != nil {
			return err
		}
		if replayed {
			return proto.Unmarshal(command.ResponseRef, response)
		}
		var row persistence.ClientCapabilityLease
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
			"session_id = ? AND lease_id = ? AND actor_id = ? AND auth_session_id = ? AND device_id = ? AND revoked_at IS NULL",
			request.GetCapabilitySessionId(),
			request.GetLeaseId(),
			actorID,
			authSessionID,
			deviceID,
		).First(&row).Error; err != nil {
			return notFoundToolError("active capability lease", err)
		}
		if row.LeaseRevision != request.GetExpectedLeaseRevision() ||
			row.CapabilitySetHash != request.GetCapabilitySetHash() ||
			row.DeviceSigningKeyID != request.GetDeviceSigningKeyId() {
			return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "capability lease revision or immutable binding changed", nil)
		}
		var lease model.ClientCapabilityLease
		if err := proto.Unmarshal(row.LeasePayload, &lease); err != nil {
			return internalToolError("decode capability lease", err)
		}
		row.LeaseRevision++
		row.ExpiresAt = now.Add(defaultCapabilityLeaseTTL)
		row.UpdatedAt = now
		lease.LeaseRevision = row.LeaseRevision
		lease.ExpiresAt = timestamppb.New(row.ExpiresAt)
		row.LeasePayload, err = proto.MarshalOptions{Deterministic: true}.Marshal(&lease)
		if err != nil {
			return internalToolError("encode renewed capability lease", err)
		}
		if err := tx.Save(&row).Error; err != nil {
			return internalToolError("renew capability lease", err)
		}
		response.Lease = &lease
		encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(response)
		if err != nil {
			return internalToolError("encode capability renewal response", err)
		}
		return storeCapabilityCommandOutcomeTx(tx, command.CommandID, 0, row.LeaseID, row.LeaseRevision, encoded)
	})
	return response, err
}

func (s *ToolDispatchService) RevokeCapabilityLease(
	ctx context.Context,
	actorID string,
	authSessionID string,
	deviceID string,
	request *model.RevokeClientCapabilityLeaseRequest,
) (*model.RevokeClientCapabilityLeaseResponse, error) {
	if request == nil || s.capabilityProof == nil {
		return nil, invalidToolRequest("revoke request and proof service are required")
	}
	verified, err := s.capabilityProof.Verify(
		ctx,
		actorID,
		deviceID,
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REVOKE_LEASE,
		request,
		request.GetCommandProof(),
	)
	if err != nil {
		var proofErr *ClientCapabilityCommandProofError
		if errors.As(err, &proofErr) {
			return &model.RevokeClientCapabilityLeaseResponse{ErrorCode: proofErr.Code}, nil
		}
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	response := &model.RevokeClientCapabilityLeaseResponse{}
	now := s.now()
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		command, replayed, err := bindCapabilityCommandTx(
			tx,
			actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REVOKE_LEASE,
			verified,
			now,
		)
		if err != nil {
			return err
		}
		if replayed {
			return proto.Unmarshal(command.ResponseRef, response)
		}
		var row persistence.ClientCapabilityLease
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
			"session_id = ? AND lease_id = ? AND actor_id = ? AND auth_session_id = ? AND device_id = ? AND revoked_at IS NULL",
			request.GetCapabilitySessionId(),
			request.GetLeaseId(),
			actorID,
			authSessionID,
			deviceID,
		).First(&row).Error; err != nil {
			return notFoundToolError("active capability lease", err)
		}
		if row.LeaseRevision != request.GetExpectedLeaseRevision() {
			return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "capability lease revision changed", nil)
		}
		row.LeaseRevision++
		row.RevokedAt = &now
		row.RevokeReason = int32(request.GetReason())
		row.UpdatedAt = now
		if err := tx.Save(&row).Error; err != nil {
			return internalToolError("revoke capability lease", err)
		}
		response.CapabilitySessionId = row.SessionID
		response.LeaseId = row.LeaseID
		response.LeaseRevision = row.LeaseRevision
		response.RevokedAt = timestamppb.New(now)
		response.Reason = request.GetReason()
		encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(response)
		if err != nil {
			return internalToolError("encode capability revoke response", err)
		}
		return storeCapabilityCommandOutcomeTx(tx, command.CommandID, 0, row.LeaseID, row.LeaseRevision, encoded)
	})
	return response, err
}

func (s *ToolDispatchService) ProposeAuthorizedBatch(
	ctx context.Context,
	proposal ToolBatchProposal,
) ([]ProposalDecision, error) {
	decisions, _, err := s.proposeBatch(ctx, proposal, nil)
	return decisions, err
}

func (s *ToolDispatchService) proposeAuthorizedBatchWithProjection(
	ctx context.Context,
	proposal ToolBatchProposal,
	project func(*gorm.DB) error,
) ([]ProposalDecision, bool, error) {
	// Projection joins only new-batch admission; durable batch replay bypasses
	// current mutable authority and reuses its pinned ToolCall records.
	return s.proposeBatch(ctx, proposal, project)
}

func (s *ToolDispatchService) proposeBatch(
	ctx context.Context,
	proposal ToolBatchProposal,
	project func(*gorm.DB) error,
) ([]ProposalDecision, bool, error) {
	if err := validateToolBatchProposal(proposal); err != nil {
		return nil, false, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, false, err
	}

	var decisions []ProposalDecision
	projected := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var proposalErr error
		decisions, projected, proposalErr = s.proposeBatchTx(tx, proposal, project)
		return proposalErr
	})
	if err != nil {
		return nil, false, err
	}
	return decisions, projected, nil
}

// Joins the original admission/projection algorithm to an existing Turn-first
// transaction. Browser interruption must commit Q, intent and C atomically.
func (s *ToolDispatchService) proposeBatchTx(
	tx *gorm.DB, proposal ToolBatchProposal, project func(*gorm.DB) error,
) ([]ProposalDecision, bool, error) {
	if err := validateToolBatchProposal(proposal); err != nil {
		return nil, false, err
	}
	var decisions []ProposalDecision
	projected := false
	err := func() error {
		now := s.now()
		deadline := canonicalToolDeadline(proposal.Deadline)
		if deadline.IsZero() {
			deadline = canonicalToolDeadline(now.Add(defaultToolDeadline))
		}
		restrictedToolsJSON, err := marshalRestrictedTools(proposal.RestrictedTools)
		if err != nil {
			return internalToolError("encode restricted tool set", err)
		}

		batch := &persistence.ToolBatch{
			ID:                  proposal.ToolBatchID,
			ActorID:             proposal.ActorID,
			TurnID:              proposal.TurnID,
			AttemptID:           proposal.AttemptID,
			ConversationID:      proposal.ConversationID,
			AgentID:             proposal.AgentID,
			WorkspaceRoot:       proposal.WorkspaceRoot,
			Provider:            proposal.Provider,
			Model:               proposal.Model,
			Effort:              proposal.Effort,
			ThinkingMode:        proposal.ThinkingMode,
			SystemPrompt:        proposal.SystemPrompt,
			Iteration:           proposal.Iteration,
			MaxRetries:          proposal.MaxRetries,
			ContextWindowSize:   proposal.ContextWindowSize,
			DelegationDepth:     proposal.DelegationDepth,
			RestrictedToolsJSON: restrictedToolsJSON,
			TaskID:              proposal.TaskID,
			StepID:              proposal.StepID,
			CapabilitySessionID: proposal.ClientCapabilitySessionID,
			ResultConsumer:      proposal.ResultConsumer,
			HookRunID:           proposal.HookRunID,
			ExpectedCallCount:   uint32(len(proposal.Calls)),
			Status:              persistence.ToolBatchStatusOpen,
			CreatedAt:           now,
			UpdatedAt:           now,
		}
		var existing persistence.ToolBatch
		if err := tx.Where("id = ? AND actor_id = ?", batch.ID, batch.ActorID).
			First(&existing).Error; err == nil {
			var replayErr error
			decisions, replayErr = loadToolBatchProposalReplayTx(tx, proposal, &existing)
			return replayErr
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return internalToolError("load existing tool batch", err)
		}

		if project != nil || (s.browserHandoff != nil && proposal.ResultConsumer == "") {
			// Terminal settlement owns turn -> message -> conversation locks.
			// Join that order before capability/batch writes or projection so
			// cancellation cannot wait on a conversation held by this batch.
			var turn persistence.AgentTurn
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND conversation_id = ?", proposal.TurnID, proposal.ConversationID).
				First(&turn).Error; err != nil {
				if project != nil || !errors.Is(err, gorm.ErrRecordNotFound) {
					return internalToolError("lock projected tool batch turn", err)
				}
			}
			if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
				return errcode.NewLifecycleTerminalMutation(turn.ID, turn.Status)
			}
		}
		if proposal.ResultConsumer == persistence.ToolResultConsumerNative {
			if err := lockNativeToolTurnTx(tx, proposal); err != nil {
				return err
			}
		}
		if proposal.ResultConsumer == persistence.ToolResultConsumerHook {
			if err := lockHookToolTurnTx(tx, proposal); err != nil {
				return err
			}
		}
		if err := verifyAgentHookToolAdmissionTx(tx, proposal); err != nil {
			return err
		}
		if err := validateScheduledTurnScope(tx, proposal.ActorID, proposal.AgentID, proposal.TurnID); err != nil {
			return err
		}

		var lease *model.ClientCapabilityLease
		authorizations := make(
			[]*toolCapabilityAuthorization,
			len(proposal.Calls),
		)
		for index, call := range proposal.Calls {
			var authorization *toolCapabilityAuthorization
			var err error
			if proposal.agentHookAdmission != nil &&
				proposal.agentHookAdmission.calls[index].denied() {
				// A Hook refusal is a non-execution fact. It does not acquire
				// live authority or a device lease for the rejected request.
				authorizations[index] = proposal.agentHookAdmission.calls[index].authorization
				continue
			}
			if call.ExecutionOwner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_NATIVE_AGENT {
				authorization, err = s.authorizeNativeApprovalTx(tx, proposal, call)
			} else {
				authorization, err = resolveToolCapabilityAuthorizationTx(tx, proposal, call, now)
			}
			if err != nil {
				return err
			}
			if proposal.agentHookAdmission != nil &&
				!reflect.DeepEqual(authorization, proposal.agentHookAdmission.calls[index].authorization) {
				return capabilityStateError("tool authority changed after its Hook judgement", nil)
			}
			if authorization.ExecutionOwner ==
				model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY {
				if lease == nil {
					lease, err = loadActiveCapabilityLeaseTx(
						tx,
						proposal.ActorID,
						proposal.ClientCapabilitySessionID,
						now,
					)
					if err != nil {
						return err
					}
				}
				if err := validateCapabilityCall(lease, call); err != nil {
					return err
				}
			} else if len(call.ResourceRefs) > 0 {
				return invalidToolRequest(
					"Station-owned tools cannot consume client resource references",
				)
			}
			authorizations[index] = authorization
		}
		createBatch := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(batch)
		if createBatch.Error != nil {
			return internalToolError("persist tool batch", createBatch.Error)
		}
		if createBatch.RowsAffected == 0 {
			if loadErr := tx.Where(
				"actor_id = ? AND turn_id = ? AND attempt_id = ? AND result_consumer = ? AND iteration = ?",
				batch.ActorID,
				batch.TurnID,
				batch.AttemptID,
				batch.ResultConsumer,
				batch.Iteration,
			).First(&existing).Error; loadErr != nil {
				return internalToolError("load existing tool batch", loadErr)
			}
			var replayErr error
			decisions, replayErr = loadToolBatchProposalReplayTx(tx, proposal, &existing)
			return replayErr
		}
		if project != nil {
			if err := project(tx); err != nil {
				return err
			}
			projected = true
		}

		decisions = make([]ProposalDecision, 0, len(proposal.Calls))
		for index, call := range proposal.Calls {
			decision, err := s.proposeCallTx(
				tx,
				proposal,
				lease,
				call,
				authorizations[index],
				deadline,
				now,
			)
			if err != nil {
				return err
			}
			decisions = append(decisions, decision)
		}

		for _, decision := range decisions {
			if decision.Status == persistence.ToolCallStatusDenied && decision.Reason != agentHookToolDeniedCode {
				return blockToolBatchTx(tx, proposal.ToolBatchID, now)
			}
		}
		for index := range decisions {
			if decisions[index].Status != persistence.ToolCallStatusApproved ||
				decisions[index].ExecutionOwner != persistence.ToolOwnerClientCapability {
				continue
			}
			var call persistence.ToolCall
			if err := tx.Where(
				"actor_id = ? AND tool_call_id = ?",
				proposal.ActorID,
				decisions[index].ToolCallID,
			).First(&call).Error; err != nil {
				return internalToolError("load approved client tool call", err)
			}
			if err := s.dispatchCallTx(tx, &call, now); err != nil {
				return err
			}
			decisions[index].Status = call.Status
			decisions[index].FencingToken = call.FencingToken
		}
		if s.browserHandoff != nil {
			return bindPendingBrowserBatchTx(tx, batch)
		}
		return nil
	}()
	if err != nil {
		return nil, false, err
	}
	return decisions, projected, nil
}

func loadToolBatchProposalReplayTx(
	tx *gorm.DB,
	proposal ToolBatchProposal,
	batch *persistence.ToolBatch,
) ([]ProposalDecision, error) {
	restrictedToolsJSON, err := marshalRestrictedTools(proposal.RestrictedTools)
	if err != nil {
		return nil, internalToolError("encode restricted tool set replay", err)
	}
	if batch == nil ||
		batch.ID != proposal.ToolBatchID ||
		batch.ActorID != proposal.ActorID ||
		batch.TurnID != proposal.TurnID ||
		batch.AttemptID != proposal.AttemptID ||
		batch.ConversationID != proposal.ConversationID ||
		batch.AgentID != proposal.AgentID ||
		batch.Provider != proposal.Provider ||
		batch.Model != proposal.Model ||
		batch.Effort != proposal.Effort ||
		batch.ThinkingMode != proposal.ThinkingMode ||
		batch.SystemPrompt != proposal.SystemPrompt ||
		batch.Iteration != proposal.Iteration ||
		batch.MaxRetries != proposal.MaxRetries ||
		batch.ContextWindowSize != proposal.ContextWindowSize ||
		batch.DelegationDepth != proposal.DelegationDepth ||
		string(batch.RestrictedToolsJSON) != string(restrictedToolsJSON) ||
		batch.TaskID != proposal.TaskID ||
		batch.StepID != proposal.StepID ||
		batch.CapabilitySessionID != proposal.ClientCapabilitySessionID ||
		batch.ResultConsumer != proposal.ResultConsumer ||
		batch.HookRunID != proposal.HookRunID ||
		batch.ExpectedCallCount != uint32(len(proposal.Calls)) {
		return nil, idempotencyToolError("tool batch identity payload mismatch")
	}

	var records []persistence.ToolCall
	if err := tx.Where(
		"actor_id = ? AND tool_batch_id = ?",
		proposal.ActorID,
		proposal.ToolBatchID,
	).Find(&records).Error; err != nil {
		return nil, internalToolError("load tool batch replay calls", err)
	}
	if len(records) != len(proposal.Calls) {
		return nil, idempotencyToolError("tool batch replay call count mismatch")
	}
	recordsByCallID := make(map[string]*persistence.ToolCall, len(records))
	for index := range records {
		recordsByCallID[records[index].ToolCallID] = &records[index]
	}

	decisions := make([]ProposalDecision, 0, len(proposal.Calls))
	for _, proposed := range proposal.Calls {
		record := recordsByCallID[proposed.ToolCallID]
		if record == nil || !toolProposalMatchesRecord(proposal, proposed, record) {
			return nil, idempotencyToolError("tool batch replay payload mismatch")
		}
		if err := tx.Model(&persistence.ToolCall{}).
			Where("id = ?", record.ID).
			UpdateColumn(
				"duplicate_delivery_count",
				gorm.Expr("duplicate_delivery_count + ?", 1),
			).Error; err != nil {
			return nil, internalToolError("record duplicate tool proposal", err)
		}
		decisions = append(decisions, proposalDecisionFromRecord(record))
	}
	return decisions, nil
}

func marshalRestrictedTools(values []string) ([]byte, error) {
	if len(values) == 0 {
		return nil, nil
	}
	return json.Marshal(values)
}

func toolProposalMatchesRecord(
	proposal ToolBatchProposal,
	proposed AuthorizedToolProposal,
	record *persistence.ToolCall,
) bool {
	resourceRefs, err := proto.MarshalOptions{Deterministic: true}.Marshal(
		&model.ClientCapabilityRequest{ResourceRefs: proposed.ResourceRefs},
	)
	argumentsMatch := record.ArgumentsHash == hashBytes(proposed.Arguments) &&
		string(record.BoundedArguments) == string(proposed.Arguments)
	if isConnectorResourceToolName(proposed.ToolName) {
		argumentsMatch = connectorProposalMatchesPinned(
			proposed.Arguments,
			record.BoundedArguments,
			record.CapabilityID,
			record.ManifestVersion,
		)
	}
	return err == nil &&
		record.ActorID == proposal.ActorID &&
		record.TurnID == proposal.TurnID &&
		record.AttemptID == proposal.AttemptID &&
		record.ToolBatchID == proposal.ToolBatchID &&
		record.ToolName == proposed.ToolName &&
		record.CapabilityID == proposed.CapabilityID &&
		record.SchemaVersion == proposed.SchemaVersion &&
		record.ManifestVersion == proposed.SchemaVersion &&
		record.BindingID == proposed.BindingID &&
		record.BindingRevision == proposed.BindingRevision &&
		record.ReadinessSnapID == proposal.ReadinessSnapshotID &&
		record.ExecutionOwner == toolExecutionOwnerStorageValue(proposed.ExecutionOwner) &&
		bytes.Equal(record.HookInput, marshalAgentHookToolInput(proposed.hookInput)) &&
		(proposal.ResultConsumer != persistence.ToolResultConsumerNative || record.ApprovalContext == proposed.approvalContext) &&
		argumentsMatch &&
		string(record.ResourceRefs) == string(resourceRefs)
}

func connectorProposalMatchesPinned(
	proposed []byte,
	pinned []byte,
	capabilityID string,
	capabilityVersion string,
) bool {
	var proposedObject map[string]json.RawMessage
	if err := json.Unmarshal(proposed, &proposedObject); err != nil {
		return false
	}
	for key := range proposedObject {
		if key != "params" {
			return false
		}
	}
	var pinnedObject map[string]json.RawMessage
	if err := json.Unmarshal(pinned, &pinnedObject); err != nil {
		return false
	}
	var pinnedCapabilityID string
	var pinnedCapabilityVersion string
	if err := json.Unmarshal(pinnedObject["capability_id"], &pinnedCapabilityID); err != nil {
		return false
	}
	if err := json.Unmarshal(
		pinnedObject["capability_version"],
		&pinnedCapabilityVersion,
	); err != nil {
		return false
	}
	if pinnedCapabilityID != capabilityID ||
		pinnedCapabilityVersion != capabilityVersion {
		return false
	}
	proposedParams := proposedObject["params"]
	if len(proposedParams) == 0 {
		proposedParams = json.RawMessage(`{}`)
	}
	pinnedParams := pinnedObject["params"]
	return jsonSemanticEqual(proposedParams, pinnedParams)
}

func jsonSemanticEqual(left []byte, right []byte) bool {
	var leftValue interface{}
	var rightValue interface{}
	return json.Unmarshal(left, &leftValue) == nil &&
		json.Unmarshal(right, &rightValue) == nil &&
		reflect.DeepEqual(leftValue, rightValue)
}

func proposalDecisionFromRecord(record *persistence.ToolCall) ProposalDecision {
	return ProposalDecision{
		ToolCallID:        record.ToolCallID,
		ToolName:          record.ToolName,
		Arguments:         string(record.BoundedArguments),
		ApprovalID:        record.ApprovalID,
		DecisionRevision:  record.DecisionRevision,
		ExpiresAt:         toolCallExecutionDeadline(record),
		Status:            record.Status,
		ExecutionOwner:    record.ExecutionOwner,
		FencingToken:      record.FencingToken,
		AdditionalContext: record.ApprovalContext,
	}
}

func toolCallExecutionDeadline(record *persistence.ToolCall) time.Time {
	if record == nil || record.ExecutionDeadline == nil {
		return time.Time{}
	}
	return canonicalToolDeadline(*record.ExecutionDeadline)
}

func canonicalToolDeadline(value time.Time) time.Time {
	return value.UTC().Truncate(time.Microsecond)
}

func (s *ToolDispatchService) SubmitDecision(
	ctx context.Context,
	actorID string,
	request *model.SubmitToolApprovalDecisionRequest,
) (*model.SubmitToolApprovalDecisionResponse, error) {
	if err := validateDecisionRequest(actorID, request); err != nil {
		return nil, err
	}
	for _, scenario := range []struct {
		family   model.CapabilityAcceptanceScenarioFamily
		cell     string
		ordering string
	}{
		{
			family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
			cell:   "R-05", ordering: "A",
		},
		{
			family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
			cell:   "R-07", ordering: "A",
		},
		{
			family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
			cell:   "ERR-O01", ordering: "single",
		},
		{
			family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
			cell:   "ERR-O05", ordering: "single",
		},
		{
			family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_CONNECTOR_J05,
			cell:   "R-06", ordering: "A",
		},
		{
			family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_CONNECTOR_J05,
			cell:   "R-07", ordering: "A",
		},
	} {
		interrupted, err := s.reachAcceptanceToolCallTupleBarrierForFamily(
			ctx,
			actorID,
			scenario.family,
			scenario.cell,
			scenario.ordering,
			request.GetToolCallId(),
		)
		if err != nil {
			return nil, err
		}
		if interrupted {
			return nil, errCapabilityAcceptanceWorkerInterrupted
		}
	}
	interrupted, err := s.reachAcceptanceBarrier(
		ctx,
		actorID,
		capabilityBarrierDecisionBeforeCommit,
	)
	if err != nil {
		return nil, err
	}
	if interrupted {
		return nil, errCapabilityAcceptanceWorkerInterrupted
	}
	canonicalHash := decisionPayloadHash(request)
	if request.GetPayloadHash() != canonicalHash {
		return decisionRejection(
			request,
			model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_IDEMPOTENCY_CONFLICT,
		), nil
	}

	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var response *model.SubmitToolApprovalDecisionResponse
	barrierAfterDecision := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		replayed, found, err := loadDecisionReplayTx(tx, actorID, request.GetIdempotencyKey(), canonicalHash)
		if err != nil {
			if businessError, ok := err.(*errcode.BizError); ok &&
				businessError.Code == errcode.AgentIdempotencyConflict {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_IDEMPOTENCY_CONFLICT,
				)
				return nil
			}
			return err
		}
		if found {
			response = replayed
			return nil
		}

		if intent := request.GetRecovery(); intent != nil {
			if _, err := lockDirectionTurnTx(tx, actorID, intent.GetConversationId(), intent.GetTurnId()); err != nil {
				return err
			}
			if s.revisions == nil {
				return invalidToolState("tool recovery revision owner is unavailable")
			}
		}

		var pending persistence.ToolCall
		if err := tx.Where("actor_id = ? AND tool_call_id = ?", actorID, request.GetToolCallId()).
			First(&pending).Error; err == nil && pending.ExecutionOwner == persistence.ToolOwnerNativeAgent {
			if _, err := lockDirectionTurnTx(tx, actorID, pending.ConversationID, pending.TurnID); err != nil {
				return err
			}
		}
		var hookBatch persistence.ToolBatch
		if len(pending.HookInput) != 0 {
			if err := tx.First(&hookBatch, "id = ? AND actor_id = ?",
				pending.ToolBatchID, actorID).Error; err != nil {
				return notFoundToolError("original Hook tool batch", err)
			}
			if _, err := s.validateOriginalHookToolExecutionTx(tx, &hookBatch, &pending); err != nil {
				return err
			}
		}
		if pending.ToolName == clarificationToolName {
			var question clarificationQuestion
			if json.Unmarshal(pending.BoundedArguments, &question) == nil && question.Browser != nil {
				var browser persistence.BrowserSession
				if err := tx.Where("actor_ptid = ? AND handoff_request_id = ?",
					actorID, pending.ToolCallID).First(&browser).Error; err != nil {
					return invalidToolState("original browser handoff is unavailable")
				}
				if _, err := lockBrowserHandoffCallTx(tx, actorID, browserHandoff(&browser)); err != nil {
					return err
				}
			}
		}
		var call persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("actor_id = ? AND tool_call_id = ?", actorID, request.GetToolCallId()).
			First(&call).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_NOT_FOUND,
				)
				return nil
			}
			return notFoundToolError("tool call", err)
		}
		if len(call.HookInput) != 0 || len(pending.HookInput) != 0 {
			if call.ID != pending.ID || call.ToolBatchID != hookBatch.ID ||
				call.ActorID != pending.ActorID || call.ConversationID != pending.ConversationID ||
				call.TurnID != pending.TurnID || call.AttemptID != pending.AttemptID ||
				!bytes.Equal(call.HookInput, pending.HookInput) {
				return hookConflict("Hook approval differs from its original locked action")
			}
			if _, err := s.validateOriginalHookToolExecutionTx(tx, &hookBatch, &call); err != nil {
				return err
			}
		}
		replayed, found, err = loadDecisionReplayTx(
			tx,
			actorID,
			request.GetIdempotencyKey(),
			canonicalHash,
		)
		if err != nil {
			if businessError, ok := err.(*errcode.BizError); ok &&
				businessError.Code == errcode.AgentIdempotencyConflict {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_IDEMPOTENCY_CONFLICT,
				)
				return nil
			}
			return err
		}
		if found {
			response = replayed
			return nil
		}
		if call.ApprovalID != request.GetApprovalId() {
			return unauthorizedToolRequest("approval identity mismatch")
		}
		denialReason := ""
		if call.ToolName == clarificationToolName {
			if err := validateClarificationAnswer(call.BoundedArguments, request.GetAnswer(), request.GetApproved()); err != nil {
				return err
			}
		} else if request.GetAnswer() != "" {
			// Non-clarification tools accept an answer only as the optional
			// reason of a denial; an approval must not carry free-form text.
			if request.GetApproved() {
				return invalidToolRequest("only clarification decisions accept an answer")
			}
			denialReason = strings.TrimSpace(request.GetAnswer())
			if denialReason == "" {
				return invalidToolRequest("tool denial reason must not be blank")
			}
			if len(request.GetAnswer()) > maxToolDenialReasonBytes {
				return invalidToolRequest("tool denial reason exceeds the allowed length")
			}
		}
		if call.DecisionRevision != request.GetExpectedRevision() {
			response = decisionRejection(
				request,
				model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_STALE_REVISION,
			)
			response.DecisionRevision = call.DecisionRevision
			return nil
		}
		now := s.now()
		if call.Status == persistence.ToolCallStatusWaitingApproval &&
			call.ExecutionDeadline != nil &&
			!call.ExecutionDeadline.After(now) {
			result := tx.Model(&persistence.ToolCall{}).
				Where(
					"id = ? AND decision_revision = ? AND status = ?",
					call.ID,
					call.DecisionRevision,
					persistence.ToolCallStatusWaitingApproval,
				).
				Updates(map[string]interface{}{
					"status":     persistence.ToolCallStatusExpired,
					"error_code": string(errcode.AgentToolApprovalExpired),
					"ended_at":   now,
					"updated_at": now,
				})
			if result.Error != nil {
				return internalToolError("expire tool approval", result.Error)
			}
			if result.RowsAffected != 1 {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_STALE_REVISION,
				)
				return nil
			}
			if err := blockToolBatchTx(tx, call.ToolBatchID, now); err != nil {
				return err
			}
			call.Status = persistence.ToolCallStatusExpired
			call.ErrorCode = string(errcode.AgentToolApprovalExpired)
		}
		if call.Status != persistence.ToolCallStatusWaitingApproval {
			if call.Status == persistence.ToolCallStatusExpired {
				response = expiredDecisionRejection(request, &call)
				if err := persistDecisionAcknowledgementTx(
					tx,
					actorID,
					request,
					response,
					canonicalHash,
					call.DecisionRevision,
					now,
				); err != nil {
					return err
				}
				return nil
			}
			return invalidToolState("tool call is not waiting for approval")
		}
		if request.GetApproved() &&
			call.ExecutionOwner == persistence.ToolOwnerClientCapability {
			connectorError, err := connectorApprovalAvailabilityTx(tx, &call, now)
			if err != nil {
				return err
			}
			if connectorError != nil {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_CONNECTOR_UNAVAILABLE,
				)
				response.OutcomeError = connectorError
				return persistDecisionAcknowledgementTx(
					tx,
					actorID,
					request,
					response,
					canonicalHash,
					call.DecisionRevision,
					now,
				)
			}
		}
		if request.GetApproved() && call.ExecutionOwner == persistence.ToolOwnerNativeAgent {
			if err := s.validateNativeApprovalAuthorityTx(tx, &call); err != nil {
				return err
			}
		}
		if request.GetApproved() && call.ExecutionOwner != persistence.ToolOwnerNativeAgent {
			active, actualRevision, err := pinnedToolBindingActiveTx(
				tx,
				&call,
			)
			if err != nil {
				return err
			}
			if !active {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_STALE_REVISION,
				)
				response.DecisionRevision = call.DecisionRevision
				response.OutcomeError = errcode.NewCapabilityBindingVersionConflict(
					call.BindingID,
					call.BindingRevision,
					actualRevision,
				).Payload
				return persistDecisionAcknowledgementTx(
					tx,
					actorID,
					request,
					response,
					canonicalHash,
					call.DecisionRevision,
					now,
				)
			}
		}
		if request.GetApproved() &&
			s.acceptanceScenarios != nil &&
			s.acceptanceScenarios.ForcesExecutorUnavailable(actorID) {
			targetDeviceID := call.TargetDeviceID
			if targetDeviceID == "" {
				targetDeviceID = "station-executor"
			}
			response = decisionRejection(
				request,
				model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_EXECUTOR_UNAVAILABLE,
			)
			response.OutcomeError = errcode.NewClientExecutorUnavailablePayload(
				targetDeviceID,
				call.CapabilityID,
			)
			return persistDecisionAcknowledgementTx(
				tx,
				actorID,
				request,
				response,
				canonicalHash,
				call.DecisionRevision,
				now,
			)
		}
		if request.GetApproved() &&
			call.ExecutionOwner == persistence.ToolOwnerClientCapability {
			available, err := clientExecutorAvailableTx(tx, &call, now)
			if err != nil {
				return err
			}
			if !available {
				response = decisionRejection(
					request,
					model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_EXECUTOR_UNAVAILABLE,
				)
				response.OutcomeError = errcode.NewClientExecutorUnavailablePayload(
					call.TargetDeviceID,
					call.CapabilityID,
				)
				return persistDecisionAcknowledgementTx(
					tx,
					actorID,
					request,
					response,
					canonicalHash,
					call.DecisionRevision,
					now,
				)
			}
		}

		revision := call.DecisionRevision + 1
		status := persistence.ToolCallStatusDenied
		if request.GetApproved() {
			status = persistence.ToolCallStatusApproved
		}
		update := map[string]interface{}{
			"decision_id":           request.GetDecisionId(),
			"decision_revision":     revision,
			"decision_payload_hash": canonicalHash,
			"approved":              request.GetApproved(),
			"status":                status,
			"updated_at":            now,
		}
		var outcomeError *model.ErrorPayload
		if isScheduledJobWriteTool(call.ToolName) && request.GetApproved() {
			update["execution_deadline"] = now.Add(defaultToolDeadline)
			update["reconciliation_deadline"] = now.Add(defaultToolDeadline + defaultReconciliationTTL)
		}
		if call.ToolName == clarificationToolName && request.GetApproved() {
			update["clarification_answer"] = request.GetAnswer()
		}
		if denialReason != "" {
			// Durable per-call reason; the recovery feedback note is generated
			// from this row when continuation is admitted.
			update["denial_reason"] = denialReason
		}
		if call.ToolName == clarificationToolName {
			answer, err := browserHandoffAnswerTx(tx, &call, request.GetApproved())
			if err != nil {
				return err
			}
			if answer != "" {
				update["clarification_answer"] = answer
				update["execution_deadline"] = now.Add(defaultToolDeadline)
				update["reconciliation_deadline"] = now.Add(defaultToolDeadline + defaultReconciliationTTL)
			}
		}
		if !request.GetApproved() {
			update["ended_at"] = now
			update["error_code"] = string(errcode.AgentToolApprovalDenied)
			outcomeError = errcode.NewToolApprovalDeniedPayload(
				request.GetToolCallId(),
				request.GetDecisionId(),
			)
		}
		result := tx.Model(&persistence.ToolCall{}).
			Where("id = ? AND decision_revision = ? AND status = ?",
				call.ID,
				request.GetExpectedRevision(),
				persistence.ToolCallStatusWaitingApproval,
			).
			Updates(update)
		if result.Error != nil {
			return internalToolError("commit tool decision", result.Error)
		}
		if result.RowsAffected != 1 {
			response = decisionRejection(
				request,
				model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_STALE_REVISION,
			)
			return nil
		}
		call.DecisionID = request.GetDecisionId()
		call.DecisionRevision = revision
		call.DecisionPayloadHash = canonicalHash
		call.Approved = request.GetApproved()
		call.Status = status
		call.DenialReason = denialReason

		// Remember scope (SESSION/WORKSPACE) is persisted in the same
		// transaction as the decision so a grant write failure rolls the
		// decision back instead of leaving an approved call without its
		// remembered authorization. ONCE/empty/denied decisions write nothing.
		if err := persistApprovalGrantTx(tx, actorID, &call, request, now); err != nil {
			return err
		}

		if request.GetApproved() &&
			call.ExecutionOwner == persistence.ToolOwnerClientCapability {
			if !s.matchesAcceptanceBarrier(
				actorID,
				capabilityBarrierDecisionBeforeClaim,
			) {
				if err := s.dispatchCallTx(tx, &call, now); err != nil {
					return err
				}
			}
			barrierAfterDecision = true
		} else if !request.GetApproved() {
			if err := blockToolBatchTx(tx, call.ToolBatchID, now); err != nil {
				return err
			}
		} else if call.ExecutionOwner != persistence.ToolOwnerStation &&
			call.ExecutionOwner != persistence.ToolOwnerNativeAgent {
			return invalidToolState("tool execution owner is invalid")
		}

		response = &model.SubmitToolApprovalDecisionResponse{
			Accepted:         true,
			DecisionRevision: revision,
			ApprovalId:       request.GetApprovalId(),
			ToolCallId:       request.GetToolCallId(),
			DecisionId:       request.GetDecisionId(),
			Approved:         request.GetApproved(),
			IdempotencyKey:   request.GetIdempotencyKey(),
			PayloadHash:      canonicalHash,
			OutcomeError:     outcomeError,
		}
		if request.GetRecovery() != nil {
			response.Recovery, err = s.revisions.admitToolRecoveryTx(ctx, tx, actorID, request, &call, now)
			if err != nil {
				return err
			}
		}
		return persistDecisionAcknowledgementTx(
			tx,
			actorID,
			request,
			response,
			canonicalHash,
			revision,
			now,
		)
	})
	if err == nil && barrierAfterDecision &&
		response.GetAccepted() && response.GetApproved() {
		for _, scenario := range []struct {
			family model.CapabilityAcceptanceScenarioFamily
			cell   string
		}{
			{
				family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_GOVERNED_TOOL_J03,
				cell:   "R-07",
			},
			{
				family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_CONNECTOR_J05,
				cell:   "R-06",
			},
			{
				family: model.CapabilityAcceptanceScenarioFamily_CAPABILITY_ACCEPTANCE_SCENARIO_FAMILY_CONNECTOR_J05,
				cell:   "R-07",
			},
		} {
			interrupted, barrierErr := s.reachAcceptanceToolCallTupleBarrierForFamily(
				ctx,
				actorID,
				scenario.family,
				scenario.cell,
				"B",
				request.GetToolCallId(),
			)
			if barrierErr != nil {
				return nil, barrierErr
			}
			if interrupted {
				return nil, errCapabilityAcceptanceWorkerInterrupted
			}
		}
	}
	return response, err
}

// refreshStaleLeaseDispatchTx re-pins envelopes dispatched under an earlier
// lease revision to the current lease. Routine renewals keep the same session
// and authority lineage but bump the revision, so delivered envelopes would
// otherwise be rejected forever as authority mismatches until their deadline.
// Non-deliverable calls get their stale outbox rows invalidated.
func (s *ToolDispatchService) refreshStaleLeaseDispatchTx(
	tx *gorm.DB,
	leaseRow *persistence.ClientCapabilityLease,
	actorID string,
	deviceID string,
	now time.Time,
) error {
	var stale []persistence.ToolDispatchOutbox
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where(
			"actor_id = ? AND capability_session_id = ? AND target_device_id = ? "+
				"AND invalidated_at IS NULL AND acknowledged_at IS NULL "+
				"AND execution_deadline > ? AND capability_lease_revision < ?",
			actorID,
			leaseRow.SessionID,
			deviceID,
			now,
			leaseRow.LeaseRevision,
		).
		Find(&stale).Error; err != nil {
		return internalToolError("load stale capability dispatches", err)
	}
	refreshed := make(map[string]struct{}, len(stale))
	for _, row := range stale {
		if _, seen := refreshed[row.ToolCallID]; seen {
			continue
		}
		refreshed[row.ToolCallID] = struct{}{}
		invalidate := tx.Model(&persistence.ToolDispatchOutbox{}).
			Where(
				"tool_call_id = ? AND invalidated_at IS NULL",
				row.ToolCallID,
			).
			Update("invalidated_at", now)
		if invalidate.Error != nil {
			return internalToolError("invalidate stale capability dispatch", invalidate.Error)
		}

		var call persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("tool_call_id = ? AND actor_id = ?", row.ToolCallID, actorID).
			First(&call).Error; err != nil {
			return notFoundToolError("tool call for stale capability dispatch", err)
		}
		deliverable := call.Status == persistence.ToolCallStatusDispatchCommitted &&
			!call.ResultPersisted &&
			call.ExecutionDeadline != nil &&
			call.ReconciliationDeadline != nil &&
			call.ExecutionDeadline.After(now) &&
			call.ReconciliationDeadline.After(now)
		if !deliverable {
			continue
		}
		// Re-issue with a new sequence, fence and envelope against the
		// current lease. The call identity, approval and claim are retained.
		if err := s.issueCapabilityRequestTx(
			tx,
			&call,
			leaseRow,
			now,
			persistence.ToolCallStatusDispatchCommitted,
			call.FencingToken,
			"",
		); err != nil {
			return err
		}
	}
	return nil
}

func (s *ToolDispatchService) PullCapabilityRequests(
	ctx context.Context,
	actorID string,
	deviceID string,
	request *model.PullClientCapabilityRequestsRequest,
) (*model.PullClientCapabilityRequestsResponse, error) {
	if request == nil ||
		strings.TrimSpace(actorID) == "" ||
		strings.TrimSpace(deviceID) == "" ||
		strings.TrimSpace(request.GetCapabilitySessionId()) == "" {
		return nil, invalidToolRequest("actor, device, and capability_session_id are required")
	}
	if supplied := strings.TrimSpace(request.GetDeviceId()); supplied != "" && supplied != deviceID {
		return nil, unauthorizedToolRequest("request device does not match authenticated device")
	}
	if s.capabilityProof == nil {
		return nil, internalToolError("verify capability pull", fmt.Errorf("proof service is not configured"))
	}
	verified, err := s.capabilityProof.Verify(
		ctx,
		actorID,
		deviceID,
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS,
		request,
		request.GetCommandProof(),
	)
	if err != nil {
		var proofErr *ClientCapabilityCommandProofError
		if errors.As(err, &proofErr) {
			return &model.PullClientCapabilityRequestsResponse{ErrorCode: proofErr.Code}, nil
		}
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}

	limit := int(request.GetLimit())
	if limit <= 0 || limit > maxCapabilityPullLimit {
		limit = maxCapabilityPullLimit
	}
	now := s.now()
	var rows []persistence.ToolDispatchOutbox
	var leaseExpiredError *errcode.BizError
	var notifications []clientLeaseExpiredTurn
	var executionControls []*model.ClientCapabilityExecutionControl
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		command, replayed, err := bindCapabilityCommandTx(
			tx,
			actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS,
			verified,
			now,
		)
		if err != nil {
			return err
		}
		if replayed && len(command.ResponseRef) > 0 {
			var payload model.ErrorPayload
			if err := proto.Unmarshal(command.ResponseRef, &payload); err != nil {
				return internalToolError("decode capability pull replay", err)
			}
			if payload.GetErrorType() != string(errcode.AgentClientLeaseExpired) {
				return invalidToolState("capability pull replay response is invalid")
			}
			leaseExpiredError = errcode.NewClientLeaseExpiredFromPayload(&payload)
			return nil
		}

		var leaseRow persistence.ClientCapabilityLease
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where(
				"session_id = ? AND actor_id = ?",
				request.GetCapabilitySessionId(),
				actorID,
			).
			First(&leaseRow).Error; err != nil {
			return notFoundToolError("active capability lease", err)
		}
		if leaseRow.RevokedAt != nil {
			return notFoundToolError("active capability lease", gorm.ErrRecordNotFound)
		}
		if !leaseRow.ExpiresAt.After(now) {
			if leaseRow.DeviceID != deviceID {
				return notFoundToolError("active capability lease", gorm.ErrRecordNotFound)
			}
			leaseExpiredError = errcode.NewClientLeaseExpired(
				leaseRow.SessionID,
				leaseRow.LeaseID,
				leaseRow.ExpiresAt,
			)
			encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(
				leaseExpiredError.Payload,
			)
			if err != nil {
				return internalToolError("encode expired capability lease outcome", err)
			}
			if err := storeCapabilityCommandOutcomeTx(
				tx,
				command.CommandID,
				0,
				leaseRow.LeaseID,
				leaseRow.LeaseRevision,
				encoded,
			); err != nil {
				return err
			}
			notifications, err = s.appendClientLeaseExpiredEventsTx(
				tx,
				actorID,
				leaseRow.SessionID,
				leaseExpiredError.Payload,
				now,
			)
			return err
		}

		var lease model.ClientCapabilityLease
		if err := proto.Unmarshal(leaseRow.LeasePayload, &lease); err != nil {
			return internalToolError("decode capability lease", err)
		}
		if lease.GetDeviceId() != deviceID {
			return unauthorizedToolRequest(
				"capability session does not belong to authenticated device",
			)
		}
		// Routine renewals bump the lease revision while approved calls wait
		// for delivery. Re-pin any stale pending envelope to the current
		// revision; otherwise the executor rejects it as an authority mismatch
		// until the call deadline expires.
		if err := s.refreshStaleLeaseDispatchTx(tx, &leaseRow, actorID, deviceID, now); err != nil {
			return err
		}
		if err := tx.Where(
			"actor_id = ? AND capability_session_id = ? AND target_device_id = ? "+
				"AND dispatch_sequence > ? AND invalidated_at IS NULL "+
				"AND execution_deadline > ?",
			actorID,
			request.GetCapabilitySessionId(),
			deviceID,
			request.GetAfterSequence(),
			now,
		).
			Order("dispatch_sequence ASC").
			Limit(limit).
			Find(&rows).Error; err != nil {
			return internalToolError("load targeted capability requests", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, notification := range notifications {
		s.conversations.notifyTurnEvent(notification.conversationID, notification.turnID)
	}
	if leaseExpiredError != nil {
		return nil, leaseExpiredError
	}
	if len(request.GetExecutions()) > 0 {
		var progressNotifications []clientLeaseExpiredTurn
		err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			executionControls, err = s.clientExecutionControlsTx(tx, actorID, deviceID,
				request.GetCapabilitySessionId(), request.GetExecutions(), &progressNotifications, s.now())
			return err
		})
		if err != nil {
			return nil, err
		}
		for _, notification := range progressNotifications {
			s.conversations.notifyTurnEvent(notification.conversationID, notification.turnID)
		}
	}
	if len(rows) > 0 {
		interrupted, barrierErr := s.reachAcceptanceBarrier(
			ctx,
			actorID,
			capabilityBarrierClaimBeforeDelivery,
		)
		if barrierErr != nil {
			return nil, barrierErr
		}
		if interrupted {
			return nil, errCapabilityAcceptanceWorkerInterrupted
		}
	}

	response := &model.PullClientCapabilityRequestsResponse{ExecutionControls: executionControls}
	if len(request.GetProcessObservations()) > 0 {
		if s.terminalSessions == nil {
			return nil, invalidToolState("terminal process owner is unavailable")
		}
		response.ProcessControls, err = s.terminalSessions.ObserveProcesses(ctx, actorID, deviceID,
			request.GetCapabilitySessionId(), request.GetProcessObservations())
		if err != nil {
			return nil, err
		}
	}
	for _, row := range rows {
		var envelope model.ClientCapabilityRequest
		if err := proto.Unmarshal(row.Envelope, &envelope); err != nil {
			return nil, internalToolError("decode targeted capability request", err)
		}
		response.Requests = append(response.Requests, &envelope)
		response.LastSequence = row.DispatchSequence
	}
	return response, nil
}

type clientLeaseExpiredTurn struct {
	conversationID string
	turnID         string
}

func (s *ToolDispatchService) appendClientLeaseExpiredEventsTx(
	tx *gorm.DB,
	actorID string,
	sessionID string,
	outcome *model.ErrorPayload,
	now time.Time,
) ([]clientLeaseExpiredTurn, error) {
	var calls []persistence.ToolCall
	if err := tx.Where(
		"actor_id = ? AND capability_session_id = ? AND status = ?",
		actorID,
		sessionID,
		persistence.ToolCallStatusDispatchCommitted,
	).
		Order("turn_id ASC, attempt_id ASC, tool_call_id ASC").
		Find(&calls).Error; err != nil {
		return nil, internalToolError("load expired-lease pending tool calls", err)
	}
	if len(calls) == 0 {
		return nil, nil
	}
	if s.conversations == nil {
		return nil, internalToolError(
			"persist expired-lease turn event",
			errors.New("conversation service is not configured"),
		)
	}

	outcomeJSON, err := (protojson.MarshalOptions{
		UseProtoNames:   true,
		EmitUnpopulated: true,
	}).Marshal(outcome)
	if err != nil {
		return nil, internalToolError("encode expired-lease turn outcome", err)
	}
	retryable := outcome.GetRetryable()
	terminal := outcome.GetTerminal()
	details := make(map[string]string, len(outcome.GetDetails()))
	for key, value := range outcome.GetDetails() {
		details[key] = value
	}

	seen := make(map[string]struct{}, len(calls))
	notifications := make([]clientLeaseExpiredTurn, 0, len(calls))
	for i := range calls {
		key := calls[i].TurnID + "\x00" + calls[i].AttemptID
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}

		var batch persistence.ToolBatch
		if err := tx.Where(
			"id = ? AND actor_id = ? AND turn_id = ? AND attempt_id = ?",
			calls[i].ToolBatchID,
			actorID,
			calls[i].TurnID,
			calls[i].AttemptID,
		).
			First(&batch).Error; err != nil {
			return nil, internalToolError("load expired-lease tool batch", err)
		}
		alreadyEmitted, err := hasClientLeaseExpiredEventTx(
			tx,
			batch.ConversationID,
			calls[i].TurnID,
			calls[i].AttemptID,
			sessionID,
			outcome.GetDetails()["lease_id"],
		)
		if err != nil {
			return nil, internalToolError("load expired-lease turn event", err)
		}
		if alreadyEmitted {
			continue
		}
		event := TurnEvent{
			Type:           "progress",
			TurnID:         calls[i].TurnID,
			AttemptID:      calls[i].AttemptID,
			ConversationID: batch.ConversationID,
			AgentID:        batch.AgentID,
			Stage:          "client_lease_expired",
			Error:          outcome.GetError(),
			ErrorType:      outcome.GetErrorType(),
			LocaleKey:      outcome.GetLocaleKey(),
			Retryable:      &retryable,
			Terminal:       &terminal,
			Details:        details,
			OutcomeError:   outcomeJSON,
		}
		payload, err := json.Marshal(event)
		if err != nil {
			return nil, internalToolError("encode expired-lease turn event", err)
		}
		if _, err := s.conversations.persistTurnEventTx(
			tx,
			batch.ConversationID,
			calls[i].TurnID,
			calls[i].AttemptID,
			event.Type,
			payload,
			now,
		); err != nil {
			return nil, internalToolError("persist expired-lease turn event", err)
		}
		notifications = append(notifications, clientLeaseExpiredTurn{
			conversationID: batch.ConversationID,
			turnID:         calls[i].TurnID,
		})
	}
	return notifications, nil
}

func hasClientLeaseExpiredEventTx(
	tx *gorm.DB,
	conversationID string,
	turnID string,
	attemptID string,
	sessionID string,
	leaseID string,
) (bool, error) {
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND conversation_id = ?", turnID, conversationID).
		First(&turn).Error; err != nil {
		return false, err
	}

	var rows []persistence.TurnEvent
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where(
			"turn_id = ? AND attempt_id = ? AND event_type = ?",
			turnID,
			attemptID,
			"progress",
		).
		Find(&rows).Error; err != nil {
		return false, err
	}
	for i := range rows {
		var event TurnEvent
		if err := json.Unmarshal([]byte(rows[i].Payload), &event); err != nil {
			return false, err
		}
		if event.Stage == "client_lease_expired" &&
			event.ErrorType == string(errcode.AgentClientLeaseExpired) &&
			event.Details["session_id"] == sessionID &&
			event.Details["lease_id"] == leaseID {
			return true, nil
		}
	}
	return false, nil
}

func (s *ToolDispatchService) SubmitReceipt(
	ctx context.Context,
	actorID string,
	deviceID string,
	request *model.SubmitClientCapabilityReceiptRequest,
) (*model.SubmitClientCapabilityReceiptResponse, error) {
	if request == nil || request.GetReceipt() == nil {
		return nil, invalidToolRequest("client capability receipt is required")
	}
	receipt := request.GetReceipt()
	if strings.TrimSpace(actorID) == "" || strings.TrimSpace(deviceID) == "" {
		return nil, unauthorizedToolRequest("authenticated actor and device are required")
	}
	if receipt.GetRecoveryProof() != nil {
		return &model.SubmitClientCapabilityReceiptResponse{
			ErrorCode: model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_RECOVERY_REQUIRED,
		}, nil
	}
	if s.capabilityProof == nil {
		return nil, internalToolError("verify capability receipt", fmt.Errorf("proof service is not configured"))
	}
	verified, err := s.capabilityProof.Verify(
		ctx,
		actorID,
		deviceID,
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_SUBMIT_ACTIVE_RECEIPT,
		request,
		request.GetCommandProof(),
	)
	if err != nil {
		var proofErr *ClientCapabilityCommandProofError
		if errors.As(err, &proofErr) {
			return &model.SubmitClientCapabilityReceiptResponse{CommandErrorCode: proofErr.Code}, nil
		}
		return nil, err
	}
	receiptHash := protoPayloadHash(receipt)

	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	response := &model.SubmitClientCapabilityReceiptResponse{}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, _, err := bindCapabilityCommandTx(
			tx,
			actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_SUBMIT_ACTIVE_RECEIPT,
			verified,
			s.now(),
		); err != nil {
			return err
		}
		replayed, found, err := loadReceiptReplayTx(tx, receipt, receiptHash)
		if err != nil {
			return err
		}
		if found {
			response = replayed
			return nil
		}

		var outbox persistence.ToolDispatchOutbox
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("request_id = ?", receipt.GetRequestId()).
			First(&outbox).Error; err != nil {
			return notFoundToolError("client capability request", err)
		}
		var call persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("tool_call_id = ?", receipt.GetToolCallId()).
			First(&call).Error; err != nil {
			return notFoundToolError("tool call", err)
		}
		var lease persistence.ClientCapabilityLease
		leaseErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
			"session_id = ? AND actor_id = ? AND device_id = ? AND lease_id = ?",
			call.CapabilitySessionID,
			actorID,
			deviceID,
			call.ExecutorLeaseID,
		).First(&lease).Error
		now := s.now()
		if leaseErr != nil {
			if !errors.Is(leaseErr, gorm.ErrRecordNotFound) {
				return internalToolError("lock capability lease for receipt", leaseErr)
			}
			code := model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_AUTHORITY_MISMATCH
			if err := storeReceiptAttemptTx(tx, receipt, receiptHash, false, code.String(), now); err != nil {
				return err
			}
			response.ErrorCode = code
			return nil
		}
		if lease.LeaseRevision != call.CapabilityLeaseRevision ||
			lease.RevokedAt != nil ||
			!lease.ExpiresAt.After(now) {
			code := model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_AUTHORITY_MISMATCH
			if lease.LeaseRevision == call.CapabilityLeaseRevision &&
				lease.RevokedAt == nil &&
				!lease.ExpiresAt.After(now) {
				code = model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_EXPIRED
			}
			if err := storeReceiptAttemptTx(tx, receipt, receiptHash, false, code.String(), now); err != nil {
				return err
			}
			response.ErrorCode = code
			return nil
		}
		if code := validateReceiptTuple(actorID, deviceID, now, &call, &outbox, receipt); code != model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_UNSPECIFIED {
			if err := storeReceiptAttemptTx(tx, receipt, receiptHash, false, code.String(), now); err != nil {
				return err
			}
			response.ErrorCode = code
			return nil
		}

		switch receipt.GetStatus() {
		case model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED:
			if receipt.GetExecutionStarted() {
				return invalidToolRequest("PREPARED receipt cannot claim execution before admission")
			}
			if call.Status != persistence.ToolCallStatusDispatchCommitted {
				code := model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_INVALID_TRANSITION
				if err := storeReceiptAttemptTx(tx, receipt, receiptHash, false, code.String(), now); err != nil {
					return err
				}
				response.ErrorCode = code
				return nil
			}
			if err := storeReceiptAttemptTx(tx, receipt, receiptHash, true, "", now); err != nil {
				return err
			}
			result := tx.Model(&persistence.ToolCall{}).
				Where("id = ? AND status = ?", call.ID, persistence.ToolCallStatusDispatchCommitted).
				Updates(map[string]interface{}{
					"status":              persistence.ToolCallStatusPrepared,
					"side_effect_receipt": receipt.GetSideEffectReceiptId(),
					"started_at":          now,
					"updated_at":          now,
				})
			if result.Error != nil {
				return internalToolError("commit prepared receipt", result.Error)
			}
			if result.RowsAffected != 1 {
				return invalidToolState("tool call prepared transition lost")
			}
			if err := tx.Model(&persistence.ToolDispatchOutbox{}).
				Where("request_id = ?", outbox.RequestID).
				Update("acknowledged_at", now).Error; err != nil {
				return internalToolError("acknowledge capability request", err)
			}
			response.Accepted = true
			return nil

		case model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED,
			model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED,
			model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_RECONCILED_UNKNOWN:
			if call.Status != persistence.ToolCallStatusPrepared {
				code := model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_INVALID_TRANSITION
				if err := storeReceiptAttemptTx(tx, receipt, receiptHash, false, code.String(), now); err != nil {
					return err
				}
				response.ErrorCode = code
				return nil
			}
			if strings.TrimSpace(receipt.GetResultId()) == "" {
				return invalidToolRequest("terminal receipt result_id is required")
			}
			if err := storeReceiptAttemptTx(tx, receipt, receiptHash, true, "", now); err != nil {
				return err
			}
			return s.commitTerminalReceiptTx(tx, &call, receipt, now, response)
		default:
			code := model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_INVALID_TRANSITION
			if err := storeReceiptAttemptTx(tx, receipt, receiptHash, false, code.String(), now); err != nil {
				return err
			}
			response.ErrorCode = code
			return nil
		}
	})
	if err == nil && !response.GetAccepted() &&
		receipt.GetStatus() !=
			model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED {
		for _, cell := range []string{"ERR-O02", "ERR-O04", "ERR-O08"} {
			if !s.matchesAcceptanceTuple(actorID, cell, "single") {
				continue
			}
			if settleErr := s.settleAcceptanceRejectedReceipt(
				ctx,
				actorID,
				receipt.GetToolCallId(),
				response.GetErrorCode().String(),
			); settleErr != nil {
				return nil, settleErr
			}
			break
		}
	}
	return response, err
}

func (s *ToolDispatchService) ClaimReadyContinuation(
	ctx context.Context,
	leaseDuration time.Duration,
) (*persistence.ToolContinuation, error) {
	return s.claimReadyContinuation(ctx, leaseDuration, "")
}

// ClaimReadyContinuationForTurn claims only the oldest ready continuation
// scoped to one delegated child TurnID. The inline delegation child pump uses
// it so it never depends on (or starves) the global FIFO continuation worker,
// which may itself be blocked inside the parent's delegate_task call.
func (s *ToolDispatchService) ClaimReadyContinuationForTurn(
	ctx context.Context,
	leaseDuration time.Duration,
	turnID string,
) (*persistence.ToolContinuation, error) {
	turnID = strings.TrimSpace(turnID)
	if turnID == "" {
		return nil, invalidToolRequest("continuation turn scope is required")
	}
	return s.claimReadyContinuation(ctx, leaseDuration, turnID)
}

func (s *ToolDispatchService) claimReadyContinuation(
	ctx context.Context,
	leaseDuration time.Duration,
	turnScope string,
) (*persistence.ToolContinuation, error) {
	if leaseDuration <= 0 {
		return nil, invalidToolRequest("continuation lease duration must be positive")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var claimed persistence.ToolContinuation
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := s.now()
		query := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
			Where("NOT EXISTS (SELECT 1 FROM agent_tool_batches AS owned_batch WHERE owned_batch.id = agent_tool_continuations.tool_batch_id AND owned_batch.result_consumer IN ?)", []string{persistence.ToolResultConsumerNative, persistence.ToolResultConsumerHook}).
			Where(
				"status = ? OR (status = ? AND provider_request_emitted = ? AND lease_expires_at < ?)",
				persistence.ToolContinuationStatusReady,
				persistence.ToolContinuationStatusClaimed,
				false,
				now,
			)
		if turnScope != "" {
			query = query.Where("agent_tool_continuations.turn_id = ?", turnScope)
		}
		if err := query.Order("created_at ASC").First(&claimed).Error; err != nil {
			return err
		}
		claimed.Status = persistence.ToolContinuationStatusClaimed
		claimed.LeaseID = generateID("continuation_lease")
		claimed.FencingToken++
		expiresAt := now.Add(leaseDuration)
		claimed.LeaseExpiresAt = &expiresAt
		claimed.UpdatedAt = now
		return tx.Save(&claimed).Error
	})
	return &claimed, err
}

func (s *ToolDispatchService) ReleaseContinuationClaim(
	ctx context.Context,
	continuationID string,
	leaseID string,
	fencingToken uint64,
) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	now := s.now()
	result := db.WithContext(ctx).
		Model(&persistence.ToolContinuation{}).
		Where(
			"id = ? AND status = ? AND lease_id = ? AND fencing_token = ? AND provider_request_emitted = ?",
			strings.TrimSpace(continuationID),
			persistence.ToolContinuationStatusClaimed,
			strings.TrimSpace(leaseID),
			fencingToken,
			false,
		).
		Updates(map[string]interface{}{
			"status":           persistence.ToolContinuationStatusReady,
			"lease_id":         "",
			"lease_expires_at": nil,
			"updated_at":       now,
		})
	if result.Error != nil {
		return internalToolError("release tool continuation claim", result.Error)
	}
	if result.RowsAffected != 1 {
		return invalidToolState("tool continuation claim is no longer releasable")
	}
	return nil
}

// A settled batch is historical tool truth, not a queue item. Any existing
// continuation, including completed or reconciliation_required, excludes it.
func missingToolBatchContinuation(db *gorm.DB) *gorm.DB {
	return db.Where("status = ?", persistence.ToolBatchStatusReadyForContinuation).
		Where(`NOT EXISTS (
			SELECT 1 FROM agent_tool_continuations
			WHERE turn_id = agent_tool_batches.turn_id
			  AND attempt_id = agent_tool_batches.attempt_id
			  AND tool_batch_id = agent_tool_batches.id
		)`)
}

// ReconcileReadyContinuations repairs pre-existing gaps and the acceptance-only
// result-before-continuation interruption. Normal results enqueue in their own
// transaction. Idle recovery performs one read and never locks historical rows.
func (s *ToolDispatchService) ReconcileReadyContinuations(
	ctx context.Context,
) (int64, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return 0, err
	}
	var affected int64
	var deferred []persistence.ToolBatch
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var batches []persistence.ToolBatch
		if err := missingToolBatchContinuation(tx).
			Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
			Order("updated_at ASC, id ASC").
			Limit(maxContinuationRecovery).
			Find(&batches).Error; err != nil {
			return internalToolError("load missing tool batch continuations", err)
		}
		for i := range batches {
			if s.matchesAcceptanceBarrier(batches[i].ActorID, capabilityBarrierResultBeforeContinue) {
				deferred = append(deferred, batches[i])
				continue
			}
			_, inserted, err := ensureToolBatchContinuationTx(tx, &batches[i], s.now())
			if err != nil {
				return err
			}
			if inserted {
				affected++
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	// A controlled boundary may wait for cancellation or another external
	// operation. Release all row locks before waiting, then revalidate the batch.
	for i := range deferred {
		interrupted, err := s.acceptanceScenarios.ReachToolBatchContinuationBarrier(ctx, &deferred[i])
		if err != nil {
			return affected, err
		}
		if interrupted {
			return affected, errCapabilityAcceptanceWorkerInterrupted
		}
		inserted := false
		err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var batch persistence.ToolBatch
			err := missingToolBatchContinuation(tx).
				Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
				Where("id = ?", deferred[i].ID).
				First(&batch).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			if err != nil {
				return internalToolError("revalidate controlled tool batch continuation", err)
			}
			_, inserted, err = ensureToolBatchContinuationTx(tx, &batch, s.now())
			return err
		})
		if err != nil {
			return affected, err
		}
		if inserted {
			affected++
		}
	}
	return affected, nil
}

// The caller holds the batch row lock. The durable unique tuple is the final
// insertion fence; a duplicate never changes a continuation's lifecycle.
func ensureToolBatchContinuationTx(
	tx *gorm.DB,
	batch *persistence.ToolBatch,
	now time.Time,
) (string, bool, error) {
	if batch.Status != persistence.ToolBatchStatusReadyForContinuation {
		return "", false, nil
	}
	continuation := &persistence.ToolContinuation{
		ID: generateID("tool_continuation"), TurnID: batch.TurnID,
		AttemptID: batch.AttemptID, ToolBatchID: batch.ID,
		Status: persistence.ToolContinuationStatusReady, CreatedAt: now, UpdatedAt: now,
	}
	result := tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "turn_id"}, {Name: "attempt_id"}, {Name: "tool_batch_id"}},
		DoNothing: true,
	}).Create(continuation)
	if result.Error != nil {
		return "", false, internalToolError("persist tool batch continuation", result.Error)
	}
	if result.RowsAffected == 1 {
		return continuation.ID, true, nil
	}
	var existing persistence.ToolContinuation
	if err := tx.Select("id").
		Where("turn_id = ? AND attempt_id = ? AND tool_batch_id = ?", batch.TurnID, batch.AttemptID, batch.ID).
		First(&existing).Error; err != nil {
		return "", false, internalToolError("load existing tool batch continuation", err)
	}
	return existing.ID, false, nil
}

func (s *ToolDispatchService) AwaitAndClaimBatchContinuation(
	ctx context.Context,
	toolBatchID string,
	leaseDuration time.Duration,
) (*persistence.ToolContinuation, []persistence.ToolResult, error) {
	if strings.TrimSpace(toolBatchID) == "" || leaseDuration <= 0 {
		return nil, nil, invalidToolRequest("tool batch and continuation lease duration are required")
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()

	for {
		continuation, results, ready, err := s.claimBatchContinuation(ctx, toolBatchID, leaseDuration)
		if err != nil {
			return nil, nil, err
		}
		if ready {
			return continuation, results, nil
		}
		select {
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-ticker.C:
		}
	}
}

func (s *ToolDispatchService) claimBatchContinuation(
	ctx context.Context,
	toolBatchID string,
	leaseDuration time.Duration,
) (*persistence.ToolContinuation, []persistence.ToolResult, bool, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, nil, false, err
	}
	var claimed persistence.ToolContinuation
	var results []persistence.ToolResult
	ready := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var batch persistence.ToolBatch
		if err := tx.Where("id = ?", toolBatchID).First(&batch).Error; err != nil {
			return notFoundToolError("tool batch", err)
		}
		if batch.ResultConsumer == persistence.ToolResultConsumerNative || batch.ResultConsumer == persistence.ToolResultConsumerHook {
			return invalidToolState("tool result belongs to its original CLI or Hook caller")
		}
		if batch.Status == persistence.ToolBatchStatusBlocked {
			return invalidToolState("tool batch is blocked")
		}
		if batch.Status != persistence.ToolBatchStatusReadyForContinuation {
			return nil
		}

		var claimErr error
		claimed, results, ready, claimErr = claimBatchContinuationTx(tx, &batch, leaseDuration, s.now())
		return claimErr
	})
	return &claimed, results, ready, err
}

func claimBatchContinuationTx(
	tx *gorm.DB, batch *persistence.ToolBatch, leaseDuration time.Duration, now time.Time,
) (persistence.ToolContinuation, []persistence.ToolResult, bool, error) {
	var claimed persistence.ToolContinuation
	var results []persistence.ToolResult
	if batch.Status != persistence.ToolBatchStatusReadyForContinuation {
		return claimed, nil, false, nil
	}
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("tool_batch_id = ? AND status = ?", batch.ID, persistence.ToolContinuationStatusReady).
		First(&claimed).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return claimed, nil, false, nil
		}
		return claimed, nil, false, internalToolError("load tool batch continuation", err)
	}
	claimed.Status = persistence.ToolContinuationStatusClaimed
	claimed.LeaseID = generateID("continuation_lease")
	claimed.FencingToken++
	expiresAt := now.Add(leaseDuration)
	claimed.LeaseExpiresAt = &expiresAt
	claimed.UpdatedAt = now
	if err := tx.Save(&claimed).Error; err != nil {
		return claimed, nil, false, internalToolError("claim tool batch continuation", err)
	}
	if err := tx.Where("tool_batch_id = ?", batch.ID).Order("created_at ASC").Find(&results).Error; err != nil {
		return claimed, nil, false, internalToolError("load tool batch results", err)
	}
	return claimed, results, true, nil
}

func (s *ToolDispatchService) MarkContinuationEmitted(
	ctx context.Context,
	continuationID string,
	leaseID string,
	fencingToken uint64,
	providerIdempotent bool,
) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	result := db.WithContext(ctx).Model(&persistence.ToolContinuation{}).
		Where(
			"id = ? AND status = ? AND lease_id = ? AND fencing_token = ?",
			continuationID,
			persistence.ToolContinuationStatusClaimed,
			leaseID,
			fencingToken,
		).
		Updates(map[string]interface{}{
			"provider_request_emitted": true,
			"provider_idempotent":      providerIdempotent,
			"updated_at":               s.now(),
		})
	if result.Error != nil {
		return internalToolError("mark continuation emitted", result.Error)
	}
	if result.RowsAffected != 1 {
		return invalidToolState("continuation lease is stale")
	}
	return nil
}

func (s *ToolDispatchService) CompleteContinuation(
	ctx context.Context,
	continuationID string,
	leaseID string,
	fencingToken uint64,
	providerResponse []byte,
) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	now := s.now()
	result := db.WithContext(ctx).Model(&persistence.ToolContinuation{}).
		Where(
			"id = ? AND status = ? AND lease_id = ? AND fencing_token = ?",
			continuationID,
			persistence.ToolContinuationStatusClaimed,
			leaseID,
			fencingToken,
		).
		Updates(map[string]interface{}{
			"status":            persistence.ToolContinuationStatusCompleted,
			"provider_response": providerResponse,
			"completed_at":      now,
			"updated_at":        now,
		})
	if result.Error != nil {
		return internalToolError("complete continuation", result.Error)
	}
	if result.RowsAffected != 1 {
		return invalidToolState("continuation lease is stale")
	}
	return nil
}

func (s *ToolDispatchService) ReconcileExpiredContinuations(ctx context.Context) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	now := s.now()
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&persistence.ToolContinuation{}).
			Where(
				"status = ? AND lease_expires_at < ? AND provider_request_emitted = ?",
				persistence.ToolContinuationStatusClaimed,
				now,
				false,
			).
			Updates(map[string]interface{}{
				"status":           persistence.ToolContinuationStatusReady,
				"lease_id":         "",
				"lease_expires_at": nil,
				"updated_at":       now,
			}).Error; err != nil {
			return internalToolError("requeue pre-emission continuations", err)
		}
		if err := tx.Model(&persistence.ToolContinuation{}).
			Where(
				"status = ? AND lease_expires_at < ? AND provider_request_emitted = ? AND provider_idempotent = ?",
				persistence.ToolContinuationStatusClaimed,
				now,
				true,
				true,
			).
			Updates(map[string]interface{}{
				"status":           persistence.ToolContinuationStatusReady,
				"lease_id":         "",
				"lease_expires_at": nil,
				"updated_at":       now,
			}).Error; err != nil {
			return internalToolError("requeue provider-idempotent continuations", err)
		}
		return tx.Model(&persistence.ToolContinuation{}).
			Where(
				"status = ? AND lease_expires_at < ? AND provider_request_emitted = ? AND provider_idempotent = ?",
				persistence.ToolContinuationStatusClaimed,
				now,
				true,
				false,
			).
			Updates(map[string]interface{}{
				"status":     persistence.ToolContinuationStatusReconciliationRequired,
				"updated_at": now,
			}).Error
	})
}

func (s *ToolDispatchService) ExpireStaleApprovals(ctx context.Context, timeout time.Duration) (int64, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return 0, err
	}
	now := s.now()
	cutoff := now.Add(-timeout)
	var affected int64
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var calls []persistence.ToolCall
		if err := tx.Where("status = ? AND updated_at < ?", persistence.ToolCallStatusWaitingApproval, cutoff).
			Find(&calls).Error; err != nil {
			return err
		}
		for _, call := range calls {
			result := tx.Model(&persistence.ToolCall{}).
				Where("id = ? AND status = ?", call.ID, persistence.ToolCallStatusWaitingApproval).
				Updates(map[string]interface{}{
					"status":     persistence.ToolCallStatusExpired,
					"error_code": string(errcode.AgentToolApprovalExpired),
					"ended_at":   now,
					"updated_at": now,
				})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 1 {
				affected++
				if err := blockToolBatchTx(tx, call.ToolBatchID, now); err != nil {
					return err
				}
			}
		}
		return nil
	})
	return affected, err
}

func (s *ToolDispatchService) SettleExpiredToolCalls(ctx context.Context) (int64, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return 0, err
	}
	now := s.now()
	var affected int64
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var calls []persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where(
				"(execution_deadline <= ? AND status IN ?) OR "+
					"(reconciliation_deadline <= ? AND status IN ? AND result_persisted = ?)",
				now,
				[]string{
					persistence.ToolCallStatusWaitingApproval,
					persistence.ToolCallStatusDispatchCommitted,
				},
				now,
				[]string{
					persistence.ToolCallStatusPrepared,
					persistence.ToolCallStatusCancelled,
				},
				false,
			).
			Find(&calls).Error; err != nil {
			return internalToolError("load expired tool calls", err)
		}
		for i := range calls {
			status := persistence.ToolCallStatusExpired
			errorCode := string(errcode.AgentToolApprovalExpired)
			if calls[i].Status == persistence.ToolCallStatusPrepared ||
				calls[i].Status == persistence.ToolCallStatusCancelled {
				status = persistence.ToolCallStatusUnknownSideEffect
				if strings.TrimSpace(calls[i].ErrorCode) != "" {
					errorCode = calls[i].ErrorCode
				} else {
					errorCode = "tool_deadline_expired"
				}
			} else if calls[i].Status == persistence.ToolCallStatusDispatchCommitted {
				errorCode = "tool_deadline_expired"
			}
			result := tx.Model(&persistence.ToolCall{}).
				Where("id = ? AND status = ?", calls[i].ID, calls[i].Status).
				Updates(map[string]interface{}{
					"status":     status,
					"error_code": errorCode,
					"ended_at":   now,
					"updated_at": now,
				})
			if result.Error != nil {
				return internalToolError("settle expired tool call", result.Error)
			}
			if result.RowsAffected == 0 {
				continue
			}
			affected++
			if err := blockToolBatchTx(tx, calls[i].ToolBatchID, now); err != nil {
				return err
			}
		}
		return nil
	})
	return affected, err
}

func (s *ToolDispatchService) GetPendingByTurn(ctx context.Context, turnID string) ([]persistence.ToolCall, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var calls []persistence.ToolCall
	err = db.WithContext(ctx).
		Where("turn_id = ? AND status IN ?", turnID, []string{
			persistence.ToolCallStatusProposed,
			persistence.ToolCallStatusWaitingApproval,
			persistence.ToolCallStatusApproved,
			persistence.ToolCallStatusDispatchCommitted,
			persistence.ToolCallStatusPrepared,
		}).
		Find(&calls).Error
	return calls, err
}

type StationToolExecutionCompletion struct {
	ResultID       string
	ContinuationID string
	Replayed       bool
}

type stationToolExecutionReceipt struct {
	status        string
	callStatus    string
	resultID      string
	payloadHash   string
	boundedResult []byte
	errorCode     string
}

// ClaimReadyStationTool durably establishes the single execution attempt
func (s *ToolDispatchService) rejectAcceptanceStationReceiptIfNeeded(
	ctx context.Context,
	claim *persistence.ToolCall,
) (bool, error) {
	if claim == nil {
		return false, nil
	}
	rejectionCode := ""
	for _, candidate := range []struct {
		cell string
		code model.ClientCapabilityReceiptErrorCode
	}{
		{
			cell: "ERR-O02",
			code: model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_EXPIRED,
		},
		{
			cell: "ERR-O04",
			code: model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_EXPIRED,
		},
		{
			cell: "ERR-O06",
			code: model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_RECOVERY_CREDENTIAL_EXPIRED,
		},
		{
			cell: "ERR-O08",
			code: model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_STALE_FENCE,
		},
	} {
		if s.matchesAcceptanceTuple(claim.ActorID, candidate.cell, "single") {
			rejectionCode = candidate.code.String()
			break
		}
	}
	if rejectionCode == "" {
		return false, nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	now := s.now()
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_id = ?", claim.ID, claim.ActorID).
			First(&current).Error; err != nil {
			return notFoundToolError("Station ToolCall recovery", err)
		}
		if current.Status != persistence.ToolCallStatusPrepared ||
			current.StationReceiptStatus == "" ||
			current.StationReceiptPayloadHash == "" {
			return invalidToolState(
				"Station receipt rejection requires a durable PREPARED receipt",
			)
		}
		if s.matchesAcceptanceTuple(claim.ActorID, "ERR-O06", "single") {
			var credential persistence.ReceiptRecoveryCredential
			if err := tx.Where(
				"id = ? AND tool_call_id = ?",
				current.ReceiptRecoveryCredentialID,
				current.ToolCallID,
			).First(&credential).Error; err != nil {
				return notFoundToolError(
					"Station receipt recovery credential",
					err,
				)
			}
			if credential.ExpiresAt.After(now) {
				return invalidToolState(
					"Station receipt recovery credential is still active",
				)
			}
		}
		receipt := stationToolReceiptFromRecord(&current)
		if receipt == nil {
			return invalidToolState("Station terminal receipt is unavailable")
		}
		attempt := &persistence.ToolReceiptAttempt{
			ID:                  generateID("station_receipt_attempt"),
			RequestID:           generateID("station_recovery"),
			Sequence:            current.DispatchSequence + 1,
			ToolCallID:          current.ToolCallID,
			FencingToken:        claim.FencingToken,
			Status:              current.StationReceiptStatus,
			PayloadHash:         current.PayloadHash,
			ReceiptHash:         current.StationReceiptPayloadHash,
			ResultID:            receipt.resultID,
			SideEffectReceiptID: current.SideEffectReceipt,
			BoundedResult:       append([]byte(nil), current.StationReceiptResult...),
			ErrorCode:           current.StationReceiptErrorCode,
			Accepted:            false,
			RejectionCode:       rejectionCode,
			OccurredAt:          now,
			CreatedAt:           now,
		}
		if err := tx.Create(attempt).Error; err != nil {
			return internalToolError(
				"persist rejected Station receipt recovery",
				err,
			)
		}
		expiredAt := now.Add(-time.Microsecond)
		if err := tx.Model(&persistence.ToolCall{}).
			Where("id = ? AND status = ?", current.ID, persistence.ToolCallStatusPrepared).
			Updates(map[string]interface{}{
				"reconciliation_deadline": expiredAt,
				"updated_at":              now,
			}).Error; err != nil {
			return internalToolError(
				"expire rejected Station receipt reconciliation",
				err,
			)
		}
		return nil
	})
	if err != nil {
		return false, err
	}
	if _, err := s.SettleExpiredToolCalls(ctx); err != nil {
		return false, err
	}
	if err := db.WithContext(ctx).
		Model(&persistence.ToolCall{}).
		Where("id = ? AND status = ?", claim.ID, persistence.ToolCallStatusUnknownSideEffect).
		Update("error_code", rejectionCode).Error; err != nil {
		return false, internalToolError(
			"record rejected Station receipt outcome",
			err,
		)
	}
	return true, nil
}

// ClaimReadyStationTool claims the oldest approved/prepared Station-owned tool
// call whose batch is still open, before TurnService invokes its handler.
func (s *ToolDispatchService) ClaimReadyStationTool(
	ctx context.Context,
) (*persistence.ToolCall, error) {
	return s.claimReadyStationTool(ctx, "")
}

// ClaimReadyStationToolForTurn claims one ready Station-owned tool call scoped
// to a delegated child TurnID. The inline child pump uses it to drain the
// child's own tool batch without touching the global FIFO queue.
func (s *ToolDispatchService) ClaimReadyStationToolForTurn(
	ctx context.Context,
	turnID string,
) (*persistence.ToolCall, error) {
	turnID = strings.TrimSpace(turnID)
	if turnID == "" {
		return nil, invalidToolRequest("station tool turn scope is required")
	}
	return s.claimReadyStationTool(ctx, turnID)
}

func (s *ToolDispatchService) claimReadyStationTool(
	ctx context.Context,
	turnScope string,
) (*persistence.ToolCall, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var claimed persistence.ToolCall
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var candidate persistence.ToolCall
		candidateQuery := tx.Table("agent_tool_calls AS tool_call").
			Select("tool_call.*").
			Joins("JOIN agent_tool_batches AS batch ON batch.id = tool_call.tool_batch_id").
			Where(
				"tool_call.execution_owner = ? AND tool_call.status IN ? "+
					"AND tool_call.execution_deadline > ? AND batch.status = ?",
				persistence.ToolOwnerStation,
				[]string{
					persistence.ToolCallStatusApproved,
					persistence.ToolCallStatusPrepared,
				},
				now,
				persistence.ToolBatchStatusOpen,
			)
		if turnScope != "" {
			candidateQuery = candidateQuery.Where("tool_call.turn_id = ?", turnScope)
		}
		if err := candidateQuery.
			Order("tool_call.created_at ASC, tool_call.tool_call_id ASC").
			First(&candidate).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		var sessionInput *model.AgentHookToolInput
		if candidate.TurnID == "" && len(candidate.HookInput) != 0 {
			var err error
			sessionInput, err = decodeAgentHookToolInput(candidate.HookInput)
			if err != nil || sessionInput == nil {
				return hookConflict("session execution claim lost its original input")
			}
			// All session callers lock Conversation -> Hook -> ToolCall.
			// Candidate discovery itself must not reverse that order.
			if _, err := lockAgentSessionHookTx(tx, sessionInput.HookRunId); err != nil {
				return err
			}
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND execution_owner = ? AND status IN ? AND execution_deadline > ?",
				candidate.ID, persistence.ToolOwnerStation,
				[]string{persistence.ToolCallStatusApproved, persistence.ToolCallStatusPrepared}, now).
			First(&candidate).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		if candidate.Status == persistence.ToolCallStatusPrepared {
			claimed = candidate
			return nil
		}
		interrupted, err := s.reachAcceptanceBarrier(
			ctx,
			candidate.ActorID,
			capabilityBarrierDecisionBeforeClaim,
		)
		if err != nil {
			return err
		}
		if interrupted {
			return errCapabilityAcceptanceWorkerInterrupted
		}

		claimID := generateID("execution_claim")
		executorLeaseID := generateID("station_executor")
		receiptID := generateID("station_receipt")
		nextFence := candidate.FencingToken + 1
		nextSequence := candidate.DispatchSequence + 1
		payloadHash := stationToolExecutionPayloadHash(&candidate, nextFence)
		result := tx.Model(&persistence.ToolCall{}).
			Where(
				"id = ? AND execution_owner = ? AND status = ? AND fencing_token = ?",
				candidate.ID,
				persistence.ToolOwnerStation,
				persistence.ToolCallStatusApproved,
				candidate.FencingToken,
			).
			Updates(map[string]interface{}{
				"status":                  persistence.ToolCallStatusPrepared,
				"execution_claim_id":      claimID,
				"executor_lease_id":       executorLeaseID,
				"fencing_token":           nextFence,
				"dispatch_sequence":       nextSequence,
				"dispatch_committed_at":   now,
				"payload_hash":            payloadHash,
				"side_effect_receipt":     receiptID,
				"execution_attempt_count": gorm.Expr("execution_attempt_count + ?", 1),
				"started_at":              now,
				"updated_at":              now,
			})
		if result.Error != nil {
			return internalToolError("claim Station tool execution", result.Error)
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		if err := tx.First(&claimed, "id = ?", candidate.ID).Error; err != nil {
			return internalToolError("reload Station tool execution claim", err)
		}
		if sessionInput != nil {
			result := tx.Model(&persistence.AgentHookRun{}).
				Where("id = ? AND status = ? AND dispatch_started_at IS NULL", sessionInput.HookRunId, "started").
				Update("dispatch_started_at", now)
			if result.Error != nil || result.RowsAffected != 1 {
				return hookConflict("session action dispatch was already claimed")
			}
		}
		return nil
	})
	if strings.TrimSpace(claimed.ToolCallID) == "" {
		return nil, err
	}
	return &claimed, err
}

func (s *ToolDispatchService) BeginStationToolEffect(
	ctx context.Context,
	claim *persistence.ToolCall,
) error {
	if claim == nil || strings.TrimSpace(claim.ToolCallID) == "" ||
		strings.TrimSpace(claim.ExecutionClaimID) == "" ||
		claim.FencingToken == 0 {
		return invalidToolRequest("begin Station tool effect requires a claim and fence")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	now := s.now()
	result := db.WithContext(ctx).
		Model(&persistence.ToolCall{}).
		Where(
			"actor_id = ? AND tool_call_id = ? AND execution_owner = ? "+
				"AND status = ? AND execution_claim_id = ? AND fencing_token = ? "+
				"AND station_effect_started_at IS NULL",
			claim.ActorID,
			claim.ToolCallID,
			persistence.ToolOwnerStation,
			persistence.ToolCallStatusPrepared,
			claim.ExecutionClaimID,
			claim.FencingToken,
		).
		Updates(map[string]interface{}{
			"station_effect_started_at": now,
			"updated_at":                now,
		})
	if result.Error != nil {
		return internalToolError("begin Station tool effect", result.Error)
	}
	if result.RowsAffected == 1 {
		claim.StationEffectStartedAt = &now
		return nil
	}
	var current persistence.ToolCall
	if err := db.WithContext(ctx).
		Where("actor_id = ? AND tool_call_id = ?", claim.ActorID, claim.ToolCallID).
		First(&current).Error; err != nil {
		return notFoundToolError("Station tool call", err)
	}
	if current.ExecutionOwner != persistence.ToolOwnerStation ||
		current.Status != persistence.ToolCallStatusPrepared ||
		current.ExecutionClaimID != claim.ExecutionClaimID ||
		current.FencingToken != claim.FencingToken ||
		current.StationEffectStartedAt == nil {
		return invalidToolState("Station tool execution claim is stale")
	}
	claim.StationEffectStartedAt = current.StationEffectStartedAt
	return nil
}

func (s *ToolDispatchService) RecordStationToolExecutionReceipt(
	ctx context.Context,
	claim *persistence.ToolCall,
	output string,
	executionErr error,
) (*stationToolExecutionReceipt, error) {
	if claim == nil ||
		strings.TrimSpace(claim.ToolCallID) == "" ||
		strings.TrimSpace(claim.ExecutionClaimID) == "" ||
		claim.FencingToken == 0 {
		return nil, invalidToolRequest("record Station tool receipt requires a claim and fence")
	}
	receipt := stationToolReceipt(claim, output, executionErr)
	return s.recordStationToolExecutionReceipt(ctx, claim, receipt)
}

func (s *ToolDispatchService) RecordStationToolUnknownReceipt(
	ctx context.Context,
	claim *persistence.ToolCall,
) (*stationToolExecutionReceipt, error) {
	if claim == nil ||
		strings.TrimSpace(claim.ToolCallID) == "" ||
		strings.TrimSpace(claim.ExecutionClaimID) == "" ||
		claim.FencingToken == 0 {
		return nil, invalidToolRequest("record Station tool receipt requires a claim and fence")
	}
	errorCode := "station_tool_side_effect_unknown"
	payloadHash := hashString(fmt.Sprintf(
		"%s\x00%s\x00%s",
		claim.ToolCallID,
		persistence.ToolReceiptStatusReconciledUnknown,
		errorCode,
	))
	return s.recordStationToolExecutionReceipt(
		ctx,
		claim,
		&stationToolExecutionReceipt{
			status:      persistence.ToolReceiptStatusReconciledUnknown,
			callStatus:  persistence.ToolCallStatusUnknownSideEffect,
			payloadHash: payloadHash,
			errorCode:   errorCode,
		},
	)
}

func (s *ToolDispatchService) recordStationToolExecutionReceipt(
	ctx context.Context,
	claim *persistence.ToolCall,
	receipt *stationToolExecutionReceipt,
) (*stationToolExecutionReceipt, error) {
	if receipt == nil {
		return nil, invalidToolRequest("Station tool receipt is required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return recordStationToolExecutionReceiptTx(tx, claim, receipt, now)
	})
	if err != nil {
		return nil, err
	}
	claim.StationReceiptStatus = receipt.status
	claim.StationReceiptPayloadHash = receipt.payloadHash
	claim.StationReceiptResult = append([]byte(nil), receipt.boundedResult...)
	claim.StationReceiptErrorCode = receipt.errorCode
	claim.StationReceiptCommittedAt = &now
	return receipt, nil
}

// The original receipt writer also participates in resource-owner transactions.
// It records the effect only; result settlement and continuation stay here.
func recordStationToolExecutionReceiptTx(
	tx *gorm.DB, claim *persistence.ToolCall, receipt *stationToolExecutionReceipt, now time.Time,
) error {
	var current persistence.ToolCall
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("actor_id = ? AND tool_call_id = ?", claim.ActorID, claim.ToolCallID).
		First(&current).Error; err != nil {
		return notFoundToolError("Station tool call", err)
	}
	if current.ExecutionOwner != persistence.ToolOwnerStation ||
		current.Status != persistence.ToolCallStatusPrepared ||
		current.ExecutionClaimID != claim.ExecutionClaimID ||
		current.FencingToken != claim.FencingToken ||
		current.PayloadHash != claim.PayloadHash {
		return invalidToolState("Station tool execution claim is stale")
	}
	if current.StationReceiptStatus != "" {
		if current.StationReceiptStatus != receipt.status ||
			current.StationReceiptPayloadHash != receipt.payloadHash ||
			current.StationReceiptErrorCode != receipt.errorCode ||
			!bytes.Equal(current.StationReceiptResult, receipt.boundedResult) {
			return idempotencyToolError("Station tool receipt payload mismatch")
		}
		return nil
	}
	if current.StationEffectStartedAt == nil {
		current.StationEffectStartedAt = &now
	}
	current.StationReceiptStatus = receipt.status
	current.StationReceiptPayloadHash = receipt.payloadHash
	current.StationReceiptResult = append([]byte(nil), receipt.boundedResult...)
	current.StationReceiptErrorCode = receipt.errorCode
	current.StationReceiptCommittedAt = &now
	current.UpdatedAt = now
	return tx.Save(&current).Error
}

// CompleteStationToolExecution commits the authoritative result and batch
// continuation under the claim/fence established before the side effect.
func (s *ToolDispatchService) CompleteStationToolExecution(
	ctx context.Context,
	claim *persistence.ToolCall,
	output string,
	executionErr error,
) (*StationToolExecutionCompletion, error) {
	if claim == nil ||
		strings.TrimSpace(claim.ToolCallID) == "" ||
		strings.TrimSpace(claim.ExecutionClaimID) == "" ||
		claim.FencingToken == 0 {
		return nil, invalidToolRequest("complete Station tool execution requires a claim and fence")
	}
	receipt := stationToolReceiptFromRecord(claim)
	if receipt == nil {
		var err error
		receipt, err = s.RecordStationToolExecutionReceipt(
			ctx,
			claim,
			output,
			executionErr,
		)
		if err != nil {
			return nil, err
		}
	}

	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	completion := &StationToolExecutionCompletion{}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current persistence.ToolCall
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("actor_id = ? AND tool_call_id = ?", claim.ActorID, claim.ToolCallID).
			First(&current).Error; err != nil {
			return notFoundToolError("Station tool call", err)
		}
		var existing persistence.ToolResult
		if err := tx.Where("tool_call_id = ?", current.ToolCallID).First(&existing).Error; err == nil {
			if existing.ID != receipt.resultID ||
				existing.PayloadHash != receipt.payloadHash {
				return idempotencyToolError("Station tool result payload mismatch")
			}
			if err := tx.Model(&persistence.ToolCall{}).
				Where("id = ?", current.ID).
				UpdateColumn(
					"duplicate_delivery_count",
					gorm.Expr("duplicate_delivery_count + ?", 1),
				).Error; err != nil {
				return internalToolError("record duplicate Station tool result", err)
			}
			completion.ResultID = existing.ID
			completion.ContinuationID = continuationIDForBatch(tx, current.ToolBatchID)
			completion.Replayed = true
			return nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return internalToolError("load existing Station tool result", err)
		}
		if current.ExecutionOwner != persistence.ToolOwnerStation ||
			current.Status != persistence.ToolCallStatusPrepared ||
			current.ExecutionClaimID != claim.ExecutionClaimID ||
			current.FencingToken != claim.FencingToken ||
			current.PayloadHash != claim.PayloadHash ||
			current.StationReceiptStatus != receipt.status ||
			current.StationReceiptPayloadHash != receipt.payloadHash ||
			current.StationReceiptCommittedAt == nil {
			return invalidToolState("Station tool execution claim is stale")
		}
		if receipt.status == persistence.ToolReceiptStatusReconciledUnknown {
			if err := commitUnknownToolSideEffectTx(
				tx,
				&current,
				receipt.errorCode,
				s.now(),
			); err != nil {
				return err
			}
			return nil
		}
		committed, err := s.commitNewToolResultTx(
			tx,
			&current,
			toolTerminalResult{
				ID:            receipt.resultID,
				Status:        receipt.status,
				CallStatus:    receipt.callStatus,
				PayloadHash:   receipt.payloadHash,
				BoundedResult: append([]byte(nil), receipt.boundedResult...),
				ErrorCode:     receipt.errorCode,
			},
			s.now(),
		)
		if err != nil {
			return err
		}
		completion.ResultID = committed.ResultID
		completion.ContinuationID = committed.ContinuationID
		return nil
	})
	return completion, err
}

func stationToolReceipt(
	claim *persistence.ToolCall,
	output string,
	executionErr error,
) *stationToolExecutionReceipt {
	status := persistence.ToolReceiptStatusApplied
	callStatus := persistence.ToolCallStatusSucceeded
	errorCode := ""
	resultContent := output
	if executionErr != nil {
		status = persistence.ToolReceiptStatusFailed
		callStatus = persistence.ToolCallStatusFailed
		errorCode = "station_tool_execution_failed"
		resultContent = fmt.Sprintf("[tool_error] %s: %v", claim.ToolName, executionErr)
	}
	payloadHash := hashString(fmt.Sprintf(
		"%s\x00%s\x00%s\x00%s",
		claim.ToolCallID,
		status,
		errorCode,
		resultContent,
	))
	return &stationToolExecutionReceipt{
		status:        status,
		callStatus:    callStatus,
		resultID:      "tool_result_" + payloadHash[:24],
		payloadHash:   payloadHash,
		boundedResult: []byte(resultContent),
		errorCode:     errorCode,
	}
}

func stationToolReceiptFromRecord(
	call *persistence.ToolCall,
) *stationToolExecutionReceipt {
	if call == nil || strings.TrimSpace(call.StationReceiptStatus) == "" ||
		len(call.StationReceiptPayloadHash) < 24 {
		return nil
	}
	callStatus := persistence.ToolCallStatusSucceeded
	switch call.StationReceiptStatus {
	case persistence.ToolReceiptStatusFailed:
		callStatus = persistence.ToolCallStatusFailed
	case persistence.ToolReceiptStatusReconciledUnknown:
		callStatus = persistence.ToolCallStatusUnknownSideEffect
	}
	return &stationToolExecutionReceipt{
		status:     call.StationReceiptStatus,
		callStatus: callStatus,
		resultID: func() string {
			if call.StationReceiptStatus ==
				persistence.ToolReceiptStatusReconciledUnknown {
				return ""
			}
			return "tool_result_" + call.StationReceiptPayloadHash[:24]
		}(),
		payloadHash:   call.StationReceiptPayloadHash,
		boundedResult: append([]byte(nil), call.StationReceiptResult...),
		errorCode:     call.StationReceiptErrorCode,
	}
}

func (s *ToolDispatchService) proposeCallTx(
	tx *gorm.DB,
	proposal ToolBatchProposal,
	lease *model.ClientCapabilityLease,
	call AuthorizedToolProposal,
	authorization *toolCapabilityAuthorization,
	deadline time.Time,
	now time.Time,
) (ProposalDecision, error) {
	if authorization == nil {
		return ProposalDecision{}, invalidToolState(
			"tool capability authorization is required",
		)
	}
	risk := authorization.Risk
	policy := authorization.Policy
	// Future scheduled actions always require this invocation's human decision.
	// An AUTO binding cannot waive it; a DENY binding remains denied.
	if isScheduledJobWriteTool(call.ToolName) && policy != ToolPolicyDeny {
		if authorization.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
			return ProposalDecision{}, invalidToolRequest("scheduled job tools must be Station-owned")
		}
		policy = ToolPolicyManual
		deadline = now.Add(24 * time.Hour)
	}
	// A question always waits for a human, even when ordinary tools are automatic.
	if call.ToolName == clarificationToolName {
		if authorization.ExecutionOwner != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
			return ProposalDecision{}, invalidToolRequest("clarification must be Station-owned")
		}
		if err := validateClarificationAnswer(call.Arguments, "", false); err != nil {
			return ProposalDecision{}, err
		}
		if policy != ToolPolicyDeny {
			policy = ToolPolicyManual
		}
	}
	boundedArguments := authorization.BoundedArguments
	if boundedArguments == nil {
		boundedArguments = call.Arguments
	}
	status := persistence.ToolCallStatusApproved
	approved := true
	reason := "auto_approved_low_risk"
	kernelDenied := false
	if policy == ToolPolicyDeny {
		status = persistence.ToolCallStatusDenied
		approved = false
		reason = "denied_by_policy"
	} else {
		// The desktop-selected mode is authoritative when the authenticated
		// channel supplied a non-empty value; it is evaluated for both MANUAL
		// and AUTO bindings. Empty preserves legacy behavior exactly: MANUAL
		// only consults persisted grants and AUTO auto-approves.
		mode := intervention.NormalizeMode(
			firstNonEmptyString(call.PermissionMode, proposal.PermissionMode),
		)
		modeActive := mode != ""
		kernelEligible := call.ToolName != clarificationToolName &&
			!isScheduledJobWriteTool(call.ToolName)
		if kernelEligible && (policy == ToolPolicyManual || modeActive) {
			// Desktop local workspaces carry no canonical root on the batch;
			// load the device-declared opaque resource identity instead. The
			// proposal-supplied call.ResourceRefs are never trusted here.
			var resourceRef *model.ClientResourceRef
			if lease != nil &&
				authorization.ExecutionOwner ==
					model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY &&
				leasedCapabilityDeclaresWorkspaceGrant(lease, call.CapabilityID) {
				activeRef, refErr := activeResourceGrantTx(tx, lease, call.CapabilityID, now)
				if refErr != nil && !errors.Is(refErr, gorm.ErrRecordNotFound) {
					return ProposalDecision{}, refErr
				}
				resourceRef = activeRef
			}
			kernelMode := mode
			if !modeActive {
				kernelMode = intervention.ModeAsk
			}
			decision, mapped, admissionErr := interventionAdmissionTx(
				tx, proposal.ActorID, proposal.WorkspaceRoot, proposal.ConversationID,
				resourceRef, call, boundedArguments, now, kernelMode,
			)
			if admissionErr != nil {
				return ProposalDecision{}, admissionErr
			}
			if !modeActive {
				// Legacy parity: only a persisted grant admits the call.
				// Kernel DENY (blacklist/out-of-root) and root-read ALLOW are
				// deliberately ignored here so old clients keep the human
				// one-call approval path; durable grants themselves are still
				// never written for blacklisted calls.
				if mapped &&
					decision.Verdict == intervention.VerdictAllow &&
					decision.MatchedGrantID != "" {
					status = persistence.ToolCallStatusApproved
					approved = true
					reason = "grant_match"
				} else {
					status = persistence.ToolCallStatusWaitingApproval
					approved = false
					reason = "requires_manual_approval"
				}
			} else if mapped {
				switch decision.Verdict {
				case intervention.VerdictDeny:
					// Blacklist/out-of-root/PLAN and other kernel denials are
					// terminal: no mode or binding-level AUTO can relax them.
					status = persistence.ToolCallStatusDenied
					approved = false
					kernelDenied = true
					reason = decision.ReasonCode
				case intervention.VerdictAsk:
					status = persistence.ToolCallStatusWaitingApproval
					approved = false
					reason = decision.ReasonCode
				case intervention.VerdictAllow:
					if decision.MatchedGrantID != "" {
						// A persisted grant is the provenance of this allow;
						// the grant id is carried by the kernel decision and
						// the approval payload.
						status = persistence.ToolCallStatusApproved
						approved = true
						reason = "grant_match"
					} else {
						// Mode-derived allow: the reason carries the
						// permission_mode_* prefix and no grant id is forged.
						status = persistence.ToolCallStatusApproved
						approved = true
						reason = decision.ReasonCode
					}
				}
			} else if policy == ToolPolicyManual {
				// Unsupported/unmappable call under MANUAL keeps waiting.
				// AUTO with an active mode keeps its historical approval
				// because no file/shell fence exists to adjudicate.
				status = persistence.ToolCallStatusWaitingApproval
				approved = false
				reason = "requires_manual_approval"
			}
		} else if policy == ToolPolicyManual {
			// Clarification and scheduled-job tools always wait for a human.
			status = persistence.ToolCallStatusWaitingApproval
			approved = false
			reason = "requires_manual_approval"
		}
	}

	resourceRefs, err := proto.MarshalOptions{Deterministic: true}.Marshal(&model.ClientCapabilityRequest{
		ResourceRefs: call.ResourceRefs,
	})
	if err != nil {
		return ProposalDecision{}, internalToolError("encode client resource references", err)
	}
	approvalID := generateID("approval")
	reconciliationDeadline := deadline.Add(defaultReconciliationTTL)
	row := &persistence.ToolCall{
		ID:                generateID("tool_call"),
		ActorID:           proposal.ActorID,
		ConversationID:    proposal.ConversationID,
		TurnID:            proposal.TurnID,
		AttemptID:         proposal.AttemptID,
		ToolBatchID:       proposal.ToolBatchID,
		ToolName:          call.ToolName,
		ToolCallID:        call.ToolCallID,
		CapabilityID:      call.CapabilityID,
		SchemaVersion:     call.SchemaVersion,
		BoundedArguments:  append([]byte(nil), boundedArguments...),
		HookInput:         marshalAgentHookToolInput(call.hookInput),
		ResourceRefs:      resourceRefs,
		ArgumentsHash:     hashBytes(boundedArguments),
		RedactedArguments: redactArguments(string(boundedArguments)),
		RiskClass:         string(risk),
		ApprovalPolicy:    string(policy),
		ManifestID:        authorization.ManifestID,
		ManifestVersion:   authorization.ManifestVersion,
		BindingID:         authorization.BindingID,
		BindingRevision:   authorization.BindingRevision,
		ReadinessSnapID:   authorization.ReadinessSnapshotID,
		ApprovalID:        approvalID,
		Approved:          approved,
		ExecutionOwner:    toolExecutionOwnerStorageValue(authorization.ExecutionOwner),
		ReplayPolicy: int32(
			model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_NO_REPLAY_AFTER_PREPARED,
		),
		Status:                 status,
		ExecutionDeadline:      &deadline,
		ReconciliationDeadline: &reconciliationDeadline,
		CreatedAt:              now,
		UpdatedAt:              now,
	}
	var question clarificationQuestion
	if contract, exists := builtinContracts[call.ToolName]; exists &&
		contract.ReplayPolicy == "with_external_idempotency" &&
		(authorization.ExecutionOwner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION ||
			authorization.ExecutionOwner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY) {
		row.ReplayPolicy = int32(model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY)
		row.ExternalIdempotencyKey = stationResourceCommandKey(proposal.ActorID, call.ToolCallID)
	}
	if call.ToolName == clarificationToolName && json.Unmarshal(boundedArguments, &question) == nil &&
		question.Browser != nil && policy == ToolPolicyManual {
		// The human wait is durable and does not expire with the two-minute
		// execution budget. Approval restores a fresh execution deadline.
		row.ExecutionDeadline, row.ReconciliationDeadline = nil, nil
		deadline = time.Time{}
	}
	if s.acceptanceScenarios != nil {
		replayPolicy, externalKey, configured :=
			s.acceptanceScenarios.ToolReplayPolicy(proposal.ActorID)
		if configured {
			row.ReplayPolicy = int32(replayPolicy)
			row.ExternalIdempotencyKey = externalKey
		}
	}
	if policy == ToolPolicyDeny || kernelDenied {
		row.ErrorCode = string(errcode.AgentToolApprovalDenied)
	}
	hookDecision := agentHookCallAdmission(proposal, call.ToolCallID)
	row.ApprovalContext = agentHookApprovalContext(hookDecision)
	if proposal.ResultConsumer == persistence.ToolResultConsumerNative {
		row.ApprovalContext = call.approvalContext
	}
	if hookDecision != nil && hookDecision.denied() {
		row.Status, row.Approved = persistence.ToolCallStatusDenied, false
		row.ApprovalID, row.ErrorCode = "", agentHookToolDeniedCode
		row.DecisionRevision, row.DecisionID = 1, generateID("decision")
		row.DecisionPayloadHash = hookDecision.payloadHash
		row.EndedAt = &now
		reason = agentHookToolDeniedCode
	}
	if authorization.ExecutionOwner ==
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY &&
		row.ErrorCode != agentHookToolDeniedCode {
		if lease == nil {
			return ProposalDecision{}, invalidToolState(
				"client capability lease is required for client-owned tool",
			)
		}
		row.CapabilitySessionID = lease.GetCapabilitySessionId()
		row.TargetDeviceID = lease.GetDeviceId()
		row.ExecutorLeaseID = lease.GetLeaseId()
		row.CapabilityLeaseRevision = lease.GetLeaseRevision()
	}
	if row.Status != persistence.ToolCallStatusWaitingApproval &&
		row.ErrorCode != agentHookToolDeniedCode {
		row.DecisionRevision = 1
		row.DecisionID = generateID("decision")
		row.DecisionPayloadHash = policyDecisionPayloadHash(row)
	}
	if err := tx.Create(row).Error; err != nil {
		return ProposalDecision{}, internalToolError("persist tool call", err)
	}
	if row.ErrorCode == agentHookToolDeniedCode {
		content, err := json.Marshal(map[string]string{
			"status": "not_executed", "event": hookDecision.refusal().payload.Event,
			"reason": hookDecision.refusal().outcome.Reason,
		})
		if err != nil {
			return ProposalDecision{}, err
		}
		if _, err := s.commitNewToolResultTx(tx, row, toolTerminalResult{
			ID:     "hook_denial_" + hashString(row.ToolCallID)[:48],
			Status: persistence.ToolReceiptStatusDenied, CallStatus: persistence.ToolCallStatusDenied,
			BoundedResult: content, PayloadHash: hashBytes(content), ErrorCode: agentHookToolDeniedCode,
		}, now); err != nil {
			return ProposalDecision{}, err
		}
		return ProposalDecision{
			ToolCallID: row.ToolCallID, ToolName: row.ToolName, Arguments: string(boundedArguments),
			DecisionRevision: row.DecisionRevision, Status: row.Status,
			ExecutionOwner: row.ExecutionOwner, Reason: reason,
		}, nil
	}
	if err := prepareBrowserHandoffTx(tx, row); err != nil {
		return ProposalDecision{}, err
	}
	return ProposalDecision{
		ToolCallID:        call.ToolCallID,
		ToolName:          call.ToolName,
		Arguments:         string(boundedArguments),
		ApprovalID:        approvalID,
		DecisionRevision:  row.DecisionRevision,
		ExpiresAt:         deadline,
		Status:            row.Status,
		ExecutionOwner:    row.ExecutionOwner,
		Reason:            reason,
		FencingToken:      row.FencingToken,
		AdditionalContext: row.ApprovalContext,
	}, nil
}

type toolCapabilityAuthorization struct {
	ManifestID          string
	ManifestVersion     string
	BindingID           string
	BindingRevision     uint64
	ReadinessSnapshotID string
	ExecutionOwner      model.ToolExecutionOwner
	Risk                ToolRiskLevel
	Policy              ToolPolicy
	BoundedArguments    []byte
}

func resolveToolCapabilityAuthorizationTx(
	tx *gorm.DB,
	proposal ToolBatchProposal,
	call AuthorizedToolProposal,
	now time.Time,
) (*toolCapabilityAuthorization, error) {
	bindingID := strings.TrimSpace(call.BindingID)
	snapshotID := strings.TrimSpace(proposal.ReadinessSnapshotID)
	if bindingID == "" || snapshotID == "" {
		return nil, invalidToolRequest(
			"binding_id and readiness_snapshot_id are required for authorized tool dispatch",
		)
	}

	var binding persistence.AgentCapabilityBinding
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
		"binding_id = ?",
		bindingID,
	).First(&binding).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errcode.NewToolUnknown(call.ToolName, call.SchemaVersion)
		}
		return nil, internalToolError("load capability binding for tool dispatch", err)
	}
	if binding.Ptid != proposal.ActorID ||
		binding.AgentID != proposal.AgentID {
		return nil, invalidToolState(
			"capability binding is not owned by the admitted actor and Agent",
		)
	}
	if binding.TombstonedAt != nil || !binding.Enabled {
		return nil, errcode.NewToolUnknown(call.ToolName, call.SchemaVersion)
	}
	if binding.CapabilityID != call.CapabilityID ||
		binding.CapabilityVersion != call.SchemaVersion ||
		binding.Revision != call.BindingRevision {
		return nil, invalidToolState("capability binding identity or revision is stale")
	}

	var manifest persistence.CapabilityManifest
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where(
		"capability_id = ? AND version = ?",
		binding.CapabilityID,
		binding.CapabilityVersion,
	).First(&manifest).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errcode.NewToolUnknown(call.ToolName, call.SchemaVersion)
		}
		return nil, internalToolError("load capability manifest for tool dispatch", err)
	}
	if manifest.RetiredAt != nil {
		return nil, errcode.NewToolUnknown(call.ToolName, call.SchemaVersion)
	}
	if model.CapabilityAvailability(manifest.Availability) !=
		model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE {
		return nil, invalidToolState("capability manifest is unavailable")
	}
	if (manifest.OwnerPtid != "" && manifest.OwnerPtid != proposal.ActorID) ||
		!capabilityManifestMatchesToolCall(manifest, call) {
		return nil, invalidToolState("capability manifest authority is stale")
	}
	executionOwner := model.ToolExecutionOwner(manifest.ExecutionOwner)
	if executionOwner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_UNSPECIFIED ||
		executionOwner != call.ExecutionOwner {
		return nil, invalidToolState("capability execution owner is stale or invalid")
	}
	boundedArguments := append([]byte(nil), call.Arguments...)
	if model.CapabilitySourceKind(manifest.SourceKind) ==
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CONNECTOR {
		var pinErr error
		boundedArguments, _, pinErr = pinConnectorInvocationTx(
			tx,
			proposal.ActorID,
			call.ToolName,
			call.CapabilityID,
			call.SchemaVersion,
			call.Arguments,
			now,
		)
		if pinErr != nil {
			return nil, pinErr
		}
	}

	var snapshotRecord persistence.CapabilityReadinessSnapshot
	if err := tx.Where(
		"snapshot_id = ? AND ptid = ? AND agent_id = ?",
		snapshotID,
		proposal.ActorID,
		proposal.AgentID,
	).First(&snapshotRecord).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, invalidToolState("capability readiness snapshot is missing")
		}
		return nil, internalToolError("load readiness snapshot for tool dispatch", err)
	}
	if !snapshotRecord.ExpiresAt.After(now) {
		return nil, invalidToolState("capability readiness snapshot has expired")
	}
	sum := sha256.Sum256(snapshotRecord.Payload)
	if !strings.EqualFold(snapshotRecord.PayloadHash, hex.EncodeToString(sum[:])) {
		return nil, invalidToolState("capability readiness snapshot payload hash mismatch")
	}
	var snapshot model.CapabilityReadinessSnapshot
	if err := proto.Unmarshal(snapshotRecord.Payload, &snapshot); err != nil {
		return nil, internalToolError("decode readiness snapshot for tool dispatch", err)
	}
	if snapshot.GetSnapshotId() != snapshotID ||
		snapshot.GetPtid() != proposal.ActorID ||
		snapshot.GetAgentId() != proposal.AgentID {
		return nil, invalidToolState("capability readiness snapshot authority mismatch")
	}
	if snapshot.GetExpiresAt() == nil ||
		!snapshot.GetExpiresAt().AsTime().Equal(snapshotRecord.ExpiresAt) ||
		!snapshot.GetExpiresAt().AsTime().After(now) {
		return nil, invalidToolState("capability readiness snapshot expiry mismatch")
	}
	if selected := snapshot.GetSelectedClientSessionId(); selected != "" && selected != proposal.ClientCapabilitySessionID {
		current, err := resolveContinuationCapabilitySession(
			tx, proposal.ActorID, proposal.AgentID, proposal.TurnID,
			proposal.AttemptID, selected, now,
		)
		if err != nil {
			return nil, err
		}
		if current != proposal.ClientCapabilitySessionID {
			return nil, invalidToolState("capability readiness selected client session is stale")
		}
	}

	ready := false
	for _, capability := range snapshot.GetCapabilities() {
		if capability.GetCapabilityId() == binding.CapabilityID &&
			capability.GetCapabilityVersion() == binding.CapabilityVersion &&
			capability.GetBindingId() == binding.BindingID &&
			capability.GetBindingRevision() == binding.Revision {
			ready = capability.GetState() ==
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY
			break
		}
	}
	if !ready {
		return nil, invalidToolState("capability is not ready in the selected snapshot")
	}

	policy, err := toolPolicyFromCapabilityBinding(
		model.CapabilityApprovalPolicy(binding.ApprovalPolicy),
	)
	if err != nil {
		return nil, err
	}
	return &toolCapabilityAuthorization{
		ManifestID:          manifest.CapabilityID,
		ManifestVersion:     manifest.Version,
		BindingID:           binding.BindingID,
		BindingRevision:     binding.Revision,
		ReadinessSnapshotID: snapshotID,
		ExecutionOwner:      executionOwner,
		Risk:                normalizeToolCallRisk(manifest.RiskClass),
		Policy:              policy,
		BoundedArguments:    boundedArguments,
	}, nil
}

func capabilityManifestMatchesToolCall(
	manifest persistence.CapabilityManifest,
	call AuthorizedToolProposal,
) bool {
	if model.CapabilitySourceKind(manifest.SourceKind) !=
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL {
		for _, name := range capabilityManifestToolNames(
			model.CapabilitySourceKind(manifest.SourceKind),
			model.ToolExecutionOwner(manifest.ExecutionOwner),
			manifest.CapabilityID, manifest.SourceInstanceID, manifest.Version,
		) {
			if name == call.ToolName {
				return true
			}
		}
		return false
	}
	if call.ToolName != "skill_view" {
		return false
	}
	var input skillViewArgs
	if err := json.Unmarshal(call.Arguments, &input); err != nil {
		return false
	}
	return strings.TrimSpace(input.Name) != "" &&
		strings.TrimSpace(input.Name) == strings.TrimSpace(manifest.SourceInstanceID)
}

func toolExecutionOwnerStorageValue(owner model.ToolExecutionOwner) string {
	switch owner {
	case model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION:
		return persistence.ToolOwnerStation
	case model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY:
		return persistence.ToolOwnerClientCapability
	case model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_NATIVE_AGENT:
		return persistence.ToolOwnerNativeAgent
	default:
		return persistence.ToolOwnerUnspecified
	}
}

func toolPolicyFromCapabilityBinding(
	policy model.CapabilityApprovalPolicy,
) (ToolPolicy, error) {
	switch policy {
	case model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_ALLOW_LIST:
		return ToolPolicyAuto, nil
	case model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL:
		return ToolPolicyManual, nil
	case model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_DENY:
		return ToolPolicyDeny, nil
	default:
		return "", invalidToolState("capability binding approval policy is invalid")
	}
}

func (s *ToolDispatchService) dispatchCallTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	now time.Time,
) error {
	var leaseRow persistence.ClientCapabilityLease
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("session_id = ? AND actor_id = ? AND device_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
			persistence.ActiveLeaseParentAuthSessionCondition,
			call.CapabilitySessionID,
			call.ActorID,
			call.TargetDeviceID,
			now,
			now,
		).
		First(&leaseRow).Error; err != nil {
		return notFoundToolError("active capability lease", err)
	}
	var lease model.ClientCapabilityLease
	if err := proto.Unmarshal(leaseRow.LeasePayload, &lease); err != nil {
		return internalToolError("decode capability lease", err)
	}
	if _, err := loadProcessSourceTx(tx, &TurnConfig{
		TurnID: call.TurnID, ConversationID: call.ConversationID, ActorID: call.ActorID,
	}, now); err != nil {
		return err
	}
	if !leaseAllowsCapability(&lease, call.CapabilityID, call.SchemaVersion, len(call.BoundedArguments)+len(call.HookInput)) {
		return unauthorizedToolRequest("capability lease does not authorize request")
	}

	call.ExecutionClaimID = generateID("execution_claim")
	return s.issueCapabilityRequestTx(
		tx,
		call,
		&leaseRow,
		now,
		persistence.ToolCallStatusApproved,
		call.FencingToken,
		"",
	)
}

func clientExecutorAvailableTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	now time.Time,
) (bool, error) {
	var leaseRow persistence.ClientCapabilityLease
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where(
			"session_id = ? AND actor_id = ? AND device_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
				persistence.ActiveLeaseParentAuthSessionCondition,
			call.CapabilitySessionID,
			call.ActorID,
			call.TargetDeviceID,
			now,
			now,
		).
		First(&leaseRow).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, internalToolError("resolve active capability lease", err)
	}
	var lease model.ClientCapabilityLease
	if err := proto.Unmarshal(leaseRow.LeasePayload, &lease); err != nil {
		return false, internalToolError("decode capability lease", err)
	}
	if !leaseAllowsCapability(
		&lease,
		call.CapabilityID,
		call.SchemaVersion,
		len(call.BoundedArguments),
	) {
		return false, nil
	}
	if leasedCapabilityDeclaresWorkspaceGrant(&lease, call.CapabilityID) {
		var count int64
		if err := tx.Model(&persistence.ClientCapabilityResourceGrant{}).
			Where(
				"session_id = ? AND capability_id = ? AND expires_at > ?",
				lease.GetCapabilitySessionId(),
				call.CapabilityID,
				now,
			).
			Count(&count).Error; err != nil {
			return false, internalToolError("count active capability resource grant", err)
		}
		if count == 0 {
			return false, nil
		}
	}
	return true, nil
}

func pinnedToolBindingActiveTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
) (bool, uint64, error) {
	var binding persistence.AgentCapabilityBinding
	if err := tx.Where(
		"binding_id = ? AND ptid = ?",
		call.BindingID,
		call.ActorID,
	).First(&binding).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, 0, nil
		}
		return false, 0, internalToolError(
			"load pinned capability binding",
			err,
		)
	}
	return binding.TombstonedAt == nil &&
			binding.Enabled &&
			binding.Revision == call.BindingRevision,
		binding.Revision,
		nil
}

func (s *ToolDispatchService) issueCapabilityRequestTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	leaseRow *persistence.ClientCapabilityLease,
	now time.Time,
	expectedStatus string,
	expectedFence uint64,
	previousCredentialID string,
) error {
	if input, err := decodeAgentHookToolInput(call.HookInput); err != nil {
		return err
	} else if input != nil && s.hookToolCallerStopReason(input.HookRunId) != "" {
		return invalidToolState("original Hook caller cannot admit another device dispatch")
	}
	if strings.TrimSpace(call.ExecutionClaimID) == "" {
		return invalidToolState("tool execution claim is required")
	}
	var lease model.ClientCapabilityLease
	if err := proto.Unmarshal(leaseRow.LeasePayload, &lease); err != nil {
		return internalToolError("decode capability lease", err)
	}
	if !leaseAllowsCapability(&lease, call.CapabilityID, call.SchemaVersion, len(call.BoundedArguments)) {
		return unauthorizedToolRequest("capability lease does not authorize request")
	}
	if call.ExecutionDeadline == nil || call.ReconciliationDeadline == nil {
		return invalidToolState("tool execution deadlines are not configured")
	}

	if previousCredentialID != "" {
		invalidated := tx.Model(&persistence.ReceiptRecoveryCredential{}).
			Where(
				"id = ? AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > ?",
				previousCredentialID,
				now,
			).
			Update("invalidated_at", now)
		if invalidated.Error != nil {
			return internalToolError("invalidate previous receipt recovery credential", invalidated.Error)
		}
		if invalidated.RowsAffected != 1 {
			return invalidToolState("previous receipt recovery credential is unavailable")
		}
	}

	leaseRow.DispatchSequence++
	sequenceUpdate := tx.Model(&persistence.ClientCapabilityLease{}).
		Where(
			"session_id = ? AND lease_revision = ? AND dispatch_sequence = ? "+
				"AND revoked_at IS NULL AND expires_at > ? AND "+
				persistence.ActiveLeaseParentAuthSessionCondition,
			leaseRow.SessionID,
			leaseRow.LeaseRevision,
			leaseRow.DispatchSequence-1,
			now,
			now,
		).
		Updates(map[string]interface{}{
			"dispatch_sequence": leaseRow.DispatchSequence,
			"updated_at":        now,
		})
	if sequenceUpdate.Error != nil {
		return internalToolError("advance capability dispatch sequence", sequenceUpdate.Error)
	}
	if sequenceUpdate.RowsAffected != 1 {
		return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "capability dispatch sequence changed", nil)
	}
	call.CapabilitySessionID = leaseRow.SessionID
	call.TargetDeviceID = leaseRow.DeviceID
	call.ExecutorLeaseID = leaseRow.LeaseID
	call.CapabilityLeaseRevision = leaseRow.LeaseRevision
	call.FencingToken++
	call.DispatchSequence = leaseRow.DispatchSequence

	var envelopeResourceRefs []*model.ClientResourceRef
	if leasedCapabilityDeclaresWorkspaceGrant(&lease, call.CapabilityID) {
		grant, err := activeResourceGrantTx(tx, &lease, call.CapabilityID, now)
		if err != nil {
			return err
		}
		envelopeResourceRefs = []*model.ClientResourceRef{grant}
	}
	marshaledResourceRefs, err := proto.MarshalOptions{Deterministic: true}.Marshal(
		&model.ClientCapabilityRequest{ResourceRefs: envelopeResourceRefs},
	)
	if err != nil {
		return internalToolError("encode client resource references", err)
	}
	call.ResourceRefs = marshaledResourceRefs
	if err := suppressProcessStopTx(tx, call, now); err != nil {
		return err
	}
	envelope := &model.ClientCapabilityRequest{
		RequestId:               generateID("capability_request"),
		TurnId:                  call.TurnID,
		ToolCallId:              call.ToolCallID,
		CapabilitySessionId:     call.CapabilitySessionID,
		CapabilityId:            call.CapabilityID,
		SchemaVersion:           call.SchemaVersion,
		ResourceRefs:            envelopeResourceRefs,
		BoundedArguments:        append([]byte(nil), call.BoundedArguments...),
		ApprovalId:              call.ApprovalID,
		Sequence:                call.DispatchSequence,
		AttemptId:               call.AttemptID,
		TargetDeviceId:          call.TargetDeviceID,
		DecisionId:              call.DecisionID,
		DecisionRevision:        call.DecisionRevision,
		ExecutionClaimId:        call.ExecutionClaimID,
		ExecutorLeaseId:         call.ExecutorLeaseID,
		FencingToken:            call.FencingToken,
		DispatchSequence:        call.DispatchSequence,
		ExecutionDeadline:       timestamppb.New(call.ExecutionDeadline.UTC()),
		ToolBatchId:             call.ToolBatchID,
		ReplayPolicy:            model.ClientExecutionReplayPolicy(call.ReplayPolicy),
		ExternalIdempotencyKey:  call.ExternalIdempotencyKey,
		ReconciliationDeadline:  timestamppb.New(call.ReconciliationDeadline.UTC()),
		CapabilityLeaseRevision: call.CapabilityLeaseRevision,
		ConversationId:          call.ConversationID,
		ToolName:                call.ToolName,
	}
	envelope.HookInput, err = decodeAgentHookToolInput(call.HookInput)
	if err != nil {
		return err
	}
	if strings.HasPrefix(call.ToolName, "browser_") {
		var arguments struct {
			SessionID string `json:"session_id"`
		}
		if json.Unmarshal(call.BoundedArguments, &arguments) != nil {
			return invalidToolRequest("invalid browser dispatch arguments")
		}
		if arguments.SessionID != "" {
			var browser persistence.BrowserSession
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND device_id = ?",
					arguments.SessionID, call.ActorID, call.ConversationID, call.TargetDeviceID).
				First(&browser).Error; err != nil {
				return unauthorizedToolRequest("browser dispatch must use the original owned session")
			}
			envelope.BrowserLeaseVersion = browser.LeaseVersion
		}
	}
	envelope.PayloadHash = protoPayloadHash(envelope)
	nonce := make([]byte, clientCapabilityCommandNonceSize)
	if _, err := rand.Read(nonce); err != nil {
		return internalToolError("generate receipt recovery nonce", err)
	}
	credentialID := generateID("receipt_recovery")
	scope := &model.ReceiptRecoveryScopePayload{
		ActorPtid:               call.ActorID,
		DeviceId:                call.TargetDeviceID,
		RequestId:               envelope.GetRequestId(),
		ToolCallId:              call.ToolCallID,
		ExecutionClaimId:        call.ExecutionClaimID,
		CapabilityLeaseRevision: call.CapabilityLeaseRevision,
		FencingToken:            call.FencingToken,
		PayloadHash:             envelope.GetPayloadHash(),
		ReplayPolicy:            envelope.GetReplayPolicy(),
		ExecutionDeadline:       envelope.GetExecutionDeadline(),
		ReconciliationDeadline:  envelope.GetReconciliationDeadline(),
		CredentialId:            credentialID,
		DeviceSigningKeyId:      leaseRow.DeviceSigningKeyID,
		Nonce:                   nonce,
	}
	scopeBytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(scope)
	if err != nil {
		return internalToolError("encode receipt recovery scope", err)
	}
	scopeHash := hashBytes(scopeBytes)
	envelope.RecoveryCredential = &model.ReceiptRecoveryCredential{
		CredentialId:       credentialID,
		DeviceSigningKeyId: leaseRow.DeviceSigningKeyID,
		Nonce:              nonce,
		ScopeHash:          scopeHash,
		ExpiresAt:          envelope.GetReconciliationDeadline(),
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(envelope)
	if err != nil {
		return internalToolError("encode client capability request", err)
	}

	outbox := &persistence.ToolDispatchOutbox{
		RequestID:               envelope.GetRequestId(),
		ActorID:                 call.ActorID,
		CapabilitySessionID:     call.CapabilitySessionID,
		TargetDeviceID:          call.TargetDeviceID,
		DispatchSequence:        call.DispatchSequence,
		ToolCallID:              call.ToolCallID,
		FencingToken:            call.FencingToken,
		CapabilityLeaseRevision: call.CapabilityLeaseRevision,
		PayloadHash:             envelope.GetPayloadHash(),
		Envelope:                encoded,
		ExecutionDeadline:       call.ExecutionDeadline.UTC(),
		ReconciliationDeadline:  call.ReconciliationDeadline.UTC(),
		CreatedAt:               now,
	}
	if err := tx.Create(outbox).Error; err != nil {
		return internalToolError("persist targeted capability request", err)
	}
	recovery := &persistence.ReceiptRecoveryCredential{
		ID:                      credentialID,
		ActorID:                 call.ActorID,
		DeviceID:                call.TargetDeviceID,
		DeviceSigningKeyID:      leaseRow.DeviceSigningKeyID,
		RequestID:               envelope.GetRequestId(),
		ToolCallID:              call.ToolCallID,
		ExecutionClaimID:        call.ExecutionClaimID,
		CapabilityLeaseRevision: call.CapabilityLeaseRevision,
		FencingToken:            call.FencingToken,
		PayloadHash:             envelope.GetPayloadHash(),
		ReplayPolicy:            call.ReplayPolicy,
		ExecutionDeadline:       call.ExecutionDeadline.UTC(),
		ReconciliationDeadline:  call.ReconciliationDeadline.UTC(),
		ScopeHash:               scopeHash,
		NonceHash:               hashBytes(nonce),
		IssuedAt:                now,
		ExpiresAt:               call.ReconciliationDeadline.UTC(),
	}
	if err := tx.Create(recovery).Error; err != nil {
		return internalToolError("persist receipt recovery credential", err)
	}
	query := tx.Model(&persistence.ToolCall{}).
		Where(
			"id = ? AND status = ? AND fencing_token = ? AND result_persisted = ? "+
				"AND execution_deadline > ? AND reconciliation_deadline > ?",
			call.ID,
			expectedStatus,
			expectedFence,
			false,
			now,
			now,
		)
	if previousCredentialID != "" {
		query = query.Where("receipt_recovery_credential_id = ?", previousCredentialID)
	}
	result := query.
		Updates(map[string]interface{}{
			"status":                         persistence.ToolCallStatusDispatchCommitted,
			"capability_session_id":          call.CapabilitySessionID,
			"target_device_id":               call.TargetDeviceID,
			"execution_claim_id":             call.ExecutionClaimID,
			"executor_lease_id":              call.ExecutorLeaseID,
			"fencing_token":                  call.FencingToken,
			"dispatch_sequence":              call.DispatchSequence,
			"dispatch_committed_at":          now,
			"client_execution_joined_at":     nil,
			"payload_hash":                   envelope.GetPayloadHash(),
			"capability_lease_revision":      call.CapabilityLeaseRevision,
			"resource_refs":                  call.ResourceRefs,
			"receipt_recovery_credential_id": credentialID,
			"execution_attempt_count":        gorm.Expr("execution_attempt_count + ?", 1),
			"side_effect_receipt":            "",
			"started_at":                     nil,
			"updated_at":                     now,
		})
	if result.Error != nil {
		return internalToolError("commit tool dispatch", result.Error)
	}
	if result.RowsAffected != 1 {
		return invalidToolState("tool dispatch state changed")
	}
	call.Status = persistence.ToolCallStatusDispatchCommitted
	call.DispatchCommittedAt = &now
	call.ClientExecutionJoinedAt = nil
	call.PayloadHash = envelope.GetPayloadHash()
	call.ReceiptRecoveryCredentialID = credentialID
	call.ExecutionAttemptCount++
	call.SideEffectReceipt = ""
	call.StartedAt = nil
	return nil
}

func (s *ToolDispatchService) commitTerminalReceiptTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	receipt *model.ClientCapabilityReceipt,
	now time.Time,
	response *model.SubmitClientCapabilityReceiptResponse,
) error {
	resultHash := terminalResultHash(receipt)
	var existing persistence.ToolResult
	err := tx.Where("tool_call_id = ?", call.ToolCallID).First(&existing).Error
	if err == nil {
		if existing.ID != receipt.GetResultId() || existing.PayloadHash != resultHash {
			response.ErrorCode = model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_PAYLOAD_CONFLICT
			return nil
		}
		response.Accepted = true
		response.Replayed = true
		response.ResultId = existing.ID
		response.ContinuationId = continuationIDForBatch(tx, call.ToolBatchID)
		return nil
	}
	if err != gorm.ErrRecordNotFound {
		return internalToolError("load existing tool result", err)
	}

	status := persistence.ToolCallStatusFailed
	resultStatus := persistence.ToolReceiptStatusFailed
	switch receipt.GetStatus() {
	case model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED:
		status = persistence.ToolCallStatusSucceeded
		resultStatus = persistence.ToolReceiptStatusApplied
	case model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_RECONCILED_UNKNOWN:
		status = persistence.ToolCallStatusUnknownSideEffect
		resultStatus = persistence.ToolReceiptStatusReconciledUnknown
	}
	if resultStatus == persistence.ToolReceiptStatusReconciledUnknown {
		if err := persistTurnArtifactsTx(tx, call, receipt, now); err != nil {
			return err
		}
		if err := commitUnknownToolSideEffectTx(
			tx,
			call,
			receipt.GetErrorCode(),
			now,
		); err != nil {
			return err
		}
		response.Accepted = true
		return nil
	}
	commit, err := s.commitNewToolResultTx(
		tx,
		call,
		toolTerminalResult{
			ID:               receipt.GetResultId(),
			Status:           resultStatus,
			CallStatus:       status,
			PayloadHash:      resultHash,
			BoundedResult:    append([]byte(nil), receipt.GetBoundedResult()...),
			ErrorCode:        receipt.GetErrorCode(),
			ExecutionStarted: receipt.GetExecutionStarted(),
		},
		now,
	)
	if err != nil {
		return err
	}
	if resultStatus == persistence.ToolReceiptStatusApplied && call.ToolName == "local_process_start" {
		if s.terminalSessions == nil {
			return invalidToolState("terminal process owner is unavailable")
		}
		if err := s.terminalSessions.registerProcessStartTx(tx, call, receipt, now); err != nil {
			return err
		}
	}
	if resultStatus == persistence.ToolReceiptStatusApplied || resultStatus == persistence.ToolReceiptStatusFailed {
		if err := persistTurnArtifactsTx(tx, call, receipt, now); err != nil {
			return err
		}
	}
	response.Accepted = true
	response.ResultId = commit.ResultID
	response.ContinuationId = commit.ContinuationID
	return nil
}

func persistTurnArtifactsTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	receipt *model.ClientCapabilityReceipt,
	now time.Time,
) error {
	artifacts := receipt.GetArtifacts()
	if len(artifacts) == 0 {
		return nil
	}
	isScreenshot := call.CapabilityID == "browser.observe" && call.ToolName == "browser_screenshot"
	if isScreenshot && len(artifacts) != 1 {
		return invalidToolRequest("browser screenshot receipt requires one original image")
	}
	var batch persistence.ToolBatch
	if err := tx.Where("id = ?", call.ToolBatchID).First(&batch).Error; err != nil {
		return internalToolError("load artifact tool batch", err)
	}
	for _, artifact := range artifacts {
		if artifact == nil || artifact.GetLocator() == nil {
			return invalidToolRequest("turn artifact metadata is incomplete")
		}
		kind, expectedKind := "file", model.TurnArtifactKind_TURN_ARTIFACT_KIND_FILE
		if isScreenshot || (artifact.GetToolSource() != nil && isToolImageMIME(artifact.GetMimeType())) {
			kind, expectedKind = "image", model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE
		}
		name := strings.TrimSpace(artifact.GetName())
		sha := strings.ToLower(strings.TrimSpace(artifact.GetSha256()))
		localRef := strings.TrimSpace(artifact.GetLocator().GetClientLocalRef())
		if strings.TrimSpace(artifact.GetArtifactId()) == "" ||
			artifact.GetKind() != expectedKind ||
			name == "" ||
			strings.ContainsAny(name, `/\`) ||
			len(sha) != 64 ||
			localRef == "" ||
			artifact.GetTurnId() != call.TurnID ||
			artifact.GetToolCallId() != call.ToolCallID {
			return invalidToolRequest("turn artifact metadata is invalid")
		}
		if _, err := hex.DecodeString(sha); err != nil {
			return invalidToolRequest("turn artifact sha256 is invalid")
		}
		browserSourceJSON := ""
		toolSourceJSON := ""
		if isScreenshot {
			var err error
			browserSourceJSON, err = validateBrowserArtifactSourceTx(tx, call, &batch, receipt, artifact)
			if err != nil {
				return err
			}
		} else if artifact.GetBrowserSource() != nil {
			return invalidToolRequest("filesystem artifact cannot claim browser screenshot source")
		}
		if source := artifact.GetToolSource(); source != nil {
			encoded, err := validateToolArtifactSource(call, &batch, receipt.GetRequestId(), artifact)
			if err != nil {
				return err
			}
			toolSourceJSON = encoded
		} else if !isScreenshot && call.ToolName != "local_file_write" && call.ToolName != "local_file_edit" {
			return invalidToolRequest("tool resources require an original typed source")
		}
		changeType := strings.TrimSpace(artifact.GetChangeType())
		if changeType != "" && changeType != "created" && changeType != "modified" {
			return invalidToolRequest("turn artifact change_type is invalid")
		}
		beforeSHA := strings.ToLower(strings.TrimSpace(artifact.GetBeforeSha256()))
		if beforeSHA != "" {
			if len(beforeSHA) != 64 {
				return invalidToolRequest("turn artifact before_sha256 is invalid")
			}
			if _, err := hex.DecodeString(beforeSHA); err != nil {
				return invalidToolRequest("turn artifact before_sha256 is invalid")
			}
		}
		if changeType == "created" && beforeSHA != "" {
			return invalidToolRequest("created artifacts must not carry a before digest")
		}
		if changeType == "modified" && beforeSHA == "" {
			return invalidToolRequest("modified artifacts must carry the before digest")
		}
		if len(artifact.GetUnifiedDiff()) > 64*1024 {
			return invalidToolRequest("turn artifact unified diff exceeds bounds")
		}
		createdAt := now
		if artifact.GetCreatedAt() != nil && artifact.GetCreatedAt().IsValid() {
			createdAt = artifact.GetCreatedAt().AsTime().UTC()
		}
		row := &persistence.TurnArtifact{
			ID:                artifact.GetArtifactId(),
			ActorPTID:         call.ActorID,
			ConversationID:    batch.ConversationID,
			TurnID:            call.TurnID,
			AgentID:           batch.AgentID,
			ToolCallID:        call.ToolCallID,
			Kind:              kind,
			MIMEType:          artifact.GetMimeType(),
			BrowserSourceJSON: browserSourceJSON,
			ToolSourceJSON:    toolSourceJSON,
			Name:              name,
			Size:              artifact.GetSize(),
			SHA256:            sha,
			ClientLocalRef:    localRef,
			ClientDeviceID:    call.TargetDeviceID,
			ChangeType:        changeType,
			BeforeSHA256:      beforeSHA,
			BeforeSize:        artifact.GetBeforeSize(),
			UnifiedDiff:       artifact.GetUnifiedDiff(),
			DiffTruncated:     artifact.GetDiffTruncated(),
			CreatedAt:         createdAt,
			UpdatedAt:         now,
		}
		var existing persistence.TurnArtifact
		err := tx.Where("id = ?", row.ID).First(&existing).Error
		if err == nil {
			// A replay of an unknown receipt retains the same originals.
			// Time of replay cannot replace the original publication time.
			expected, actual := turnArtifactToProto(row), turnArtifactToProto(&existing)
			expected.CreatedAt, actual.CreatedAt = nil, nil
			if existing.ActorPTID != row.ActorPTID || !proto.Equal(expected, actual) {
				return invalidToolRequest("turn artifact replay changed its original source")
			}
			continue
		}
		if err != gorm.ErrRecordNotFound {
			return internalToolError("read original turn artifact", err)
		}
		if err := tx.Create(row).Error; err != nil {
			return internalToolError("persist turn artifact", err)
		}
	}
	return nil
}

func validateBrowserArtifactSourceTx(
	tx *gorm.DB, call *persistence.ToolCall, batch *persistence.ToolBatch,
	receipt *model.ClientCapabilityReceipt, artifact *model.TurnArtifact,
) (string, error) {
	encoded, err := validateBrowserArtifactCapture(call, batch, receipt, artifact)
	if err != nil {
		return "", err
	}
	source := artifact.GetBrowserSource()
	var session persistence.BrowserSession
	if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
		Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND device_id = ?",
			source.GetBrowserSessionId(), call.ActorID, batch.ConversationID, call.TargetDeviceID).
		First(&session).Error; err != nil {
		return "", invalidToolRequest("browser screenshot session is unavailable in this task")
	}
	if session.Status != "active" || session.Lease != "agent" {
		return "", invalidToolRequest("browser screenshot session is not held by the agent")
	}
	matches := false
	for _, tab := range browserTabsProto(session.TabsJSON) {
		if tab.GetTabId() == source.GetTabId() && tab.GetGeneration() == source.GetGeneration() {
			matches = true
			break
		}
	}
	if !matches {
		return "", invalidToolRequest("browser screenshot tab generation is stale")
	}
	return encoded, nil
}

// Immutable capture validation is shared by receipt admission and the
// qualified B/C -> Q reader. Only receipt admission grants live page refs.
func validateBrowserArtifactCapture(
	call *persistence.ToolCall, batch *persistence.ToolBatch,
	receipt *model.ClientCapabilityReceipt, artifact *model.TurnArtifact,
) (string, error) {
	source, locator := artifact.GetBrowserSource(), artifact.GetLocator()
	if call.CapabilityID != "browser.observe" || call.ToolName != "browser_screenshot" ||
		batch.ActorID != call.ActorID || batch.TurnID != call.TurnID ||
		batch.AttemptID != call.AttemptID || batch.ConversationID != call.ConversationID ||
		receipt.GetStatus() != model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED ||
		receipt.GetCapabilitySessionId() != call.CapabilitySessionID ||
		receipt.GetTargetDeviceId() != call.TargetDeviceID ||
		source == nil || locator == nil ||
		source.GetConversationId() != batch.ConversationID || source.GetTurnId() != call.TurnID ||
		source.GetAttemptId() != call.AttemptID || source.GetToolCallId() != call.ToolCallID ||
		source.GetDeviceId() != call.TargetDeviceID ||
		source.GetCapabilitySessionId() != call.CapabilitySessionID ||
		strings.TrimSpace(source.GetBrowserSessionId()) == "" || strings.TrimSpace(source.GetTabId()) == "" ||
		source.GetGeneration() == 0 || artifact.GetConversationId() != batch.ConversationID ||
		artifact.GetKind() != model.TurnArtifactKind_TURN_ARTIFACT_KIND_IMAGE ||
		artifact.GetMimeType() != "image/png" || artifact.GetSize() == 0 || artifact.GetSize() > 20*1024*1024 ||
		locator.GetClientDeviceId() != call.TargetDeviceID || locator.GetClientLocalRef() != artifact.GetArtifactId() ||
		locator.GetStationObjectRef() != "" || artifact.GetChangeType() != "" ||
		artifact.GetBeforeSha256() != "" || artifact.GetBeforeSize() != 0 ||
		artifact.GetUnifiedDiff() != "" || artifact.GetDiffTruncated() {
		return "", invalidToolRequest("browser screenshot source does not match the signed call")
	}
	body, err := protojson.Marshal(source)
	if err != nil {
		return "", invalidToolRequest("browser screenshot source is invalid")
	}
	return string(body), nil
}

type toolTerminalResult struct {
	ID               string
	Status           string
	CallStatus       string
	PayloadHash      string
	BoundedResult    []byte
	ErrorCode        string
	ExecutionStarted bool
}

type toolResultCommit struct {
	ResultID       string
	ContinuationID string
}

func commitUnknownToolSideEffectTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	errorCode string,
	now time.Time,
) error {
	result := tx.Model(&persistence.ToolCall{}).
		Where(
			"id = ? AND status = ? AND result_persisted = ?",
			call.ID,
			persistence.ToolCallStatusPrepared,
			false,
		).
		Updates(map[string]interface{}{
			"status":     persistence.ToolCallStatusUnknownSideEffect,
			"error_code": strings.TrimSpace(errorCode),
			"ended_at":   now,
			"updated_at": now,
		})
	if result.Error != nil {
		return internalToolError("commit unknown tool side effect", result.Error)
	}
	if result.RowsAffected != 1 {
		return invalidToolState("unknown tool side-effect target changed")
	}
	return blockToolBatchTx(tx, call.ToolBatchID, now)
}

func (s *ToolDispatchService) commitNewToolResultTx(
	tx *gorm.DB,
	call *persistence.ToolCall,
	terminal toolTerminalResult,
	now time.Time,
) (*toolResultCommit, error) {
	var batch persistence.ToolBatch
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ?", call.ToolBatchID).
		First(&batch).Error; err != nil {
		return nil, internalToolError("load tool batch", err)
	}

	resultContent := string(terminal.BoundedResult)
	if terminal.Status != persistence.ToolReceiptStatusApplied &&
		strings.TrimSpace(resultContent) == "" {
		resultContent = terminal.ErrorCode
	}
	messageID := ""
	if batch.ResultConsumer != persistence.ToolResultConsumerHook {
		toolMessage := fmt.Sprintf("[%s] %s", call.ToolName, resultContent)
		messageSequence, err := nextMessageSeqTx(tx, batch.ConversationID)
		if err != nil {
			return nil, internalToolError("allocate tool result message sequence", err)
		}
		messageID = generateID("msg")
		turnID, modelName := call.TurnID, batch.Model
		metadataJSON, err := json.Marshal(map[string]string{"tool_call_id": call.ToolCallID})
		if err != nil {
			return nil, internalToolError("encode tool result message metadata", err)
		}
		message := &persistence.AgentMessage{
			ID: messageID, ConversationID: batch.ConversationID,
			TurnID: &turnID, ModelName: &modelName, Role: string(domain.MessageRoleTool),
			Status: "completed", Content: &toolMessage, MetadataJSON: metadataJSON,
			Seq: messageSequence, CreatedAt: now, UpdatedAt: now,
		}
		if err := tx.Create(message).Error; err != nil {
			return nil, internalToolError("persist tool result message", err)
		}
	}
	result := &persistence.ToolResult{
		ID:            terminal.ID,
		ToolCallID:    call.ToolCallID,
		MessageID:     messageID,
		ToolBatchID:   call.ToolBatchID,
		TurnID:        call.TurnID,
		AttemptID:     call.AttemptID,
		Status:        terminal.Status,
		PayloadHash:   terminal.PayloadHash,
		BoundedResult: append([]byte(nil), terminal.BoundedResult...),
		ErrorCode:     terminal.ErrorCode,
		ExecutionStarted: terminal.ExecutionStarted ||
			(call.ExecutionOwner == persistence.ToolOwnerStation && call.StationEffectStartedAt != nil),
		CreatedAt: now,
	}
	if err := tx.Create(result).Error; err != nil {
		return nil, internalToolError("persist tool result", err)
	}
	continuationEligible := call.Status == persistence.ToolCallStatusPrepared &&
		batch.Status == persistence.ToolBatchStatusOpen
	hookRefusal := call.Status == persistence.ToolCallStatusDenied &&
		call.ErrorCode == agentHookToolDeniedCode && call.ExecutionAttemptCount == 0 &&
		call.ApprovalID == "" && terminal.Status == persistence.ToolReceiptStatusDenied &&
		terminal.ErrorCode == agentHookToolDeniedCode
	continuationEligible = continuationEligible ||
		(hookRefusal && batch.Status == persistence.ToolBatchStatusOpen)
	updates := map[string]interface{}{
		"result_id":        result.ID,
		"result_ref":       truncateResult(string(terminal.BoundedResult)),
		"result_persisted": true,
		"updated_at":       now,
	}
	nativeResult := call.ExecutionOwner == persistence.ToolOwnerNativeAgent &&
		call.Status == persistence.ToolCallStatusApproved &&
		batch.ResultConsumer == persistence.ToolResultConsumerNative
	if call.Status == persistence.ToolCallStatusPrepared || nativeResult {
		updates["status"] = terminal.CallStatus
		updates["error_code"] = terminal.ErrorCode
		updates["ended_at"] = now
	} else if call.Status == persistence.ToolCallStatusUnknownSideEffect &&
		batch.Status == persistence.ToolBatchStatusBlocked {
		var turn persistence.AgentTurn
		if err := tx.Select("status").
			Where("id = ?", call.TurnID).
			First(&turn).Error; err != nil {
			return nil, internalToolError(
				"load terminal tool result Turn lifecycle",
				err,
			)
		}
		if turn.Status == string(domain.TurnStatusCancelled) {
			updates["status"] = persistence.ToolCallStatusCancelled
		}
	}
	updateResult := tx.Model(&persistence.ToolCall{}).
		Where("id = ? AND result_persisted = ?", call.ID, false).
		Updates(updates)
	if updateResult.Error != nil {
		return nil, internalToolError("commit terminal tool state", updateResult.Error)
	}
	if updateResult.RowsAffected != 1 {
		return nil, invalidToolState("terminal tool result target changed")
	}
	if nativeResult {
		// The original native loop consumed this observation. It has no
		// Station/model continuation or second executable dispatch.
		batch.TerminalCallCount++
		if terminal.Status == persistence.ToolReceiptStatusApplied {
			batch.AppliedCallCount++
		}
		batch.Status = persistence.ToolBatchStatusBlocked
		batch.SettledAt, batch.UpdatedAt = &now, now
		if err := tx.Save(&batch).Error; err != nil {
			return nil, internalToolError("settle native observation batch", err)
		}
		return &toolResultCommit{ResultID: result.ID}, nil
	}
	if !continuationEligible {
		return &toolResultCommit{ResultID: result.ID}, nil
	}

	batch.TerminalCallCount++
	if terminal.Status == persistence.ToolReceiptStatusApplied {
		batch.AppliedCallCount++
	}
	batch.UpdatedAt = now
	commit := &toolResultCommit{ResultID: result.ID}
	executedFailure := terminal.Status == persistence.ToolReceiptStatusFailed &&
		result.ExecutionStarted && terminal.CallStatus == persistence.ToolCallStatusFailed
	if terminal.Status != persistence.ToolReceiptStatusApplied && !hookRefusal && !executedFailure {
		batch.Status = persistence.ToolBatchStatusBlocked
		batch.SettledAt = &now
	} else if batch.TerminalCallCount == batch.ExpectedCallCount {
		ready, err := agentHookToolBatchReadyTx(tx, &batch)
		if err != nil {
			return nil, err
		}
		if ready {
			batch.Status = persistence.ToolBatchStatusReadyForContinuation
			batch.SettledAt = &now
		}
	}
	if err := tx.Save(&batch).Error; err != nil {
		return nil, internalToolError("settle tool batch", err)
	}
	// Only the explicit crash-scenario hook defers enqueueing so its original
	// recovery Journey can interrupt between durable result and continuation.
	if !s.matchesAcceptanceBarrier(batch.ActorID, capabilityBarrierResultBeforeContinue) {
		continuationID, _, err := ensureToolBatchContinuationTx(tx, &batch, now)
		if err != nil {
			return nil, err
		}
		commit.ContinuationID = continuationID
	}
	return commit, nil
}

func validateToolBatchProposal(proposal ToolBatchProposal) error {
	if proposal.ResultConsumer != "" && proposal.ResultConsumer != persistence.ToolResultConsumerNative &&
		proposal.ResultConsumer != persistence.ToolResultConsumerHook {
		return invalidToolRequest("unknown tool result consumer")
	}
	if proposal.ResultConsumer != "" && len(proposal.Calls) != 1 {
		return invalidToolRequest("a CLI or Hook tool request must have exactly one original call")
	}
	if (proposal.ResultConsumer == persistence.ToolResultConsumerHook) != (proposal.HookRunID != "") {
		return invalidToolRequest("Hook tool dispatch requires its original action claim")
	}
	sessionHook := proposal.ResultConsumer == persistence.ToolResultConsumerHook &&
		proposal.HookRunID != "" && proposal.TurnID == "" && proposal.AttemptID == ""
	if strings.TrimSpace(proposal.ActorID) == "" ||
		(!sessionHook && (strings.TrimSpace(proposal.TurnID) == "" ||
			strings.TrimSpace(proposal.AttemptID) == "")) ||
		strings.TrimSpace(proposal.ToolBatchID) == "" ||
		strings.TrimSpace(proposal.AgentID) == "" ||
		(strings.TrimSpace(proposal.ReadinessSnapshotID) == "" &&
			!(proposal.ResultConsumer == persistence.ToolResultConsumerNative && len(proposal.Calls) == 1 &&
				proposal.Calls[0].ExecutionOwner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_NATIVE_AGENT)) ||
		len(proposal.Calls) == 0 {
		return invalidToolRequest(
			"actor, turn, attempt, batch, agent, readiness snapshot, and calls are required",
		)
	}
	for _, call := range proposal.Calls {
		if (call.hookInput != nil) != (proposal.ResultConsumer == persistence.ToolResultConsumerHook) {
			return invalidToolRequest("private Hook input requires its original action consumer")
		}
		if len(call.approvalContext) > maxAgentHookOutputBytes ||
			(call.approvalContext != "" && proposal.ResultConsumer != persistence.ToolResultConsumerNative) {
			return invalidToolRequest("approval context requires its original native permission request")
		}
		if strings.TrimSpace(call.ToolCallID) == "" ||
			strings.TrimSpace(call.ToolName) == "" ||
			strings.TrimSpace(call.CapabilityID) == "" ||
			strings.TrimSpace(call.SchemaVersion) == "" ||
			strings.TrimSpace(call.BindingID) == "" ||
			call.BindingRevision == 0 ||
			call.ExecutionOwner ==
				model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_UNSPECIFIED {
			return invalidToolRequest(
				"tool call identity, capability, binding lineage, execution owner, and schema are required",
			)
		}
	}
	return nil
}

func validateDecisionRequest(actorID string, request *model.SubmitToolApprovalDecisionRequest) error {
	if request == nil ||
		strings.TrimSpace(actorID) == "" ||
		strings.TrimSpace(request.GetApprovalId()) == "" ||
		strings.TrimSpace(request.GetToolCallId()) == "" ||
		strings.TrimSpace(request.GetDecisionId()) == "" ||
		strings.TrimSpace(request.GetIdempotencyKey()) == "" ||
		strings.TrimSpace(request.GetPayloadHash()) == "" {
		return invalidToolRequest("complete tool decision identity is required")
	}
	if intent := request.GetRecovery(); intent != nil {
		if request.GetApproved() ||
			strings.TrimSpace(intent.GetConversationId()) == "" ||
			strings.TrimSpace(intent.GetTurnId()) == "" ||
			strings.TrimSpace(intent.GetSourceAttemptId()) == "" ||
			intent.GetExpectedConversationVersion() == 0 {
			return invalidToolRequest("explicit tool recovery requires a denial and exact conversation/turn/attempt/version")
		}
		// A denial may carry an optional user reason in `answer`; it is persisted
		// on the denied call and injected into the model-facing denial note.
		if len(request.GetAnswer()) > maxToolDenialReasonBytes {
			return invalidToolRequest("tool denial reason exceeds the allowed length")
		}
	}
	return nil
}

func validateCapabilityCall(lease *model.ClientCapabilityLease, call AuthorizedToolProposal) error {
	for _, capability := range lease.GetCapabilities() {
		if capability.GetCapabilityId() != call.CapabilityID ||
			capability.GetSchemaVersion() != call.SchemaVersion {
			continue
		}
		if capability.GetPermission() ==
			model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_DENIED {
			permissionKind := capabilityPermissionKindWireName(
				capability.GetPermissionKind(),
			)
			if permissionKind == "" {
				return invalidToolState(
					"denied client capability is missing permission kind",
				)
			}
			return errcode.NewClientPermissionDenied(
				call.CapabilityID,
				permissionKind,
			)
		}
		break
	}
	if !leaseAllowsCapability(lease, call.CapabilityID, call.SchemaVersion, len(call.Arguments)+len(marshalAgentHookToolInput(call.hookInput))) {
		return unauthorizedToolRequest("client capability is unavailable or request exceeds its bound")
	}
	for _, ref := range call.ResourceRefs {
		if ref == nil ||
			ref.GetResourceRef() == "" ||
			ref.GetPtid() != lease.GetPtid() ||
			ref.GetDeviceId() != lease.GetDeviceId() ||
			ref.GetCapabilitySessionId() != lease.GetCapabilitySessionId() ||
			ref.GetCapabilityId() != call.CapabilityID {
			return unauthorizedToolRequest("client resource reference is not bound to the selected lease")
		}
	}
	return nil
}

func validateClientCapabilityAdvertisement(
	capabilities []*model.ClientCapability,
) error {
	seen := make(map[string]struct{}, len(capabilities))
	for _, capability := range capabilities {
		if capability == nil ||
			strings.TrimSpace(capability.GetCapabilityId()) == "" ||
			strings.TrimSpace(capability.GetSchemaVersion()) == "" {
			return invalidToolRequest(
				"client capability identity and schema version are required",
			)
		}
		identity := capability.GetCapabilityId() + "\x00" + capability.GetSchemaVersion()
		if _, ok := seen[identity]; ok {
			return invalidToolRequest("client capability advertisement contains a duplicate")
		}
		seen[identity] = struct{}{}
		if _, ok := model.CapabilityPermissionState_name[int32(capability.GetPermission())]; !ok {
			return invalidToolRequest("client capability permission state is invalid")
		}
		if _, ok := model.CapabilityPermissionKind_name[int32(capability.GetPermissionKind())]; !ok {
			return invalidToolRequest("client capability permission kind is invalid")
		}
		if (capability.GetPermission() ==
			model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_DENIED ||
			capability.GetPermission() ==
				model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_PROMPT) &&
			capability.GetPermissionKind() ==
				model.CapabilityPermissionKind_CAPABILITY_PERMISSION_KIND_UNSPECIFIED {
			return invalidToolRequest(
				"denied or prompt client capability requires permission kind",
			)
		}
	}
	return nil
}

func capabilityPermissionKindWireName(
	kind model.CapabilityPermissionKind,
) string {
	if kind ==
		model.CapabilityPermissionKind_CAPABILITY_PERMISSION_KIND_UNSPECIFIED {
		return ""
	}
	const prefix = "CAPABILITY_PERMISSION_KIND_"
	name, ok := model.CapabilityPermissionKind_name[int32(kind)]
	if !ok || !strings.HasPrefix(name, prefix) {
		return ""
	}
	return strings.ToLower(strings.TrimPrefix(name, prefix))
}

func leaseAllowsCapability(
	lease *model.ClientCapabilityLease,
	capabilityID string,
	schemaVersion string,
	requestBytes int,
) bool {
	for _, capability := range lease.GetCapabilities() {
		if capability.GetCapabilityId() != capabilityID ||
			capability.GetSchemaVersion() != schemaVersion {
			continue
		}
		if capability.GetPermission() ==
			model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_DENIED {
			return false
		}
		if capability.GetPermission() !=
			model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED {
			continue
		}
		if constraints := capability.GetConstraints(); constraints != nil &&
			constraints.GetMaxRequestBytes() > 0 &&
			uint64(requestBytes) > constraints.GetMaxRequestBytes() {
			return false
		}
		return true
	}
	return false
}

func loadActiveCapabilityLeaseTx(
	tx *gorm.DB,
	actorID string,
	sessionID string,
	now time.Time,
) (*model.ClientCapabilityLease, error) {
	var row persistence.ClientCapabilityLease
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("session_id = ? AND actor_id = ? AND revoked_at IS NULL AND expires_at > ? AND "+
			persistence.ActiveLeaseParentAuthSessionCondition, sessionID, actorID, now, now).
		First(&row).Error; err != nil {
		return nil, notFoundToolError("active capability lease", err)
	}
	var lease model.ClientCapabilityLease
	if err := proto.Unmarshal(row.LeasePayload, &lease); err != nil {
		return nil, internalToolError("decode capability lease", err)
	}
	return &lease, nil
}

func persistDecisionAcknowledgementTx(
	tx *gorm.DB,
	actorID string,
	request *model.SubmitToolApprovalDecisionRequest,
	response *model.SubmitToolApprovalDecisionResponse,
	payloadHash string,
	committedRevision uint64,
	createdAt time.Time,
) error {
	acknowledgement, err := proto.MarshalOptions{Deterministic: true}.Marshal(response)
	if err != nil {
		return internalToolError("encode decision acknowledgement", err)
	}
	command := &persistence.ToolDecisionCommand{
		ID:                generateID("tool_decision"),
		ActorID:           actorID,
		ToolCallID:        request.GetToolCallId(),
		ApprovalID:        request.GetApprovalId(),
		DecisionID:        request.GetDecisionId(),
		ExpectedRevision:  request.GetExpectedRevision(),
		CommittedRevision: committedRevision,
		Approved:          request.GetApproved(),
		IdempotencyKey:    request.GetIdempotencyKey(),
		PayloadHash:       payloadHash,
		Acknowledgement:   acknowledgement,
		CreatedAt:         createdAt,
	}
	if err := tx.Create(command).Error; err != nil {
		return internalToolError("persist decision acknowledgement", err)
	}
	return nil
}

func loadDecisionReplayTx(
	tx *gorm.DB,
	actorID string,
	idempotencyKey string,
	payloadHash string,
) (*model.SubmitToolApprovalDecisionResponse, bool, error) {
	var command persistence.ToolDecisionCommand
	err := tx.Where("actor_id = ? AND idempotency_key = ?", actorID, idempotencyKey).First(&command).Error
	if err == gorm.ErrRecordNotFound {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, internalToolError("load tool decision replay", err)
	}
	if command.PayloadHash != payloadHash {
		return nil, false, idempotencyToolError("decision idempotency key payload mismatch")
	}
	if err := tx.Model(&persistence.ToolCall{}).
		Where("actor_id = ? AND tool_call_id = ?", actorID, command.ToolCallID).
		UpdateColumn(
			"duplicate_delivery_count",
			gorm.Expr("duplicate_delivery_count + ?", 1),
		).Error; err != nil {
		return nil, false, internalToolError("record duplicate tool decision", err)
	}
	var response model.SubmitToolApprovalDecisionResponse
	if err := proto.Unmarshal(command.Acknowledgement, &response); err != nil {
		return nil, false, internalToolError("decode tool decision replay", err)
	}
	return &response, true, nil
}

func loadReceiptReplayTx(
	tx *gorm.DB,
	receipt *model.ClientCapabilityReceipt,
	receiptHash string,
) (*model.SubmitClientCapabilityReceiptResponse, bool, error) {
	var row persistence.ToolReceiptAttempt
	err := tx.Where("request_id = ? AND sequence = ?", receipt.GetRequestId(), receipt.GetSequence()).First(&row).Error
	if err == gorm.ErrRecordNotFound {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, internalToolError("load client capability receipt replay", err)
	}
	if row.ReceiptHash != receiptHash {
		return nil, false, idempotencyToolError("receipt sequence payload mismatch")
	}
	if err := tx.Model(&persistence.ToolCall{}).
		Where("tool_call_id = ?", row.ToolCallID).
		UpdateColumn(
			"duplicate_delivery_count",
			gorm.Expr("duplicate_delivery_count + ?", 1),
		).Error; err != nil {
		return nil, false, internalToolError("record duplicate tool receipt", err)
	}
	response := &model.SubmitClientCapabilityReceiptResponse{
		Accepted: row.Accepted,
		Replayed: true,
		ResultId: row.ResultID,
	}
	if row.RejectionCode != "" {
		response.ErrorCode = receiptErrorCode(row.RejectionCode)
	}
	if row.ResultID != "" {
		var result persistence.ToolResult
		if err := tx.Where("id = ?", row.ResultID).First(&result).Error; err == nil {
			response.ContinuationId = continuationIDForBatch(tx, result.ToolBatchID)
		}
	}
	return response, true, nil
}

func storeReceiptAttemptTx(
	tx *gorm.DB,
	receipt *model.ClientCapabilityReceipt,
	receiptHash string,
	accepted bool,
	rejectionCode string,
	now time.Time,
) error {
	occurredAt := now
	if receipt.GetOccurredAt() != nil {
		occurredAt = receipt.GetOccurredAt().AsTime().UTC()
	}
	row := &persistence.ToolReceiptAttempt{
		ID:                  generateID("tool_receipt"),
		RequestID:           receipt.GetRequestId(),
		Sequence:            receipt.GetSequence(),
		ToolCallID:          receipt.GetToolCallId(),
		FencingToken:        receipt.GetFencingToken(),
		Status:              receipt.GetStatus().String(),
		PayloadHash:         receipt.GetPayloadHash(),
		ReceiptHash:         receiptHash,
		ResultID:            receipt.GetResultId(),
		SideEffectReceiptID: receipt.GetSideEffectReceiptId(),
		BoundedResult:       append([]byte(nil), receipt.GetBoundedResult()...),
		ErrorCode:           receipt.GetErrorCode(),
		Accepted:            accepted,
		RejectionCode:       rejectionCode,
		OccurredAt:          occurredAt,
		CreatedAt:           now,
	}
	if err := tx.Create(row).Error; err != nil {
		return internalToolError("persist client capability receipt", err)
	}
	return nil
}

func validateReceiptTuple(
	actorID string,
	deviceID string,
	now time.Time,
	call *persistence.ToolCall,
	outbox *persistence.ToolDispatchOutbox,
	receipt *model.ClientCapabilityReceipt,
) model.ClientCapabilityReceiptErrorCode {
	if outbox.ActorID != actorID ||
		call.ActorID != actorID ||
		outbox.ToolCallID != call.ToolCallID ||
		outbox.CapabilitySessionID != call.CapabilitySessionID ||
		outbox.TargetDeviceID != deviceID ||
		receipt.GetTargetDeviceId() != deviceID ||
		receipt.GetCapabilitySessionId() != call.CapabilitySessionID ||
		receipt.GetToolBatchId() != call.ToolBatchID ||
		receipt.GetTurnId() != call.TurnID ||
		receipt.GetDecisionId() != call.DecisionID ||
		receipt.GetDecisionRevision() != call.DecisionRevision ||
		receipt.GetExecutionClaimId() != call.ExecutionClaimID ||
		receipt.GetExecutorLeaseId() != call.ExecutorLeaseID ||
		receipt.GetDispatchSequence() != call.DispatchSequence {
		return model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_AUTHORITY_MISMATCH
	}
	if receipt.GetFencingToken() != call.FencingToken {
		return model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_STALE_FENCE
	}
	if receipt.GetPayloadHash() != call.PayloadHash || receipt.GetPayloadHash() != outbox.PayloadHash {
		return model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_PAYLOAD_CONFLICT
	}
	if call.CapabilityLeaseRevision != outbox.CapabilityLeaseRevision ||
		call.ExecutionDeadline == nil ||
		!call.ExecutionDeadline.After(now) ||
		!outbox.ExecutionDeadline.After(now) {
		return model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_EXPIRED
	}
	return model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_UNSPECIFIED
}

func blockToolBatchTx(tx *gorm.DB, batchID string, now time.Time) error {
	return tx.Model(&persistence.ToolBatch{}).
		Where("id = ? AND status = ?", batchID, persistence.ToolBatchStatusOpen).
		Updates(map[string]interface{}{
			"status":     persistence.ToolBatchStatusBlocked,
			"settled_at": now,
			"updated_at": now,
		}).Error
}

func continuationIDForBatch(tx *gorm.DB, batchID string) string {
	var continuation persistence.ToolContinuation
	if err := tx.Select("id").Where("tool_batch_id = ?", batchID).First(&continuation).Error; err != nil {
		return ""
	}
	return continuation.ID
}

func decisionPayloadHash(request *model.SubmitToolApprovalDecisionRequest) string {
	canonical := fmt.Sprintf(
		"%s\x00%s\x00%s\x00%d\x00%t",
		request.GetApprovalId(),
		request.GetToolCallId(),
		request.GetDecisionId(),
		request.GetExpectedRevision(),
		request.GetApproved(),
	)
	if request.GetAnswer() != "" {
		canonical += "\x00" + request.GetAnswer()
	}
	// grant_scope is appended only when non-default so legacy clients (which
	// omit the field) keep their existing payload hash. The Rust desktop
	// canonical hash must mirror this exact order.
	if scope := request.GetGrantScope(); scope != "" && scope != "ONCE" {
		canonical += "\x00grant_scope\x00" + scope
	}
	if intent := request.GetRecovery(); intent != nil {
		canonical += fmt.Sprintf("\x00recovery\x00%s\x00%s\x00%s\x00%d",
			intent.GetConversationId(), intent.GetTurnId(), intent.GetSourceAttemptId(), intent.GetExpectedConversationVersion())
	}
	return hashString(canonical)
}

func policyDecisionPayloadHash(call *persistence.ToolCall) string {
	if call == nil {
		return ""
	}
	return hashString(fmt.Sprintf(
		"%s\x00%s\x00%s\x00%s\x00%d\x00%s\x00%s",
		call.ToolCallID,
		call.ApprovalPolicy,
		call.ManifestID,
		call.ManifestVersion,
		call.BindingRevision,
		call.ReadinessSnapID,
		call.ArgumentsHash,
	))
}

func stationToolExecutionPayloadHash(
	call *persistence.ToolCall,
	fencingToken uint64,
) string {
	if call == nil {
		return ""
	}
	return hashString(fmt.Sprintf(
		"%s\x00%s\x00%s\x00%s\x00%d\x00%s\x00%d\x00%s\x00%s",
		call.ToolCallID,
		call.ManifestID,
		call.ManifestVersion,
		call.BindingID,
		call.BindingRevision,
		call.ReadinessSnapID,
		fencingToken,
		call.ArgumentsHash,
		hashBytes(call.HookInput),
	))
}

func decisionRejection(
	request *model.SubmitToolApprovalDecisionRequest,
	code model.ToolApprovalDecisionErrorCode,
) *model.SubmitToolApprovalDecisionResponse {
	return &model.SubmitToolApprovalDecisionResponse{
		Accepted:         false,
		DecisionRevision: request.GetExpectedRevision(),
		ApprovalId:       request.GetApprovalId(),
		ToolCallId:       request.GetToolCallId(),
		DecisionId:       request.GetDecisionId(),
		Approved:         request.GetApproved(),
		IdempotencyKey:   request.GetIdempotencyKey(),
		PayloadHash:      request.GetPayloadHash(),
		ErrorCode:        code,
	}
}

func expiredDecisionRejection(
	request *model.SubmitToolApprovalDecisionRequest,
	call *persistence.ToolCall,
) *model.SubmitToolApprovalDecisionResponse {
	response := decisionRejection(
		request,
		model.ToolApprovalDecisionErrorCode_TOOL_APPROVAL_DECISION_ERROR_CODE_EXPIRED,
	)
	response.DecisionRevision = call.DecisionRevision
	if call.ExecutionDeadline != nil {
		response.OutcomeError = errcode.NewToolApprovalExpiredPayload(
			request.GetDecisionId(),
			*call.ExecutionDeadline,
		)
	}
	return response
}

func terminalResultHash(receipt *model.ClientCapabilityReceipt) string {
	return hashString(fmt.Sprintf(
		"%s\x00%s\x00%s\x00%x\x00%t",
		receipt.GetResultId(),
		receipt.GetStatus().String(),
		receipt.GetErrorCode(),
		receipt.GetBoundedResult(),
		receipt.GetExecutionStarted(),
	))
}

func protoPayloadHash(message proto.Message) string {
	cloned := proto.Clone(message)
	switch value := cloned.(type) {
	case *model.ClientCapabilityRequest:
		value.PayloadHash = ""
		value.RecoveryCredential = nil
	}
	encoded, _ := proto.MarshalOptions{Deterministic: true}.Marshal(cloned)
	return hashBytes(encoded)
}

func receiptErrorCode(value string) model.ClientCapabilityReceiptErrorCode {
	if number, ok := model.ClientCapabilityReceiptErrorCode_value[value]; ok {
		return model.ClientCapabilityReceiptErrorCode(number)
	}
	return model.ClientCapabilityReceiptErrorCode_CLIENT_CAPABILITY_RECEIPT_ERROR_CODE_UNSPECIFIED
}

func redactArguments(args string) string {
	return redactDiagnosticText(args)
}

func truncateResult(value string) string {
	const maxLen = 10000
	if len(value) > maxLen {
		return value[:maxLen] + "\n...[truncated]"
	}
	return value
}

func hashString(data string) string {
	return hashBytes([]byte(data))
}

func hashBytes(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func invalidToolRequest(message string) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, message, nil)
}

func unauthorizedToolRequest(message string) error {
	return errcode.New(errcode.AgentUnauthorized, http.StatusForbidden, message, nil)
}

func idempotencyToolError(message string) error {
	return errcode.New(errcode.AgentIdempotencyConflict, http.StatusConflict, message, nil)
}

func invalidToolState(message string) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, message, nil)
}

func notFoundToolError(entity string, cause error) error {
	return errcode.New(errcode.AgentNotFound, http.StatusNotFound, entity+" not found", cause)
}

func internalToolError(operation string, cause error) error {
	return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, operation, cause)
}

func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "unique constraint") ||
		strings.Contains(message, "duplicate key")
}
