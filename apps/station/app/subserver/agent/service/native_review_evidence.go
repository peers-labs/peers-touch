package service

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// The original event store owns native execution history. Chat messages alone
// contain final replies but not native command/file observations. Read only
// completed Turns represented in the selected history, without writing another
// message, receipt, context ledger, or execution request.
func (s *ExternalRuntimeService) nativeReviewPrompt(
	ctx context.Context, req ExternalRuntimeReviewRequest, system string,
) (string, error) {
	if s == nil || s.db == nil {
		return "", errors.New("native Review original event store is unavailable")
	}
	turnIDs := []string{req.TurnID}
	selected := map[string]bool{req.TurnID: true}
	for _, message := range req.Messages {
		if message.TombstonedAt != nil || message.TurnID == "" {
			continue
		}
		if message.ConversationID != req.ConversationID {
			return "", errors.New("native Review history belongs to another Conversation")
		}
		if !selected[message.TurnID] {
			selected[message.TurnID] = true
			turnIDs = append(turnIDs, message.TurnID)
		}
	}
	var evidence []cli.ReviewNativeEvidence
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var conversation persistence.Conversation
		if err := tx.Where("id = ? AND agent_id = ? AND actor_ptid = ? AND status <> ?",
			req.ConversationID, req.AgentID, req.ActorPTID, "deleted").First(&conversation).Error; err != nil {
			return errors.New("native Review original Conversation is unavailable")
		}
		var anchor persistence.TurnAttempt
		if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
			Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
			Where("turns.id = ? AND turns.conversation_id = ? AND turns.agent_id = ? AND turns.status = ?",
				req.TurnID, req.ConversationID, req.AgentID, "completed").
			Order("attempts.attempt_index DESC").First(&anchor).Error; err != nil {
			return errors.New("native Review original completed Turn is unavailable")
		}
		snapshot, err := checkedAttemptRuntimeSnapshot(&anchor)
		if err != nil || !proto.Equal(snapshot, req.Snapshot) {
			return errors.New("native Review evidence differs from its original Turn snapshot")
		}
		var events []persistence.TurnEvent
		if err := tx.Table("agent_turn_events AS events").Select("events.*").
			Joins("JOIN agent_turns AS turns ON turns.id = events.turn_id").
			Joins("JOIN agent_turn_attempts AS attempts ON attempts.id = events.attempt_id AND attempts.turn_id = turns.id").
			Where("events.conversation_id = ? AND turns.conversation_id = ? AND turns.agent_id = ? "+
				"AND turns.status = ? AND events.turn_id IN ? AND events.event_type = ? "+
				"AND attempts.attempt_index = (SELECT MAX(latest.attempt_index) FROM agent_turn_attempts AS latest WHERE latest.turn_id = turns.id)",
				req.ConversationID, req.ConversationID, req.AgentID, "completed", turnIDs, "external_activity").
			Order("events.created_at ASC, events.turn_id ASC, events.event_seq ASC").Find(&events).Error; err != nil {
			return err
		}
		checked := make(map[string]bool)
		for _, row := range events {
			if !checked[row.AttemptID] {
				var attempt persistence.TurnAttempt
				if err := tx.Where("id = ? AND turn_id = ?", row.AttemptID, row.TurnID).
					First(&attempt).Error; err != nil {
					return err
				}
				original, err := checkedAttemptRuntimeSnapshot(&attempt)
				if err != nil || !isNativeCLISnapshot(original) {
					return errors.New("native Review original event attempt is invalid")
				}
				if _, err := checkedNativeExecutionLocation(&attempt); err != nil {
					return err
				}
				checked[row.AttemptID] = true
			}
			var event TurnEvent
			var activity externalruntime.Activity
			if json.Unmarshal([]byte(row.Payload), &event) != nil ||
				event.Type != row.EventType || event.TurnID != row.TurnID ||
				event.AttemptID != row.AttemptID || event.ConversationID != req.ConversationID ||
				event.AgentID != req.AgentID || row.EventSeq <= 0 ||
				json.Unmarshal([]byte(event.Result), &activity) != nil {
				return errors.New("native Review original event identity is invalid")
			}
			if activity.NativeItem == nil || activity.CaptureSourceSeq != 0 {
				continue
			}
			item, err := cli.DecodeNativeItem(activity.NativeItem)
			if err != nil || activity.ID != item.ItemID || activity.Kind != item.Kind || activity.Status != item.Status {
				return errors.New("native Review original item evidence is invalid")
			}
			if !item.Complete {
				continue
			}
			switch item.Kind {
			case "command_execution", "file_change", "mcp_tool_call", "collab_agent_tool_call", "todo_list":
				evidence = append(evidence, cli.ReviewNativeEvidence{
					TurnID: row.TurnID, AttemptID: row.AttemptID, EventSeq: row.EventSeq,
					Method: activity.NativeItem.Method, Kind: item.Kind, Status: item.Status,
					ParamsHash: hashBytes(activity.NativeItem.Params),
					Params:     append(json.RawMessage(nil), activity.NativeItem.Params...), CaptureError: event.Error,
				})
			}
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return cli.BuildReviewPrompt(system, req.Messages, evidence...)
}
