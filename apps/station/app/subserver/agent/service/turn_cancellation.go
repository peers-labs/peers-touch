package service

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

// RequestCancelTurn uses the original Turn transaction for both current-Turn
// intent and a native resource's immutable conversation/attempt expectation.
func (s *TurnService) RequestCancelTurn(ctx context.Context, ptid string,
	request *model.CancelTurnRequest,
) (*model.CancelTurnResponse, error) {
	if strings.TrimSpace(ptid) == "" || request == nil ||
		strings.TrimSpace(request.GetTurnId()) == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"ptid and turn_id are required", nil)
	}
	if expected := request.GetExpectedAttempt(); expected != nil &&
		(strings.TrimSpace(expected.GetConversationId()) == "" ||
			strings.TrimSpace(expected.GetAttemptId()) == "") {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"expected_attempt requires conversation_id and attempt_id", nil)
	}
	turnID := strings.TrimSpace(request.GetTurnId())
	result, err := s.cancelTurnWithResult(ctx, "", turnID, "", "",
		strings.TrimSpace(ptid), request.GetExpectedAttempt())
	if err != nil {
		return nil, err
	}
	if result.Cancelled && result.registration.cancel != nil {
		result.registration.cancel(errExplicitUserCancellation)
	}
	return result.Response, nil
}

func cancellationScopeConflict() error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusConflict,
		"original cancellation attempt does not match the current Turn", nil)
}

func exactCancellationAttemptTx(tx *gorm.DB, turn *persistence.AgentTurn,
	expected *model.CancelTurnExpectedAttempt,
) (*persistence.TurnAttempt, error) {
	if turn.ConversationID != expected.GetConversationId() {
		return nil, cancellationScopeConflict()
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("turn_id = ?", turn.ID).Order("attempt_index DESC").
		First(&attempt).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, cancellationScopeConflict()
		}
		return nil, err
	}
	if attempt.ID != expected.GetAttemptId() || attempt.TurnID != turn.ID {
		return nil, cancellationScopeConflict()
	}
	return &attempt, nil
}

func originalCancellationEventTx(tx *gorm.DB, turn *persistence.AgentTurn,
	attempt *persistence.TurnAttempt,
) (TurnEvent, error) {
	if turn.EndedAt == nil || turn.TerminalReason != "cancelled_by_user" ||
		attempt.Status != string(domain.TurnStatusCancelled) || attempt.EndedAt == nil {
		return TurnEvent{}, cancellationScopeConflict()
	}
	var events []persistence.TurnEvent
	if err := tx.Where("turn_id = ? AND attempt_id = ? AND event_type = ?", turn.ID, attempt.ID, "cancelled").
		Limit(2).Find(&events).Error; err != nil {
		return TurnEvent{}, err
	}
	if len(events) != 1 {
		return TurnEvent{}, cancellationScopeConflict()
	}
	row := events[0]
	var event TurnEvent
	if row.EventSeq <= 0 || row.ConversationID != turn.ConversationID ||
		row.AttemptID != attempt.ID || json.Unmarshal([]byte(row.Payload), &event) != nil ||
		event.Type != "cancelled" || event.ConversationID != turn.ConversationID ||
		event.TurnID != turn.ID || event.AttemptID != attempt.ID ||
		event.AgentID != turn.AgentID || event.Stage != "turn_cancelled" ||
		event.Error != "cancelled_by_user" {
		return TurnEvent{}, cancellationScopeConflict()
	}
	var outcome model.ErrorPayload
	if protojson.Unmarshal(event.OutcomeError, &outcome) != nil ||
		!proto.Equal(&outcome, errcode.NewLifecycleCancelledPayload("turn", turn.ID)) {
		return TurnEvent{}, cancellationScopeConflict()
	}
	event.Seq = row.EventSeq
	return event, nil
}

func cancellationTurnProjection(turn *persistence.AgentTurn, ptid string) *model.AgentTurn {
	status := model.AgentTurnStatus(model.AgentTurnStatus_value["AGENT_TURN_STATUS_"+strings.ToUpper(turn.Status)])
	result := &model.AgentTurn{
		TurnId: turn.ID, ConversationId: turn.ConversationID, Ptid: ptid,
		AgentId: turn.AgentID, Status: status, TerminalReason: turn.TerminalReason,
	}
	if turn.EndedAt != nil {
		result.EndedAt = timestamppb.New(*turn.EndedAt)
	}
	return result
}
