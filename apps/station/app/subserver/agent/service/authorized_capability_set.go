package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type AuthorizedCapability struct {
	Manifest  *model.CapabilityManifest
	Binding   *model.AgentCapabilityBinding
	Readiness *model.CapabilityReadiness
}

type AuthorizedCapabilitySet struct {
	SnapshotID                string
	ActorID                   string
	AgentID                   string
	ClientCapabilitySessionID string
	byCapability              map[string]AuthorizedCapability
	bySource                  map[string]AuthorizedCapability
}

func LoadAuthorizedCapabilitySet(
	ctx context.Context,
	db *gorm.DB,
	config *TurnConfig,
) (*AuthorizedCapabilitySet, error) {
	return loadAuthorizedCapabilitySet(ctx, db, config, false, false)
}

func LoadAuthorizedCapabilitySetForContinuation(
	ctx context.Context,
	db *gorm.DB,
	config *TurnConfig,
) (*AuthorizedCapabilitySet, error) {
	return loadAuthorizedCapabilitySet(ctx, db, config, true, true)
}

func loadAuthorizedCapabilitySet(
	ctx context.Context,
	db *gorm.DB,
	config *TurnConfig,
	allowEquivalentSession bool,
	allowAuthorityContraction bool,
) (*AuthorizedCapabilitySet, error) {
	if db == nil || config == nil ||
		strings.TrimSpace(config.AttemptID) == "" ||
		strings.TrimSpace(config.TurnID) == "" ||
		strings.TrimSpace(config.ActorID) == "" ||
		strings.TrimSpace(config.AgentID) == "" {
		return nil, capabilityInvalid(
			"database, attempt, turn, actor and agent are required for capability authorization",
		)
	}

	var attempt persistence.TurnAttempt
	if err := db.WithContext(ctx).
		Table("agent_turn_attempts AS attempts").
		Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS conversations ON conversations.id = turns.conversation_id").
		Where(
			"attempts.id = ? AND attempts.turn_id = ? AND turns.agent_id = ? AND conversations.actor_ptid = ? AND conversations.agent_id = ?",
			config.AttemptID,
			config.TurnID,
			config.AgentID,
			config.ActorID,
			config.AgentID,
		).
		First(&attempt).Error; err != nil {
		return nil, capabilityStateError(
			"turn attempt does not belong to the actor, agent, and turn",
			err,
		)
	}
	snapshotID := strings.TrimSpace(attempt.ReadinessSnapshotID)
	if snapshotID == "" {
		return nil, capabilityStateError(
			"turn attempt has no persisted readiness snapshot",
			nil,
		)
	}
	return loadAuthorizedCapabilitySnapshot(ctx, db, config, snapshotID, allowEquivalentSession, allowAuthorityContraction)
}

// Readiness remains owned by the original capability authority. Session
// callers pin its ID in the Conversation transaction rather than borrowing
// an unrelated Turn attempt.
func loadAuthorizedCapabilitySnapshot(ctx context.Context, db *gorm.DB, config *TurnConfig,
	snapshotID string, allowEquivalentSession, allowAuthorityContraction bool,
) (*AuthorizedCapabilitySet, error) {
	var record persistence.CapabilityReadinessSnapshot
	if err := db.WithContext(ctx).Where(
		"snapshot_id = ? AND ptid = ? AND agent_id = ?",
		snapshotID,
		config.ActorID,
		config.AgentID,
	).First(&record).Error; err != nil {
		return nil, capabilityStateError("persisted readiness snapshot is unavailable", err)
	}
	now := time.Now().UTC()
	if !record.ExpiresAt.After(now) {
		return nil, capabilityStateError("persisted readiness snapshot has expired", nil)
	}
	sum := sha256.Sum256(record.Payload)
	if !strings.EqualFold(record.PayloadHash, hex.EncodeToString(sum[:])) {
		return nil, capabilityStateError("readiness snapshot payload hash mismatch", nil)
	}

	var snapshot model.CapabilityReadinessSnapshot
	if err := proto.Unmarshal(record.Payload, &snapshot); err != nil {
		return nil, capabilityInternal("failed to decode readiness snapshot", err)
	}
	if snapshot.GetSnapshotId() != snapshotID ||
		snapshot.GetPtid() != config.ActorID ||
		snapshot.GetAgentId() != config.AgentID {
		return nil, capabilityStateError("readiness snapshot authority mismatch", nil)
	}
	if snapshot.GetExpiresAt() == nil ||
		!snapshot.GetExpiresAt().AsTime().After(now) ||
		!snapshot.GetExpiresAt().AsTime().Equal(record.ExpiresAt) {
		return nil, capabilityStateError("readiness snapshot expiry mismatch", nil)
	}
	selectedSessionID := strings.TrimSpace(snapshot.GetSelectedClientSessionId())
	if allowEquivalentSession && selectedSessionID != "" {
		currentSessionID, err := resolveContinuationCapabilitySession(
			db.WithContext(ctx), config.ActorID, config.AgentID, config.TurnID,
			config.AttemptID, selectedSessionID, now,
		)
		if err != nil {
			return nil, err
		}
		if configured := strings.TrimSpace(config.ClientCapabilitySessionID); configured != selectedSessionID &&
			configured != currentSessionID {
			return nil, capabilityStateError("continuation capability session lineage mismatch", nil)
		}
		selectedSessionID = currentSessionID
	} else if selectedSessionID != strings.TrimSpace(config.ClientCapabilitySessionID) {
		return nil, capabilityStateError("readiness snapshot client session mismatch", nil)
	}

	set := &AuthorizedCapabilitySet{
		SnapshotID:                snapshotID,
		ActorID:                   config.ActorID,
		AgentID:                   config.AgentID,
		ClientCapabilitySessionID: selectedSessionID,
		byCapability:              make(map[string]AuthorizedCapability),
		bySource:                  make(map[string]AuthorizedCapability),
	}
	for _, ready := range snapshot.GetCapabilities() {
		if ready.GetState() !=
			model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY {
			continue
		}
		capability, active, err := loadAuthorizedCapability(
			ctx,
			db,
			config,
			ready,
			allowAuthorityContraction,
		)
		if err != nil {
			return nil, err
		}
		if !active {
			continue
		}
		key := authorizedCapabilityKey(
			capability.Manifest.GetCapabilityId(),
			capability.Manifest.GetVersion(),
		)
		if _, exists := set.byCapability[key]; exists {
			return nil, capabilityStateError("readiness snapshot contains duplicate READY capability", nil)
		}
		set.byCapability[key] = capability
		sourceKey := authorizedSourceKey(
			capability.Manifest.GetSourceKind(),
			capability.Manifest.GetSourceInstanceId(),
		)
		if _, exists := set.bySource[sourceKey]; exists {
			return nil, capabilityStateError("readiness snapshot contains ambiguous READY source", nil)
		}
		set.bySource[sourceKey] = capability
	}
	return set, nil
}

func loadAuthorizedCapability(
	ctx context.Context,
	db *gorm.DB,
	config *TurnConfig,
	ready *model.CapabilityReadiness,
	allowAuthorityContraction bool,
) (AuthorizedCapability, bool, error) {
	if ready == nil ||
		strings.TrimSpace(ready.GetBindingId()) == "" ||
		strings.TrimSpace(ready.GetCapabilityId()) == "" ||
		strings.TrimSpace(ready.GetCapabilityVersion()) == "" ||
		ready.GetBindingRevision() == 0 {
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY capability has incomplete binding lineage",
			nil,
		)
	}
	var binding persistence.AgentCapabilityBinding
	query := db.WithContext(ctx)
	if !allowAuthorityContraction {
		// A direction dispatch holds these rows until its input and dispatch
		// fence commit. Revocation cannot win between validation and consumption.
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	if err := query.Where(
		"binding_id = ? AND ptid = ? AND agent_id = ?",
		ready.GetBindingId(),
		config.ActorID,
		config.AgentID,
	).First(&binding).Error; err != nil {
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY capability binding is stale or unavailable",
			err,
		)
	}
	bindingMatchesSnapshot := binding.Revision == ready.GetBindingRevision() &&
		binding.CapabilityID == ready.GetCapabilityId() &&
		binding.CapabilityVersion == ready.GetCapabilityVersion()
	bindingIsActive := binding.Enabled && binding.TombstonedAt == nil
	if !bindingMatchesSnapshot || !bindingIsActive {
		if allowAuthorityContraction && binding.Revision >= ready.GetBindingRevision() {
			return AuthorizedCapability{}, false, nil
		}
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY capability binding is stale or unavailable",
			nil,
		)
	}

	var manifest persistence.CapabilityManifest
	query = db.WithContext(ctx)
	if !allowAuthorityContraction {
		query = query.Clauses(clause.Locking{Strength: "SHARE"})
	}
	if err := query.Where(
		"capability_id = ? AND version = ?",
		ready.GetCapabilityId(),
		ready.GetCapabilityVersion(),
	).First(&manifest).Error; err != nil {
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY capability manifest is stale or unavailable",
			err,
		)
	}
	if manifest.OwnerPtid != "" && manifest.OwnerPtid != config.ActorID {
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY capability manifest is not owned by the actor",
			nil,
		)
	}
	if model.CapabilitySourceKind(manifest.SourceKind) ==
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_KNOWLEDGE &&
		manifest.OwnerPtid != config.ActorID {
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY Knowledge manifest must be owned by the actor",
			nil,
		)
	}
	manifestIsActive := manifest.RetiredAt == nil &&
		model.CapabilityAvailability(manifest.Availability) ==
			model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE
	if !manifestIsActive {
		if allowAuthorityContraction {
			return AuthorizedCapability{}, false, nil
		}
		return AuthorizedCapability{}, false, capabilityStateError(
			"READY capability manifest is not active",
			nil,
		)
	}
	return AuthorizedCapability{
		Manifest:  capabilityManifestModel(&manifest),
		Binding:   capabilityBindingModel(&binding),
		Readiness: proto.Clone(ready).(*model.CapabilityReadiness),
	}, true, nil
}

func (s *AuthorizedCapabilitySet) Capability(
	capabilityID string,
	version string,
) (AuthorizedCapability, bool) {
	if s == nil {
		return AuthorizedCapability{}, false
	}
	value, ok := s.byCapability[authorizedCapabilityKey(capabilityID, version)]
	return value, ok
}

func (s *AuthorizedCapabilitySet) Source(
	kind model.CapabilitySourceKind,
	sourceInstanceID string,
) (AuthorizedCapability, bool) {
	if s == nil {
		return AuthorizedCapability{}, false
	}
	value, ok := s.bySource[authorizedSourceKey(kind, sourceInstanceID)]
	return value, ok
}

func (s *AuthorizedCapabilitySet) Sources(
	kind model.CapabilitySourceKind,
) []AuthorizedCapability {
	if s == nil {
		return nil
	}
	result := make([]AuthorizedCapability, 0)
	for _, capability := range s.byCapability {
		if capability.Manifest.GetSourceKind() == kind {
			result = append(result, capability)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		left := result[i].Manifest
		right := result[j].Manifest
		return authorizedCapabilityKey(left.GetCapabilityId(), left.GetVersion()) <
			authorizedCapabilityKey(right.GetCapabilityId(), right.GetVersion())
	})
	return result
}

func (s *AuthorizedCapabilitySet) Tool(toolName string) (AuthorizedCapability, bool) {
	for _, kind := range []model.CapabilitySourceKind{
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL,
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_MCP,
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CONNECTOR,
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE,
	} {
		if capability, ok := s.Source(kind, toolName); ok {
			return capability, true
		}
	}
	if s != nil {
		for _, capability := range s.byCapability {
			manifest := capability.Manifest
			if manifest.GetSourceKind() != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE {
				continue
			}
			for _, name := range capabilityManifestToolNames(
				manifest.GetSourceKind(), manifest.GetExecutionOwner(),
				manifest.GetCapabilityId(), manifest.GetSourceInstanceId(), manifest.GetVersion(),
			) {
				if name == toolName {
					return capability, true
				}
			}
		}
	}
	return AuthorizedCapability{}, false
}

// One builtin capability binding can authorize several catalog methods.
// Its primary manifest owns authority; every method retains its own schema.
func capabilityManifestToolNames(
	kind model.CapabilitySourceKind,
	owner model.ToolExecutionOwner,
	capabilityID, sourceInstanceID, version string,
) []string {
	source, knownSource := builtinContracts[sourceInstanceID]
	if kind == model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE &&
		owner == model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY &&
		knownSource && source.Version == version && source.CapabilityID == capabilityID {
		var names []string
		for name, definition := range builtinContracts {
			if definition.ExecutionOwner == "desktop-rust" && definition.CapabilityID == capabilityID && definition.Version == version {
				names = append(names, name)
			}
		}
		sort.Strings(names)
		return names
	}
	return []string{sourceInstanceID}
}

func (s *AuthorizedCapabilitySet) ResolveToolCall(
	toolName string,
	arguments string,
) (AuthorizedCapability, bool) {
	if toolName != "skill_view" {
		return s.Tool(toolName)
	}
	var input skillViewArgs
	if err := json.Unmarshal([]byte(arguments), &input); err != nil {
		return AuthorizedCapability{}, false
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return AuthorizedCapability{}, false
	}
	return s.Source(
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL,
		name,
	)
}

func (s *AuthorizedCapabilitySet) ToolSchemaSourceRefs(
	toolName string,
) []string {
	if toolName != "skill_view" {
		capability, ok := s.Tool(toolName)
		if !ok {
			return nil
		}
		return []string{fmtCapabilitySourceRef(capability)}
	}
	skills := s.Sources(
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL,
	)
	refs := make([]string, 0, len(skills))
	for _, skill := range skills {
		refs = append(refs, fmtCapabilitySourceRef(skill))
	}
	sort.Strings(refs)
	return refs
}

func fmtCapabilitySourceRef(capability AuthorizedCapability) string {
	return "capability:" +
		capability.Manifest.GetCapabilityId() +
		"@" +
		capability.Manifest.GetVersion()
}

func (s *AuthorizedCapabilitySet) ToolNames() []string {
	return s.toolNames(true)
}

// The native Skill loader consumes complete packages. Only model execution
// needs the derived skill_view accessor; actual tool manifests remain callable
// for either selection, including an explicitly registered skill_view.
func (s *AuthorizedCapabilitySet) ToolNamesForSelection(selection *model.ExecutionSelection) []string {
	return s.toolNames(!isNativeCLISelection(selection))
}

func (s *AuthorizedCapabilitySet) toolNames(includeSkillAccessor bool) []string {
	if s == nil {
		return nil
	}
	names := make(map[string]struct{})
	hasAuthorizedSkill := false
	for _, capability := range s.byCapability {
		switch capability.Manifest.GetSourceKind() {
		case model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL,
			model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_MCP,
			model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CONNECTOR,
			model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE:
			manifest := capability.Manifest
			for _, name := range capabilityManifestToolNames(
				manifest.GetSourceKind(), manifest.GetExecutionOwner(),
				manifest.GetCapabilityId(), manifest.GetSourceInstanceId(), manifest.GetVersion(),
			) {
				names[name] = struct{}{}
			}
		case model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL:
			hasAuthorizedSkill = true
		}
	}
	if hasAuthorizedSkill && includeSkillAccessor {
		names["skill_view"] = struct{}{}
	}
	result := make([]string, 0, len(names))
	for name := range names {
		result = append(result, name)
	}
	sort.Strings(result)
	return result
}

func (s *AuthorizedCapabilitySet) SkillRefs() map[string]domain.AuthorizedSkillRef {
	result := make(map[string]domain.AuthorizedSkillRef)
	for _, capability := range s.Sources(
		model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL,
	) {
		skillID := strings.TrimPrefix(
			capability.Manifest.GetCapabilityId(),
			"skill:",
		)
		version, err := strconv.Atoi(capability.Manifest.GetVersion())
		if skillID == "" || err != nil || version <= 0 {
			continue
		}
		result[capability.Manifest.GetSourceInstanceId()] = domain.AuthorizedSkillRef{
			SkillID: skillID,
			Version: version,
		}
	}
	return result
}

func (s *AuthorizedCapabilitySet) KnowledgeRevision(
	capability AuthorizedCapability,
) (uint64, error) {
	revision, err := strconv.ParseUint(capability.Manifest.GetVersion(), 10, 64)
	if err != nil || revision == 0 {
		return 0, capabilityStateError("Knowledge manifest version is not a descriptor revision", err)
	}
	return revision, nil
}

func authorizedCapabilityKey(capabilityID string, version string) string {
	return strings.TrimSpace(capabilityID) + "\x00" + strings.TrimSpace(version)
}

func authorizedSourceKey(kind model.CapabilitySourceKind, sourceInstanceID string) string {
	return strconv.Itoa(int(kind)) + "\x00" + strings.TrimSpace(sourceInstanceID)
}

func capabilityStateError(message string, cause error) error {
	if errors.Is(cause, gorm.ErrRecordNotFound) {
		cause = nil
	}
	return errcode.New(
		errcode.AgentInvalidSourceState,
		http.StatusConflict,
		message,
		cause,
	)
}
