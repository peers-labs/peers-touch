package service

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"strings"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

const cancelQueuedTurnCommand = "cancel_queued_turn"

// LookupCommand reads the original mutation owners. It never dispatches or
// preflights a request, so a lost acknowledgement cannot execute another Turn.
func (s *TurnAdmissionService) LookupCommand(
	ctx context.Context, actorID string, request *model.LookupAgentCommandRequest,
) (*model.LookupAgentCommandResponse, error) {
	actorID = strings.TrimSpace(actorID)
	command := request.GetCommand()
	if command.GetConversation() != nil {
		db, err := s.getDB(ctx)
		if err != nil {
			return nil, err
		}
		return lookupConversationCommand(ctx, db, actorID, command)
	}
	if command.GetCreate() != nil {
		db, err := s.getDB(ctx)
		if err != nil {
			return nil, err
		}
		return lookupAgentCreationCommand(ctx, db, actorID, command)
	}
	if command.GetMutate() != nil {
		db, err := s.getDB(ctx)
		if err != nil {
			return nil, err
		}
		return lookupAgentMutationCommand(ctx, db, actorID, command)
	}
	conversationID, innerKey, kind, inner := agentCommandIdentity(command)
	if actorID == "" || command == nil || conversationID == "" || innerKey == "" ||
		command.GetCommandId() != innerKey {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"complete Agent command and matching original idempotency key are required", nil)
	}
	wrapper, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	if err != nil {
		return nil, admissionInternal("encode Agent command identity", err)
	}
	input, err := proto.MarshalOptions{Deterministic: true}.Marshal(inner)
	if err != nil {
		return nil, admissionInternal("encode original Agent request identity", err)
	}
	hash := sha256.Sum256(wrapper)
	result := &model.LookupAgentCommandResponse{
		CommandId: innerKey, CommandPayloadSha256: hash[:],
		State:   model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND,
		Command: proto.Clone(command).(*model.AgentCommand),
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Same row as enqueue/edit/cancel/control: coherent absence and barrier
		// receipt, with ownership before both replay and lifecycle.
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ?", conversationID, actorID).
			First(&conversation).Error; err != nil {
			return errcode.New(errcode.AgentNotFound, http.StatusNotFound, "conversation not found", err)
		}
		if decision := command.GetDecision(); decision != nil {
			return lookupToolDecisionCommandTx(tx, actorID, decision, result)
		}
		if kind == "" {
			receipt, err := findAdmissionReplay(tx, &conversation, innerKey, sha256BytesHex(input))
			if err != nil {
				if isAgentCommandConflict(err) {
					result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
					return nil
				}
				return err
			}
			if receipt != nil {
				result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED
				result.Receipt = &model.LookupAgentCommandResponse_Submit{Submit: receipt}
			}
			return nil
		}
		var stored persistence.RevisionCommand
		err := tx.Where("ptid = ? AND command_kind = ? AND idempotency_key = ?",
			actorID, kind, innerKey).First(&stored).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return admissionInternal("read original Agent command receipt", err)
		}
		if stored.PayloadHash != sha256BytesHex(input) {
			result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
			return nil
		}
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED
		var receipt proto.Message
		switch kind {
		case editQueuedTurnCommand:
			value := &model.EditQueuedTurnResponse{}
			result.Receipt, receipt = &model.LookupAgentCommandResponse_Edit{Edit: value}, value
		case cancelQueuedTurnCommand:
			value := &model.CancelQueuedTurnResponse{}
			result.Receipt, receipt = &model.LookupAgentCommandResponse_Cancel{Cancel: value}, value
		case controlTurnQueueCommand:
			value := &model.ControlTurnQueueResponse{}
			result.Receipt, receipt = &model.LookupAgentCommandResponse_Control{Control: value}, value
		}
		if err := protojson.Unmarshal([]byte(stored.ResponseJSON), receipt); err != nil {
			return admissionInternal("decode original Agent command receipt", err)
		}
		if result.GetControl() != nil &&
			result.GetControl().GetStatus() == model.TurnQueueControlStatus_TURN_QUEUE_CONTROL_STATUS_PENDING {
			result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_ACCEPTED_PENDING
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func agentCommandIdentity(command *model.AgentCommand) (string, string, string, proto.Message) {
	switch request := command.GetRequest().(type) {
	case *model.AgentCommand_Submit:
		return request.Submit.GetConversationId(), request.Submit.GetClientIdempotencyKey(), "", request.Submit
	case *model.AgentCommand_Edit:
		return request.Edit.GetConversationId(), request.Edit.GetIdempotencyKey(), editQueuedTurnCommand, request.Edit
	case *model.AgentCommand_Cancel:
		return request.Cancel.GetConversationId(), request.Cancel.GetIdempotencyKey(), cancelQueuedTurnCommand, request.Cancel
	case *model.AgentCommand_Control:
		return request.Control.GetConversationId(), request.Control.GetIdempotencyKey(), controlTurnQueueCommand, request.Control
	case *model.AgentCommand_Decision:
		return request.Decision.GetConversationId(), request.Decision.GetRequest().GetIdempotencyKey(), "tool_decision", request.Decision
	default:
		return "", "", "", nil
	}
}

func isAgentCommandConflict(err error) bool {
	var typed *errcode.BizError
	return errors.As(err, &typed) && typed.Code == errcode.AgentIdempotencyConflict
}
