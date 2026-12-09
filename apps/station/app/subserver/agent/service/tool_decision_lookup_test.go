package service

import (
	"context"
	"crypto/sha256"
	"testing"

	"google.golang.org/protobuf/proto"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestToolDecisionLookupOriginalReceiptAndReadOnlyAbsence(t *testing.T) {
	fixture, proposal, decision, _, _ := browserClarificationFixture(t, "lookup")
	if err := fixture.db.Create(&persistence.Conversation{
		ID: proposal.ConversationID, AgentID: proposal.AgentID, ActorPTID: fixture.actorID,
		Title: "decision lookup", Status: "active", CreatedAt: fixture.now, UpdatedAt: fixture.now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	svc := &TurnAdmissionService{db: fixture.db}
	request := &model.SubmitToolApprovalDecisionRequest{
		ApprovalId: decision.ApprovalID, ToolCallId: proposal.Calls[0].ToolCallID,
		DecisionId: "mobile-decision", IdempotencyKey: "mobile-decision",
		ExpectedRevision: decision.DecisionRevision, Approved: false,
	}
	request.PayloadHash = decisionPayloadHash(request)
	command := &model.AgentCommand{CommandId: request.IdempotencyKey,
		Request: &model.AgentCommand_Decision{Decision: &model.AgentToolDecisionCommand{
			ConversationId: proposal.ConversationID, TurnId: proposal.TurnID, Request: request,
		}}}
	lookup := func(input *model.AgentCommand) *model.LookupAgentCommandResponse {
		t.Helper()
		result, err := svc.LookupCommand(context.Background(), fixture.actorID,
			&model.LookupAgentCommandRequest{Command: input})
		if err != nil {
			t.Fatal(err)
		}
		wrapper, _ := proto.MarshalOptions{Deterministic: true}.Marshal(input)
		hash := sha256.Sum256(wrapper)
		if !proto.Equal(input, result.Command) || string(hash[:]) != string(result.CommandPayloadSha256) {
			t.Fatal("lookup lost exact command identity")
		}
		return result
	}
	if found := lookup(command); found.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND {
		t.Fatalf("absence: %v", found)
	}
	var count int64
	fixture.db.Model(&persistence.ToolDecisionCommand{}).Count(&count)
	if count != 0 {
		t.Fatal("read-only lookup created a decision")
	}
	receipt, err := fixture.service.SubmitDecision(context.Background(), fixture.actorID, request)
	if err != nil || !receipt.GetAccepted() {
		t.Fatalf("original decision: %v %v", receipt, err)
	}
	for i := 0; i < 2; i++ {
		found := lookup(command)
		if found.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED ||
			!proto.Equal(receipt, found.GetDecision()) {
			t.Fatalf("lost acknowledgement: %v", found)
		}
	}
	var call persistence.ToolCall
	fixture.db.First(&call, "tool_call_id = ?", request.ToolCallId)
	if call.DuplicateDeliveryCount != 0 {
		t.Fatal("query counted as a second decision delivery")
	}
	changed := proto.Clone(command).(*model.AgentCommand)
	changed.GetDecision().Request.Approved = true
	changed.GetDecision().Request.Answer = "browser_returned"
	changed.GetDecision().Request.PayloadHash = decisionPayloadHash(changed.GetDecision().Request)
	if found := lookup(changed); found.State != model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT ||
		found.Receipt != nil {
		t.Fatalf("different intent inherited the original result: %v", found)
	}
	changed.GetDecision().TurnId = "another-turn"
	_, err = svc.LookupCommand(context.Background(), fixture.actorID, &model.LookupAgentCommandRequest{Command: changed})
	requireQueueErrorCode(t, err, errcode.AgentNotFound)
	_, err = svc.LookupCommand(context.Background(), "ptid:other", &model.LookupAgentCommandRequest{Command: command})
	requireQueueErrorCode(t, err, errcode.AgentNotFound)
}
