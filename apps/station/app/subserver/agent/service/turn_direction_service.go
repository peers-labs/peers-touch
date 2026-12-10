package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const maxTurnDirectionBytes = 16 * 1024

// lockDirectionTurnTx uses the same turn-first serialization as cancellation,
// tool projection, and the next provider dispatch. Ownership comes from the
// authenticated Topic, never from a supplied actor identity.
func lockDirectionTurnTx(tx *gorm.DB, actorPTID, conversationID, turnID string) (*persistence.AgentTurn, error) {
	if strings.TrimSpace(actorPTID) == "" || strings.TrimSpace(conversationID) == "" ||
		strings.TrimSpace(turnID) == "" {
		return nil, invalidToolRequest("conversation_id and turn_id are required")
	}
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND conversation_id = ?", turnID, conversationID).
		First(&turn).Error; err != nil {
		return nil, notFoundToolError("direction turn", err)
	}
	var conversation persistence.Conversation
	if err := tx.Where("id = ? AND actor_ptid = ?", conversationID, actorPTID).
		First(&conversation).Error; err != nil {
		return nil, notFoundToolError("direction conversation", err)
	}
	return &turn, nil
}

func directionBoundaryTx(tx *gorm.DB, turn *persistence.AgentTurn) (*persistence.ToolBatch, string, error) {
	var attempt persistence.TurnAttempt
	if err := tx.Where("turn_id = ?", turn.ID).Order("attempt_index DESC").
		First(&attempt).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, "unavailable", nil
		}
		return nil, "", err
	}
	pinned, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil || pinned.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL {
		return nil, "unavailable", nil
	}
	var batch persistence.ToolBatch
	if err := tx.Where("turn_id = ? AND attempt_id = ?", turn.ID, attempt.ID).
		Order("iteration DESC").First(&batch).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if pinned.GetToolApprovalRecovery() != nil {
				return toolRecoveryBoundaryTx(tx, turn, &attempt, pinned)
			}
			return nil, "unavailable", nil
		}
		return nil, "", err
	}
	if turn.Status != string(domain.TurnStatusWaitingLocalTool) &&
		turn.Status != string(domain.TurnStatusRunning) {
		return &batch, "unavailable", nil
	}
	var unknown int64
	if err := tx.Model(&persistence.ToolCall{}).
		Where("tool_batch_id = ? AND status = ?", batch.ID, persistence.ToolCallStatusUnknownSideEffect).
		Count(&unknown).Error; err != nil {
		return nil, "", err
	}
	if unknown > 0 || batch.Status == persistence.ToolBatchStatusBlocked {
		return &batch, "unavailable", nil
	}
	var continuation persistence.ToolContinuation
	err = tx.Where("tool_batch_id = ? AND attempt_id = ?", batch.ID, attempt.ID).First(&continuation).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, "", err
	}
	if err == nil && (continuation.ProviderRequestEmitted ||
		(continuation.Status != persistence.ToolContinuationStatusReady &&
			continuation.Status != persistence.ToolContinuationStatusClaimed)) {
		return &batch, "unavailable", nil
	}
	if batch.Status == persistence.ToolBatchStatusOpen {
		return &batch, "running_tool", nil
	}
	// The original result may settle before the continuation reconciler creates
	// its claim. The batch is already the durable boundary; a missing claim has
	// not consumed it. Dispatch still requires the actual lease below.
	if batch.Status == persistence.ToolBatchStatusReadyForContinuation {
		return &batch, "settled", nil
	}
	return &batch, "unavailable", nil
}

func (s *ToolDispatchService) SubmitTurnDirection(ctx context.Context, actorPTID string, request *model.SubmitTurnDirectionRequest) (*model.SubmitTurnDirectionResponse, error) {
	if request == nil || strings.TrimSpace(request.GetText()) == "" ||
		len(request.GetText()) > maxTurnDirectionBytes ||
		strings.TrimSpace(request.GetClientIdempotencyKey()) == "" ||
		len(request.GetClientIdempotencyKey()) > 100 ||
		request.GetAttemptId() == "" || request.GetToolBatchId() == "" || request.GetBoundaryIteration() == 0 {
		return nil, invalidToolRequest("a bounded text direction, idempotency key and exact tool boundary are required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	body, err := proto.MarshalOptions{Deterministic: true}.Marshal(request)
	if err != nil {
		return nil, err
	}
	hash := sha256BytesHex(body)
	var direction persistence.AgentTurnDirection
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		turn, err := lockDirectionTurnTx(tx, actorPTID, request.GetConversationId(), request.GetTurnId())
		if err != nil {
			return err
		}
		err = tx.Where("turn_id = ? AND client_idempotency_key = ?", turn.ID, request.GetClientIdempotencyKey()).
			First(&direction).Error
		if err == nil {
			if direction.PayloadHash != hash || direction.ActorPTID != actorPTID {
				return invalidToolState("direction idempotency key belongs to different input")
			}
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		batch, state, err := directionBoundaryTx(tx, turn)
		if err != nil {
			return err
		}
		if batch == nil || state == "unavailable" || batch.ID != request.GetToolBatchId() ||
			batch.AttemptID != request.GetAttemptId() || batch.Iteration != request.GetBoundaryIteration() {
			return invalidToolState("the original tool boundary is unavailable or its next request has already started")
		}
		var pending int64
		if err := tx.Model(&persistence.AgentTurnDirection{}).
			Where("turn_id = ? AND status = ?", turn.ID, persistence.TurnDirectionPending).Count(&pending).Error; err != nil {
			return err
		}
		if pending >= 8 {
			return invalidToolState("withdraw a pending direction before submitting another")
		}
		var sequence struct{ Seq uint32 }
		if err := tx.Model(&persistence.AgentTurnDirection{}).Where("turn_id = ?", turn.ID).
			Select("COALESCE(MAX(seq), 0) AS seq").Scan(&sequence).Error; err != nil {
			return err
		}
		direction = persistence.AgentTurnDirection{
			ID: generateID("direction"), ActorPTID: actorPTID,
			ConversationID: turn.ConversationID, TurnID: turn.ID,
			AttemptID: batch.AttemptID, ToolBatchID: batch.ID, BoundaryIteration: batch.Iteration,
			Seq: sequence.Seq + 1, ClientIdempotencyKey: request.GetClientIdempotencyKey(),
			PayloadHash: hash, Text: request.GetText(), Status: persistence.TurnDirectionPending, CreatedAt: s.now(),
		}
		if err := tx.Create(&direction).Error; err != nil {
			return err
		}
		return s.persistDirectionEventTx(tx, &direction, "turn_direction_accepted")
	})
	if err != nil {
		return nil, err
	}
	s.notifyDirection(&direction)
	return &model.SubmitTurnDirectionResponse{Direction: turnDirectionToProto(&direction)}, nil
}

func (s *ToolDispatchService) ListTurnDirections(ctx context.Context, actorPTID string, request *model.ListTurnDirectionsRequest) (*model.ListTurnDirectionsResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	response := &model.ListTurnDirectionsResponse{BoundaryState: "unavailable"}
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		turn, err := lockDirectionTurnTx(tx, actorPTID, request.GetConversationId(), request.GetTurnId())
		if err != nil {
			return err
		}
		var rows []persistence.AgentTurnDirection
		if err := tx.Where("turn_id = ? AND actor_ptid = ?", turn.ID, actorPTID).
			Order("seq ASC").Find(&rows).Error; err != nil {
			return err
		}
		for i := range rows {
			response.Directions = append(response.Directions, turnDirectionToProto(&rows[i]))
		}
		batch, state, err := directionBoundaryTx(tx, turn)
		if err != nil {
			return err
		}
		response.BoundaryState = state
		if batch != nil {
			response.AttemptId, response.ToolBatchId, response.BoundaryIteration = batch.AttemptID, batch.ID, batch.Iteration
		}
		return nil
	})
	return response, err
}

func (s *ToolDispatchService) CancelTurnDirection(ctx context.Context, actorPTID string, request *model.CancelTurnDirectionRequest) (*model.CancelTurnDirectionResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var direction persistence.AgentTurnDirection
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		turn, err := lockDirectionTurnTx(tx, actorPTID, request.GetConversationId(), request.GetTurnId())
		if err != nil {
			return err
		}
		if err := tx.Where("id = ? AND turn_id = ? AND actor_ptid = ?", request.GetDirectionId(), turn.ID, actorPTID).
			First(&direction).Error; err != nil {
			return notFoundToolError("turn direction", err)
		}
		if direction.Status == persistence.TurnDirectionCancelled {
			return nil
		}
		if direction.Status != persistence.TurnDirectionPending {
			return invalidToolState("the direction has already entered the next model request")
		}
		now := s.now()
		direction.Status, direction.CancelledAt = persistence.TurnDirectionCancelled, &now
		if err := tx.Save(&direction).Error; err != nil {
			return err
		}
		return s.persistDirectionEventTx(tx, &direction, "turn_direction_cancelled")
	})
	if err != nil {
		return nil, err
	}
	s.notifyDirection(&direction)
	return &model.CancelTurnDirectionResponse{Direction: turnDirectionToProto(&direction)}, nil
}

func turnDirectionToProto(row *persistence.AgentTurnDirection) *model.TurnDirection {
	result := &model.TurnDirection{
		DirectionId: row.ID, ConversationId: row.ConversationID, TurnId: row.TurnID,
		AttemptId: row.AttemptID, ToolBatchId: row.ToolBatchID, BoundaryIteration: row.BoundaryIteration,
		Seq: row.Seq, Text: row.Text, Status: row.Status, ConsumedContinuationId: row.ConsumedContinuationID,
		CreatedAt: timestamppb.New(row.CreatedAt),
	}
	if row.AppliedAt != nil {
		result.AppliedAt = timestamppb.New(*row.AppliedAt)
	}
	if row.CancelledAt != nil {
		result.CancelledAt = timestamppb.New(*row.CancelledAt)
	}
	return result
}

func (s *ToolDispatchService) persistDirectionEventTx(tx *gorm.DB, row *persistence.AgentTurnDirection, eventType string) error {
	if s.conversations == nil {
		return internalToolError("turn direction event owner is unavailable", nil)
	}
	payload, err := json.Marshal(TurnEvent{Type: eventType, TurnID: row.TurnID, AttemptID: row.AttemptID,
		ConversationID: row.ConversationID, Text: row.Text,
		Details: map[string]string{"direction_id": row.ID, "tool_batch_id": row.ToolBatchID, "status": row.Status}})
	if err != nil {
		return err
	}
	_, err = s.conversations.persistTurnEventTx(tx, row.ConversationID, row.TurnID, row.AttemptID, eventType, payload, s.now())
	return err
}

func (s *ToolDispatchService) notifyDirection(row *persistence.AgentTurnDirection) {
	if s.conversations != nil {
		s.conversations.notifyTurnEvent(row.ConversationID, row.TurnID)
	}
}

// commitContinuationDirections runs inside the original execution owner's
// turn-first transaction. validate receives the real model input, including the
// original settled receipts and all accepted directions, before any consumption
// or dispatch fence is committed. Cancellation and submission share this lock.
func (s *ToolDispatchService) commitContinuationDirections(
	ctx context.Context, config *TurnConfig, continuation *persistence.ToolContinuation,
	messages []domain.Message, validate func(*gorm.DB, []domain.Message) error,
) ([]domain.Message, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var applied []persistence.AgentTurnDirection
	var committed []domain.Message
	materialized := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		turn, err := lockDirectionTurnTx(tx, config.ActorID, config.ConversationID, config.TurnID)
		if err != nil {
			return err
		}
		batch, state, err := directionBoundaryTx(tx, turn)
		if err != nil {
			return err
		}
		if batch == nil || state != "settled" || batch.ID != continuation.ToolBatchID ||
			batch.AttemptID != config.AttemptID {
			return invalidToolState("continuation tool boundary is no longer executable")
		}
		if config.ToolApprovalRecovery != nil {
			if err := validateToolRecoveryFeedbackTx(tx, config.ToolApprovalRecovery, config, messages); err != nil {
				return err
			}
		}
		var claim persistence.ToolContinuation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND status = ? AND lease_id = ? AND fencing_token = ? AND provider_request_emitted = ? AND lease_expires_at > ?",
				continuation.ID, persistence.ToolContinuationStatusClaimed, continuation.LeaseID, continuation.FencingToken, false, s.now()).
			First(&claim).Error; err != nil {
			return invalidToolState("continuation dispatch lease is stale")
		}
		if s.browserHandoff != nil {
			materialized, err = s.browserHandoff.materializeBrowserHandoffTx(tx, config, &claim)
			if err != nil || materialized {
				return err
			}
		}
		batchIDs, err := browserHandoffBatchIDs(tx, config, batch.ID)
		if err != nil {
			return err
		}
		if err := tx.Where("actor_ptid = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ? AND tool_batch_id IN ? AND status = ?",
			config.ActorID, config.ConversationID, turn.ID, batch.AttemptID, batchIDs, persistence.TurnDirectionPending).Order("seq ASC").Find(&applied).Error; err != nil {
			return err
		}
		for _, direction := range applied {
			var original persistence.ToolBatch
			if err := tx.First(&original, "id = ?", direction.ToolBatchID).Error; err != nil {
				return err
			}
			if original.Iteration != direction.BoundaryIteration {
				return invalidToolState("browser question direction boundary changed")
			}
		}
		committed = append([]domain.Message(nil), messages...)
		for i := range applied {
			committed = append(committed, domain.Message{MessageID: applied[i].ID, ConversationID: turn.ConversationID,
				TurnID: turn.ID, Role: domain.MessageRoleUser, Content: applied[i].Text})
		}
		if err := validate(tx, committed); err != nil {
			return err
		}
		now := s.now()
		for i := range applied {
			row := &applied[i]
			messageID, err := persistAppliedDirectionMessageTx(tx, row, batch.Model, now)
			if err != nil {
				return err
			}
			row.Status, row.ConsumedContinuationID, row.MessageID, row.AppliedAt =
				persistence.TurnDirectionApplied, claim.ID, messageID, &now
			if err := tx.Save(row).Error; err != nil {
				return err
			}
			if err := s.persistDirectionEventTx(tx, row, "turn_direction_applied"); err != nil {
				return err
			}
		}
		return tx.Model(&claim).Updates(map[string]interface{}{
			"provider_request_emitted": true, "provider_idempotent": false, "updated_at": now,
		}).Error
	})
	if err != nil {
		return nil, err
	}
	if materialized {
		if s.browserHandoff.convService != nil {
			s.browserHandoff.convService.notifyTurnEvent(config.ConversationID, config.TurnID)
		}
		return nil, errBrowserHandoffMaterialized
	}
	for i := range applied {
		s.notifyDirection(&applied[i])
	}
	continuation.ProviderRequestEmitted = true
	return committed, nil
}

func persistAppliedDirectionMessageTx(tx *gorm.DB, row *persistence.AgentTurnDirection, modelName string, now time.Time) (string, error) {
	seq, err := nextMessageSeqTx(tx, row.ConversationID)
	if err != nil {
		return "", err
	}
	metadata, err := json.Marshal(map[string]string{"turn_direction_id": row.ID, "attempt_id": row.AttemptID})
	if err != nil {
		return "", err
	}
	// Extend this Turn's chain, even if the user selected another branch.
	var parent persistence.AgentMessage
	err = tx.Where("conversation_id = ? AND turn_id = ? AND tombstoned_at IS NULL", row.ConversationID, row.TurnID).
		Order("seq DESC").First(&parent).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", err
	}
	message := persistence.AgentMessage{ID: generateID("msg"), ConversationID: row.ConversationID,
		TurnID: &row.TurnID, ModelName: &modelName, Role: string(domain.MessageRoleUser), Status: "completed",
		Content: &row.Text, MetadataJSON: metadata, Seq: seq, CreatedAt: now, UpdatedAt: now,
		BranchID: parent.BranchID, ParentMessageID: optionalString(parent.ID)}
	return message.ID, tx.Create(&message).Error
}

func (s *TurnService) commitContinuationProviderInput(ctx context.Context, config *TurnConfig, request *ProviderCallRequest) ([]domain.Message, error) {
	if s.toolDispatch == nil || config.toolContinuation == nil || config.RuntimeBudget == nil {
		return nil, invalidToolState("continuation dispatch owner and pinned budget are required")
	}
	return s.toolDispatch.commitContinuationDirections(ctx, config, config.toolContinuation, request.Messages,
		func(tx *gorm.DB, input []domain.Message) error {
			for _, observation := range request.ToolObservations {
				if err := validateToolObservationSourceTx(tx, config, observation); err != nil {
					return err
				}
			}
			if len(input) > len(request.Messages) {
				// Receipt-only continuation may explain a settled effect under
				// contracted authority. Applying a new requirement still needs
				// every original READY binding. An equivalent restarted device
				// remains valid through the original session-lineage owner.
				if _, err := loadAuthorizedCapabilitySet(ctx, tx, config, true, false); err != nil {
					return fmt.Errorf("validate new direction execution authority: %w", err)
				}
			}
			prepared := *request
			prepared.Messages = input
			if err := validateProviderRequestInputBudget(s.compression, config.TurnID, config.RuntimeBudget, &prepared); err != nil {
				return err
			}
			class := providerDispatchContinuation
			column, _ := class.counterColumn()
			limit := class.limit(config.RuntimeBudget)
			if limit == 0 {
				return invalidToolState("continuation dispatch budget is unavailable")
			}
			result := tx.Model(&persistence.AgentTurn{}).
				Where(fmt.Sprintf("id = ? AND %s < ? AND (process_source IS NULL OR "+
					"provider_attempt_count < process_provider_limit)", column), config.TurnID, limit).
				Updates(map[string]interface{}{
					"provider_attempt_count": gorm.Expr("provider_attempt_count + 1"),
					column:                   gorm.Expr(column + " + 1"),
				})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return turnRuntimeBudgetExhaustedWithLimit(config.TurnID, class.exhaustedReason(), fmt.Sprintf("%d", limit))
			}
			return nil
		})
}
