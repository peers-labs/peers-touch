package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

func addHandoffQuestionAuthority(t *testing.T, f toolDispatchFixture, proposal ToolBatchProposal) {
	t.Helper()
	manifest := &persistence.CapabilityManifest{
		CapabilityID: "tool:ask_user", Version: "1",
		SourceKind:       int32(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL),
		SourceInstanceID: clarificationToolName, DisplayMetadataJSON: "{}",
		InputSchemaRef: "schema://tool:ask_user/input", OutputSchemaRef: "schema://tool:ask_user/output",
		ExecutionOwner:           int32(model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION),
		RequiredCapabilitiesJSON: "[]", RiskClass: "read", SecretBoundary: "station",
		DefaultApprovalPolicy: int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO),
		Availability:          int32(model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE),
		PayloadHash:           hashString("original-question-authority"), CreatedAt: f.now,
	}
	if err := f.db.Create(manifest).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&persistence.AgentCapabilityBinding{
		BindingID: "question-binding", Ptid: f.actorID, AgentID: proposal.AgentID,
		CapabilityID: manifest.CapabilityID, CapabilityVersion: "1", Enabled: true,
		ApprovalPolicy: int32(model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO),
		AgentVersion:   1, Revision: 1, UpdatedAt: f.now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	var record persistence.CapabilityReadinessSnapshot
	if err := f.db.First(&record, "snapshot_id = ?", proposal.ReadinessSnapshotID).Error; err != nil {
		t.Fatal(err)
	}
	var snapshot model.CapabilityReadinessSnapshot
	if err := proto.Unmarshal(record.Payload, &snapshot); err != nil {
		t.Fatal(err)
	}
	snapshot.Capabilities = append(snapshot.Capabilities, &model.CapabilityReadiness{
		CapabilityId: "tool:ask_user", CapabilityVersion: "1", BindingId: "question-binding", BindingRevision: 1,
		State: model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY,
	})
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(&snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&record).Updates(map[string]interface{}{"payload": payload, "payload_hash": hashBytes(payload)}).Error; err != nil {
		t.Fatal(err)
	}
}

// B uses the original Station claim, effect latch, result and continuation.
// Only accepted intent metadata is seeded to isolate the atomic boundary test.
func directBrowserBoundaryFixture(t *testing.T) (toolDispatchFixture, *TurnService, *TurnConfig, *persistence.ToolContinuation, string) {
	t.Helper()
	f := newToolDispatchFixture(t)
	t.Cleanup(setupTestCatalog())
	p := f.authorizedProposalForOwner(t, "browser-boundary",
		model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
	p.Iteration = 1
	p.Provider, p.Model = "test-provider", "test-model"
	f.seedPinnedRuntimeAuthority(t, p, 0)
	f.seedContinuationToolInput(t, p)
	addHandoffQuestionAuthority(t, f, p)
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	execution, err := f.service.ClaimReadyStationTool(context.Background())
	if err != nil || execution == nil {
		t.Fatalf("original B execution claim: %+v %v", execution, err)
	}
	if err := f.service.BeginStationToolEffect(context.Background(), execution); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(context.Background(), execution, `{"actual":"original result"}`, nil); err != nil {
		t.Fatal(err)
	}
	continuation, err := f.service.ClaimReadyContinuation(context.Background(), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	var attempt persistence.TurnAttempt
	if err := f.db.First(&attempt, "id = ?", p.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	config := &TurnConfig{ActorID: f.actorID, AgentID: p.AgentID, ConversationID: p.ConversationID,
		TurnID: p.TurnID, AttemptID: p.AttemptID, Provider: p.Provider, Model: p.Model,
		PinnedRuntimeSnapshot: snapshot, RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL,
		RuntimeBudget: defaultRuntimeBudget(128000), toolContinuation: continuation}
	sessionID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV"
	row := &persistence.BrowserSession{ID: sessionID, ConversationID: p.ConversationID,
		ActorPTID: f.actorID, DeviceID: f.deviceID, Engine: "fixture", Status: browserStatusActive, Lease: browserLeaseAgent,
		IntentGeneration: 1, TabsJSON: `[{"tabId":"tab-1","generation":1,"url":"https://fixture.invalid/login"}]`,
		CreatedAt: f.now}
	if err := f.db.Create(row).Error; err != nil {
		t.Fatal(err)
	}
	intent := &model.BrowserHandoffIntent{IntentId: "bhi:0:" + strings.Repeat("c", 32), Revision: 1,
		ConversationId: p.ConversationID, SessionId: sessionID, CanonicalSessionId: sessionID, TabId: "tab-1",
		RuntimeSnapshotHash: attempt.RuntimeSnapshotHash,
		SourceToolBatchId:   continuation.ToolBatchID,
		Source: &model.BrowserHandoffSource{Source: &model.BrowserHandoffSource_Active{
			Active: &model.ActiveBrowserHandoffSource{TurnId: p.TurnID, AttemptId: p.AttemptID}}},
		State:         model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING,
		DecisionOwner: model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_TOOL_DECISION,
		AcceptedAt:    timestamppb.New(f.now), ConsumeDeadline: timestamppb.New(f.now.Add(time.Minute)),
		PayloadHash: hashString("accepted original intent"),
	}
	if err := f.db.Transaction(func(tx *gorm.DB) error { return persistBrowserIntentTx(tx, row, intent) }); err != nil {
		t.Fatal(err)
	}
	browser := NewBrowserSessionService()
	browser.SetDB(f.db)
	browser.SetCapabilityProofService(f.service.capabilityProof)
	browser.now = f.service.now
	s := &TurnService{convService: NewConversationService()}
	s.SetToolDispatch(f.service)
	s.SetBrowserSessionService(browser)
	return f, s, config, continuation, sessionID
}

func TestBrowserDirectBoundaryAtomicallyCreatesRealQuestionWithoutProvider(t *testing.T) {
	f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
	var before persistence.ToolBatch
	if err := f.db.First(&before, "id = ?", claim.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	materialized, err := s.materializeBrowserHandoff(context.Background(), config, claim)
	if err != nil || !materialized {
		t.Fatalf("original boundary = %v %v", materialized, err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	intent, err := browserIntent(&row)
	if err != nil || intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING ||
		intent.SourceContinuationId != claim.ID || intent.QuestionToolCallId == "" || intent.ApprovalId == "" {
		t.Fatalf("question association = %+v %v", intent, err)
	}
	var question persistence.ToolCall
	if err := f.db.First(&question, "tool_call_id = ?", intent.QuestionToolCallId).Error; err != nil ||
		question.ToolName != clarificationToolName || question.Status != persistence.ToolCallStatusWaitingApproval ||
		question.ExecutionDeadline != nil || question.ResultPersisted {
		t.Fatalf("not an original manual question: %+v %v", question, err)
	}
	var persisted persistence.ToolContinuation
	if err := f.db.First(&persisted, "id = ?", claim.ID).Error; err != nil ||
		persisted.Status != persistence.ToolContinuationStatusCompleted || persisted.ProviderRequestEmitted ||
		persisted.LeaseID != claim.LeaseID || persisted.FencingToken != claim.FencingToken {
		t.Fatalf("C was emitted or changed: %+v %v", persisted, err)
	}
	var after persistence.ToolBatch
	if err := f.db.First(&after, "id = ?", claim.ToolBatchID).Error; err != nil ||
		after.ExpectedCallCount != before.ExpectedCallCount || after.TerminalCallCount != before.TerminalCallCount ||
		after.AppliedCallCount != before.AppliedCallCount || after.ResultConsumer != before.ResultConsumer {
		t.Fatalf("B truth was rewritten: %+v %v", after, err)
	}
	var turn persistence.AgentTurn
	if err := f.db.First(&turn, "id = ?", config.TurnID).Error; err != nil || turn.ProviderAttemptCount != 0 {
		t.Fatalf("question charged or emitted Provider: %+v %v", turn, err)
	}
	if second, err := s.materializeBrowserHandoff(context.Background(), config, claim); err != nil || second {
		t.Fatalf("same intent materialized twice: %v %v", second, err)
	}
}

func TestBrowserDirectBoundaryRollsBackEveryQuestionWrite(t *testing.T) {
	f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
	callback := "browser-question-fault"
	if err := f.db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_tool_calls" {
			if call, ok := tx.Statement.Dest.(*persistence.ToolCall); ok && call.ToolName == clarificationToolName {
				tx.AddError(errors.New("question persistence fault"))
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer f.db.Callback().Create().Remove(callback)
	if created, err := s.materializeBrowserHandoff(context.Background(), config, claim); err == nil || created {
		t.Fatalf("fault did not roll back: %v %v", created, err)
	}
	var persisted persistence.ToolContinuation
	if err := f.db.First(&persisted, "id = ?", claim.ID).Error; err != nil ||
		persisted.Status != persistence.ToolContinuationStatusClaimed || persisted.ProviderRequestEmitted {
		t.Fatalf("fault consumed C: %+v %v", persisted, err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	intent, err := browserIntent(&row)
	if err != nil || intent.Revision != 1 || intent.QuestionToolCallId != "" || row.HandoffRequestID != "" {
		t.Fatalf("fault left partial intent/handoff: %+v %v", intent, err)
	}
	var count int64
	if err := f.db.Model(&persistence.ToolBatch{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("fault left Q: %d %v", count, err)
	}
	if err := f.db.Model(&persistence.AgentMessage{}).Where("role = ? AND content = ?", "assistant", "").Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("fault left Q projection: %d %v", count, err)
	}
}

func TestBrowserDirectBoundaryRollsBackAssociationAndContinuationWrites(t *testing.T) {
	for _, table := range []string{"agent_tool_batches", "agent_tool_continuations"} {
		t.Run(table, func(t *testing.T) {
			f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
			if err := f.db.Callback().Update().Before("gorm:update").Register("browser-association-write-fault", func(tx *gorm.DB) {
				if tx.Statement.Table != table {
					return
				}
				if changes, ok := tx.Statement.Dest.(map[string]interface{}); ok {
					if _, association := changes["browser_handoff_association_json"]; association || table == "agent_tool_continuations" {
						tx.AddError(errors.New("original association/continuation persistence fault"))
					}
				}
			}); err != nil {
				t.Fatal(err)
			}
			defer f.db.Callback().Update().Remove("browser-association-write-fault")
			if created, err := s.materializeBrowserHandoff(context.Background(), config, claim); err == nil || created {
				t.Fatalf("original write fault did not roll back: %v %v", created, err)
			}
			var stored persistence.ToolContinuation
			if err := f.db.First(&stored, "id = ?", claim.ID).Error; err != nil || stored.Status != persistence.ToolContinuationStatusClaimed {
				t.Fatalf("write fault consumed C: %+v %v", stored, err)
			}
			var row persistence.BrowserSession
			if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
				t.Fatal(err)
			}
			intent, err := browserIntent(&row)
			if err != nil || intent.Revision != 1 || intent.QuestionToolBatchId != "" {
				t.Fatalf("write fault mutated intent: %+v %v", intent, err)
			}
			var batches int64
			if err := f.db.Model(&persistence.ToolBatch{}).Count(&batches).Error; err != nil || batches != 1 {
				t.Fatalf("write fault left Q: %d %v", batches, err)
			}
		})
	}
}

func TestBrowserDirectAuthorityStorageFailureCannotClosePendingIntent(t *testing.T) {
	f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
	fault := errors.New("original authority storage unavailable")
	if err := f.db.Callback().Query().Before("gorm:query").Register("browser-authority-query-fault", func(tx *gorm.DB) {
		if tx.Statement.Table == (persistence.CapabilityManifest{}).TableName() {
			tx.AddError(fault)
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer f.db.Callback().Query().Remove("browser-authority-query-fault")
	if created, err := s.materializeBrowserHandoff(context.Background(), config, claim); err == nil || created {
		t.Fatalf("storage failure became a business closure: %v %v", created, err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	intent, err := browserIntent(&row)
	if err != nil || intent == nil || intent.Revision != 1 || intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING {
		t.Fatalf("storage failure closed original pending intent: %+v %v", intent, err)
	}
}

func TestBrowserDirectFrozenBatchMismatchCannotConsumeContinuation(t *testing.T) {
	f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	intent, err := browserIntent(&row)
	if err != nil {
		t.Fatal(err)
	}
	intent.SourceToolBatchId = "different-frozen-original-batch"
	if err := persistBrowserIntentTx(f.db, &row, intent); err != nil {
		t.Fatal(err)
	}
	if created, err := s.materializeBrowserHandoff(context.Background(), config, claim); err == nil || created {
		t.Fatalf("different frozen B consumed C: %v %v", created, err)
	}
}

func TestBrowserPendingProviderResultBindsActualOriginalProposalOnce(t *testing.T) {
	f, _, config, claim, sessionID := directBrowserBoundaryFixture(t)
	ctx := context.Background()
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	intent, err := browserIntent(&row)
	if err != nil {
		t.Fatal(err)
	}
	// Commit the original emission fence before accepting the pending request.
	if err := f.db.Model(&row).Update("intent_json", "").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.commitContinuationDirections(ctx, config, claim, nil, func(*gorm.DB, []domain.Message) error { return nil }); err != nil {
		t.Fatal(err)
	}
	intent.SourceToolBatchId = ""
	if err := persistBrowserIntentTx(f.db, &row, intent); err != nil {
		t.Fatal(err)
	}
	var original persistence.ToolBatch
	if err := f.db.First(&original, "id = ?", claim.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	var call persistence.ToolCall
	if err := f.db.First(&call, "tool_batch_id = ?", original.ID).Error; err != nil {
		t.Fatal(err)
	}
	iteration := original.Iteration + 1
	batchID := stableToolBatchID(config.TurnID, config.AttemptID, int(iteration))
	entry := toolCallEntry{ToolName: call.ToolName, Arguments: string(call.BoundedArguments)}
	next := ToolBatchProposal{ActorID: original.ActorID, ConversationID: original.ConversationID,
		TurnID: original.TurnID, AttemptID: original.AttemptID, AgentID: original.AgentID,
		ToolBatchID: batchID, Provider: original.Provider, Model: original.Model,
		Effort: original.Effort, ThinkingMode: original.ThinkingMode, SystemPrompt: original.SystemPrompt,
		Iteration: iteration, MaxRetries: original.MaxRetries, ContextWindowSize: original.ContextWindowSize,
		DelegationDepth: original.DelegationDepth, TaskID: original.TaskID, StepID: original.StepID,
		ClientCapabilitySessionID: original.CapabilitySessionID, ResultConsumer: original.ResultConsumer,
		ReadinessSnapshotID: call.ReadinessSnapID,
		Calls: []AuthorizedToolProposal{{ToolCallID: stableToolCallID(batchID, 0, entry),
			ToolName: call.ToolName, Arguments: call.BoundedArguments,
			CapabilityID: call.CapabilityID, SchemaVersion: call.SchemaVersion,
			BindingID: call.BindingID, BindingRevision: call.BindingRevision,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION}}}
	if _, err := f.service.ProposeAuthorizedBatch(ctx, next); err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	bound, err := browserIntent(&row)
	if err != nil || bound.SourceToolBatchId != batchID || bound.Revision != intent.Revision+1 {
		t.Fatalf("actual Provider result batch was not bound: %+v %v", bound, err)
	}
	if _, err := f.service.ProposeAuthorizedBatch(ctx, next); err != nil {
		t.Fatal(err)
	}
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	replayed, err := browserIntent(&row)
	if err != nil || !proto.Equal(bound, replayed) {
		t.Fatalf("proposal replay rebound the boundary: %+v %v", replayed, err)
	}
	var originalClaim persistence.ToolContinuation
	if err := f.db.First(&originalClaim, "id = ?", claim.ID).Error; err != nil || !originalClaim.ProviderRequestEmitted {
		t.Fatalf("proposal changed the original emission receipt: %+v %v", originalClaim, err)
	}
}

func TestBrowserDirectBoundaryRejectsStaleEmittedAndIncompleteCustody(t *testing.T) {
	for _, change := range []string{"fence", "lease", "expired", "emitted", "partial", "unknown", "upload-pending", "revoked-question"} {
		t.Run(change, func(t *testing.T) {
			f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
			switch change {
			case "fence":
				claim.FencingToken++
			case "lease":
				claim.LeaseID = "another-lease"
			case "expired":
				f.db.Model(&persistence.ToolContinuation{}).Where("id = ?", claim.ID).Update("lease_expires_at", f.now.Add(-time.Second))
			case "emitted":
				f.db.Model(&persistence.ToolContinuation{}).Where("id = ?", claim.ID).Update("provider_request_emitted", true)
			case "partial":
				f.db.Model(&persistence.ToolBatch{}).Where("id = ?", claim.ToolBatchID).Update("terminal_call_count", 0)
			case "unknown":
				f.db.Model(&persistence.ToolCall{}).Where("tool_batch_id = ?", claim.ToolBatchID).Update("status", persistence.ToolCallStatusUnknownSideEffect)
			case "upload-pending":
				var call persistence.ToolCall
				f.db.First(&call, "tool_batch_id = ?", claim.ToolBatchID)
				if err := f.db.Create(&persistence.TurnArtifact{ID: "original-pending-image", ActorPTID: f.actorID,
					ConversationID: config.ConversationID, TurnID: config.TurnID, ToolCallID: call.ToolCallID,
					MIMEType: "image/png", Kind: "image", SHA256: strings.Repeat("a", 64), Size: 1}).Error; err != nil {
					t.Fatal(err)
				}
			case "revoked-question":
				f.db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", "question-binding").Update("enabled", false)
			}
			if created, _ := s.materializeBrowserHandoff(context.Background(), config, claim); created {
				t.Fatal("invalid boundary created Q")
			}
			var count int64
			if err := f.db.Model(&persistence.ToolCall{}).Where("tool_name = ?", clarificationToolName).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("refusal left a question: %d %v", count, err)
			}
			var row persistence.BrowserSession
			if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil || row.Lease != browserLeaseAgent {
				t.Fatalf("refusal granted human control: %+v %v", row, err)
			}
		})
	}
}

func TestBrowserDirectLateEmissionCheckTransfersCWithoutChargingBudget(t *testing.T) {
	f, _, config, claim, _ := directBrowserBoundaryFixture(t)
	config.toolContinuation = claim
	_, err := f.service.commitContinuationDirections(context.Background(), config, claim, nil,
		func(*gorm.DB, []domain.Message) error { t.Fatal("Provider input was charged after Q"); return nil })
	if !errors.Is(err, errBrowserHandoffMaterialized) || claim.ProviderRequestEmitted {
		t.Fatalf("late emission boundary = %v", err)
	}
}

func TestBrowserAssociationRejectsChangedClaimAndForeignHistory(t *testing.T) {
	f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
	if created, err := s.materializeBrowserHandoff(context.Background(), config, claim); err != nil || !created {
		t.Fatalf("materialize: %v %v", created, err)
	}
	var row persistence.BrowserSession
	f.db.First(&row, "id = ?", sessionID)
	intent, _ := browserIntent(&row)
	ids, err := browserHandoffBatchIDs(f.db, config, intent.QuestionToolBatchId)
	if err != nil || len(ids) != 2 || ids[1] != claim.ToolBatchID {
		t.Fatalf("original association = %v %v", ids, err)
	}
	if err := f.db.Model(&persistence.ToolContinuation{}).Where("id = ?", claim.ID).Update("fencing_token", claim.FencingToken+1).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := browserHandoffBatchIDs(f.db, config, intent.QuestionToolBatchId); err == nil {
		t.Fatal("changed source claim expanded history")
	}
	var originalResult persistence.ToolResult
	if err := f.db.First(&originalResult, "tool_batch_id = ?", claim.ToolBatchID).Error; err != nil {
		t.Fatal(err)
	}
	var result map[string]interface{}
	if json.Unmarshal(originalResult.BoundedResult, &result) != nil || result["actual"] != "original result" {
		t.Fatalf("association rewrote original result: %s", originalResult.BoundedResult)
	}
}

func TestBrowserQuestionFinalInputKeepsBAnswerAndOrderedDirections(t *testing.T) {
	f, s, config, claim, sessionID := directBrowserBoundaryFixture(t)
	ctx := context.Background()
	direction := &model.SubmitTurnDirectionRequest{ConversationId: config.ConversationID, TurnId: config.TurnID,
		AttemptId: config.AttemptID, ToolBatchId: claim.ToolBatchID, BoundaryIteration: 1,
		ClientIdempotencyKey: "original-B-direction", Text: "Keep the original result; inspect the returned page."}
	accepted, err := f.service.SubmitTurnDirection(ctx, f.actorID, direction)
	if err != nil {
		t.Fatal(err)
	}
	if created, err := s.materializeBrowserHandoff(ctx, config, claim); err != nil || !created {
		t.Fatalf("materialize Q: %v %v", created, err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", sessionID).Error; err != nil {
		t.Fatal(err)
	}
	intent, err := browserIntent(&row)
	if err != nil {
		t.Fatal(err)
	}
	direction.ToolBatchId, direction.BoundaryIteration = intent.QuestionToolBatchId, 2
	direction.ClientIdempotencyKey, direction.Text = "original-Q-direction", "Do not repeat the completed action."
	second, err := f.service.SubmitTurnDirection(ctx, f.actorID, direction)
	if err != nil {
		t.Fatal(err)
	}
	taken, err := s.browserSessions.Update(ctx, f.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "takeover", HandoffRequestId: intent.QuestionToolCallId,
		HandoffIntentId: intent.IntentId, ExpectedIntentRevision: intent.Revision, TabId: intent.TabId})
	if err != nil {
		t.Fatal(err)
	}
	current, err := browserIntent(taken)
	if err != nil {
		t.Fatal(err)
	}
	returned, err := s.browserSessions.Update(ctx, f.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: sessionID, ControlAction: "return", HandoffRequestId: intent.QuestionToolCallId,
		HandoffIntentId: intent.IntentId, ExpectedIntentRevision: current.Revision, TabId: intent.TabId,
		ExpectedLeaseVersion: taken.LeaseVersion,
		Tabs:                 []*model.BrowserTab{{TabId: intent.TabId, Generation: 2, Url: "https://fixture.invalid/home"}}})
	if err != nil {
		t.Fatal(err)
	}
	var question persistence.ToolCall
	if err := f.db.First(&question, "tool_call_id = ?", intent.QuestionToolCallId).Error; err != nil {
		t.Fatal(err)
	}
	answer := &model.SubmitToolApprovalDecisionRequest{ApprovalId: intent.ApprovalId, ToolCallId: intent.QuestionToolCallId,
		ExpectedRevision: question.DecisionRevision, Approved: true, Answer: "browser_returned",
		IdempotencyKey: "original-Q-answer", DecisionId: "original-Q-answer"}
	answer.PayloadHash = decisionPayloadHash(answer)
	if _, err := f.service.SubmitDecision(ctx, f.actorID, answer); err == nil {
		t.Fatal("unconfirmed worker return answered Q")
	}
	current, err = browserIntent(returned)
	if err != nil {
		t.Fatal(err)
	}
	confirmation := &model.ConfirmBrowserHandoffControlRequest{
		ConversationId: config.ConversationID, SourceSessionId: sessionID, SessionId: sessionID,
		IntentId: intent.IntentId, TabId: intent.TabId, ExpectedIntentRevision: current.Revision,
		LeaseVersion: returned.LeaseVersion, DecisionOwner: intent.DecisionOwner,
		HandoffRequestId: intent.QuestionToolCallId, Action: "return", TabGeneration: 2,
		CapabilitySessionId: f.session.CapabilitySessionId}
	f.signRequest(t, confirmation, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_CONFIRM_BROWSER_HANDOFF_CONTROL, "direct-confirm", 103)
	if _, err := s.browserSessions.ConfirmHandoffControl(ctx, f.actorID, f.deviceID, confirmation); err != nil {
		t.Fatal(err)
	}
	if response, err := f.service.SubmitDecision(ctx, f.actorID, answer); err != nil || !response.GetAccepted() {
		t.Fatalf("original Q answer: %+v %v", response, err)
	}
	execution, err := f.service.ClaimReadyStationTool(ctx)
	if err != nil || execution == nil || execution.ToolCallID != question.ToolCallID {
		t.Fatalf("Q execution: %+v %v", execution, err)
	}
	if err := f.service.BeginStationToolEffect(ctx, execution); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CompleteStationToolExecution(ctx, execution, execution.ClarificationAnswer, nil); err != nil {
		t.Fatal(err)
	}
	q, err := f.service.ClaimReadyContinuation(ctx, time.Minute)
	if err != nil || q.ToolBatchID != intent.QuestionToolBatchId {
		t.Fatalf("Q original continuation: %+v %v", q, err)
	}
	config.toolContinuation = q
	// Browser receipt eviction cannot delete the original Q's provenance.
	if err := f.db.Model(&persistence.BrowserSession{}).Where("id = ?", sessionID).
		Updates(map[string]interface{}{"intent_json": "", "intent_receipts_json": "[]"}).Error; err != nil {
		t.Fatal(err)
	}
	messages, err := s.loadTurnContextMessages(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	var bResults, qResults int
	for _, message := range messages {
		if message.Role != domain.MessageRoleTool {
			continue
		}
		if strings.Contains(message.Content, `"actual":"original result"`) {
			bResults++
		}
		if strings.Contains(message.Content, `"browser_returned":true`) {
			qResults++
		}
	}
	if bResults != 1 || qResults != 1 {
		t.Fatalf("Q context lost original B or real Q answer: %+v", messages)
	}
	committed, err := f.service.commitContinuationDirections(ctx, config, q, messages, func(_ *gorm.DB, input []domain.Message) error {
		if len(input) != len(messages)+2 || input[len(messages)].MessageID != accepted.Direction.DirectionId ||
			input[len(messages)+1].MessageID != second.Direction.DirectionId {
			t.Fatalf("Q emission lost original sequence: %+v", input)
		}
		return nil
	})
	if err != nil || len(committed) != len(messages)+2 {
		t.Fatalf("Q emission: %+v %v", committed, err)
	}
	var stored persistence.ToolContinuation
	if err := f.db.First(&stored, "id = ?", q.ID).Error; err != nil || !stored.ProviderRequestEmitted {
		t.Fatalf("Q has no original emission fence: %+v %v", stored, err)
	}
	if _, err := f.service.commitContinuationDirections(ctx, config, q, messages, func(*gorm.DB, []domain.Message) error {
		t.Fatal("Q emitted twice")
		return nil
	}); err == nil {
		t.Fatal("second Q emission was admitted")
	}
}
