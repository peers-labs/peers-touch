package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"gorm.io/gorm"
)

func approveNativeResultFixture(t *testing.T, f toolDispatchFixture, config *TurnConfig,
	request cli.NativeApprovalRequest, iteration uint32,
) persistence.ToolCall {
	t.Helper()
	proposal := nativeApprovalTestProposal(config)
	proposal.ToolBatchID, proposal.Iteration = fmt.Sprint("native-result-batch-", iteration), iteration
	key, _ := cli.NativeRPCRequestIdentity(request.ID)
	body, _ := json.Marshal(request)
	proposal.Calls[0].ToolCallID = "native_approval_" + hashString(config.AttemptID + "\x00" + key)[:32]
	proposal.Calls[0].Arguments = body
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), proposal); err != nil {
		t.Fatal(err)
	}
	var call persistence.ToolCall
	if err := f.db.Where("tool_call_id = ?", proposal.Calls[0].ToolCallID).First(&call).Error; err != nil {
		t.Fatal(err)
	}
	decision := &model.SubmitToolApprovalDecisionRequest{
		ToolCallId: call.ToolCallID, ApprovalId: call.ApprovalID, DecisionId: fmt.Sprint("native-result-decision-", iteration),
		Approved: true, IdempotencyKey: fmt.Sprint("native-result-decision-", iteration), ExpectedRevision: call.DecisionRevision,
	}
	decision.PayloadHash = decisionPayloadHash(decision)
	if response, err := f.service.SubmitDecision(context.Background(), f.actorID, decision); err != nil || !response.GetAccepted() {
		t.Fatal("native result fixture decision failed", response, err)
	}
	return call
}

func nativeResultTestEvent(status string, exit int) *cli.NativeItemEvent {
	return &cli.NativeItemEvent{Method: "item/completed", Params: []byte(fmt.Sprintf(
		`{"threadId":"original-session","turnId":"native-turn","item":{"id":"native-item","type":"commandExecution","status":%q,"exitCode":%d,"durationMs":9007199254740993,"aggregatedOutput":%q}}`,
		status, exit, strings.Repeat("actual native output\n", 300)))}
}

func TestNativeItemResultUsesOriginalReceiptWithoutSecondExecution(t *testing.T) {
	for _, outcome := range []struct {
		name, nativeStatus, callStatus, receiptStatus string
		exit                                          int
	}{
		{"success", "completed", persistence.ToolCallStatusSucceeded, persistence.ToolReceiptStatusApplied, 0},
		{"failed", "failed", persistence.ToolCallStatusFailed, persistence.ToolReceiptStatusFailed, 9},
		{"nonzero_completed", "completed", persistence.ToolCallStatusFailed, persistence.ToolReceiptStatusFailed, 9},
		{"declined", "declined", persistence.ToolCallStatusDenied, persistence.ToolReceiptStatusDenied, 0},
		{"declined_with_exit", "declined", persistence.ToolCallStatusDenied, persistence.ToolReceiptStatusDenied, 9},
	} {
		t.Run(outcome.name, func(t *testing.T) {
			f, turns, config := nativeApprovalFixture(t)
			call := approveNativeResultFixture(t, f, config, nativeApprovalTestRequest(), 1)
			event := nativeResultTestEvent(outcome.nativeStatus, outcome.exit)
			for repeat := 0; repeat < 2; repeat++ {
				if err := turns.persistNativeItemResult(context.Background(), config, event); err != nil {
					t.Fatal(err)
				}
			}
			var stored persistence.ToolCall
			var result persistence.ToolResult
			if err := f.db.Where("id = ?", call.ID).First(&stored).Error; err != nil ||
				stored.Status != outcome.callStatus || stored.ExecutionAttemptCount != 0 ||
				stored.FencingToken != 0 || !stored.ResultPersisted {
				t.Fatal("native result changed its execution owner", stored, err)
			}
			if err := f.db.Where("id = ?", stored.ResultID).First(&result).Error; err != nil ||
				result.Status != outcome.receiptStatus || !json.Valid(result.BoundedResult) {
				t.Fatal("native result receipt was not preserved", result, err)
			}
			var payload struct {
				Scope     string               `json:"outcome_scope"`
				RequestID json.RawMessage      `json:"approval_request_id"`
				Item      *cli.NativeItemEvent `json:"native_item"`
			}
			if json.Unmarshal(result.BoundedResult, &payload) != nil || payload.Scope != "item" ||
				string(payload.RequestID) != "9007199254740993" ||
				payload.Item == nil || string(payload.Item.Params) != string(event.Params) {
				t.Fatal("native result lost original bytes or request identity")
			}
			var receipts, continuations, dispatches int64
			f.db.Model(&persistence.ToolResult{}).Count(&receipts)
			f.db.Model(&persistence.ToolContinuation{}).Count(&continuations)
			f.db.Model(&persistence.ToolDispatchOutbox{}).Count(&dispatches)
			if receipts != 1 || continuations != 0 || dispatches != 0 {
				t.Fatal("native observation duplicated results or scheduled execution", receipts, continuations, dispatches)
			}
			var events []persistence.TurnEvent
			if err := f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "tool_result").Find(&events).Error; err != nil ||
				len(events) != 1 {
				t.Fatal("native result event was lost or duplicated", len(events), err)
			}
			var originalEvent TurnEvent
			if json.Unmarshal([]byte(events[0].Payload), &originalEvent) != nil ||
				originalEvent.ToolCallID != call.ToolCallID || originalEvent.Result != string(result.BoundedResult) ||
				(originalEvent.Error == "") != (outcome.receiptStatus == persistence.ToolReceiptStatusApplied) {
				t.Fatal("native result event lost the complete accepted receipt")
			}
			if count, err := f.service.ReconcileReadyContinuations(context.Background()); err != nil || count != 0 {
				t.Fatal("native receipt entered model recovery", count, err)
			}
			var turn persistence.AgentTurn
			if err := f.db.Where("id = ?", config.TurnID).First(&turn).Error; err != nil ||
				turn.Status != string(domain.TurnStatusRunning) {
				t.Fatal("native result replaced the running original Turn", turn.Status, err)
			}
			changed := nativeResultTestEvent("failed", 8)
			if err := turns.persistNativeItemResult(context.Background(), config, changed); err == nil {
				t.Fatal("changed native result replay was accepted")
			}
		})
	}
}

func TestNativeItemResultAndOriginalEventCommitTogether(t *testing.T) {
	f, turns, config := nativeApprovalFixture(t)
	call := approveNativeResultFixture(t, f, config, nativeApprovalTestRequest(), 1)
	const callback = "native_result_event_failure"
	if err := f.db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == (persistence.TurnEvent{}).TableName() {
			tx.AddError(errors.New("original event storage unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.db.Callback().Create().Remove(callback) })
	event := nativeResultTestEvent("completed", 0)
	if err := turns.persistNativeItemResult(context.Background(), config, event); err == nil {
		t.Fatal("native result accepted a missing durable event")
	}
	var stored persistence.ToolCall
	var count int64
	if err := f.db.Where("id = ?", call.ID).First(&stored).Error; err != nil ||
		stored.Status != persistence.ToolCallStatusApproved || stored.ResultPersisted {
		t.Fatal("failed event left a ghost native completion", stored, err)
	}
	if err := f.db.Model(&persistence.ToolResult{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("failed event left a native receipt", count, err)
	}
	f.db.Callback().Create().Remove(callback)
	if err := turns.persistNativeItemResult(context.Background(), config, event); err != nil {
		t.Fatal("original item could not be retried after storage recovery", err)
	}
}

func TestNativeItemResultCannotCreditSubcommandFromParentCompletion(t *testing.T) {
	for _, count := range []int{1, 2} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			f, turns, config := nativeApprovalFixture(t)
			for index := 1; index <= count; index++ {
				request := nativeApprovalTestRequest()
				request.ID = json.RawMessage(fmt.Sprint(index))
				request.Params = []byte(fmt.Sprintf(`{"threadId":"original-session","turnId":"native-turn","itemId":"native-item","approvalId":"callback-%d","command":"a subcommand"}`, index))
				approveNativeResultFixture(t, f, config, request, uint32(index))
			}
			if err := turns.persistNativeItemResult(context.Background(), config, nativeResultTestEvent("completed", 0)); err != nil {
				t.Fatal(err)
			}
			var calls []persistence.ToolCall
			if err := f.db.Find(&calls).Error; err != nil || len(calls) != count {
				t.Fatal(err)
			}
			for _, call := range calls {
				if call.Status != persistence.ToolCallStatusUnknownSideEffect || call.ExecutionAttemptCount != 0 {
					t.Fatal("parent completion invented subcommand success", call.Status)
				}
			}
			var events []persistence.TurnEvent
			if err := f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "tool_result").Find(&events).Error; err != nil ||
				len(events) != count {
				t.Fatal("callback outcome events were omitted", len(events), err)
			}
			for _, stored := range events {
				var event TurnEvent
				if json.Unmarshal([]byte(stored.Payload), &event) != nil || event.Error == "" {
					t.Fatal("unknown callback event projected a successful tool")
				}
			}
		})
	}
}

func TestNativeItemResultRefusesStaleSourceAndRetainsUnapprovedActivityOnly(t *testing.T) {
	for _, change := range []string{"no_permission", "configuration", "attempt", "session", "turn", "missing_outcome", "missing_event_owner"} {
		t.Run(change, func(t *testing.T) {
			f, turns, config := nativeApprovalFixture(t)
			if change != "no_permission" {
				approveNativeResultFixture(t, f, config, nativeApprovalTestRequest(), 1)
			}
			event := nativeResultTestEvent("completed", 0)
			switch change {
			case "configuration":
				if err := f.db.Model(&persistence.AgentProvider{}).Where("id = ?", config.ExecutionSelection.RecordId).Update("version", 2).Error; err != nil {
					t.Fatal(err)
				}
			case "attempt":
				if err := f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).Update("ended_at", time.Now()).Error; err != nil {
					t.Fatal(err)
				}
			case "session":
				event.Params = []byte(strings.ReplaceAll(string(event.Params), "original-session", "foreign-session"))
			case "turn":
				if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).Update("status", "cancelled").Error; err != nil {
					t.Fatal(err)
				}
			case "missing_outcome":
				event.Params = []byte(strings.Replace(string(event.Params), `"status":"completed",`, "", 1))
			case "missing_event_owner":
				turns.convService = nil
			}
			err := turns.persistNativeItemResult(context.Background(), config, event)
			if (change == "no_permission") != (err == nil) {
				t.Fatal("native result source fence differs", change, err)
			}
			var count int64
			if err := f.db.Model(&persistence.ToolResult{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatal("unapproved or stale observation became a result", count, err)
			}
		})
	}
}
