package service

import (
	"context"
	"fmt"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func nativeContextKind(kind model.ContextSegmentType) string {
	switch kind {
	case model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_IDENTITY:
		return "identity"
	case model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_POLICY:
		return "policy"
	case model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_MODEL_FACTS:
		return "config"
	case model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_MEMORY:
		return "memory"
	case model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_KNOWLEDGE:
		return "knowledge"
	case model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_WORKSPACE_REFERENCE:
		return "workspace_reference"
	default:
		return ""
	}
}

// Executor configuration is another original versioned instruction source,
// not a second hidden prompt in the launcher. Pin it in the same Turn ledger
// before input projection so both builtins and Runtime plugins consume it.
func (s *TurnService) prepareExternalRuntimeExecutorInstructions(
	ctx context.Context, config *TurnConfig, assembly *PromptAssemblyResult,
) error {
	if !isNativeCLISnapshot(config.reviewRuntimeSnapshot) {
		return nil
	}
	if s.externalRuntime == nil {
		return capabilityStateError("native instruction source owner is unavailable", nil)
	}
	input, err := s.externalRuntime.nativeExecutorInstruction(ctx, config.ActorID, config.reviewRuntimeSnapshot)
	if err != nil {
		return err
	}
	if input == nil {
		return nil
	}
	assembly.Segments = append(assembly.Segments, ContextSegment{
		Type:                  model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_MODEL_FACTS,
		Content:               input.Content,
		SourceRefs:            input.SourceRefs,
		ContentHash:           input.Sha256,
		Decision:              model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED,
		IncludeInSystemPrompt: true,
	})
	return nil
}

func (s *ExternalRuntimeService) nativeExecutorInstruction(
	ctx context.Context, actor string, snapshot *model.RuntimeSnapshot,
) (*runtimev1.ContextInput, error) {
	record, err := s.resolveNativeSnapshot(ctx, actor, snapshot)
	if err != nil {
		return nil, err
	}
	config, err := readProviderRuntimeConfig(providerCatalog(record), record)
	if err != nil {
		return nil, err
	}
	if config.GlobalPrompt == "" {
		return nil, nil
	}
	return &runtimev1.ContextInput{
		Kind: "config", Content: config.GlobalPrompt, Sha256: sha256Hex(config.GlobalPrompt),
		SourceRefs: []string{fmt.Sprintf("executor:%s:config=%s:global_prompt",
			record.ID, snapshot.GetProviderConfigVersion())},
	}, nil
}

// The existing assembler and attachment admission remain the byte owners.
// Native input excludes history, tool schemas and the Skill index: those are
// not a replay protocol or a substitute for complete native Skill packages.
func (s *TurnService) prepareExternalRuntimeInputs(config *TurnConfig, assembly *PromptAssemblyResult) error {
	config.nativeContexts, config.nativeInputFiles = nil, nil
	for _, segment := range assembly.Segments {
		kind := nativeContextKind(segment.Type)
		if kind == "" || !segment.IncludeInSystemPrompt || segment.Content == "" ||
			segment.Decision != model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED {
			continue
		}
		config.nativeContexts = append(config.nativeContexts, &runtimev1.ContextInput{
			Kind: kind, SourceRefs: append([]string(nil), segment.SourceRefs...),
			Content: segment.Content, Sha256: segment.ContentHash,
		})
	}
	for _, admitted := range config.AdmittedAttachments {
		if admitted.OmissionReason != "" || admitted.Ref == nil {
			return capabilityStateError("selected CLI cannot consume this required attachment", nil)
		}
		metadata, err := (protojson.MarshalOptions{UseProtoNames: true}).Marshal(admitted.Ref)
		if err != nil {
			return err
		}
		file := &runtimev1.InputFile{
			ResourceId: admitted.Ref.AttachmentId, SourceRef: admitted.Ref.ObjectRef,
			Filename: admitted.Ref.Filename, ContentType: admitted.Ref.MimeType,
			Size: admitted.Ref.SizeBytes, Sha256: normalizedSHA256(admitted.Ref.Checksum),
			Content: append([]byte(nil), admitted.Body...), SourceMetadata: string(metadata),
			ExecutionOwner: "station",
		}
		config.nativeInputFiles = append(config.nativeInputFiles, file)
		digest, err := runtimev1.InputHash(file)
		if err != nil {
			return err
		}
		assembly.Segments = append(assembly.Segments, ContextSegment{
			Type:       model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_ATTACHMENT,
			SourceRefs: []string{"attachment:" + file.ResourceId}, ContentHash: digest,
			Decision:       model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED,
			DecisionReason: "native_input_file_prepared",
		})
	}
	if err := runtimev1.ValidateInputs(config.nativeContexts, config.nativeInputFiles); err != nil {
		return capabilityStateError("native input snapshot is invalid", err)
	}
	return nil
}

// Only new journal-backed Hook segments cross the actual pre-input boundary.
// Earlier instruction sources stay in their original native projection.
func (s *TurnService) prepareExternalRuntimeSessionInput(ctx context.Context, config *TurnConfig,
	sessionID, input string,
) ([]*runtimev1.ContextInput, error) {
	if err := s.validatePinnedRuntimeAuthority(ctx, config); err != nil {
		return nil, err
	}
	if sessionID == "" || config.reviewRuntimeSnapshot.GetExternalSessionId() != sessionID {
		return nil, hookConflict("current input differs from its original native session")
	}
	if !config.SkipUserMessage && config.processSource == nil {
		outcome, err := s.submitAgentHookInput(ctx, config, input)
		if err != nil {
			return nil, err
		}
		if outcome.Decision == "deny" {
			return nil, agentHookDeniedError("UserPromptSubmit", outcome)
		}
	}
	segments, err := s.agentHookContextSegments(ctx, config)
	if err != nil {
		return nil, err
	}
	var current []*runtimev1.ContextInput
	for _, segment := range segments {
		candidate := &runtimev1.ContextInput{Kind: "policy", Content: segment.Content,
			Sha256: segment.ContentHash, SourceRefs: append([]string(nil), segment.SourceRefs...)}
		existing := false
		for _, prepared := range config.nativeContexts {
			existing = existing || proto.Equal(prepared, candidate)
		}
		if existing {
			continue
		}
		if err := s.upsertContextLedgerSegment(ctx, config.AttemptID, segment); err != nil {
			return nil, err
		}
		current = append(current, candidate)
	}
	if err := runtimev1.ValidateInputs(append(append([]*runtimev1.ContextInput(nil), config.nativeContexts...), current...),
		config.nativeInputFiles); err != nil {
		return nil, capabilityStateError("current native input exceeds its original bound", err)
	}
	return current, nil
}

func (s *ExternalRuntimeService) assignNativeInputs(request *ExternalRuntimeTurnRequest,
	native *cli.NativeTaskRequest, plugin *externalruntime.PluginTask,
) error {
	if err := runtimev1.ValidateInputs(request.ContextInputs, request.InputFiles); err != nil {
		return capabilityStateError("native input snapshot is invalid", err)
	}
	if plugin == nil {
		if err := cli.ValidateNativeInstructions(native.Command, request.ContextInputs); err != nil {
			return capabilityStateError("selected CLI cannot deliver the required native Profile instruction priority or size", err)
		}
	}
	native.InputsPrepared = true
	if request.SessionInput != nil {
		if plugin == nil && !cli.NativeApprovalSupported(native.Command) ||
			plugin != nil && !runtimev1.HasCapability(plugin.Descriptor, "session_input") {
			return capabilityStateError("selected CLI cannot await current session input", nil)
		}
		native.SessionInputRequired = true
		native.SessionInput = func(inputCtx context.Context, sessionID string) ([]*runtimev1.ContextInput, error) {
			inputs, err := request.SessionInput(inputCtx, sessionID)
			if err != nil {
				return nil, err
			}
			current := *request
			current.ContextInputs = append(append([]*runtimev1.ContextInput(nil), request.ContextInputs...), inputs...)
			if err := runtimev1.ValidateInputs(current.ContextInputs, current.InputFiles); err != nil {
				return nil, err
			}
			if err := s.validateNativeInputsLedger(inputCtx, current); err != nil {
				return nil, err
			}
			request.ContextInputs = current.ContextInputs
			return inputs, nil
		}
	}
	if plugin != nil {
		if (len(request.ContextInputs) != 0 && !runtimev1.HasCapability(plugin.Descriptor, "context_inputs")) ||
			(len(request.InputFiles) != 0 && !runtimev1.HasCapability(plugin.Descriptor, "input_files")) {
			return capabilityStateError("selected CLI has not declared the required input delivery", nil)
		}
	}
	for _, input := range request.ContextInputs {
		frozen := proto.Clone(input).(*runtimev1.ContextInput)
		if plugin == nil {
			native.ContextInputs = append(native.ContextInputs, frozen)
		} else {
			plugin.Request.ContextInputs = append(plugin.Request.ContextInputs, frozen)
		}
	}
	for _, file := range request.InputFiles {
		if plugin == nil && file.ContentType != "text/plain" {
			return capabilityStateError("selected builtin CLI has no verified native transport for this attachment MIME", nil)
		}
		frozen := proto.Clone(file).(*runtimev1.InputFile)
		if plugin == nil {
			native.InputFiles = append(native.InputFiles, frozen)
		} else {
			plugin.Request.InputFiles = append(plugin.Request.InputFiles, frozen)
		}
	}
	return nil
}

func (s *ExternalRuntimeService) validateNativeInputsLedger(ctx context.Context, request ExternalRuntimeTurnRequest) error {
	if len(request.ContextInputs)+len(request.InputFiles) != 0 && request.BeforeLaunch == nil {
		return capabilityStateError("native input requires its current resource authority", nil)
	}
	executorInput, err := s.nativeExecutorInstruction(ctx, request.ActorPTID, request.Snapshot)
	if err != nil {
		return err
	}
	if executorInput != nil {
		found := false
		for _, input := range request.ContextInputs {
			found = found || proto.Equal(input, executorInput)
		}
		if !found {
			return capabilityStateError("native input omitted the original executor instructions", nil)
		}
	}
	var attempt persistence.TurnAttempt
	if err := s.db.WithContext(ctx).Table("agent_turn_attempts AS attempts").
		Select("attempts.context_ledger").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS conversations ON conversations.id = turns.conversation_id").
		Where("attempts.id = ? AND turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? AND conversations.actor_ptid = ?",
			request.AttemptID, request.TurnID, request.ConversationID, request.AgentID, request.ActorPTID).
		Take(&attempt).Error; err != nil {
		return capabilityStateError("native input lacks its original attempt ledger", err)
	}
	if attempt.ContextLedger == "" && len(request.ContextInputs)+len(request.InputFiles) == 0 {
		return nil
	}
	var ledger model.ContextLedger
	if err := protojson.Unmarshal([]byte(attempt.ContextLedger), &ledger); err != nil ||
		ledger.AttemptId != request.AttemptID || ledger.TurnId != request.TurnID {
		return capabilityStateError("native input ledger identity is invalid", err)
	}
	hash, err := contextLedgerHash(&ledger)
	if err != nil || hash != ledger.PromptHash {
		return capabilityStateError("native input ledger integrity mismatch", err)
	}
	if limit := request.Snapshot.GetBudget().GetMaxInputTokens(); limit != 0 &&
		ledger.EstimatedInputTokens > limit {
		return turnRuntimeBudgetExhaustedWithLimit(request.TurnID, maxInputTokensExhaustedReason,
			fmt.Sprintf("%d", limit))
	}
	expected := make(map[string]int)
	add := func(kind string, refs []string, digest string) {
		// The deterministic proto preimage preserves reference order and
		// multiplicity; separators in an opaque source cannot collide.
		key, _ := runtimev1.InputHash(&runtimev1.ContextInput{Kind: kind, SourceRefs: refs, Sha256: digest})
		expected[key]++
	}
	for _, segment := range ledger.Segments {
		if segment.Decision != model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED {
			continue
		}
		if segment.DecisionReason == "native_input_file_prepared" {
			if segment.Type != model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_ATTACHMENT {
				return capabilityStateError("native file input ledger kind is invalid", nil)
			}
			add("file", segment.SourceRefs, segment.ContentHash)
		} else if kind := nativeContextKind(segment.Type); kind != "" &&
			segment.ContentHash != "" && segment.ContentHash != sha256Hex("") {
			add(kind, segment.SourceRefs, segment.ContentHash)
		}
	}
	consume := func(kind string, refs []string, digest string) error {
		key, _ := runtimev1.InputHash(&runtimev1.ContextInput{Kind: kind, SourceRefs: refs, Sha256: digest})
		if expected[key] == 0 {
			return capabilityStateError("native input differs from its original frozen source", nil)
		}
		expected[key]--
		return nil
	}
	for _, input := range request.ContextInputs {
		if input == nil {
			return capabilityStateError("native context input is missing", nil)
		}
		if err := consume(input.Kind, input.SourceRefs, input.Sha256); err != nil {
			return err
		}
	}
	for _, file := range request.InputFiles {
		digest, err := runtimev1.InputHash(file)
		if err != nil {
			return err
		}
		if err := consume("file", []string{"attachment:" + file.ResourceId}, digest); err != nil {
			return err
		}
	}
	for _, count := range expected {
		if count != 0 {
			return capabilityStateError("native input omitted an original frozen resource", nil)
		}
	}
	if len(expected) != 0 && request.BeforeLaunch == nil {
		return capabilityStateError("native input lacks current source authority", nil)
	}
	return nil
}

func (s *TurnService) validateExternalRuntimeInputAuthority(ctx context.Context, config *TurnConfig) error {
	// Existing runtime authority verifies current Agent and capability bindings.
	// Re-read captured objects through their original owner at actual launch.
	if len(config.nativeInputFiles) == 0 {
		return nil
	}
	if s.attachmentAdmission == nil {
		return capabilityStateError("native attachment authority is unavailable", nil)
	}
	current, err := s.attachmentAdmission.Admit(ctx, config.ActorID, config.ConversationID,
		config.Attachments, config.RuntimeCapabilities, config.RuntimeBudget)
	if err != nil {
		return err
	}
	temporary := *config
	temporary.AdmittedAttachments = current
	if err := s.prepareExternalRuntimeInputs(&temporary, &PromptAssemblyResult{}); err != nil {
		return err
	}
	if len(temporary.nativeInputFiles) != len(config.nativeInputFiles) {
		return capabilityStateError("native attachment selection changed", nil)
	}
	for index, file := range temporary.nativeInputFiles {
		if !proto.Equal(file, config.nativeInputFiles[index]) {
			return capabilityStateError(fmt.Sprintf("native attachment %s no longer matches its frozen original",
				strings.TrimSpace(file.ResourceId)), nil)
		}
	}
	return nil
}
