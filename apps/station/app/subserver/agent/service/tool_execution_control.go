package service

import (
	"encoding/json"
	"math"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Execution control is a projection of the original dispatch and Turn facts.
// The authenticated, device-signed pull never creates another execution owner.
func (s *ToolDispatchService) clientExecutionControlsTx(
	tx *gorm.DB,
	actorPTID, deviceID, sessionID string,
	executions []*model.ClientCapabilityExecutionState,
	notifications *[]clientLeaseExpiredTurn,
	now time.Time,
) ([]*model.ClientCapabilityExecutionControl, error) {
	if len(executions) > maxCapabilityPullLimit {
		return nil, invalidToolRequest("too many active execution reports")
	}
	controls := make([]*model.ClientCapabilityExecutionControl, 0, len(executions))
	seen := make(map[string]bool, len(executions))
	for _, state := range executions {
		if state == nil || strings.TrimSpace(state.GetRequestId()) == "" || seen[state.GetRequestId()] {
			return nil, invalidToolRequest("execution report requires a distinct request_id")
		}
		seen[state.GetRequestId()] = true
		if state.GetStdoutTotalBytes() > math.MaxInt64 || state.GetStderrTotalBytes() > math.MaxInt64 {
			return nil, invalidToolRequest("execution byte count exceeds storage range")
		}
		var outbox persistence.ToolDispatchOutbox
		if err := tx.Where("request_id = ? AND actor_id = ? AND target_device_id = ? AND capability_session_id = ?",
			state.GetRequestId(), actorPTID, deviceID, sessionID).First(&outbox).Error; err != nil {
			return nil, notFoundToolError("owned capability execution", err)
		}
		var envelope model.ClientCapabilityRequest
		if err := proto.Unmarshal(outbox.Envelope, &envelope); err != nil {
			return nil, internalToolError("decode execution control source", err)
		}
		if state.GetToolCallId() != envelope.GetToolCallId() ||
			state.GetFencingToken() != envelope.GetFencingToken() ||
			state.GetDispatchSequence() != envelope.GetDispatchSequence() ||
			state.GetPayloadHash() != envelope.GetPayloadHash() {
			return nil, unauthorizedToolRequest("execution report does not match its dispatch")
		}
		var call persistence.ToolCall
		if err := tx.Where("tool_call_id = ? AND actor_id = ?", state.GetToolCallId(), actorPTID).
			First(&call).Error; err != nil {
			return nil, notFoundToolError("execution tool call", err)
		}
		var turn persistence.AgentTurn
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND conversation_id = ?", call.TurnID, call.ConversationID).
			First(&turn).Error; err != nil {
			return nil, notFoundToolError("execution turn", err)
		}
		if err := tx.Where("id = ? AND actor_id = ?", call.ID, actorPTID).First(&call).Error; err != nil {
			return nil, notFoundToolError("current execution tool call", err)
		}
		input, err := decodeAgentHookToolInput(call.HookInput)
		if err != nil {
			return nil, err
		}
		if state.GetExecutionJoined() {
			if input == nil || !proto.Equal(input, envelope.GetHookInput()) ||
				call.FencingToken != state.GetFencingToken() ||
				call.DispatchSequence != state.GetDispatchSequence() || call.PayloadHash != state.GetPayloadHash() {
				return nil, unauthorizedToolRequest("joined Hook execution differs from its original dispatch")
			}
			var receipts int64
			if err := tx.Model(&persistence.ToolReceiptAttempt{}).Where(
				"request_id = ? AND tool_call_id = ? AND fencing_token = ? AND payload_hash = ? AND accepted = ? AND status IN ?",
				state.GetRequestId(), call.ToolCallID, call.FencingToken, call.PayloadHash, true,
				[]string{
					model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_APPLIED.String(),
					model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_FAILED.String(),
					model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_RECONCILED_UNKNOWN.String(),
				}).Count(&receipts).Error; err != nil {
				return nil, internalToolError("read original Hook terminal receipt", err)
			}
			if receipts == 0 {
				return nil, invalidToolState("joined Hook execution requires its accepted terminal receipt")
			}
			if err := tx.Model(&persistence.ToolCall{}).Where(
				"id = ? AND fencing_token = ? AND dispatch_sequence = ? AND payload_hash = ? AND client_execution_joined_at IS NULL",
				call.ID, call.FencingToken, call.DispatchSequence, call.PayloadHash).
				Update("client_execution_joined_at", now).Error; err != nil {
				return nil, internalToolError("record original Hook device join", err)
			}
		}
		reason := ""
		switch {
		case outbox.InvalidatedAt != nil || call.FencingToken != state.GetFencingToken() ||
			call.DispatchSequence != state.GetDispatchSequence() || call.PayloadHash != state.GetPayloadHash():
			reason = "dispatch_retired"
		case turn.Status != string(domain.TurnStatusRunning) && turn.Status != string(domain.TurnStatusWaitingLocalTool):
			reason = "turn_" + turn.Status
		case call.Status != persistence.ToolCallStatusPrepared && call.Status != persistence.ToolCallStatusDispatchCommitted:
			reason = "tool_" + call.Status
		}
		if reason == "" && input != nil {
			reason = s.hookToolCallerStopReason(input.HookRunId)
		}
		if reason == "" && (state.GetStdoutTotalBytes() > call.StdoutTotalBytes ||
			state.GetStderrTotalBytes() > call.StderrTotalBytes) {
			if state.GetStdoutTotalBytes() < call.StdoutTotalBytes || state.GetStderrTotalBytes() < call.StderrTotalBytes {
				return nil, invalidToolRequest("execution byte counts cannot regress")
			}
			// Turn first, then a conditional ToolCall write. Pull's lease lock
			// has already been released; receipt lock order cannot deadlock here.
			write := tx.Model(&persistence.ToolCall{}).Where(
				"id = ? AND actor_id = ? AND fencing_token = ? AND dispatch_sequence = ? AND payload_hash = ? "+
					"AND stdout_total_bytes = ? AND stderr_total_bytes = ? AND status IN ?",
				call.ID, actorPTID, state.GetFencingToken(), state.GetDispatchSequence(), state.GetPayloadHash(),
				call.StdoutTotalBytes, call.StderrTotalBytes,
				[]string{persistence.ToolCallStatusPrepared, persistence.ToolCallStatusDispatchCommitted}).
				Updates(map[string]interface{}{"stdout_total_bytes": state.GetStdoutTotalBytes(),
					"stderr_total_bytes": state.GetStderrTotalBytes()})
			if write.Error != nil {
				return nil, internalToolError("persist execution counts", write.Error)
			}
			if write.RowsAffected == 1 {
				if s.conversations == nil {
					return nil, invalidToolState("execution progress requires conversation event owner")
				}
				progress, err := (protojson.MarshalOptions{UseProtoNames: true, EmitUnpopulated: true}).Marshal(state)
				if err != nil {
					return nil, internalToolError("encode execution progress", err)
				}
				event := TurnEvent{Type: "progress", Stage: "client_execution",
					TurnID: call.TurnID, AttemptID: call.AttemptID, ConversationID: call.ConversationID,
					AgentID: turn.AgentID, ToolCallID: call.ToolCallID, ToolName: call.ToolName,
					ExecutionProgress: progress}
				payload, err := json.Marshal(event)
				if err != nil {
					return nil, internalToolError("encode execution event", err)
				}
				if _, err := s.conversations.persistTurnEventTx(tx, call.ConversationID, call.TurnID,
					call.AttemptID, "progress", payload, now); err != nil {
					return nil, internalToolError("persist execution event", err)
				}
				*notifications = append(*notifications, clientLeaseExpiredTurn{
					conversationID: call.ConversationID, turnID: call.TurnID})
			}
		}
		controls = append(controls, &model.ClientCapabilityExecutionControl{
			Execution:     proto.Clone(state).(*model.ClientCapabilityExecutionState),
			StopRequested: reason != "",
			Reason:        reason,
		})
	}
	return controls, nil
}
