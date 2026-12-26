package service

import (
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func baseDecisionRequest() *model.SubmitToolApprovalDecisionRequest {
	return &model.SubmitToolApprovalDecisionRequest{
		ApprovalId:       "approval-1",
		ToolCallId:       "call-1",
		DecisionId:       "decision-1",
		ExpectedRevision: 3,
		Approved:         true,
		IdempotencyKey:   "idem-1",
	}
}

func TestDecisionPayloadHashGrantScopeCompatibility(t *testing.T) {
	legacy := baseDecisionRequest()
	empty := baseDecisionRequest()
	empty.GrantScope = ""
	once := baseDecisionRequest()
	once.GrantScope = "ONCE"

	if decisionPayloadHash(legacy) != decisionPayloadHash(empty) {
		t.Fatal("empty grant_scope must not change the legacy hash")
	}
	if decisionPayloadHash(empty) != decisionPayloadHash(once) {
		t.Fatal("ONCE grant_scope is the default and must not change the hash")
	}

	session := baseDecisionRequest()
	session.GrantScope = "SESSION"
	workspace := baseDecisionRequest()
	workspace.GrantScope = "WORKSPACE"

	if decisionPayloadHash(session) == decisionPayloadHash(legacy) {
		t.Fatal("non-default SESSION scope must bind the payload hash")
	}
	if decisionPayloadHash(session) == decisionPayloadHash(workspace) {
		t.Fatal("distinct scopes must produce distinct hashes")
	}
	sessionAgain := baseDecisionRequest()
	sessionAgain.GrantScope = "SESSION"
	if decisionPayloadHash(session) != decisionPayloadHash(sessionAgain) {
		t.Fatal("hash must be deterministic for identical requests")
	}

	// Scope composes with answer: answer-only hash must differ from the same
	// request carrying a durable scope (canonical order is answer then scope).
	answerOnly := baseDecisionRequest()
	answerOnly.Answer = "because"
	answerWithScope := baseDecisionRequest()
	answerWithScope.Answer = "because"
	answerWithScope.GrantScope = "SESSION"
	if decisionPayloadHash(answerOnly) == decisionPayloadHash(answerWithScope) {
		t.Fatal("scope must bind the hash even when answer is present")
	}
}
