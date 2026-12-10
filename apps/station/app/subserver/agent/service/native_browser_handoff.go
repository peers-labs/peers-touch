package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type nativeBrowserCallback struct {
	TurnID    string
	AttemptID string
	WireID    string
	BatchID   string
	Context   context.Context
}

// This inventory is only live callback custody; it never grants execution
// authority or survives the actual native caller.
func (s *TurnService) registerNativeBrowserCallback(ctx context.Context, config *TurnConfig, wireID, batchID string) (func() error, error) {
	s.nativeBrowserCalls.Lock()
	if s.nativeBrowserCallers == nil {
		s.nativeBrowserCallers = make(map[string]nativeBrowserCallback)
	}
	key := config.TurnID + "\x00" + config.AttemptID + "\x00" + wireID
	if _, exists := s.nativeBrowserCallers[key]; exists {
		s.nativeBrowserCalls.Unlock()
		return nil, invalidToolState("original native callback is already held")
	}
	s.nativeBrowserCallers[key] = nativeBrowserCallback{
		TurnID: config.TurnID, AttemptID: config.AttemptID, WireID: wireID, BatchID: batchID, Context: ctx,
	}
	s.nativeBrowserCalls.Unlock()
	var once sync.Once
	var cleanupErr error
	return func() error {
		once.Do(func() {
			s.nativeBrowserCalls.Lock()
			delete(s.nativeBrowserCallers, key)
			s.nativeBrowserCalls.Unlock()
			// Drain requests committed immediately before custody withdrawal.
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			cleanupErr = s.closeNativeBrowserCallbackIntents(cleanup, config, wireID)
		})
		return cleanupErr
	}, nil
}

func (s *TurnService) closeNativeBrowserCallbackIntents(ctx context.Context, config *TurnConfig, wireID string) error {
	if s.browserSessions == nil {
		return nil
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if _, err := lockDirectionTurnTx(tx, config.ActorID, config.ConversationID, config.TurnID); err != nil {
			return err
		}
		var rows []persistence.BrowserSession
		if err := tx.Where("actor_ptid = ? AND conversation_id = ? AND intent_json <> ''",
			config.ActorID, config.ConversationID).Order("id ASC").Find(&rows).Error; err != nil {
			return err
		}
		for i := range rows {
			intent, err := browserIntent(&rows[i])
			if err != nil {
				return err
			}
			active := intent.GetSource().GetActive()
			if active == nil || active.TurnId != config.TurnID || active.AttemptId != config.AttemptID ||
				intent.NativeCallbackId != wireID {
				continue
			}
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&rows[i], "id = ?", rows[i].ID).Error; err != nil {
				return err
			}
			intent, err = browserIntent(&rows[i])
			if err != nil {
				return err
			}
			if intent == nil || intent.NativeCallbackId != wireID {
				continue
			}
			if err := closeBrowserIntentTx(tx, &rows[i], intent, "runtime_boundary_unavailable", s.browserSessions.now()); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *TurnService) nativeBrowserCallbackID(turnID, attemptID string) string {
	s.nativeBrowserCalls.Lock()
	defer s.nativeBrowserCalls.Unlock()
	var wireID string
	for _, caller := range s.nativeBrowserCallers {
		if caller.TurnID == turnID && caller.AttemptID == attemptID && caller.Context.Err() == nil {
			if wireID != "" {
				return "" // Ambiguous concurrent original callbacks cannot be selected by the client.
			}
			wireID = caller.WireID
		}
	}
	return wireID
}

func (s *TurnService) awaitBrowserHandoffForNativeCallback(ctx context.Context, config *TurnConfig,
	wireID string, original ToolBatchProposal, continuation *persistence.ToolContinuation,
) (bool, error) {
	if s.browserSessions == nil || continuation == nil {
		return false, nil
	}
	if s.nativeBrowserCallbackID(config.TurnID, config.AttemptID) != wireID {
		return false, invalidToolState("runtime_boundary_unavailable")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	for {
		materialized, err := s.materializeBrowserHandoff(ctx, config, continuation)
		if err != nil {
			return true, err
		}
		if materialized {
			break
		}
		var rows []persistence.BrowserSession
		if err := db.WithContext(ctx).Where("actor_ptid = ? AND conversation_id = ? AND intent_json <> ''",
			config.ActorID, config.ConversationID).Find(&rows).Error; err != nil {
			return true, err
		}
		pending := false
		for i := range rows {
			intent, err := browserIntent(&rows[i])
			if err != nil {
				return true, err
			}
			active := intent.GetSource().GetActive()
			if active != nil && active.TurnId == config.TurnID && active.AttemptId == config.AttemptID &&
				intent.NativeCallbackId == wireID && intent.ResultConsumer == persistence.ToolResultConsumerNative &&
				intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING &&
				(intent.SourceToolBatchId == "" || intent.SourceToolBatchId == original.ToolBatchID) {
				if intent.ConsumeDeadline == nil || !s.browserSessions.now().Before(intent.ConsumeDeadline.AsTime()) {
					return false, s.closeBrowserIntentsForTerminal(ctx, config, "boundary_expired")
				}
				pending = true
			}
		}
		if !pending {
			return false, nil
		}
		// Keep the same callback and C while original media is uploading.
		// This is not another execution or a direct-model continuation runner.
		select {
		case <-ctx.Done():
			return true, errors.Join(ctx.Err(), s.closeBrowserIntentsForTerminal(context.WithoutCancel(ctx), config, "runtime_boundary_unavailable"))
		case <-time.After(100 * time.Millisecond):
		}
	}
	var questionID, questionBatchID string
	err = db.Transaction(func(tx *gorm.DB) error {
		var sessions []persistence.BrowserSession
		if err := tx.Where("actor_ptid = ? AND conversation_id = ? AND intent_json <> ''",
			config.ActorID, config.ConversationID).Find(&sessions).Error; err != nil {
			return err
		}
		for i := range sessions {
			intent, err := browserIntent(&sessions[i])
			if err != nil {
				return err
			}
			if intent != nil && intent.SourceToolBatchId == original.ToolBatchID &&
				intent.SourceContinuationId == continuation.ID && intent.NativeCallbackId == wireID &&
				intent.ResultConsumer == persistence.ToolResultConsumerNative {
				questionID, questionBatchID = intent.QuestionToolCallId, intent.QuestionToolBatchId
			}
		}
		if questionID == "" || questionBatchID == "" {
			return invalidToolState("native browser question lost original callback custody")
		}
		return nil
	})
	if err != nil {
		return true, err
	}
	question := original
	question.ToolBatchID = questionBatchID
	question.Calls = []AuthorizedToolProposal{{ToolCallID: questionID}}
	// Human waiting retains the actual parent callback, not its two-minute
	// tool-result polling timeout and not a second native ExecuteTurn.
	claim, answer, err := s.toolDispatch.awaitCallerOwnedToolResult(ctx, question, toolContinuationLeaseTTL)
	if err != nil {
		_ = s.closeBrowserIntentsForTerminal(context.WithoutCancel(ctx), config, "runtime_boundary_unavailable")
		return true, err
	}
	if answer == nil || answer.IsError {
		return true, context.Canceled
	}
	if s.nativeBrowserCallbackID(config.TurnID, config.AttemptID) != wireID {
		return true, invalidToolState("runtime_boundary_unavailable")
	}
	if err := s.publishClientToolResultEvents(ctx, config, config.TurnID, questionBatchID); err != nil {
		return true, err
	}
	if claim != nil {
		bytes, err := json.Marshal(answer)
		if err != nil {
			return true, err
		}
		if err := s.toolDispatch.CompleteContinuation(ctx, claim.ID, claim.LeaseID, claim.FencingToken, bytes); err != nil {
			return true, err
		}
	}
	return true, nil
}
