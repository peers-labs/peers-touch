package service

import (
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Native results settle only existing native permission calls. Activities
// without such a call remain observations; no command is reconstructed or run.
func (s *TurnService) persistNativeItemResult(ctx context.Context, config *TurnConfig,
	event *cli.NativeItemEvent,
) error {
	item, err := cli.DecodeNativeItem(event)
	if err != nil || !item.Complete ||
		(item.Kind != "command_execution" && item.Kind != "file_change") {
		return err
	}
	if s.toolDispatch == nil || s.convService == nil || config == nil {
		return invalidToolState("native item has no original result owner")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var publishedEvents []TurnEvent
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND conversation_id = ?", config.TurnID, config.ConversationID).First(&turn).Error; err != nil {
			return err
		}
		if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
			return invalidToolState("native item Turn is no longer active")
		}
		var attempt persistence.TurnAttempt
		if err := tx.Select("id").Where("id = ? AND turn_id = ? AND ended_at IS NULL AND attempt_index = "+
			"(SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
			config.AttemptID, config.TurnID, config.TurnID).First(&attempt).Error; err != nil {
			return capabilityStateError("native item attempt is no longer active", err)
		}
		current := *config
		if err := s.validatePinnedRuntimeAuthorityWithDB(ctx, tx, &current, providerRuntimeAuthorityCurrent); err != nil {
			return err
		}
		var conversation persistence.Conversation
		if err := tx.Where("id = ? AND actor_ptid = ?", config.ConversationID, config.ActorID).First(&conversation).Error; err != nil {
			return err
		}
		binding, err := persistence.UnmarshalConversationRuntimeBinding(conversation.RuntimeBinding)
		if err != nil || binding.GetExternalSessionId() != item.ThreadID {
			return invalidToolState("native result belongs to another original session")
		}
		var calls []persistence.ToolCall
		if err := tx.Where("actor_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ? AND execution_owner = ?",
			config.ActorID, config.ConversationID, config.TurnID, config.AttemptID, persistence.ToolOwnerNativeAgent).
			Order("created_at ASC, id ASC").Find(&calls).Error; err != nil {
			return err
		}
		type matchingCall struct {
			call    *persistence.ToolCall
			request cli.NativeApprovalRequest
			direct  bool
		}
		var matches []matchingCall
		for index := range calls {
			call := &calls[index]
			var request cli.NativeApprovalRequest
			if json.Unmarshal(call.BoundedArguments, &request) != nil {
				return invalidToolState("native permission source is invalid")
			}
			if request.ThreadID != item.ThreadID || request.TurnID != item.TurnID || request.ItemID != item.ItemID {
				continue
			}
			name, err := nativeApprovalTool(request)
			if err != nil || (name == "native_command") != (item.Kind == "command_execution") {
				return invalidToolState("native result changed the original permission method")
			}
			var params struct {
				ApprovalID string `json:"approvalId"`
				Kind       string `json:"kind"`
			}
			if request.Kind == "" && json.Unmarshal(request.Params, &params) != nil {
				return invalidToolState("native permission parameters are invalid")
			}
			matches = append(matches, matchingCall{call: call, request: request,
				direct: request.Kind == "" && params.ApprovalID == "" && (params.Kind == "" || params.Kind == "command")})
		}
		for _, match := range matches {
			call := match.call
			if call.Status == persistence.ToolCallStatusWaitingApproval {
				return invalidToolState("native item completed before its permission decision")
			}
			if !call.Approved {
				// A declined item is an observation of the original refusal,
				// never an execution receipt.
				if len(matches) == 1 && item.Status == "completed" {
					return invalidToolState("native item completed despite its denied permission")
				}
				continue
			}
			if err := s.toolDispatch.validateNativeApprovalAuthorityTx(tx, call); err != nil {
				return err
			}
			status, callStatus, scope, errorCode := persistence.ToolReceiptStatusApplied,
				persistence.ToolCallStatusSucceeded, "item", ""
			if item.Status == "declined" {
				// Permission was granted, but the original CLI did not execute
				// the item. Preserve refusal separately from execution failure.
				status, callStatus, errorCode = persistence.ToolReceiptStatusDenied,
					persistence.ToolCallStatusDenied, "native_item_declined"
			} else if item.Status != "completed" {
				status, callStatus, errorCode = persistence.ToolReceiptStatusFailed,
					persistence.ToolCallStatusFailed, "native_item_"+item.Status
			}
			if len(matches) != 1 || !match.direct {
				// One parent completion cannot prove a callback/subcommand's
				// individual side effect. Retain its evidence without success.
				status, callStatus, scope, errorCode = persistence.ToolReceiptStatusReconciledUnknown,
					persistence.ToolCallStatusUnknownSideEffect, "approval_unknown", "native_item_has_no_callback_outcome"
			}
			body, err := json.Marshal(struct {
				ToolName  string               `json:"toolName"`
				Scope     string               `json:"outcome_scope"`
				Status    string               `json:"status"`
				RequestID json.RawMessage      `json:"approval_request_id"`
				Item      *cli.NativeItemEvent `json:"native_item"`
			}{call.ToolName, scope, item.Status, match.request.ID, event})
			if err != nil {
				return err
			}
			digest := hashBytes(body)
			if call.ResultPersisted {
				var result persistence.ToolResult
				if err := tx.Where("id = ? AND tool_call_id = ? AND turn_id = ? AND attempt_id = ?",
					call.ResultID, call.ToolCallID, config.TurnID, config.AttemptID).First(&result).Error; err != nil ||
					result.PayloadHash != digest || hashBytes(result.BoundedResult) != digest {
					return invalidToolState("native item result replay changed its original evidence")
				}
				continue
			}
			if call.Status != persistence.ToolCallStatusApproved {
				return invalidToolState("native item has no live original approval")
			}
			_, err = s.toolDispatch.commitNewToolResultTx(tx, call, toolTerminalResult{
				ID:     "native_result_" + hashString(call.AttemptID + "\x00" + call.ToolCallID)[:32],
				Status: status, CallStatus: callStatus, PayloadHash: digest, BoundedResult: body, ErrorCode: errorCode,
			}, time.Now().UTC())
			if err != nil {
				return err
			}
			resultEvent := TurnEvent{
				Type: "tool_result", TurnID: config.TurnID, ConversationID: config.ConversationID,
				AgentID: config.AgentID, AttemptID: config.AttemptID,
				ToolCallID: call.ToolCallID, ToolName: call.ToolName, Result: string(body),
				Error: errorCode,
			}
			payload, err := json.Marshal(resultEvent)
			if err != nil {
				return err
			}
			resultEvent.Seq, err = s.convService.persistTurnEventTx(tx, config.ConversationID,
				config.TurnID, config.AttemptID, resultEvent.Type, payload, time.Now().UTC())
			if err != nil {
				return err
			}
			publishedEvents = append(publishedEvents, resultEvent)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if len(publishedEvents) != 0 {
		s.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
	}
	for _, event := range publishedEvents {
		emitLiveTurnEvent(ctx, config, config.TurnID, event)
	}
	return nil
}
