package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type processFixture struct {
	toolDispatchFixture
	terminal     *TerminalSessionService
	admission    *TurnAdmissionService
	identity     *model.TerminalProcessIdentity
	origin       persistence.AgentTurn
	result       persistence.ToolResult
	continuation persistence.ToolContinuation
}

func newProcessFixture(t *testing.T) *processFixture {
	t.Helper()
	return newProcessFixtureWithDispatch(t, newToolDispatchFixture(t))
}

func newProcessFixtureWithDispatch(t *testing.T, dispatch toolDispatchFixture) *processFixture {
	t.Helper()
	f := &processFixture{toolDispatchFixture: dispatch}
	if err := f.db.AutoMigrate(&persistence.TerminalSession{}, &persistence.TurnQueueEntry{},
		&persistence.AgentTurnAmendment{}); err != nil {
		t.Fatal(err)
	}
	f.terminal = NewTerminalSessionService()
	f.terminal.SetDB(f.db)
	f.terminal.now = func() time.Time { return f.now }
	f.admission = newTurnAdmissionServiceWithDB(f.db)
	f.admission.now = func() time.Time { return f.now }
	f.terminal.SetTurnAdmissionService(f.admission)
	f.service.SetTerminalSessionService(f.terminal)
	lease := proto.Clone(f.session).(*model.ClientCapabilityLease)
	lease.Capabilities = append(lease.Capabilities, &model.ClientCapability{
		CapabilityId: "shell.allowlist", SchemaVersion: "1",
		Permission:  model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED,
		Constraints: &model.CapabilityConstraints{AllowedResourceKinds: []string{"workspace"}},
	})
	encoded, _ := proto.Marshal(lease)
	if err := f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", lease.GetCapabilitySessionId()).
		Update("lease_payload", encoded).Error; err != nil {
		t.Fatal(err)
	}
	grant := &model.ClientResourceRef{
		ResourceRef: "workspace-original", Ptid: f.actorID, DeviceId: f.deviceID,
		CapabilitySessionId: lease.GetCapabilitySessionId(), CapabilityId: "shell.allowlist",
		PermissionGrantId: "grant-original", IntegrityHash: "integrity-original",
		ExpiresAt: timestamppb.New(f.now.Add(time.Hour)),
	}
	if err := f.db.Create(&persistence.ClientCapabilityResourceGrant{
		SessionID: lease.GetCapabilitySessionId(), CapabilityID: grant.GetCapabilityId(),
		ActorID: f.actorID, DeviceID: f.deviceID, ResourceRef: grant.GetResourceRef(),
		PermissionGrantID: grant.GetPermissionGrantId(), IntegrityHash: grant.GetIntegrityHash(),
		ExpiresAt: f.now.Add(time.Hour),
	}).Error; err != nil {
		t.Fatal(err)
	}
	conversation := persistence.Conversation{
		ID: "process-topic", AgentID: "agent-1", ActorPTID: f.actorID, Status: "active",
		ProviderID: "provider-1", Version: 1,
	}
	f.origin = persistence.AgentTurn{
		ID: "process-origin", ConversationID: conversation.ID, AgentID: conversation.AgentID,
		Status: "completed", StartedAt: f.now.Add(-time.Second),
		ContextInputAnchored: true, ContextInputHeadID: "original-context", ContextInputBranchID: "original-branch",
		ProviderContinuationCount: 2,
	}
	snapshot := &model.RuntimeSnapshot{
		RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL, ProviderId: "provider-1", ModelId: "model-1",
		Budget: &model.RuntimeBudget{MaxAttempts: 3, MaxAgentSteps: 8, MaxToolCalls: 12, WallTimeMs: 300000,
			MaxIdenticalToolCalls: 3, MaxInputTokens: 10000, MaxOutputTokens: 1000},
	}
	snapshotBytes, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	hash, _ := runtimeSnapshotHash(snapshot)
	attempt := persistence.TurnAttempt{
		ID: "process-attempt", TurnID: f.origin.ID, AttemptIndex: 1, Status: "completed",
		RuntimeSnapshot: snapshotBytes, RuntimeSnapshotHash: hash, StartedAt: f.origin.StartedAt,
	}
	f.identity = &model.TerminalProcessIdentity{
		SessionId: "terms-01AAAAAAAAAAAAAAAAAAAAAAAA", ExecutionId: "execution-original",
		ConversationId: conversation.ID, TurnId: f.origin.ID, AttemptId: attempt.ID,
		ToolCallId: "process-start-call", RequestId: "process-start-request", DeviceId: f.deviceID,
		CapabilitySessionId: lease.GetCapabilitySessionId(), CapabilityLeaseRevision: lease.GetLeaseRevision(),
		FencingToken: 1, DispatchSequence: 1, WorkerGeneration: "generation-original", ResourceRef: grant.GetResourceRef(),
	}
	refs, _ := proto.Marshal(&model.ClientCapabilityRequest{ResourceRefs: []*model.ClientResourceRef{grant}})
	deadline := f.now.Add(2 * time.Minute)
	call := persistence.ToolCall{
		ID: "process-call-row", ActorID: f.actorID, ConversationID: conversation.ID,
		TurnID: f.origin.ID, AttemptID: attempt.ID, ToolCallID: f.identity.ToolCallId,
		ToolName: "local_process_start", CapabilityID: "shell.allowlist", SchemaVersion: "1",
		CapabilitySessionID: lease.GetCapabilitySessionId(), TargetDeviceID: f.deviceID,
		CapabilityLeaseRevision: f.identity.CapabilityLeaseRevision, FencingToken: 1, DispatchSequence: 1,
		BoundedArguments: []byte(`{"command":"sh","args":["-c","exit 7"]}`), ResourceRefs: refs,
		Status: "succeeded", ResultID: "process-result", ExecutionDeadline: &deadline,
	}
	f.result = persistence.ToolResult{
		ID: call.ResultID, ToolCallID: call.ToolCallID, TurnID: call.TurnID, AttemptID: call.AttemptID,
		Status: "applied", PayloadHash: "original-result-hash", BoundedResult: []byte("original-running-receipt"),
		MessageID: "original-tool-message",
	}
	f.continuation = persistence.ToolContinuation{
		ID: "original-continuation", TurnID: call.TurnID, AttemptID: call.AttemptID,
		ToolBatchID: "original-batch", Status: "completed", ProviderResponse: []byte("original-response"),
	}
	envelope, _ := proto.Marshal(&model.ClientCapabilityRequest{
		RequestId: f.identity.RequestId, ResourceRefs: []*model.ClientResourceRef{grant},
	})
	outbox := persistence.ToolDispatchOutbox{
		RequestID: f.identity.RequestId, ToolCallID: call.ToolCallID,
		ActorID: f.actorID, DispatchSequence: 1, Envelope: envelope,
	}
	for _, value := range []interface{}{&conversation, &f.origin, &attempt, &call, &f.result, &f.continuation, &outbox} {
		if err := f.db.Create(value).Error; err != nil {
			t.Fatal(err)
		}
	}
	identityJSON, _ := protojson.Marshal(f.identity)
	receiptJSON, _ := json.Marshal(map[string]interface{}{
		"ok": true, "toolName": call.ToolName, "callId": call.ToolCallID,
		"output": map[string]interface{}{"process_identity": json.RawMessage(identityJSON), "status": "running", "pid": 123},
	})
	if err := f.terminal.registerProcessStartTx(f.db, &call,
		&model.ClientCapabilityReceipt{ResultId: f.result.ID, BoundedResult: receiptJSON}, f.now); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *processFixture) exit() *model.TerminalProcessObservation {
	return &model.TerminalProcessObservation{Identity: proto.Clone(f.identity).(*model.TerminalProcessIdentity),
		Sequence: 2, Status: model.TerminalSessionStatus_TERMINAL_SESSION_STATUS_EXITED,
		ExitCode: proto.Int32(7), OutputBytes: 12345, ObservedAt: timestamppb.New(f.now)}
}

func (f *processFixture) observe(t *testing.T, observation *model.TerminalProcessObservation) *model.TerminalProcessControl {
	t.Helper()
	controls, err := f.terminal.ObserveProcesses(context.Background(), f.actorID, f.deviceID,
		f.identity.GetCapabilitySessionId(), []*model.TerminalProcessObservation{observation})
	if err != nil || len(controls) != 1 {
		t.Fatalf("observe: %v %+v", err, controls)
	}
	return controls[0]
}

func TestProcessExitFreshFIFOAndOriginalRecords(t *testing.T) {
	f := newProcessFixture(t)
	user := admissionRequest("user-before-exit", "original user input")
	user.ConversationId = f.origin.ConversationID
	if _, err := f.admission.Admit(context.Background(), f.actorID, user); err != nil {
		t.Fatal(err)
	}
	control := f.observe(t, f.exit())
	if control.NotificationDisposition != "admitted" {
		t.Fatalf("exit not queued: %+v", control)
	}
	f.observe(t, f.exit())
	var entries []persistence.TurnQueueEntry
	f.db.Order("queue_sequence").Find(&entries)
	if len(entries) != 1 {
		t.Fatalf("duplicate notification: %d", len(entries))
	}
	var follow persistence.AgentTurn
	f.db.First(&follow, "id = ?", entries[0].AdmittedTurnID)
	if follow.ID == f.origin.ID || follow.UserInput != nil || len(follow.ProcessSource) == 0 ||
		follow.ContextInputHeadID != f.origin.ContextInputHeadID || follow.ContextInputBranchID != f.origin.ContextInputBranchID {
		t.Fatalf("source/branch was replaced: %+v", follow)
	}
	if next, err := f.admission.AdmitNext(context.Background(), f.actorID, f.origin.ConversationID); err != nil || next != nil {
		t.Fatalf("notification overtook active user: %v %+v", err, next)
	}
	var result persistence.ToolResult
	var continuation persistence.ToolContinuation
	f.db.First(&result, "id = ?", f.result.ID)
	f.db.First(&continuation, "id = ?", f.continuation.ID)
	if !reflect.DeepEqual(result.BoundedResult, f.result.BoundedResult) ||
		result.PayloadHash != f.result.PayloadHash || !reflect.DeepEqual(continuation.ProviderResponse, f.continuation.ProviderResponse) ||
		continuation.Status != f.continuation.Status {
		t.Fatal("exit modified original result/continuation")
	}
	var messages int64
	f.db.Model(&persistence.AgentMessage{}).Count(&messages)
	if messages != 0 {
		t.Fatal("process notification created a user message")
	}
}

func TestProcessObservationFences(t *testing.T) {
	for _, test := range []string{"cancel", "deleted", "revoked", "grant-replaced", "deadline", "budget", "unknown", "stopped", "snapshot"} {
		t.Run(test, func(t *testing.T) {
			f := newProcessFixture(t)
			exit := f.exit()
			switch test {
			case "cancel":
				f.db.Model(&f.origin).Update("status", "cancelled")
			case "deleted":
				f.db.Model(&persistence.Conversation{}).Where("id = ?", f.origin.ConversationID).Update("status", "deleted")
			case "revoked":
				f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", f.identity.CapabilitySessionId).Update("revoked_at", f.now)
			case "grant-replaced":
				f.db.Model(&persistence.ClientCapabilityResourceGrant{}).Where("session_id = ? AND capability_id = ?", f.identity.CapabilitySessionId, "shell.allowlist").Update("permission_grant_id", "replacement")
			case "deadline":
				f.db.Model(&persistence.TerminalSession{}).Where("id = ?", f.identity.SessionId).Update("process_deadline", f.now)
			case "budget":
				f.db.Model(&f.origin).Update("provider_continuation_count", 8)
			case "unknown":
				exit.Status = model.TerminalSessionStatus_TERMINAL_SESSION_STATUS_UNKNOWN
				exit.ExitCode = nil
			case "stopped":
				exit.NotificationSuppressed = true
			case "snapshot":
				f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", f.identity.AttemptId).Update("runtime_snapshot_hash", "corrupted")
			}
			if control := f.observe(t, exit); control.NotificationDisposition != "suppressed" {
				t.Fatalf("invalid exit admitted: %+v", control)
			}
			var queued int64
			f.db.Model(&persistence.TurnQueueEntry{}).Count(&queued)
			if queued != 0 {
				t.Fatal("fenced observation created a Turn")
			}
		})
	}
}

func TestProcessObservationConflictAndPublicInjection(t *testing.T) {
	f := newProcessFixture(t)
	f.observe(t, f.exit())
	conflict := f.exit()
	conflict.ExitCode = proto.Int32(0)
	if _, err := f.terminal.ObserveProcesses(context.Background(), f.actorID, f.deviceID,
		f.identity.CapabilitySessionId, []*model.TerminalProcessObservation{conflict}); err == nil {
		t.Fatal("conflicting duplicate accepted")
	}
	foreign := f.exit()
	foreign.Identity.FencingToken++
	if _, err := f.terminal.ObserveProcesses(context.Background(), f.actorID, f.deviceID,
		f.identity.CapabilitySessionId, []*model.TerminalProcessObservation{foreign}); err == nil {
		t.Fatal("foreign execution accepted")
	}
	request := admissionRequest("injected", "fabricated input")
	request.ProcessSource = &model.TerminalProcessSource{Observation: f.exit()}
	if _, err := f.admission.Admit(context.Background(), f.actorID, request); err == nil {
		t.Fatal("public process_source injection accepted")
	}
}

func TestProcessColdReconcileSuppressesLateExitWithoutInventingFacts(t *testing.T) {
	f := newProcessFixture(t)
	var before persistence.TerminalSession
	if err := f.db.First(&before, "id = ?", f.identity.SessionId).Error; err != nil {
		t.Fatal(err)
	}
	rows, err := f.terminal.Reconcile(context.Background(), f.actorID, &model.ReconcileTerminalSessionsRequest{
		DeviceId: f.deviceID,
	})
	if err != nil || len(rows) != 1 {
		t.Fatalf("cold reconcile: %v", err)
	}
	if rows[0].Status != terminalStatusUnknown || rows[0].NotificationDisposition != "suppressed" ||
		string(rows[0].ProcessObservation) != string(before.ProcessObservation) {
		t.Fatal("missing live proof invented an exit fact or retained notification authority")
	}
	if control := f.observe(t, f.exit()); control.NotificationDisposition != "suppressed" {
		t.Fatal("cold process admitted a late exit")
	}
	var count int64
	f.db.Model(&persistence.TurnQueueEntry{}).Count(&count)
	if count != 0 {
		t.Fatal("late cold process created a Turn")
	}
}

func TestProcessQueueFullRestartAndReauthorization(t *testing.T) {
	f := newProcessFixture(t)
	for i := 0; i < 9; i++ {
		request := admissionRequest(fmt.Sprintf("user-%d", i), "queued user")
		request.ConversationId = f.origin.ConversationID
		request.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
		if _, err := f.admission.Admit(context.Background(), f.actorID, request); err != nil {
			t.Fatal(err)
		}
	}
	control := f.observe(t, f.exit())
	if control.NotificationDisposition != "pending" {
		t.Fatal("full queue dropped notification")
	}
	var row persistence.TerminalSession
	f.db.First(&row, "id = ?", f.identity.SessionId)
	if row.NotificationRetryAt == nil || !row.NotificationRetryAt.After(f.now) {
		t.Fatal("retry has no backoff")
	}
	f.db.Model(&persistence.TurnQueueEntry{}).Where("queue_sequence = 1").Update("status", "cancelled")
	f.now = row.NotificationRetryAt.Add(time.Millisecond)
	restarted := NewTerminalSessionService()
	restarted.SetDB(f.db)
	restarted.now = func() time.Time { return f.now }
	restarted.SetTurnAdmissionService(f.admission)
	if err := restarted.ReconcileProcessNotifications(context.Background()); err != nil {
		t.Fatal(err)
	}
	f.db.First(&row, "id = ?", row.ID)
	if row.NotificationDisposition != "admitted" {
		t.Fatal("restart did not recover original exit")
	}
	// Only the resource Turn remains pending and no predecessor is active.
	f.db.Model(&persistence.TurnQueueEntry{}).Where("admitted_turn_id <> ?", row.NotificationTurnID).Update("status", "cancelled")
	f.db.Model(&persistence.AgentTurn{}).Where("id <> ?", row.NotificationTurnID).Update("status", "completed")
	f.db.Model(&persistence.ClientCapabilityResourceGrant{}).Where("session_id = ? AND capability_id = ?", f.identity.CapabilitySessionId, "shell.allowlist").Update("permission_grant_id", "new-grant")
	next, err := f.admission.AdmitNext(context.Background(), f.actorID, f.origin.ConversationID)
	if err == nil || next != nil {
		t.Fatal("revoked original grant was admitted at promotion")
	}
}

func TestProcessSourceUsesSystemResourceContext(t *testing.T) {
	f := newProcessFixture(t)
	f.observe(t, f.exit())
	var entry persistence.TurnQueueEntry
	f.db.First(&entry)
	var request model.ExecuteTurnRequest
	_ = proto.Unmarshal(entry.RequestPayload, &request)
	svc := &TurnService{}
	config, err := svc.queuedTurnConfig(f.actorID, &request, entry.AdmittedTurnID)
	if err != nil {
		t.Fatal(err)
	}
	assembly := &PromptAssemblyResult{SystemPrompt: "original instructions"}
	if err := svc.applyProcessSourceContext(context.Background(), f.db, config, assembly); err != nil {
		t.Fatal(err)
	}
	if !config.SkipUserMessage || request.UserInput != "" || config.currentInput != "" ||
		assembly.SystemPrompt != "original instructions" || len(assembly.Segments) != 1 ||
		!strings.Contains(assembly.Segments[0].Content, f.identity.ExecutionId) ||
		assembly.Segments[0].IncludeInSystemPrompt {
		t.Fatal("process source is not system/resource context")
	}
	f.db.Model(&persistence.TerminalSession{}).Where("id = ?", f.identity.SessionId).Update("notification_disposition", "suppressed")
	if _, err := loadProcessSourceTx(f.db, config, f.now); err == nil {
		t.Fatal("late suppression bypassed dispatch fence")
	}
}

func TestProcessObservationUsesOriginalSignedPull(t *testing.T) {
	f := newProcessFixture(t)
	request := &model.PullClientCapabilityRequestsRequest{
		CapabilitySessionId: f.identity.CapabilitySessionId, DeviceId: f.deviceID,
		ProcessObservations: []*model.TerminalProcessObservation{f.exit()},
	}
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_PULL_REQUESTS,
		"process-signed-pull", 71)
	response, err := f.service.PullCapabilityRequests(context.Background(), f.actorID, f.deviceID, request)
	if err != nil || len(response.GetProcessControls()) != 1 ||
		response.GetProcessControls()[0].GetNotificationDisposition() != "admitted" {
		t.Fatalf("signed pull did not admit process source: %v %+v", err, response)
	}
	tampered := proto.Clone(request).(*model.PullClientCapabilityRequestsRequest)
	tampered.ProcessObservations[0].ExitCode = proto.Int32(0)
	response, err = f.service.PullCapabilityRequests(context.Background(), f.actorID, f.deviceID, tampered)
	if err == nil && (response.GetErrorCode() == model.ClientCapabilityCommandErrorCode_CLIENT_CAPABILITY_COMMAND_ERROR_CODE_UNSPECIFIED ||
		len(response.GetProcessControls()) != 0) {
		t.Fatal("unsigned observation change accepted")
	}
	var count int64
	f.db.Model(&persistence.TurnQueueEntry{}).Count(&count)
	if count != 1 {
		t.Fatalf("tampered pull created another notification: %d", count)
	}
}

func TestProcessStopSuppressesBeforeDispatchAndBudgetCannotMultiply(t *testing.T) {
	f := newProcessFixture(t)
	f.observe(t, f.exit())
	var row persistence.TerminalSession
	f.db.First(&row, "id = ?", f.identity.SessionId)
	var entry persistence.TurnQueueEntry
	f.db.First(&entry, "admitted_turn_id = ?", row.NotificationTurnID)
	var request model.ExecuteTurnRequest
	_ = proto.Unmarshal(entry.RequestPayload, &request)
	config, err := (&TurnService{}).queuedTurnConfig(f.actorID, &request, row.NotificationTurnID)
	if err != nil {
		t.Fatal(err)
	}
	stopArgs, _ := json.Marshal(map[string]string{"session_id": f.identity.SessionId})
	var start persistence.ToolCall
	f.db.First(&start, "tool_call_id = ?", f.identity.ToolCallId)
	stop := start
	stop.ToolName, stop.BoundedArguments = "local_process_stop", stopArgs
	if err := suppressProcessStopTx(f.db, &stop, f.now); err != nil {
		t.Fatal(err)
	}
	if _, err := loadProcessSourceTx(f.db, config, f.now); err == nil {
		t.Fatal("stop fence allowed another provider/tool dispatch")
	}
	// An original resource Turn has one combined provider allowance even for
	// auxiliary calls, retries and a reconstructed worker.
	f.db.Model(&persistence.TerminalSession{}).Where("id = ?", row.ID).Update("notification_disposition", "admitted")
	svc := &TurnService{}
	column := "provider_auxiliary_count"
	var turn persistence.AgentTurn
	f.db.First(&turn, "id = ?", row.NotificationTurnID)
	for i := uint32(0); i < turn.ProcessProviderLimit; i++ {
		if err := svc.reserveProviderCounter(context.Background(), turn.ID, column, 8, maxAuxiliaryCallsExhaustedReason); err != nil {
			t.Fatal(err)
		}
	}
	if err := svc.reserveProviderCounter(context.Background(), turn.ID, column, 8, maxAuxiliaryCallsExhaustedReason); err == nil {
		t.Fatal("resource notifications minted an independent auxiliary budget")
	}
}

func TestProcessQueueEditRejectsWithoutDamagingPromotion(t *testing.T) {
	ctx := context.Background()
	f := newProcessFixture(t)
	if err := f.db.AutoMigrate(&persistence.RevisionCommand{}); err != nil {
		t.Fatal(err)
	}
	if control := f.observe(t, f.exit()); control.NotificationDisposition != "admitted" {
		t.Fatalf("process exit was not admitted: %+v", control)
	}
	var entry persistence.TurnQueueEntry
	var turn persistence.AgentTurn
	var conversation persistence.Conversation
	if err := f.db.First(&entry, "conversation_id = ?", f.origin.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&turn, "id = ?", entry.AdmittedTurnID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&conversation, "id = ?", entry.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	response, err := f.admission.Edit(ctx, f.actorID, &model.EditQueuedTurnRequest{
		ConversationId: entry.ConversationID, QueueEntryId: entry.ID,
		UserInput: "replace the resource observation", IdempotencyKey: "process-text-edit",
		ExpectedEntryRevision: entry.Revision, ExpectedConversationVersion: conversation.Version,
	})
	var biz *errcode.BizError
	if response != nil || !errors.As(err, &biz) || biz.Code != errcode.AgentInvalidRequest {
		t.Fatalf("process text edit was not explicitly refused: %+v %v", response, err)
	}
	var afterEntry persistence.TurnQueueEntry
	var afterTurn persistence.AgentTurn
	var afterConversation persistence.Conversation
	if err := f.db.First(&afterEntry, "id = ?", entry.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&afterTurn, "id = ?", turn.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&afterConversation, "id = ?", conversation.ID).Error; err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(entry, afterEntry) || !reflect.DeepEqual(turn, afterTurn) ||
		!reflect.DeepEqual(conversation, afterConversation) {
		t.Fatal("rejected edit changed the original queue, Turn or Conversation")
	}
	var commands int64
	if err := f.db.Model(&persistence.RevisionCommand{}).Count(&commands).Error; err != nil {
		t.Fatal(err)
	}
	if commands != 0 {
		t.Fatal("rejected process edit created an idempotency command")
	}
	next, err := f.admission.AdmitNext(ctx, f.actorID, entry.ConversationID)
	if err != nil || next == nil || next.Admission.GetTurnId() != turn.ID ||
		next.Request.GetUserInput() != "" || next.Request.GetProcessSource() == nil {
		t.Fatalf("rejected edit damaged the original FIFO promotion: %+v %v", next, err)
	}
}

func TestProcessContinuationUsesCombinedProviderAllowance(t *testing.T) {
	for _, exhausted := range []bool{false, true} {
		t.Run(map[bool]string{false: "last-reservation", true: "exhausted"}[exhausted], func(t *testing.T) {
			ctx := context.Background()
			f := newProcessFixture(t)
			if control := f.observe(t, f.exit()); control.NotificationDisposition != "admitted" {
				t.Fatalf("process exit was not admitted: %+v", control)
			}
			var entry persistence.TurnQueueEntry
			if err := f.db.First(&entry, "conversation_id = ?", f.origin.ConversationID).Error; err != nil {
				t.Fatal(err)
			}
			var request model.ExecuteTurnRequest
			if err := proto.Unmarshal(entry.RequestPayload, &request); err != nil {
				t.Fatal(err)
			}
			var turn persistence.AgentTurn
			var originAttempt persistence.TurnAttempt
			if err := f.db.First(&turn, "id = ?", entry.AdmittedTurnID).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.First(&originAttempt, "id = ?", f.identity.AttemptId).Error; err != nil {
				t.Fatal(err)
			}
			attempt := persistence.TurnAttempt{
				ID: "process-follow-attempt", TurnID: turn.ID, AttemptIndex: 1,
				Status: string(domain.TurnStatusWaitingLocalTool), StartedAt: f.now,
				RuntimeSnapshot: originAttempt.RuntimeSnapshot,
			}
			batch := persistence.ToolBatch{
				ID: "process-follow-batch", ActorID: f.actorID, AgentID: turn.AgentID,
				ConversationID: turn.ConversationID, TurnID: turn.ID, AttemptID: attempt.ID,
				Iteration: 1, Status: persistence.ToolBatchStatusReadyForContinuation,
			}
			expires := f.now.Add(time.Minute)
			claim := &persistence.ToolContinuation{
				ID: "process-follow-continuation", TurnID: turn.ID, AttemptID: attempt.ID,
				ToolBatchID: batch.ID, Status: persistence.ToolContinuationStatusClaimed,
				LeaseID: "process-follow-lease", FencingToken: 1, LeaseExpiresAt: &expires,
			}
			for _, row := range []interface{}{&attempt, &batch, claim} {
				if err := f.db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			if err := f.db.Model(&turn).Update("status", string(domain.TurnStatusWaitingLocalTool)).Error; err != nil {
				t.Fatal(err)
			}
			service := &TurnService{toolDispatch: f.service, compression: NewCompressionService()}
			config, err := service.queuedTurnConfig(f.actorID, &request, turn.ID)
			if err != nil {
				t.Fatal(err)
			}
			config.AttemptID, config.toolContinuation = attempt.ID, claim
			config.RuntimeBudget = proto.Clone(request.GetRequestedBudget()).(*model.RuntimeBudget)
			reservations := turn.ProcessProviderLimit - 1
			if exhausted {
				reservations++
			}
			for i := uint32(0); i < reservations; i++ {
				class := providerDispatchAuxiliary
				if i >= maxAuxiliaryProviderCalls {
					class = providerDispatchRetry
				}
				if err := service.reserveProviderDispatch(ctx, config, class); err != nil {
					t.Fatalf("reserve original sibling allowance: %v", err)
				}
			}
			original := []domain.Message{{MessageID: "original-follow-receipt",
				Role: domain.MessageRoleTool, Content: "original process read result"}}
			got, err := service.commitContinuationProviderInput(ctx, config, &ProviderCallRequest{Messages: original})
			if exhausted {
				var biz *errcode.BizError
				if !errors.As(err, &biz) || biz.Code != errcode.AgentToolBudgetExhausted || len(got) != 0 {
					t.Fatalf("combined process allowance did not refuse continuation: %+v %v", got, err)
				}
			} else {
				if err != nil || !reflect.DeepEqual(got, original) {
					t.Fatalf("last permitted continuation lost its original input: %+v %v", got, err)
				}
				if _, err := service.commitContinuationProviderInput(ctx, config, &ProviderCallRequest{Messages: original}); err == nil {
					t.Fatal("same continuation reservation was committed twice")
				}
			}
			var after persistence.AgentTurn
			var persistedClaim persistence.ToolContinuation
			if err := f.db.First(&after, "id = ?", turn.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.First(&persistedClaim, "id = ?", claim.ID).Error; err != nil {
				t.Fatal(err)
			}
			wantContinuations := uint32(1)
			if exhausted {
				wantContinuations = 0
			}
			if after.ProviderAttemptCount != turn.ProcessProviderLimit ||
				after.ProviderContinuationCount != wantContinuations ||
				persistedClaim.ProviderRequestEmitted == exhausted || claim.ProviderRequestEmitted == exhausted ||
				after.UserInput != nil || !reflect.DeepEqual(after.ProcessSource, turn.ProcessSource) {
				t.Fatalf("continuation changed original source or escaped its allowance: %+v %+v", after, persistedClaim)
			}
			var result persistence.ToolResult
			var continuation persistence.ToolContinuation
			if err := f.db.First(&result, "id = ?", f.result.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.First(&continuation, "id = ?", f.continuation.ID).Error; err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(result.BoundedResult, f.result.BoundedResult) ||
				result.PayloadHash != f.result.PayloadHash ||
				!reflect.DeepEqual(continuation.ProviderResponse, f.continuation.ProviderResponse) {
				t.Fatal("continuation budget changed the original process receipt")
			}
		})
	}
}
