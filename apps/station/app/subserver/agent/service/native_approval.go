package service

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func nativeApprovalTool(request cli.NativeApprovalRequest) (string, error) {
	if request.Kind != "" {
		if _, err := cli.NativeRPCRequestIdentity(request.ID); err != nil || request.Method == "" ||
			len(request.Method) > 512 || len(request.Params) == 0 || len(request.Params) > 1024*1024 ||
			request.ThreadID == "" || request.TurnID == "" || request.ItemID == "" {
			return "", invalidToolRequest("native SDK approval request identity is invalid")
		}
		switch request.Kind {
		case "command_execution":
			return "native_command", nil
		case "file_change":
			return "native_file_change", nil
		default:
			return "", invalidToolRequest("native SDK approval kind is unsupported")
		}
	}
	var params struct {
		ThreadID string `json:"threadId"`
		TurnID   string `json:"turnId"`
		ItemID   string `json:"itemId"`
	}
	if _, err := cli.NativeRPCRequestIdentity(request.ID); err != nil ||
		len(request.Params) > 1024*1024 || json.Unmarshal(request.Params, &params) != nil ||
		request.ThreadID == "" || request.TurnID == "" || request.ItemID == "" ||
		request.ThreadID != params.ThreadID || request.TurnID != params.TurnID || request.ItemID != params.ItemID {
		return "", invalidToolRequest("native approval request identity is invalid")
	}
	switch request.Method {
	case "item/commandExecution/requestApproval":
		return "native_command", nil
	case "item/fileChange/requestApproval":
		return "native_file_change", nil
	default:
		return "", invalidToolRequest("native approval method is unsupported")
	}
}

type nativeApprovalChange struct {
	Path     string `json:"path"`
	MovePath string `json:"move_path"`
	NewPath  string `json:"newPath"`
	OldPath  string `json:"oldPath"`
}

type nativeApprovalParams struct {
	Command string `json:"command"`
	Item    *struct {
		Command string                 `json:"command"`
		Changes []nativeApprovalChange `json:"changes"`
	} `json:"item"`
	Changes      []nativeApprovalChange `json:"changes"`
	FileChanges  []nativeApprovalChange `json:"fileChanges"`
	FileChanges2 []nativeApprovalChange `json:"file_changes"`
}

// nativeApprovalBlacklistRule applies the same authoritative safety classifier
// as direct-model tools. The native request remains owned by its original CLI
// runtime: this only refuses the proposal and never dispatches a Station tool
// or creates another model call. Vendor cwd/root fields are intentionally not
// used as a fence here; the original resource registry owns containment.
func nativeApprovalBlacklistRule(request cli.NativeApprovalRequest, toolName string) string {
	var params nativeApprovalParams
	if json.Unmarshal(request.Params, &params) != nil {
		return "invalid_native_approval_params"
	}
	switch toolName {
	case "native_command":
		command := strings.TrimSpace(params.Command)
		if command == "" && params.Item != nil {
			command = strings.TrimSpace(params.Item.Command)
		}
		if command == "" {
			return ""
		}
		return intervention.DefaultBlacklistRule(intervention.Request{
			Body: intervention.BodyShell, Command: command,
		})
	case "native_file_change":
		changes := append([]nativeApprovalChange(nil), params.Changes...)
		if params.Item != nil {
			changes = append(changes, params.Item.Changes...)
		}
		changes = append(changes, params.FileChanges...)
		changes = append(changes, params.FileChanges2...)
		for _, change := range changes {
			for _, path := range []string{change.Path, change.MovePath, change.NewPath, change.OldPath} {
				if path == "" {
					continue
				}
				if rule := intervention.DefaultBlacklistRule(intervention.Request{
					Body: intervention.BodyWrite, Path: path,
				}); rule != "" {
					return rule
				}
			}
		}
	}
	return ""
}

// Native permissions reuse ToolCall and SubmitDecision. They never enter a
// Station/device execution queue; only the original native request receives
// the approved decision.
func (s *ToolDispatchService) authorizeNativeApprovalTx(tx *gorm.DB, proposal ToolBatchProposal,
	call AuthorizedToolProposal,
) (*toolCapabilityAuthorization, error) {
	if proposal.ResultConsumer != persistence.ToolResultConsumerNative || len(proposal.Calls) != 1 {
		return nil, invalidToolRequest("native permission requires its original single-call consumer")
	}
	record := &persistence.ToolCall{
		ActorID: proposal.ActorID, ConversationID: proposal.ConversationID, TurnID: proposal.TurnID,
		AttemptID: proposal.AttemptID, ToolBatchID: proposal.ToolBatchID, ToolCallID: call.ToolCallID,
		ToolName: call.ToolName, CapabilityID: call.CapabilityID, SchemaVersion: call.SchemaVersion,
		BindingID: call.BindingID, BindingRevision: call.BindingRevision,
		BoundedArguments: call.Arguments, ArgumentsHash: hashBytes(call.Arguments),
		ExecutionOwner: persistence.ToolOwnerNativeAgent,
	}
	if err := s.validateNativeApprovalAuthorityTx(tx, record); err != nil {
		return nil, err
	}
	return &toolCapabilityAuthorization{
		ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_NATIVE_AGENT,
		ManifestID:     call.BindingID, ManifestVersion: call.SchemaVersion, BindingID: call.BindingID,
		BindingRevision: call.BindingRevision, ReadinessSnapshotID: proposal.ReadinessSnapshotID,
		Risk: ToolRiskHigh, Policy: ToolPolicyManual, BoundedArguments: call.Arguments,
	}, nil
}

func (s *ToolDispatchService) validateNativeApprovalAuthorityTx(tx *gorm.DB, call *persistence.ToolCall) error {
	if s.nativeAuthority == nil || call == nil || call.ExecutionOwner != persistence.ToolOwnerNativeAgent ||
		call.ArgumentsHash != hashBytes(call.BoundedArguments) {
		return invalidToolState("native permission requires its original Turn authority")
	}
	return s.nativeAuthority(tx.Statement.Context, tx, call)
}

func (s *TurnService) validateNativeApprovalAuthority(ctx context.Context, tx *gorm.DB,
	call *persistence.ToolCall,
) error {
	var request cli.NativeApprovalRequest
	if json.Unmarshal(call.BoundedArguments, &request) != nil {
		return invalidToolRequest("native permission payload is invalid")
	}
	name, err := nativeApprovalTool(request)
	if err != nil || name != call.ToolName || call.CapabilityID != "native.approval" ||
		call.SchemaVersion != nativeApprovalSchema(request) {
		return invalidToolRequest("native permission method or source changed")
	}
	if rule := nativeApprovalBlacklistRule(request, name); rule != "" {
		return invalidToolRequest("native permission is blocked by security policy")
	}
	key, _ := cli.NativeRPCRequestIdentity(request.ID)
	if call.ToolCallID != "native_approval_"+hashString(call.AttemptID + "\x00" + key)[:32] {
		return invalidToolState("native permission request identity changed")
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ? AND ended_at IS NULL AND attempt_index = "+
		"(SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
		call.AttemptID, call.TurnID, call.TurnID).First(&attempt).Error; err != nil {
		return capabilityStateError("native permission attempt is no longer active", err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
	if err != nil || !isNativeCLISnapshot(snapshot) {
		return capabilityStateError("native permission has no admitted CLI snapshot", err)
	}
	if request.Kind != "" {
		var provider persistence.AgentProvider
		if err := tx.First(&provider, "id = ?", snapshot.GetProviderRecordId()).Error; err != nil {
			return capabilityStateError("native SDK approval original configuration is unavailable", err)
		}
		adapter, ok := runtimeAdapters.resolve(provider.Protocol)
		if !ok || !runtimev1.HasCapability(adapter.descriptor, "native_approval") {
			return capabilityStateError("selected runtime cannot intercept native approval", nil)
		}
	}
	version, err := strconv.ParseUint(snapshot.GetProviderConfigVersion(), 10, 64)
	if err != nil || version == 0 || call.BindingID != snapshot.GetProviderRecordId() ||
		call.BindingRevision != version {
		return capabilityStateError("native permission executor configuration changed", err)
	}
	var conversation persistence.Conversation
	if err := tx.Where("id = ? AND actor_ptid = ?", call.ConversationID, call.ActorID).
		First(&conversation).Error; err != nil {
		return capabilityStateError("native permission Conversation is unavailable", err)
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(conversation.RuntimeBinding)
	if err != nil || binding.GetExternalSessionId() != request.ThreadID ||
		binding.GetExternalSessionEpoch() != snapshot.GetExternalSessionEpoch() {
		return capabilityStateError("native permission session binding changed", err)
	}
	config := &TurnConfig{
		ActorID: call.ActorID, AgentID: conversation.AgentID, ConversationID: conversation.ID,
		TurnID: call.TurnID, AttemptID: call.AttemptID, Provider: snapshot.GetProviderId(),
		Model: snapshot.GetModelId(), RuntimeProfileID: snapshot.GetRuntimeProfileId(),
		ExecutionSelection: snapshot.GetExecutionSelection(), RuntimeBudget: snapshot.GetBudget(),
	}
	return s.validatePinnedRuntimeAuthorityWithDB(ctx, tx, config, providerRuntimeAuthorityCurrent)
}

func (s *TurnService) dispatchExternalRuntimeApproval(ctx context.Context, original *TurnConfig,
	request cli.NativeApprovalRequest,
) (approved bool, resultErr error) {
	if original == nil || s.toolDispatch == nil {
		return false, invalidToolState("native approval owner is unavailable")
	}
	name, err := nativeApprovalTool(request)
	if err != nil {
		return false, err
	}
	if rule := nativeApprovalBlacklistRule(request, name); rule != "" {
		// Return a business refusal to the same native RPC owner. The kernel
		// classification is absolute and must not become another Station
		// tool proposal or a human-rememberable grant.
		return false, nil
	}
	config := *original
	if err := s.validatePinnedRuntimeAuthority(ctx, &config); err != nil {
		return false, err
	}
	outcome, err := s.dispatchNativePermissionHook(ctx, &config, request, name)
	if err != nil || outcome.GetDecision() == "deny" {
		return false, err
	}
	version, err := strconv.ParseUint(config.reviewRuntimeSnapshot.GetProviderConfigVersion(), 10, 64)
	if err != nil || version == 0 {
		return false, invalidToolState("native approval executor version is invalid")
	}
	body, err := json.Marshal(request)
	if err != nil {
		return false, err
	}
	key, _ := cli.NativeRPCRequestIdentity(request.ID)
	callID := "native_approval_" + hashString(config.AttemptID + "\x00" + key)[:32]
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	var source persistence.TurnAttempt
	if err := db.WithContext(ctx).Select("readiness_snapshot_id").
		Where("id = ? AND turn_id = ?", config.AttemptID, config.TurnID).First(&source).Error; err != nil {
		return false, err
	}
	unlock, err := s.lockTurnExecutionOwnership(ctx, config.TurnID)
	if err != nil {
		return false, err
	}
	var iteration uint32
	err = db.WithContext(ctx).Model(&persistence.ToolBatch{}).
		Where("turn_id = ? AND attempt_id = ? AND result_consumer = ?", config.TurnID, config.AttemptID, persistence.ToolResultConsumerNative).
		Select("COALESCE(MAX(iteration), 0)").Scan(&iteration).Error
	if err != nil {
		unlock()
		return false, err
	}
	iteration++
	batchID := stableToolBatchID(config.TurnID, config.AttemptID, int(iteration))
	proposal := ToolBatchProposal{
		ActorID: config.ActorID, AgentID: config.AgentID, ConversationID: config.ConversationID,
		TurnID: config.TurnID, AttemptID: config.AttemptID, ToolBatchID: batchID,
		Provider: config.Provider, Model: config.Model, Iteration: iteration,
		ReadinessSnapshotID: source.ReadinessSnapshotID, ResultConsumer: persistence.ToolResultConsumerNative,
		Deadline: time.Now().UTC().Add(localToolTimeout),
		Calls: []AuthorizedToolProposal{{
			ToolCallID: callID, ToolName: name, CapabilityID: "native.approval", SchemaVersion: nativeApprovalSchema(request),
			BindingID: config.ExecutionSelection.GetRecordId(), BindingRevision: version,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_NATIVE_AGENT, Arguments: body,
			approvalContext: outcome.AdditionalContext,
		}},
	}
	entry := toolCallEntry{ProviderCallID: callID, ToolName: name, Arguments: string(body)}
	callsJSON, err := marshalProviderToolCalls([]toolCallEntry{entry})
	if err != nil {
		unlock()
		return false, err
	}
	event := TurnEvent{Type: "tool_call", ToolCallID: callID, ToolName: name, Arguments: string(body), Iteration: int(iteration)}
	decisions, _, err := s.toolDispatch.proposeAuthorizedBatchWithProjection(ctx, proposal, func(tx *gorm.DB) error {
		actual, err := readAgentHookToolJudgementTx(tx, &config, nativePermissionHookPayload(&config, request, name, key))
		if err != nil || !proto.Equal(actual, outcome) {
			return hookConflict("native approval context differs from its original permission Hook")
		}
		state, err := loadToolLoopBudgetStateTx(tx, config.TurnID)
		if err != nil {
			return err
		}
		if err := state.admit(config.TurnID, config.RuntimeBudget, []toolCallEntry{entry}); err != nil {
			return err
		}
		return s.persistToolCallProjectionTx(tx, &config, config.TurnID, "", callsJSON, []TurnEvent{event})
	})
	unlock()
	if err != nil {
		return false, err
	}
	defer func() {
		if resultErr != nil {
			cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			resultErr = errors.Join(resultErr, s.toolDispatch.withdrawNativeApproval(cleanupCtx, proposal))
		}
	}()
	if s.convService != nil {
		s.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
	}
	emitLiveTurnEvent(ctx, &config, config.TurnID, event)
	for _, decision := range decisions {
		if err := s.emitTurnEvent(ctx, &config, config.TurnID, toolDecisionTurnEvent(decision, int(iteration))); err != nil {
			return false, err
		}
	}
	return s.toolDispatch.awaitNativeApproval(ctx, proposal)
}

func (s *ToolDispatchService) withdrawNativeApproval(ctx context.Context, proposal ToolBatchProposal) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND conversation_id = ?", proposal.TurnID, proposal.ConversationID).First(&turn).Error; err != nil {
			return err
		}
		now := s.now()
		result := tx.Model(&persistence.ToolCall{}).Where(
			"actor_id = ? AND turn_id = ? AND attempt_id = ? AND tool_call_id = ? AND execution_owner = ? AND status = ?",
			proposal.ActorID, proposal.TurnID, proposal.AttemptID, proposal.Calls[0].ToolCallID,
			persistence.ToolOwnerNativeAgent, persistence.ToolCallStatusWaitingApproval).
			Updates(map[string]any{"status": persistence.ToolCallStatusCancelled,
				"error_code": "native_request_cancelled", "ended_at": now, "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 0 {
			return blockToolBatchTx(tx, proposal.ToolBatchID, now)
		}
		return nil
	})
}

func (s *ToolDispatchService) awaitNativeApproval(ctx context.Context, proposal ToolBatchProposal) (bool, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		var approved, decided bool
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := lockNativeToolTurnTx(tx, proposal); err != nil {
				return err
			}
			var call persistence.ToolCall
			if err := tx.Where("actor_id = ? AND turn_id = ? AND attempt_id = ? AND tool_call_id = ?",
				proposal.ActorID, proposal.TurnID, proposal.AttemptID, proposal.Calls[0].ToolCallID).First(&call).Error; err != nil {
				return err
			}
			switch call.Status {
			case persistence.ToolCallStatusApproved:
				if call.ExecutionDeadline == nil || !call.ExecutionDeadline.After(s.now()) {
					return invalidToolState("native approval has expired")
				}
				if err := s.validateNativeApprovalAuthorityTx(tx, &call); err != nil {
					return err
				}
				approved, decided = true, true
			case persistence.ToolCallStatusDenied, persistence.ToolCallStatusExpired:
				decided = true
			case persistence.ToolCallStatusWaitingApproval:
				if call.ExecutionDeadline == nil || !call.ExecutionDeadline.After(s.now()) {
					return invalidToolState("native approval has expired")
				}
			case persistence.ToolCallStatusCancelled:
				return context.Canceled
			default:
				return errors.New("native approval no longer belongs to the active request")
			}
			return nil
		})
		if err != nil || decided {
			return approved, err
		}
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-ticker.C:
		}
	}
}
