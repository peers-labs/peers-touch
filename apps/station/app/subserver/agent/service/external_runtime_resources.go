package service

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
)

func (s *TurnService) prepareExternalRuntimeSkills(
	ctx context.Context, config *TurnConfig, assembly *PromptAssemblyResult,
) error {
	if config.AuthorizedCapabilities == nil {
		return capabilityStateError("native resources require the frozen capability selection", nil)
	}
	if s.skillService == nil {
		if len(config.AuthorizedCapabilities.Sources(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL)) != 0 {
			return capabilityStateError("native Skill resource owner is unavailable", nil)
		}
		return nil
	}
	packages, err := s.skillService.PrepareNativeSkillPackages(
		ctx, config.ActorID, config.AgentID, config.AuthorizedCapabilities,
	)
	if err != nil {
		return err
	}
	config.nativeSkills = packages
	for _, pack := range packages {
		refs := []string{fmt.Sprintf("skill:%s:version=%s", pack.SkillId, pack.Version)}
		for _, file := range pack.Files {
			refs = append(refs, fmt.Sprintf("skill:%s:version=%s:resource=%s:sha256=%s:owner=%s",
				pack.SkillId, pack.Version, file.Path, file.Sha256, file.ExecutionOwner))
		}
		// Exact immutable package identity is frozen in the existing ledger,
		// without flattening files into system instructions.
		assembly.Segments = append(assembly.Segments, ContextSegment{
			Type:       model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_SKILL_BODY,
			SourceRefs: refs, ContentHash: pack.Sha256,
			Decision:       model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED,
			DecisionReason: "native_skill_package_prepared",
		})
	}
	return nil
}

func (s *ExternalRuntimeService) validateNativeSkillLedger(ctx context.Context, request ExternalRuntimeTurnRequest) error {
	if len(request.Skills) == 0 && request.BeforeLaunch == nil {
		return nil
	}
	if len(request.Skills) != 0 && request.BeforeLaunch == nil {
		return capabilityStateError("native Skill delivery requires current capability validation", nil)
	}
	var attempt persistence.TurnAttempt
	if err := s.db.WithContext(ctx).Table("agent_turn_attempts AS attempts").
		Select("attempts.context_ledger").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS conversations ON conversations.id = turns.conversation_id").
		Where("attempts.id = ? AND turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? AND conversations.actor_ptid = ?",
			request.AttemptID, request.TurnID, request.ConversationID, request.AgentID, request.ActorPTID).
		Take(&attempt).Error; err != nil {
		return capabilityStateError("native Skill input lacks its original attempt ledger", err)
	}
	var ledger model.ContextLedger
	if err := protojson.Unmarshal([]byte(attempt.ContextLedger), &ledger); err != nil ||
		ledger.AttemptId != request.AttemptID || ledger.TurnId != request.TurnID {
		return capabilityStateError("native Skill input ledger is invalid", err)
	}
	hash, err := contextLedgerHash(&ledger)
	if err != nil || hash != ledger.PromptHash {
		return capabilityStateError("native Skill input ledger integrity mismatch", err)
	}
	expected := make(map[string]string)
	for _, segment := range ledger.Segments {
		if segment.GetDecisionReason() != "native_skill_package_prepared" {
			continue
		}
		if segment.Type != model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_SKILL_BODY ||
			segment.Decision != model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED ||
			len(segment.SourceRefs) == 0 || expected[segment.SourceRefs[0]] != "" {
			return capabilityStateError("native Skill input ledger has duplicate or invalid sources", nil)
		}
		expected[segment.SourceRefs[0]] = segment.ContentHash
	}
	if len(expected) != len(request.Skills) {
		return capabilityStateError("native Skill input differs from its frozen selection", nil)
	}
	for _, pack := range request.Skills {
		ref := fmt.Sprintf("skill:%s:version=%s", pack.GetSkillId(), pack.GetVersion())
		if pack == nil || expected[ref] != pack.Sha256 {
			return capabilityStateError("native Skill revision differs from its original ledger", nil)
		}
		delete(expected, ref)
	}
	return nil
}

func (s *TurnService) validateExternalRuntimeSkillAuthority(ctx context.Context, config *TurnConfig) error {
	if len(config.nativeSkills) == 0 {
		return nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	current, err := LoadAuthorizedCapabilitySet(ctx, db, config)
	if err != nil {
		return err
	}
	selected := current.Sources(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_SKILL)
	if len(selected) != len(config.nativeSkills) || s.skillService == nil {
		return capabilityStateError("native Skill authorization differs from frozen input", nil)
	}
	expected := make(map[string]string)
	for _, capability := range selected {
		expected[strings.TrimPrefix(capability.Manifest.GetCapabilityId(), "skill:")] = capability.Manifest.GetVersion()
	}
	for _, pack := range config.nativeSkills {
		version, err := strconv.Atoi(pack.Version)
		if err != nil || expected[pack.SkillId] != strconv.Itoa(version) {
			return capabilityStateError("native Skill binding revision is no longer authorized", err)
		}
		if _, _, err := s.skillService.consumableSkillSource(ctx, config.ActorID, config.AgentID, pack.SkillId); err != nil {
			return err
		}
	}
	return nil
}
