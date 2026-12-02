package service

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func executionStateForEnvelope(envelope *model.ClientCapabilityRequest) *model.ClientCapabilityExecutionState {
	return &model.ClientCapabilityExecutionState{
		RequestId: envelope.GetRequestId(), ToolCallId: envelope.GetToolCallId(),
		FencingToken: envelope.GetFencingToken(), DispatchSequence: envelope.GetDispatchSequence(),
		PayloadHash: envelope.GetPayloadHash(), StdoutTotalBytes: 140001,
	}
}

func TestClientExecutionControlRetainsPreparedDispatchAcrossRenewal(t *testing.T) {
	f := newToolDispatchFixture(t)
	f.seedTurnAuthority(t, f.propose(t, "running-command"))
	envelope := f.pullSingleEnvelope(t)
	prepared := receiptForEnvelope(envelope, 1, model.ClientCapabilityReceiptStatus_CLIENT_CAPABILITY_RECEIPT_STATUS_PREPARED)
	if response, err := f.service.SubmitReceipt(context.Background(), f.actorID, f.deviceID,
		f.signedReceiptRequest(t, prepared)); err != nil || !response.GetAccepted() {
		t.Fatalf("prepare: response=%+v err=%v", response, err)
	}
	if err := f.db.Model(&persistence.ClientCapabilityLease{}).
		Where("session_id = ?", f.session.GetCapabilitySessionId()).Update("lease_revision", 2).Error; err != nil {
		t.Fatal(err)
	}
	request := f.signedPullRequest(t, "execution-control", 33)
	request.Executions = []*model.ClientCapabilityExecutionState{executionStateForEnvelope(envelope)}
	request.CommandProof = nil
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS,
		"execution-control-with-state", 34)
	response, err := f.service.PullCapabilityRequests(context.Background(), f.actorID, f.deviceID, request)
	if err != nil {
		t.Fatal(err)
	}
	if len(response.GetExecutionControls()) != 1 || response.ExecutionControls[0].GetStopRequested() {
		t.Fatalf("renewal stopped original execution: %+v", response)
	}
	var outbox persistence.ToolDispatchOutbox
	if err := f.db.Where("request_id = ?", envelope.GetRequestId()).First(&outbox).Error; err != nil {
		t.Fatal(err)
	}
	if outbox.InvalidatedAt != nil || outbox.AcknowledgedAt == nil {
		t.Fatalf("prepared dispatch retired during renewal: %+v", outbox)
	}
	var call persistence.ToolCall
	if err := f.db.Where("tool_call_id = ?", envelope.GetToolCallId()).First(&call).Error; err != nil {
		t.Fatal(err)
	}
	if call.FencingToken != envelope.GetFencingToken() || call.CapabilityLeaseRevision != envelope.GetCapabilityLeaseRevision() {
		t.Fatal("renewal rewrote admitted execution identity")
	}
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", call.TurnID).
		Update("status", string(domain.TurnStatusCancelled)).Error; err != nil {
		t.Fatal(err)
	}
	var notifications []clientLeaseExpiredTurn
	controls, err := f.service.clientExecutionControlsTx(f.db, f.actorID, f.deviceID,
		f.session.GetCapabilitySessionId(), request.Executions, &notifications, f.now)
	if err != nil || len(controls) != 1 || !controls[0].GetStopRequested() || controls[0].GetReason() != "turn_cancelled" {
		t.Fatalf("cancel control=%+v err=%v", controls, err)
	}
}

func TestClientExecutionControlRejectsForeignOrChangedDispatch(t *testing.T) {
	f := newToolDispatchFixture(t)
	f.seedTurnAuthority(t, f.propose(t, "control-boundary"))
	envelope := f.pullSingleEnvelope(t)
	valid := executionStateForEnvelope(envelope)
	for name, mutate := range map[string]func(*model.ClientCapabilityExecutionState){
		"request":  func(s *model.ClientCapabilityExecutionState) { s.RequestId = "foreign" },
		"tool":     func(s *model.ClientCapabilityExecutionState) { s.ToolCallId = "foreign" },
		"fence":    func(s *model.ClientCapabilityExecutionState) { s.FencingToken++ },
		"sequence": func(s *model.ClientCapabilityExecutionState) { s.DispatchSequence++ },
		"payload":  func(s *model.ClientCapabilityExecutionState) { s.PayloadHash = "foreign" },
	} {
		t.Run(name, func(t *testing.T) {
			state := proto.Clone(valid).(*model.ClientCapabilityExecutionState)
			mutate(state)
			var notifications []clientLeaseExpiredTurn
			if controls, err := f.service.clientExecutionControlsTx(f.db, f.actorID, f.deviceID,
				f.session.GetCapabilitySessionId(), []*model.ClientCapabilityExecutionState{state}, &notifications, f.now); err == nil || controls != nil {
				t.Fatalf("invalid dispatch accepted: %+v %v", controls, err)
			}
		})
	}
	for _, scope := range [][3]string{
		{"ptid:foreign", f.deviceID, f.session.GetCapabilitySessionId()},
		{f.actorID, "foreign-device", f.session.GetCapabilitySessionId()},
		{f.actorID, f.deviceID, "foreign-session"},
	} {
		var notifications []clientLeaseExpiredTurn
		if _, err := f.service.clientExecutionControlsTx(f.db, scope[0], scope[1], scope[2],
			[]*model.ClientCapabilityExecutionState{valid}, &notifications, f.now); err == nil {
			t.Fatalf("foreign scope accepted: %v", scope)
		}
	}
	var notifications []clientLeaseExpiredTurn
	if _, err := f.service.clientExecutionControlsTx(f.db, f.actorID, f.deviceID, f.session.GetCapabilitySessionId(),
		[]*model.ClientCapabilityExecutionState{valid, valid}, &notifications, f.now); err == nil {
		t.Fatal("duplicate active request accepted")
	}
}

func TestClientExecutionProgressPersistsOnceAndKeepsTerminalFence(t *testing.T) {
	f := newToolDispatchFixture(t)
	f.seedTurnAuthority(t, f.propose(t, "progress-command"))
	envelope := f.pullSingleEnvelope(t)
	state := executionStateForEnvelope(envelope)
	var notifications []clientLeaseExpiredTurn
	for i := 0; i < 2; i++ {
		if _, err := f.service.clientExecutionControlsTx(f.db, f.actorID, f.deviceID,
			f.session.GetCapabilitySessionId(), []*model.ClientCapabilityExecutionState{state},
			&notifications, f.now); err != nil { t.Fatal(err) }
	}
	var call persistence.ToolCall
	if err := f.db.First(&call, "tool_call_id = ?", state.ToolCallId).Error; err != nil { t.Fatal(err) }
	if call.StdoutTotalBytes != 140001 || len(notifications) != 1 { t.Fatalf("counts=%d notifications=%v", call.StdoutTotalBytes, notifications) }
	var rows []persistence.TurnEvent
	if err := f.db.Where("turn_id = ? AND event_type = ?", call.TurnID, "progress").Find(&rows).Error; err != nil { t.Fatal(err) }
	if len(rows) != 1 { t.Fatalf("duplicate progress: %v", rows) }
	var event TurnEvent
	if err := json.Unmarshal([]byte(rows[0].Payload), &event); err != nil { t.Fatal(err) }
	if event.ToolCallID != call.ToolCallID || event.AttemptID != call.AttemptID || len(event.ExecutionProgress) == 0 {
		t.Fatalf("unbound progress: %+v", event)
	}
	if err := f.db.Model(&persistence.AgentTurn{}).Where("id = ?", call.TurnID).Update("status", "cancelled").Error; err != nil { t.Fatal(err) }
	state.StdoutTotalBytes++
	controls, err := f.service.clientExecutionControlsTx(f.db, f.actorID, f.deviceID,
		f.session.GetCapabilitySessionId(), []*model.ClientCapabilityExecutionState{state}, &notifications, f.now)
	if err != nil || !controls[0].StopRequested || len(notifications) != 1 { t.Fatalf("late progress=%v %v", controls, err) }
	if err := f.db.First(&call, "id = ?", call.ID).Error; err != nil { t.Fatal(err) }
	if call.StdoutTotalBytes != 140001 { t.Fatal("late progress changed terminal facts") }
}
