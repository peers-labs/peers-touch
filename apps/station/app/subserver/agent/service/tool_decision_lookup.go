package service

import (
	"errors"
	"net/http"

	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Reads the original ToolDecisionCommand acknowledgement without replay
// delivery accounting, expiry reconciliation, claim creation, or execution.
func lookupToolDecisionCommandTx(
	tx *gorm.DB, actorID string, decision *model.AgentToolDecisionCommand,
	result *model.LookupAgentCommandResponse,
) error {
	request := decision.GetRequest()
	if err := validateDecisionRequest(actorID, request); err != nil {
		return err
	}
	if decision.GetTurnId() == "" {
		return invalidToolRequest("decision Turn identity is required")
	}
	var call persistence.ToolCall
	if err := tx.Where("actor_id = ? AND conversation_id = ? AND turn_id = ? AND tool_call_id = ? AND approval_id = ?",
		actorID, decision.GetConversationId(), decision.GetTurnId(),
		request.GetToolCallId(), request.GetApprovalId()).First(&call).Error; err != nil {
		return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "tool decision target not found", err)
	}
	hash := decisionPayloadHash(request)
	if hash != request.GetPayloadHash() {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
		return nil
	}
	var stored persistence.ToolDecisionCommand
	err := tx.Where("actor_id = ? AND idempotency_key = ?", actorID, request.GetIdempotencyKey()).First(&stored).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return internalToolError("read original tool decision acknowledgement", err)
	}
	if stored.PayloadHash != hash || stored.ToolCallID != call.ToolCallID || stored.ApprovalID != call.ApprovalID {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
		return nil
	}
	receipt := &model.SubmitToolApprovalDecisionResponse{}
	if err := proto.Unmarshal(stored.Acknowledgement, receipt); err != nil {
		return internalToolError("decode original tool decision acknowledgement", err)
	}
	result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED
	result.Receipt = &model.LookupAgentCommandResponse_Decision{Decision: receipt}
	return nil
}
