package service

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const browserIntentBoundaryTimeout = 60 * time.Second

var browserIntentIDPattern = regexp.MustCompile(`^bhi:(0|[1-9][0-9]*):[0-9a-f]{32}$`)

func browserIntent(row *persistence.BrowserSession) (*model.BrowserHandoffIntent, error) {
	if row.IntentJSON == "" {
		return nil, nil
	}
	var intent model.BrowserHandoffIntent
	if err := protojson.Unmarshal([]byte(row.IntentJSON), &intent); err != nil {
		return nil, internalToolError("decode browser intent", err)
	}
	if (intent.SessionId != row.ID && intent.CanonicalSessionId != row.ID) || intent.ConversationId != row.ConversationID ||
		intent.Revision == 0 || intent.IntentId == "" {
		return nil, invalidToolState("browser intent identity is invalid")
	}
	return &intent, nil
}

func browserIntentReceipts(row *persistence.BrowserSession, now time.Time) ([]*model.BrowserHandoffIntent, error) {
	if row.IntentReceiptsJSON == "" || row.IntentReceiptsJSON == "[]" {
		return nil, nil
	}
	var records []json.RawMessage
	if err := json.Unmarshal([]byte(row.IntentReceiptsJSON), &records); err != nil {
		return nil, internalToolError("decode browser intent receipts", err)
	}
	if len(records) > browserControlReceiptLimit {
		return nil, invalidToolState("browser intent receipt inventory is invalid")
	}
	var receipts []*model.BrowserHandoffIntent
	for _, data := range records {
		var intent model.BrowserHandoffIntent
		if err := protojson.Unmarshal(data, &intent); err != nil {
			return nil, internalToolError("decode browser intent receipt", err)
		}
		if (intent.SessionId != row.ID && intent.CanonicalSessionId != row.ID) || intent.ConversationId != row.ConversationID ||
			intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_CLOSED ||
			intent.ClosedAt == nil || intent.ClosedAt.CheckValid() != nil {
			return nil, invalidToolState("browser intent receipt source is invalid")
		}
		if now.Before(intent.ClosedAt.AsTime().Add(browserControlReceiptLifetime)) {
			receipts = append(receipts, &intent)
		}
	}
	return receipts, nil
}

func persistBrowserIntentTx(tx *gorm.DB, row *persistence.BrowserSession, intent *model.BrowserHandoffIntent) error {
	row.IntentJSON = ""
	if intent != nil {
		data, err := protojson.Marshal(intent)
		if err != nil {
			return internalToolError("encode browser intent", err)
		}
		row.IntentJSON = string(data)
	}
	return tx.Model(row).Updates(map[string]interface{}{
		"intent_json": row.IntentJSON, "intent_generation": row.IntentGeneration,
		"reservation_active": row.ReservationActive,
	}).Error
}

func closeBrowserIntentTx(tx *gorm.DB, row *persistence.BrowserSession, intent *model.BrowserHandoffIntent, reason string, now time.Time) error {
	receipts, err := browserIntentReceipts(row, now)
	if err != nil {
		return err
	}
	intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_CLOSED
	intent.Revision++
	intent.Reason, intent.ClosedAt = reason, timestamppb.New(now)
	receipts = append(receipts, intent)
	if err := persistBrowserIntentReceiptsTx(tx, row, receipts); err != nil {
		return err
	}
	// Closure alone is not proof of an applied return on a live human host.
	if row.Lease == browserLeaseAgent || row.Status == browserStatusClosed {
		row.ReservationActive = false
		if intent.Source.GetRetained() != nil && reason != "returned" {
			if err := persistBrowserHandoffTx(tx, row, nil); err != nil {
				return err
			}
		}
	}
	return persistBrowserIntentTx(tx, row, nil)
}

func persistBrowserIntentReceiptsTx(tx *gorm.DB, row *persistence.BrowserSession, receipts []*model.BrowserHandoffIntent) error {
	if len(receipts) > browserControlReceiptLimit {
		receipts = receipts[len(receipts)-browserControlReceiptLimit:]
	}
	records := make([]json.RawMessage, 0, len(receipts))
	for _, receipt := range receipts {
		data, err := protojson.Marshal(receipt)
		if err != nil {
			return err
		}
		records = append(records, data)
	}
	data, err := json.Marshal(records)
	if err != nil {
		return err
	}
	row.IntentReceiptsJSON = string(data)
	return tx.Model(row).Update("intent_receipts_json", row.IntentReceiptsJSON).Error
}

func browserIntentRequestHash(actorID, deviceID string, req *model.RequestBrowserHandoffRequest, runtimeHash, consumer string) (string, error) {
	body := proto.Clone(req).(*model.RequestBrowserHandoffRequest)
	body.CommandProof = nil
	// Session renewal changes transport custody, not the durable intent.
	body.CapabilitySessionId = ""
	data, err := proto.MarshalOptions{Deterministic: true}.Marshal(body)
	if err != nil {
		return "", err
	}
	return hashString(actorID + "\x00" + deviceID + "\x00" + string(data) + "\x00" + runtimeHash + "\x00" + consumer), nil
}

func validateBrowserIntentRequest(req *model.RequestBrowserHandoffRequest) error {
	if req == nil || req.ConversationId == "" || req.SessionId == "" || req.TabId == "" ||
		req.ExpectedSource == nil {
		return invalidToolRequest("exact browser intent source is required")
	}
	match := browserIntentIDPattern.FindStringSubmatch(req.IntentId)
	if len(match) != 2 {
		return invalidToolRequest("canonical browser intent id is required")
	}
	generation, err := strconv.ParseUint(match[1], 10, 64)
	if err != nil || generation != req.ExpectedIntentGeneration {
		return invalidToolRequest("browser intent id generation does not match")
	}
	switch source := req.ExpectedSource.Source.(type) {
	case *model.BrowserHandoffSource_Active:
		if source.Active == nil || source.Active.TurnId == "" || source.Active.AttemptId == "" {
			return invalidToolRequest("active browser intent requires the actual turn and attempt")
		}
	case *model.BrowserHandoffSource_Retained:
		if source.Retained == nil {
			return invalidToolRequest("retained browser source is required")
		}
	default:
		return invalidToolRequest("browser intent source is unspecified")
	}
	return nil
}

// Caller holds the final Conversation admission lock. The boolean is an
// original BrowserSession reservation, never a separate queue or lease.
func hasLiveBrowserReservationTx(tx *gorm.DB, conversationID string) (bool, error) {
	var count int64
	err := tx.Model(&persistence.BrowserSession{}).
		Where("conversation_id = ? AND reservation_active = ?", conversationID, true).Count(&count).Error
	return count != 0, err
}

func browserConversationIdleTx(tx *gorm.DB, conversationID string) error {
	var active int64
	if err := tx.Model(&persistence.AgentTurn{}).
		Where("conversation_id = ? AND status IN ?", conversationID,
			[]string{string(domain.TurnStatusRunning), string(domain.TurnStatusWaitingLocalTool)}).
		Count(&active).Error; err != nil {
		return err
	}
	if active != 0 {
		return invalidToolState("retained browser source has an active successor")
	}
	return nil
}

func (s *BrowserSessionService) verifyBrowserCommand(ctx context.Context, actorID, deviceID string,
	request proto.Message, proof *model.ClientCapabilityCommandProof, domain model.ClientCapabilityCommandDomain,
) (*VerifiedCapabilityCommand, error) {
	if s.proof == nil {
		return nil, internalToolError("verify browser command", errors.New("proof service is unavailable"))
	}
	return s.proof.Verify(ctx, actorID, deviceID, domain, request, proof)
}

func (s *BrowserSessionService) verifyBrowserCommandLeaseTx(tx *gorm.DB, actorID, sessionID string, verified *VerifiedCapabilityCommand) error {
	key, err := s.proof.resolver.ResolveSigningKeyInTransaction(tx.Statement.Context, tx,
		s.proof.ResolveActorPTID(tx.Statement.Context, actorID), verified.DeviceID, verified.SigningKeyID)
	if err != nil || key == nil || key.GetRevokedAtUnixMs() != 0 ||
		key.GetActorDeviceId() != verified.DeviceID || key.GetSigningKeyId() != verified.SigningKeyID {
		return unauthorizedToolRequest("browser command device key is no longer available")
	}
	lease, err := loadActiveCapabilityLeaseTx(tx, actorID, sessionID, s.now())
	if err != nil {
		return err
	}
	if lease.GetDeviceId() != verified.DeviceID || lease.GetDeviceSigningKeyId() != verified.SigningKeyID {
		return unauthorizedToolRequest("browser command must use the original signed device")
	}
	return nil
}

func (s *BrowserSessionService) RequestHandoff(ctx context.Context, actorID, deviceID string,
	req *model.RequestBrowserHandoffRequest,
) (*model.RequestBrowserHandoffResponse, error) {
	if err := validateBrowserIntentRequest(req); err != nil {
		return nil, err
	}
	verified, err := s.verifyBrowserCommand(ctx, actorID, deviceID, req, req.GetCommandProof(),
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF)
	if err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var response *model.RequestBrowserHandoffResponse
	err = db.Transaction(func(tx *gorm.DB) error {
		var turn *persistence.AgentTurn
		if active := req.ExpectedSource.GetActive(); active != nil {
			var locked persistence.AgentTurn
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND conversation_id = ? AND conversation_id IN (?)",
					active.TurnId, req.ConversationId, readableToolConversation(tx, actorID, req.ConversationId)).
				First(&locked).Error; err != nil {
				return unauthorizedToolRequest("active browser source is unavailable")
			}
			turn = &locked
		} else if _, err := s.ownedConversationTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, req.ConversationId); err != nil {
			return err
		}
		var owned persistence.BrowserSession
		err := tx.Where("id = ? AND actor_ptid = ?", req.SessionId, actorID).First(&owned).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return invalidToolState("session_expired")
			}
			return err
		}
		row := &owned
		if row.DeviceID != deviceID || row.ConversationID != req.ConversationId {
			return unauthorizedToolRequest("browser intent source does not match this signed device and conversation")
		}
		// Validate the stored intent before replay-candidate processing; its
		// value is re-read under the row lock later when fresh admission runs.
		if _, err := browserIntent(row); err != nil {
			return err
		}
		candidates, err := s.browserIntentReplayCandidatesTx(tx, row, req.IntentId)
		if err != nil {
			return err
		}
		for _, previous := range candidates {
			if previous == nil || previous.IntentId != req.IntentId {
				continue
			}
			digest, err := browserIntentRequestHash(actorID, deviceID, req, previous.RuntimeSnapshotHash, previous.ResultConsumer)
			if err != nil {
				return err
			}
			if digest != previous.PayloadHash {
				return invalidToolState("intent_payload_conflict")
			}
			canonical := row
			if previous.CanonicalSessionId != row.ID {
				canonical, err = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, previous.CanonicalSessionId)
				if err != nil {
					return err
				}
			} else {
				canonical, err = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, row.ID)
				if err != nil {
					return err
				}
			}
			if err := s.reconcileBrowserIntentTx(tx, canonical); err != nil {
				return err
			}
			current, err := browserIntent(canonical)
			if err != nil {
				return err
			}
			closed, err := browserIntentReceipts(canonical, s.now())
			if err != nil {
				return err
			}
			var resolved *model.BrowserHandoffIntent
			for _, candidate := range append(closed, current) {
				if candidate != nil && candidate.IntentId == req.IntentId {
					resolved = candidate
				}
			}
			if resolved == nil {
				return invalidToolState("replay_expired")
			}
			if resolved.PayloadHash != digest {
				return invalidToolState("intent_payload_conflict")
			}
			response = &model.RequestBrowserHandoffResponse{
				Session: BrowserSessionProto(canonical), Intent: resolved, Replayed: true, Reason: resolved.Reason,
			}
			return nil
		}
		if req.ExpectedIntentGeneration < row.IntentGeneration {
			return invalidToolState("replay_expired")
		}
		// Match exact receipts first. Fresh admission takes the existing device
		// lease before the browser row, matching dispatch's lease -> browser order.
		if err := s.verifyBrowserCommandLeaseTx(tx, actorID, req.CapabilitySessionId, verified); err != nil {
			return err
		}
		row, err = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, req.SessionId)
		if err != nil {
			return err
		}
		intent, err := browserIntent(row)
		if err != nil {
			return err
		}
		if req.ExpectedIntentGeneration < row.IntentGeneration {
			return invalidToolState("replay_expired")
		}
		if req.ExpectedIntentGeneration != row.IntentGeneration || row.IntentGeneration == ^uint64(0) {
			return invalidToolState("intent_generation_conflict")
		}
		if intent != nil {
			return invalidToolState("another browser intent is unresolved")
		}
		if row.Status != browserStatusActive || row.Lease != browserLeaseAgent || browserTabByID(row, req.TabId) == nil {
			return invalidToolState("browser_host_unavailable")
		}
		now := s.now()
		intent = &model.BrowserHandoffIntent{
			IntentId: req.IntentId, Generation: row.IntentGeneration, Revision: 1,
			ConversationId: row.ConversationID, SessionId: row.ID, CanonicalSessionId: row.ID,
			TabId: req.TabId, ExpectedLeaseVersion: req.ExpectedLeaseVersion,
			TabGeneration: browserTabByID(row, req.TabId).Generation,
			Source:        proto.Clone(req.ExpectedSource).(*model.BrowserHandoffSource),
			State:         model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING,
			AcceptedAt:    timestamppb.New(now), ConsumeDeadline: timestamppb.New(now.Add(browserIntentBoundaryTimeout)),
		}
		if row.LeaseVersion != req.ExpectedLeaseVersion {
			return invalidToolState("browser lease changed")
		}
		if turn != nil {
			if err := s.resolveActiveBrowserIntentTx(tx, row, turn, intent); err != nil {
				return err
			}
		} else {
			if err := browserConversationIdleTx(tx, row.ConversationID); err != nil {
				return err
			}
			if handoff := browserHandoff(row); handoff != nil && handoff.State != "returned" && handoff.State != "ended" {
				return invalidToolState("browser has an unresolved task decision")
			}
			intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING
			intent.DecisionOwner = model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER
			row.ReservationActive = true
			origin, err := browserOrigin(browserTabByID(row, req.TabId).Url)
			if err != nil {
				return err
			}
			if err := persistBrowserHandoffTx(tx, row, &model.BrowserHandoff{
				RequestId: intent.IntentId, TabId: req.TabId, Origin: origin, State: "waiting",
				DecisionOwner: intent.DecisionOwner, IntentId: intent.IntentId, IntentRevision: intent.Revision,
			}); err != nil {
				return err
			}
		}
		intent.PayloadHash, err = browserIntentRequestHash(actorID, deviceID, req, intent.RuntimeSnapshotHash, intent.ResultConsumer)
		if err != nil {
			return err
		}
		row.IntentGeneration++
		if _, _, err := bindCapabilityCommandTx(tx, actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, verified, now); err != nil {
			return err
		}
		if err := persistBrowserIntentTx(tx, row, intent); err != nil {
			return err
		}
		response = &model.RequestBrowserHandoffResponse{Session: BrowserSessionProto(row), Intent: intent}
		return nil
	})
	return response, err
}

func (s *BrowserSessionService) browserIntentReplayCandidatesTx(tx *gorm.DB, source *persistence.BrowserSession,
	intentID string,
) ([]*model.BrowserHandoffIntent, error) {
	row := source
	visited := make(map[string]bool)
	for depth := 0; depth < browserControlReceiptLimit; depth++ {
		if visited[row.ID] {
			return nil, invalidToolState("browser intent canonical mapping is cyclic")
		}
		visited[row.ID] = true
		current, err := browserIntent(row)
		if err != nil {
			return nil, err
		}
		closed, err := browserIntentReceipts(row, s.now())
		if err != nil {
			return nil, err
		}
		var candidates []*model.BrowserHandoffIntent
		for _, intent := range append(closed, current) {
			if intent != nil && intent.IntentId == intentID && intent.SessionId == source.ID {
				candidates = append(candidates, intent)
			}
		}
		if len(candidates) != 0 {
			return candidates, nil
		}
		receipts, err := browserControlReceipts(row, s.now())
		if err != nil {
			return nil, err
		}
		var targetID string
		for _, receipt := range receipts {
			if receipt.IntentId != intentID || receipt.Action != "replace" {
				continue
			}
			if targetID != "" && targetID != receipt.SessionId {
				return nil, invalidToolState("browser intent canonical mapping is ambiguous")
			}
			targetID = receipt.SessionId
		}
		if targetID == "" {
			return nil, nil
		}
		row, err = s.getOwnedTx(tx, source.ActorPTID, targetID)
		if err != nil {
			return nil, err
		}
		if row.DeviceID != source.DeviceID || row.ConversationID != source.ConversationID {
			return nil, invalidToolState("browser intent canonical session changed its source scope")
		}
	}
	return nil, invalidToolState("browser intent canonical mapping exceeds its bounded ancestry")
}

func (s *BrowserSessionService) resolveActiveBrowserIntentTx(tx *gorm.DB, row *persistence.BrowserSession,
	turn *persistence.AgentTurn, intent *model.BrowserHandoffIntent,
) error {
	source := intent.Source.GetActive()
	if source == nil || source.TurnId != turn.ID ||
		(turn.Status != string(domain.TurnStatusRunning) && turn.Status != string(domain.TurnStatusWaitingLocalTool)) {
		return invalidToolState("active browser turn is no longer running")
	}
	var attempt persistence.TurnAttempt
	if err := tx.Where("id = ? AND turn_id = ? AND ended_at IS NULL AND attempt_index = "+
		"(SELECT MAX(active.attempt_index) FROM agent_turn_attempts AS active WHERE active.turn_id = ?)",
		source.AttemptId, turn.ID, turn.ID).First(&attempt).Error; err != nil {
		return invalidToolState("active browser attempt was replaced")
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		return err
	}
	digest, err := runtimeSnapshotHash(snapshot)
	if err != nil || digest == "" || digest != attempt.RuntimeSnapshotHash {
		return invalidToolState("active browser runtime snapshot changed")
	}
	intent.RuntimeSnapshotHash, intent.ResultConsumer = digest, ""
	intent.DecisionOwner = model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_TOOL_DECISION
	if isNativeCLISnapshot(snapshot) {
		if s.turns == nil {
			return invalidToolState("runtime_boundary_unavailable")
		}
		callbackID := s.turns.nativeBrowserCallbackID(turn.ID, attempt.ID)
		if callbackID == "" {
			return invalidToolState("runtime_boundary_unavailable")
		}
		intent.NativeCallbackId, intent.ResultConsumer = callbackID, persistence.ToolResultConsumerNative
		intent.DecisionOwner = model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_NATIVE_CALLBACK
	}
	// Creation's TurnID is not current execution provenance. Only an actual
	// original browser dispatch to this device/session/tab establishes it.
	var calls []persistence.ToolCall
	if err := tx.Where("actor_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ? "+
		"AND target_device_id = ? AND tool_name LIKE ?", row.ActorPTID, row.ConversationID,
		turn.ID, attempt.ID, row.DeviceID, "browser_%").Find(&calls).Error; err != nil {
		return err
	}
	matched, unknown := false, false
	for _, call := range calls {
		var arguments struct {
			SessionID string `json:"session_id"`
			TabID     string `json:"tab_id"`
		}
		if json.Unmarshal(call.BoundedArguments, &arguments) == nil &&
			arguments.SessionID == row.ID && arguments.TabID == intent.TabId && call.ExecutionClaimID != "" {
			matched = true
			unknown = unknown || call.Status == persistence.ToolCallStatusUnknownSideEffect
		}
	}
	if !matched {
		return unauthorizedToolRequest("browser source has no original dispatch for this attempt and tab")
	}
	if unknown {
		intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED
		intent.Reason = "original_effect_unknown"
		return nil
	}
	if old := browserHandoff(row); old != nil && old.State != "ended" && old.State != "returned" {
		if old.TurnId != turn.ID || old.AttemptId != attempt.ID || old.TabId != intent.TabId ||
			(old.DecisionOwner != 0 && old.DecisionOwner != intent.DecisionOwner) {
			return invalidToolState("browser decision source is ambiguous")
		}
		call, err := lockBrowserHandoffCallTx(tx, row.ActorPTID, old)
		if err != nil || call.ApprovalID == "" {
			return invalidToolState("browser decision is no longer pending")
		}
		intent.QuestionToolCallId, intent.ApprovalId, intent.QuestionToolBatchId = call.ToolCallID, call.ApprovalID, call.ToolBatchID
		intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING
		old.IntentId, old.IntentRevision, old.DecisionOwner = intent.IntentId, intent.Revision, intent.DecisionOwner
		return persistBrowserHandoffTx(tx, row, old)
	}
	var batch persistence.ToolBatch
	err = tx.Where("actor_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ? AND result_consumer = ?",
		row.ActorPTID, row.ConversationID, turn.ID, attempt.ID, intent.ResultConsumer).
		Order("iteration DESC").First(&batch).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	var emitted int64
	if err := tx.Model(&persistence.ToolContinuation{}).
		Where("tool_batch_id = ? AND provider_request_emitted = ?", batch.ID, true).Count(&emitted).Error; err != nil {
		return err
	}
	if emitted == 0 {
		intent.SourceToolBatchId = batch.ID
	}
	return nil
}

// Called after original B/calls/outbox persistence, under the same Turn-first
// transaction. A Provider-in-flight intent cannot predict this batch locally.
func bindPendingBrowserBatchTx(tx *gorm.DB, batch *persistence.ToolBatch) error {
	if batch.ResultConsumer == persistence.ToolResultConsumerHook {
		return nil
	}
	var rows []persistence.BrowserSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("actor_ptid = ? AND conversation_id = ? AND intent_json <> ''", batch.ActorID, batch.ConversationID).
		Order("id ASC").Find(&rows).Error; err != nil {
		return err
	}
	for i := range rows {
		intent, err := browserIntent(&rows[i])
		if err != nil {
			return err
		}
		active := intent.GetSource().GetActive()
		if active == nil || active.TurnId != batch.TurnID || active.AttemptId != batch.AttemptID ||
			intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING ||
			intent.ResultConsumer != batch.ResultConsumer || intent.SourceToolBatchId != "" {
			continue
		}
		if intent.Revision == ^uint64(0) {
			return invalidToolState("browser intent revision exhausted")
		}
		intent.SourceToolBatchId, intent.Revision = batch.ID, intent.Revision+1
		if err := persistBrowserIntentTx(tx, &rows[i], intent); err != nil {
			return err
		}
	}
	return nil
}

func (s *BrowserSessionService) reconcileBrowserIntentTx(tx *gorm.DB, row *persistence.BrowserSession) error {
	intent, err := browserIntent(row)
	if err != nil || intent == nil {
		return err
	}
	now := s.now()
	if row.Status == browserStatusClosed {
		return closeBrowserIntentTx(tx, row, intent, "host_closed", now)
	}
	if row.Status == browserStatusUnknown {
		if intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED {
			intent.State, intent.Reason = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED, "host_unknown"
			intent.Revision++
			return persistBrowserIntentTx(tx, row, intent)
		}
		return nil
	}
	if active := intent.Source.GetActive(); active != nil {
		var turn persistence.AgentTurn
		if err := tx.First(&turn, "id = ?", active.TurnId).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return closeBrowserIntentTx(tx, row, intent, "source_ended", now)
			}
			return err
		}
		attemptID, err := currentTurnAttemptIDTx(tx, turn.ID)
		if err != nil {
			return err
		}
		if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) || attemptID != active.AttemptId {
			return closeBrowserIntentTx(tx, row, intent, "source_ended", now)
		}
		var unknownCalls []persistence.ToolCall
		if err := tx.Where("actor_id = ? AND conversation_id = ? AND turn_id = ? AND attempt_id = ? "+
			"AND target_device_id = ? AND tool_name LIKE ? AND status = ?", row.ActorPTID, row.ConversationID,
			turn.ID, active.AttemptId, row.DeviceID, "browser_%", persistence.ToolCallStatusUnknownSideEffect).
			Find(&unknownCalls).Error; err != nil {
			return err
		}
		for _, call := range unknownCalls {
			var arguments struct {
				SessionID string `json:"session_id"`
				TabID     string `json:"tab_id"`
			}
			if json.Unmarshal(call.BoundedArguments, &arguments) == nil &&
				arguments.SessionID == row.ID && arguments.TabID == intent.TabId {
				if intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED {
					intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED
					intent.Reason, intent.Revision = "original_effect_unknown", intent.Revision+1
					return persistBrowserIntentTx(tx, row, intent)
				}
				return nil
			}
		}
		if intent.DecisionOwner == model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_NATIVE_CALLBACK &&
			(s.turns == nil || s.turns.nativeBrowserCallbackID(turn.ID, active.AttemptId) != intent.NativeCallbackId) {
			return closeBrowserIntentTx(tx, row, intent, "runtime_boundary_unavailable", now)
		}
	}
	if intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING &&
		(intent.ConsumeDeadline == nil || !now.Before(intent.ConsumeDeadline.AsTime())) {
		return closeBrowserIntentTx(tx, row, intent, "boundary_expired", now)
	}
	if intent.Source.GetRetained() != nil && intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING &&
		(intent.ConsumeDeadline == nil || !now.Before(intent.ConsumeDeadline.AsTime())) {
		return closeBrowserIntentTx(tx, row, intent, "request_expired", now)
	}
	return nil
}

// Read source metadata without a row lock, then lock its original admission
// owner before locking BrowserSession. Never wait for a Turn while holding it.
func lockBrowserIntentOwnerTx(tx *gorm.DB, row *persistence.BrowserSession) error {
	intent, err := browserIntent(row)
	if err != nil {
		return err
	}
	if intent != nil && intent.Source.GetActive() != nil {
		var turn persistence.AgentTurn
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND conversation_id = ?", intent.Source.GetActive().TurnId, row.ConversationID).
			First(&turn).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return err
	}
	if row.ReservationActive || (intent != nil && intent.Source.GetRetained() != nil) {
		var conversation persistence.Conversation
		return tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ?", row.ConversationID, row.ActorPTID).First(&conversation).Error
	}
	return nil
}

func (s *BrowserSessionService) reconcileBrowserSession(ctx context.Context, actorID, sessionID string) (*persistence.BrowserSession, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var row *persistence.BrowserSession
	err = db.Transaction(func(tx *gorm.DB) error {
		var err error
		row, err = s.getOwnedTx(tx, actorID, sessionID)
		if err != nil {
			return err
		}
		if err := lockBrowserIntentOwnerTx(tx, row); err != nil {
			return err
		}
		expectedIntentID, authorityAvailable, err := browserPendingIntentAuthorityTx(tx, row)
		if err != nil {
			return err
		}
		row, err = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, sessionID)
		if err != nil {
			return err
		}
		return s.reconcileBrowserIntentWithAuthorityTx(tx, row, expectedIntentID, authorityAvailable)
	})
	return row, err
}

// Current capability resolution may lock a renewed device lease. Perform it
// under the source owner, before BrowserSession, using the original readiness.
func browserPendingIntentAuthorityTx(tx *gorm.DB, row *persistence.BrowserSession) (string, bool, error) {
	intent, err := browserIntent(row)
	if err != nil || intent == nil || intent.Source.GetActive() == nil ||
		intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING {
		return "", true, err
	}
	active := intent.Source.GetActive()
	var turn persistence.AgentTurn
	if err := tx.First(&turn, "id = ?", active.TurnId).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", true, nil
		}
		return "", true, err
	}
	if isTerminalTurnDomainStatus(domain.TurnStatus(turn.Status)) {
		return "", true, nil
	}
	var attempt persistence.TurnAttempt
	if err := tx.First(&attempt, "id = ? AND turn_id = ?", active.AttemptId, turn.ID).Error; err != nil {
		return "", true, err
	}
	var record persistence.CapabilityReadinessSnapshot
	if err := tx.First(&record, "snapshot_id = ? AND ptid = ? AND agent_id = ?", attempt.ReadinessSnapshotID,
		row.ActorPTID, turn.AgentID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return intent.IntentId, false, nil
		}
		return "", true, err
	}
	var readiness model.CapabilityReadinessSnapshot
	if err := proto.Unmarshal(record.Payload, &readiness); err != nil {
		return "", true, err
	}
	config := &TurnConfig{ActorID: row.ActorPTID, AgentID: turn.AgentID, ConversationID: row.ConversationID,
		TurnID: turn.ID, AttemptID: attempt.ID, ClientCapabilitySessionID: readiness.GetSelectedClientSessionId()}
	authority, err := loadAuthorizedCapabilitySet(tx.Statement.Context, tx, config, true, true)
	if err != nil {
		var business *errcode.BizError
		if errors.As(err, &business) && business.Cause == nil && business.HTTPStatus >= 400 && business.HTTPStatus < 500 {
			return intent.IntentId, false, nil
		}
		return "", true, err
	}
	var calls []persistence.ToolCall
	if err := tx.Where("actor_id = ? AND turn_id = ? AND attempt_id = ? AND target_device_id = ? AND tool_name LIKE ?",
		row.ActorPTID, turn.ID, attempt.ID, row.DeviceID, "browser_%").Find(&calls).Error; err != nil {
		return "", true, err
	}
	for _, call := range calls {
		var arguments struct {
			SessionID string `json:"session_id"`
			TabID     string `json:"tab_id"`
		}
		if json.Unmarshal(call.BoundedArguments, &arguments) == nil &&
			arguments.SessionID == row.ID && arguments.TabID == intent.TabId {
			if _, ok := authority.ResolveToolCall(call.ToolName, string(call.BoundedArguments)); ok {
				return intent.IntentId, true, nil
			}
		}
	}
	return intent.IntentId, false, nil
}

func (s *BrowserSessionService) reconcileBrowserIntentWithAuthorityTx(tx *gorm.DB, row *persistence.BrowserSession,
	expectedIntentID string, authorityAvailable bool,
) error {
	if err := s.reconcileBrowserIntentTx(tx, row); err != nil {
		return err
	}
	if !authorityAvailable {
		intent, err := browserIntent(row)
		if err != nil {
			return err
		}
		if intent != nil && intent.IntentId == expectedIntentID &&
			intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING {
			return closeBrowserIntentTx(tx, row, intent, "authority_unavailable", s.now())
		}
	}
	return nil
}

func browserIntentControlExpected(row *persistence.BrowserSession, req *model.UpdateBrowserSessionRequest) (*model.BrowserHandoffIntent, error) {
	intent, err := browserIntent(row)
	if err != nil || intent == nil {
		if err == nil && req.HandoffIntentId != "" {
			return nil, invalidToolState("browser intent is closed or unavailable")
		}
		return intent, err
	}
	if req.HandoffIntentId != intent.IntentId || req.ExpectedIntentRevision != intent.Revision {
		return nil, invalidToolState("browser intent revision changed")
	}
	if intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING ||
		intent.State == model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED {
		return nil, invalidToolState("browser intent has no control authority")
	}
	return intent, nil
}
