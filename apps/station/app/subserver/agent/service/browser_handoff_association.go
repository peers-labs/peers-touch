package service

import (
	"errors"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
)

// Expands only the persisted original B/C -> Q chain. Ordinary history,
// matching tab names and a fabricated question ID cannot supply ancestry.
func browserHandoffBatchIDs(tx *gorm.DB, config *TurnConfig, batchID string) ([]string, error) {
	ids := []string{batchID}
	current := batchID
	for depth := 0; depth < browserControlReceiptLimit; depth++ {
		var question persistence.ToolBatch
		if err := tx.First(&question, "id = ? AND actor_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ?",
			current, config.ActorID, config.ConversationID, config.TurnID, config.AttemptID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ids, nil
			}
			return nil, err
		}
		if question.BrowserHandoffAssociationJSON == "" {
			return ids, nil
		}
		var association model.BrowserHandoffIntent
		if err := protojson.Unmarshal([]byte(question.BrowserHandoffAssociationJSON), &association); err != nil {
			return nil, err
		}
		if association.QuestionToolBatchId != current || association.SourceToolBatchId == "" {
			return nil, invalidToolState("browser question association changed its original batch")
		}
		if err := validateBrowserHandoffAssociationTx(tx, config, &association); err != nil {
			return nil, err
		}
		for _, previous := range ids {
			if previous == association.SourceToolBatchId {
				return nil, invalidToolState("browser question association is cyclic")
			}
		}
		current = association.SourceToolBatchId
		ids = append(ids, current)
	}
	return nil, invalidToolState("browser question association exceeds its bounded ancestry")
}

func persistBrowserHandoffAssociationTx(tx *gorm.DB, intent *model.BrowserHandoffIntent) error {
	data, err := protojson.Marshal(intent)
	if err != nil {
		return err
	}
	saved := tx.Model(&persistence.ToolBatch{}).
		Where("id = ? AND turn_id = ? AND attempt_id = ? AND browser_handoff_association_json = ''",
			intent.QuestionToolBatchId, intent.Source.GetActive().TurnId, intent.Source.GetActive().AttemptId).
		Update("browser_handoff_association_json", string(data))
	if saved.Error != nil {
		return saved.Error
	}
	if saved.RowsAffected != 1 {
		return invalidToolState("browser question association is already owned")
	}
	return nil
}

func validateBrowserHandoffAssociationTx(tx *gorm.DB, config *TurnConfig, intent *model.BrowserHandoffIntent) error {
	active := intent.Source.GetActive()
	if active == nil || active.TurnId != config.TurnID || active.AttemptId != config.AttemptID ||
		intent.ConversationId != config.ConversationID || intent.SourceContinuationId == "" ||
		intent.SourceContinuationLeaseId == "" || intent.SourceContinuationFencingToken == 0 ||
		intent.QuestionToolCallId == "" || intent.ApprovalId == "" ||
		(intent.DecisionOwner != model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_TOOL_DECISION &&
			intent.DecisionOwner != model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_NATIVE_CALLBACK) {
		return invalidToolState("browser question association source is invalid")
	}
	var attempt persistence.TurnAttempt
	if err := tx.First(&attempt, "id = ? AND turn_id = ?", config.AttemptID, config.TurnID).Error; err != nil ||
		attempt.RuntimeSnapshotHash == "" || attempt.RuntimeSnapshotHash != intent.RuntimeSnapshotHash {
		return invalidToolState("browser question association runtime changed")
	}
	var source, question persistence.ToolBatch
	if err := tx.First(&source, "id = ?", intent.SourceToolBatchId).Error; err != nil {
		return err
	}
	if err := tx.First(&question, "id = ?", intent.QuestionToolBatchId).Error; err != nil {
		return err
	}
	for _, batch := range []*persistence.ToolBatch{&source, &question} {
		if batch.ActorID != config.ActorID || batch.ConversationID != config.ConversationID ||
			batch.TurnID != config.TurnID || batch.AttemptID != config.AttemptID ||
			batch.ResultConsumer != intent.ResultConsumer {
			return invalidToolState("browser question association batch identity changed")
		}
	}
	if source.Iteration != intent.BoundaryIteration || question.Iteration <= source.Iteration ||
		source.Status != persistence.ToolBatchStatusReadyForContinuation ||
		source.TerminalCallCount != source.ExpectedCallCount || question.ExpectedCallCount != 1 {
		return invalidToolState("browser question association is not a settled original successor")
	}
	var claim persistence.ToolContinuation
	if err := tx.First(&claim, "id = ?", intent.SourceContinuationId).Error; err != nil {
		return err
	}
	if claim.ToolBatchID != source.ID || claim.TurnID != config.TurnID || claim.AttemptID != config.AttemptID ||
		claim.Status != persistence.ToolContinuationStatusCompleted || claim.ProviderRequestEmitted ||
		claim.LeaseID != intent.SourceContinuationLeaseId || claim.FencingToken != intent.SourceContinuationFencingToken {
		return invalidToolState("browser question association original claim changed")
	}
	var call persistence.ToolCall
	if err := tx.Where("actor_id = ? AND tool_call_id = ? AND tool_batch_id = ? AND turn_id = ? AND attempt_id = ?",
		config.ActorID, intent.QuestionToolCallId, question.ID, config.TurnID, config.AttemptID).First(&call).Error; err != nil {
		return err
	}
	if call.ToolName != clarificationToolName || call.ApprovalID != intent.ApprovalId ||
		call.ConversationID != config.ConversationID {
		return invalidToolState("browser question association has no original decision")
	}
	return nil
}
