package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type sessionHookProjectionObserver struct {
	recordingAgentEventBus
	t  *testing.T
	db *gorm.DB
}

func (b *sessionHookProjectionObserver) Publish(ctx context.Context, event domain.DomainEvent) error {
	payload, ok := event.Payload.(domain.AgentHookRunInvalidation)
	if !ok || event.EventType != string(domain.EventTypeAgentHookRunInvalidated) {
		b.t.Error("session notification is not an original Hook invalidation", event)
		return nil
	}
	var run persistence.AgentHookRun
	if err := b.db.WithContext(ctx).First(&run, "id = ?", payload.RunID).Error; err != nil {
		b.t.Error("notification overtook its Hook commit", err)
		return nil
	}
	if event.ActorPTID != run.ActorPTID || event.AgentID != run.AgentID ||
		event.Metadata["agent_id"] != run.AgentID || event.OccurredAt.IsZero() ||
		payload.ConversationID != run.ConversationID || payload.SessionID != run.SessionID ||
		payload.SessionID != payload.ConversationID || run.TurnID != "" || run.AttemptID != "" {
		b.t.Error("notification changed the original turnless Hook identity", event, run)
	}
	if strings.HasSuffix(event.EventID, ":tool_call_committed") {
		var batch persistence.ToolBatch
		if err := b.db.WithContext(ctx).First(&batch, "hook_run_id = ?", run.ID).Error; err != nil ||
			batch.ResultConsumer != persistence.ToolResultConsumerHook {
			b.t.Error("notification overtook its original Hook batch commit", err)
			return nil
		}
		var call persistence.ToolCall
		if err := b.db.WithContext(ctx).First(&call, "tool_batch_id = ?", batch.ID).Error; err != nil ||
			call.ReadinessSnapID != run.ReadinessSnapshotID || call.ConversationID != run.ConversationID ||
			call.TurnID != "" || call.AttemptID != "" || run.Status != "started" {
			b.t.Error("notification overtook its original ToolCall commit", call, run, err)
		}
	} else if event.EventID != run.ID+":settled" || run.Status == "started" {
		b.t.Error("notification overtook its original settlement", event, run)
	}
	return b.recordingAgentEventBus.Publish(ctx, event)
}

func TestAgentHookSessionCapabilityOriginalLifecycleWorkerAndReceipt(t *testing.T) {
	for _, cancelEffect := range []bool{false, true} {
		t.Run(map[bool]string{false: "completed", true: "cancelled-unknown"}[cancelEffect], func(t *testing.T) {
			f := newToolDispatchFixture(t)
			restore := setupTestCatalog()
			t.Cleanup(restore)
			p := f.authorizedProposalForOwner(t, "session-http",
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
				model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
			if err := f.db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{},
				&persistence.AgentProvider{}, &persistence.AgentModel{}); err != nil {
				t.Fatal(err)
			}
			if err := f.db.Create(&persistence.Agent{ID: p.AgentID, OwnerActorPTID: f.actorID,
				Name: "session-capability", Version: 1}).Error; err != nil {
				t.Fatal(err)
			}
			seedTestProvider(t, f.db, f.actorID, "test-provider", true, `{"api_key":"test-key"}`)
			resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
			admission, err := resolver.Resolve(context.Background(), f.actorID, "test-provider", "test-model")
			if err != nil {
				t.Fatal(err)
			}
			selection := admission.ExecutionSelection
			if selection == nil {
				t.Fatal("fixture has no original runtime selection")
			}
			started := make(chan struct{}, 1)
			ended := make(chan struct{}, 1)
			var calls atomic.Int32
			endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
				var body struct {
					Method string `json:"method"`
					Params struct {
						Meta struct {
							Hook struct {
								RunID string          `json:"hookRunId"`
								Input json.RawMessage `json:"payload"`
							} `json:"peersTouchHook"`
						} `json:"_meta"`
					} `json:"params"`
				}
				_ = json.NewDecoder(request.Body).Decode(&body)
				if body.Method == "tools/call" {
					calls.Add(1)
					payload := &model.AgentHookPayload{}
					if err := protojson.Unmarshal(body.Params.Meta.Hook.Input, payload); err != nil ||
						payload.TurnId != "" || payload.AttemptId != "" ||
						payload.SessionId != payload.ConversationId ||
						request.Header.Get("Idempotency-Key") != body.Params.Meta.Hook.RunID {
						t.Error("actual session HTTP input lost its original turnless identity", payload, err)
					}
					var conversation persistence.Conversation
					if err := f.db.First(&conversation, "id = ?", payload.ConversationId).Error; err != nil ||
						(payload.Event == "SessionEnd") != (conversation.Status == "deleted") {
						t.Error("HTTP effect overtook the actual lifecycle commit", payload.Event, conversation, err)
					}
					started <- struct{}{}
					if cancelEffect {
						<-request.Context().Done()
						ended <- struct{}{}
						return
					}
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"decision\":\"allow\",\"additionalContext\":\"original session capability context\"}"}]}}`))
			}))
			defer endpoint.Close()
			registry := NewToolRegistryService(nil, nil)
			registry.Register(&domain.ToolDefinition{Name: p.Calls[0].ToolName, JSONSchema: []byte(`{"type":"object"}`),
				Handler: func(ctx context.Context, meta *domain.ToolCallMeta, arguments json.RawMessage) (*domain.ToolResult, error) {
					if meta.TurnID != "" || meta.ActorID != f.actorID || meta.AgentID != p.AgentID ||
						meta.HookInput == nil || !bytes.Equal(arguments, p.Calls[0].Arguments) {
						t.Error("session used another execution owner or changed static arguments", meta)
					}
					output, err := executeMcpRuntimeTool(ctx, mcpRuntimeConfig{
						Transport: model.McpTransport_MCP_TRANSPORT_HTTP, URL: endpoint.URL,
					}, "observe-session", arguments, meta.HookInput)
					return &domain.ToolResult{Content: output}, err
				}})
			conversations := NewConversationService()
			turns := &TurnService{toolDispatch: f.service, toolRegistry: registry, admissionResolver: resolver}
			eventBus := &sessionHookProjectionObserver{t: t, db: f.db}
			turns.eventBus = eventBus
			conversations.hookOwner = turns
			turns.convService = conversations
			for _, event := range []string{"SessionStart", "SessionEnd"} {
				def := &model.AgentHookDefinition{Name: event, Event: event, Enabled: true,
					Global: true, FailurePolicy: "continue", Actions: []*model.AgentHookAction{{
						Kind: "http", ToolName: p.Calls[0].ToolName, CapabilityId: p.Calls[0].CapabilityID,
						ArgumentsJson: p.Calls[0].Arguments, TimeoutMs: 5000,
					}}}
				putAgentHookFixture(t, f.db, f.actorID, false, def)
			}
			var conversation *domain.Conversation
			for _, event := range []string{"SessionStart", "SessionEnd"} {
				ctx, cancel := context.WithCancel(context.Background())
				lifecycleDone := make(chan error, 1)
				go func() {
					if event == "SessionStart" {
						var err error
						conversation, err = conversations.CreateConversation(ctx, p.AgentID, f.actorID,
							"Actual session", "", "test-model", "test-provider", selection)
						lifecycleDone <- err
					} else {
						lifecycleDone <- conversations.DeleteConversations(ctx, f.actorID,
							[]ConversationDeletionTarget{{ConversationID: conversation.ConversationID,
								ExpectedVersion: conversation.Version}}, nil)
					}
				}()
				ticker := time.NewTicker(10 * time.Millisecond)
				deadline := time.NewTimer(5 * time.Second)
				ready := false
				for !ready {
					var count int64
					if err := f.db.Model(&persistence.ToolCall{}).Where("status = ?", persistence.ToolCallStatusApproved).
						Count(&count).Error; err == nil {
						ready = count == 1
					}
					if ready {
						break
					}
					select {
					case err := <-lifecycleDone:
						cancel()
						t.Fatal("session stopped before original worker admission", err)
					case <-deadline.C:
						cancel()
						t.Fatal("session failed to admit its original capability")
					case <-ticker.C:
					}
				}
				ticker.Stop()
				deadline.Stop()
				workerDone := make(chan error, 1)
				go func() { workerDone <- turns.executeReadyStationTools(context.Background()) }()
				select {
				case <-started:
				case err := <-workerDone:
					cancel()
					t.Fatal("original session worker failed before HTTP effect", err)
				case <-time.After(5 * time.Second):
					cancel()
					t.Fatal("original session worker did not start its HTTP effect")
				}
				if cancelEffect {
					cancel()
				}
				if err := <-workerDone; err != nil {
					t.Fatal("original session worker lost its receipt", err)
				}
				if err := <-lifecycleDone; err != nil {
					t.Fatal("original lifecycle failed to retain its observation", err)
				}
				cancel()
				if cancelEffect {
					select {
					case <-ended:
					case <-time.After(time.Second):
						t.Fatal("original HTTP request was not cancelled and joined")
					}
				}
				var run persistence.AgentHookRun
				if err := f.db.First(&run, "event = ?", event).Error; err != nil ||
					run.ReadinessSnapshotID == "" || run.DispatchStartedAt == nil ||
					run.TurnID != "" || run.AttemptID != "" {
					t.Fatal("session lost original authority or fabricated a Turn", run, err)
				}
				expected := "completed"
				if cancelEffect {
					expected = "unknown"
				}
				if run.Status != expected {
					t.Fatal("session did not retain the actual capability outcome", run)
				}
				var batch persistence.ToolBatch
				if err := f.db.First(&batch, "hook_run_id = ?", run.ID).Error; err != nil ||
					batch.TurnID != "" || batch.AttemptID != "" {
					t.Fatal("session capability borrowed another Turn", batch, err)
				}
			}
			if calls.Load() != 2 {
				t.Fatal("session lifecycle repeated its original effects", calls.Load())
			}
			if events := eventBus.snapshot(); len(events) != 4 {
				t.Fatal("original SessionStart/End must notify after proposal and settlement", events)
			}
			for _, record := range []any{&persistence.AgentTurn{}, &persistence.TurnAttempt{}, &persistence.AgentMessage{}, &persistence.TurnEvent{}} {
				var count int64
				if err := f.db.Model(record).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("session lifecycle manufactured chat or execution records", count, err)
				}
			}
		})
	}
}

func TestAgentHookSessionCapabilityOriginalAuthorityRevocationAndReplay(t *testing.T) {
	for _, mode := range []string{"revoked", "device-unselected"} {
		t.Run(mode, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			restore := setupTestCatalog()
			t.Cleanup(restore)
			executionOwner := model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION
			if mode == "device-unselected" {
				executionOwner = model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY
			}
			p := f.authorizedProposalForOwner(t, mode,
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true, executionOwner)
			if err := f.db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{},
				&persistence.AgentProvider{}, &persistence.AgentModel{}); err != nil {
				t.Fatal(err)
			}
			if err := f.db.Create(&persistence.Agent{ID: p.AgentID, OwnerActorPTID: f.actorID,
				Name: "session-authority", Version: 1}).Error; err != nil {
				t.Fatal(err)
			}
			seedTestProvider(t, f.db, f.actorID, "test-provider", true, `{"api_key":"test-key"}`)
			resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
			admission, err := resolver.Resolve(context.Background(), f.actorID, "test-provider", "test-model")
			if err != nil {
				t.Fatal(err)
			}
			encoded, err := persistence.MarshalExecutionSelection(admission.ExecutionSelection)
			if err != nil {
				t.Fatal(err)
			}
			conversation := &persistence.Conversation{ID: "session-authority", ActorPTID: f.actorID,
				AgentID: p.AgentID, ExecutionSelection: encoded, Status: "active", Version: 1}
			if err := f.db.Create(conversation).Error; err != nil {
				t.Fatal(err)
			}
			def := &model.AgentHookDefinition{Name: "authority", Event: "SessionStart", Enabled: true,
				Global: true, FailurePolicy: "continue", Actions: []*model.AgentHookAction{{
					Kind: "http", ToolName: p.Calls[0].ToolName, CapabilityId: p.Calls[0].CapabilityID,
					ArgumentsJson: p.Calls[0].Arguments, TimeoutMs: 5000,
				}}}
			putAgentHookFixture(t, f.db, f.actorID, false, def)
			turns := &TurnService{toolDispatch: f.service, admissionResolver: resolver}
			conversations := NewConversationService()
			conversations.hookOwner, turns.convService = turns, conversations
			sqlDB, err := f.db.DB()
			if err != nil {
				t.Fatal(err)
			}
			sqlDB.SetMaxOpenConns(1)
			sqlDB.SetMaxIdleConns(1)
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			var runs []*persistence.AgentHookRun
			if err := f.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				var err error
				runs, err = conversations.prepareAgentSessionHooksTx(tx, conversation, "SessionStart", "")
				return err
			}); err != nil || len(runs) != 1 {
				t.Fatal("original session authority capture failed", runs, err)
			}
			if mode == "revoked" {
				if runs[0].ReadinessSnapshotID == "" {
					t.Fatal("original Station readiness was not captured")
				}
				if err := f.db.Model(&persistence.AgentCapabilityBinding{}).
					Where("binding_id = ?", p.Calls[0].BindingID).
					Updates(map[string]any{"enabled": false, "revision": 2}).Error; err != nil {
					t.Fatal(err)
				}
			} else if runs[0].ReadinessSnapshotID != "" || runs[0].ExecutionLocation != "unavailable" {
				t.Fatal("session borrowed an unrelated live device", runs[0])
			}
			if err := conversations.executeAgentSessionHooks(context.Background(), runs); err != nil {
				t.Fatal(err)
			}
			var run persistence.AgentHookRun
			if err := f.db.First(&run, "id = ?", runs[0].ID).Error; err != nil ||
				run.Status != "not_executed" || run.DispatchStartedAt != nil {
				t.Fatal("revoked or unselected capability acquired execution", run, err)
			}
			replayed, err := conversations.prepareAgentSessionHooksTx(f.db, conversation, "SessionStart", "")
			if err != nil || len(replayed) != 0 {
				t.Fatal("session replay reclaimed a refused original action", replayed, err)
			}
			var calls int64
			if err := f.db.Model(&persistence.ToolCall{}).Count(&calls).Error; err != nil || calls != 0 {
				t.Fatal("revocation or unselected device manufactured a dispatch", calls, err)
			}
		})
	}
}

func TestAgentHookSessionManualApprovalRetainsOriginalLifecycleAuthority(t *testing.T) {
	for _, mode := range []string{"approved-start", "approved-end", "denied", "closed",
		"selection-changed", "journal-changed", "call-changed", "binding-revoked", "foreign-actor"} {
		t.Run(mode, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			restore := setupTestCatalog()
			t.Cleanup(restore)
			p := f.authorizedProposalForOwner(t, "session-manual",
				model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
				model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
				model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION)
			if err := f.db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{},
				&persistence.AgentProvider{}, &persistence.AgentModel{}); err != nil {
				t.Fatal(err)
			}
			if err := f.db.Create(&persistence.Agent{ID: p.AgentID, OwnerActorPTID: f.actorID,
				Name: "session-manual", Version: 1}).Error; err != nil {
				t.Fatal(err)
			}
			seedTestProvider(t, f.db, f.actorID, "test-provider", true, `{"api_key":"test-key"}`)
			resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
			admission, err := resolver.Resolve(context.Background(), f.actorID, "test-provider", "test-model")
			if err != nil {
				t.Fatal(err)
			}
			encoded, err := persistence.MarshalExecutionSelection(admission.ExecutionSelection)
			if err != nil {
				t.Fatal(err)
			}
			event, status, closeReason := "SessionStart", "active", ""
			if mode == "approved-end" {
				event, status, closeReason = "SessionEnd", "deleted", "conversation_deleted"
			}
			conversation := &persistence.Conversation{ID: "session-manual", ActorPTID: f.actorID,
				AgentID: p.AgentID, ExecutionSelection: encoded, Status: status, Version: 1}
			if err := f.db.Create(conversation).Error; err != nil {
				t.Fatal(err)
			}
			putAgentHookFixture(t, f.db, f.actorID, false, &model.AgentHookDefinition{
				Name: "manual", Event: event, Enabled: true, Global: true, FailurePolicy: "continue",
				Actions: []*model.AgentHookAction{{Kind: "http", ToolName: p.Calls[0].ToolName,
					CapabilityId: p.Calls[0].CapabilityID, ArgumentsJson: p.Calls[0].Arguments, TimeoutMs: 5000}},
			})
			var executions atomic.Int32
			registry := NewToolRegistryService(nil, nil)
			registry.Register(&domain.ToolDefinition{Name: p.Calls[0].ToolName,
				JSONSchema: []byte(`{"type":"object"}`),
				Handler: func(ctx context.Context, meta *domain.ToolCallMeta, arguments json.RawMessage) (*domain.ToolResult, error) {
					executions.Add(1)
					if meta.TurnID != "" || meta.HookInput == nil ||
						!bytes.Equal(arguments, p.Calls[0].Arguments) {
						t.Error("manual approval substituted its original session input", meta)
					}
					return &domain.ToolResult{Content: `{"decision":"allow","additionalContext":"manual session completed"}`}, nil
				}})
			conversations := NewConversationService()
			turns := &TurnService{toolDispatch: f.service, toolRegistry: registry, admissionResolver: resolver}
			conversations.hookOwner, turns.convService = turns, conversations
			var runs []*persistence.AgentHookRun
			err = f.db.Transaction(func(tx *gorm.DB) error {
				var err error
				runs, err = conversations.prepareAgentSessionHooksTx(tx, conversation, event, closeReason)
				return err
			})
			if err != nil || len(runs) != 1 {
				t.Fatal("original session claim unavailable", runs, err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			lifecycleDone := make(chan error, 1)
			go func() { lifecycleDone <- conversations.executeAgentSessionHooks(ctx, runs) }()
			var call persistence.ToolCall
			ticker := time.NewTicker(10 * time.Millisecond)
			defer ticker.Stop()
			timer := time.NewTimer(5 * time.Second)
			defer timer.Stop()
			for {
				if err := f.db.Where("status = ?", persistence.ToolCallStatusWaitingApproval).
					First(&call).Error; err == nil {
					break
				}
				select {
				case err := <-lifecycleDone:
					t.Fatal("session ended before manual approval", err)
				case <-timer.C:
					t.Fatal("session did not create its original manual approval")
				case <-ticker.C:
				}
			}
			if claim, err := f.service.ClaimReadyStationTool(context.Background()); err != nil || claim != nil {
				t.Fatal("manual session executed before approval", claim, err)
			}
			list, err := listAgentHookRunsTx(f.db, f.actorID, false,
				&model.ListAgentHookRunsRequest{ConversationId: conversation.ID})
			if err != nil || len(list.GetRuns()) != 1 {
				t.Fatal("original Session approval is not discoverable", list, err)
			}
			projected := list.Runs[0].GetToolCall()
			if projected == nil || projected.ToolCallId != call.ToolCallID ||
				projected.ApprovalId != call.ApprovalID || projected.DecisionRevision != call.DecisionRevision ||
				projected.Status != persistence.ToolCallStatusWaitingApproval ||
				projected.ToolName != call.ToolName || projected.RedactedArguments != call.RedactedArguments ||
				projected.ExecutionOwner != call.ExecutionOwner || projected.ExpiresAt == nil ||
				!projected.ExpiresAt.AsTime().Equal(*call.ExecutionDeadline) ||
				list.Runs[0].TurnId != "" || list.Runs[0].AttemptId != "" {
				t.Fatal("Session readback substituted its original approval", projected)
			}
			foreign, err := listAgentHookRunsTx(f.db, "foreign-actor", false, &model.ListAgentHookRunsRequest{})
			if err != nil || len(foreign.GetRuns()) != 0 {
				t.Fatal("Session decision identity crossed Actor ownership", foreign, err)
			}
			decision := &model.SubmitToolApprovalDecisionRequest{ToolCallId: projected.ToolCallId,
				ApprovalId: projected.ApprovalId, ExpectedRevision: projected.DecisionRevision,
				DecisionId: "session-decision", IdempotencyKey: "session-decision", Approved: mode != "denied"}
			decision.PayloadHash = decisionPayloadHash(decision)
			actor := f.actorID
			switch mode {
			case "closed":
				err = f.db.Model(conversation).Update("status", "deleted").Error
			case "selection-changed":
				err = f.db.Model(conversation).Update("execution_selection", []byte{}).Error
			case "journal-changed":
				err = f.db.Model(runs[0]).Update("payload", []byte("corrupt")).Error
			case "call-changed":
				err = f.db.Model(&call).Update("bounded_arguments", []byte(`{"other":"target"}`)).Error
			case "binding-revoked":
				err = f.db.Model(&persistence.AgentCapabilityBinding{}).
					Where("binding_id = ?", call.BindingID).Updates(map[string]any{"enabled": false, "revision": 2}).Error
			case "foreign-actor":
				actor = "foreign-actor"
			}
			if err != nil {
				t.Fatal(err)
			}
			response, submitErr := f.service.SubmitDecision(context.Background(), actor, decision)
			accepted := mode == "approved-start" || mode == "approved-end" || mode == "denied"
			if accepted {
				if submitErr != nil || !response.GetAccepted() {
					t.Fatal("valid original manual decision was rejected", response, submitErr)
				}
				replayed, err := f.service.SubmitDecision(context.Background(), actor, decision)
				if err != nil || !proto.Equal(response, replayed) {
					t.Fatal("manual decision replay changed its original acknowledgement", replayed, err)
				}
				if mode != "denied" {
					if err := turns.executeReadyStationTools(context.Background()); err != nil {
						t.Fatal("original manual session worker failed", err)
					}
				}
			} else {
				if submitErr == nil && response.GetAccepted() {
					t.Fatal("changed or foreign authority admitted manual execution", response)
				}
				cancel()
			}
			if err := <-lifecycleDone; err != nil {
				t.Fatal("original session did not settle its observation", err)
			}
			var stored persistence.AgentHookRun
			if err := f.db.First(&stored, "id = ?", runs[0].ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.First(&call, "id = ?", call.ID).Error; err != nil {
				t.Fatal(err)
			}
			settled, err := listAgentHookRunsTx(f.db, f.actorID, false,
				&model.ListAgentHookRunsRequest{ConversationId: conversation.ID})
			if err != nil || len(settled.GetRuns()) != 1 ||
				settled.Runs[0].GetToolCall().GetStatus() != call.Status ||
				settled.Runs[0].GetToolCall().GetDecisionRevision() != call.DecisionRevision {
				t.Fatal("Session run lost its original settled decision", settled, err)
			}
			wantExecutions := int32(0)
			if mode == "approved-start" || mode == "approved-end" {
				wantExecutions = 1
				if stored.Status != "completed" || stored.DispatchStartedAt == nil {
					t.Fatal("approved session lost its genuine receipt", stored)
				}
			}
			if executions.Load() != wantExecutions {
				t.Fatal("session effect count differs from original decision", executions.Load(), wantExecutions)
			}
			var turnsCount int64
			if err := f.db.Model(&persistence.AgentTurn{}).Count(&turnsCount).Error; err != nil || turnsCount != 0 {
				t.Fatal("manual session manufactured a Turn", turnsCount, err)
			}
		})
	}
}

func agentSessionModelFixture(t *testing.T) (*ConversationService, *TurnService, *TurnConfig, *gorm.DB, *atomic.Int32) {
	t.Helper()
	turns, config, db := setupPinnedProviderExecution(t, "agent_session_"+t.Name())
	if err := db.AutoMigrate(&persistence.AgentHookRun{}); err != nil {
		t.Fatal(err)
	}
	calls := &atomic.Int32{}
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		calls.Add(1)
		var body struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
			Tools json.RawMessage `json:"tools"`
		}
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil || len(body.Messages) != 2 || body.Tools != nil {
			t.Error("session model request must contain only the judgement prompt and event, without tools", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		payload := &model.AgentHookPayload{}
		if err := protojson.Unmarshal([]byte(body.Messages[1].Content), payload); err != nil ||
			payload.TurnId != "" || payload.AttemptId != "" || payload.SessionId != payload.ConversationId {
			t.Error("session event manufactured a Turn or lost its original payload", payload, err)
		}
		var conversation persistence.Conversation
		if err := db.First(&conversation, "id = ?", payload.ConversationId).Error; err != nil {
			t.Error("session judgement ran before lifecycle commit", err)
		}
		if (payload.Event == "SessionEnd") != (conversation.Status == "deleted") {
			t.Error("session judgement ran at the wrong lifecycle boundary", payload.Event, conversation.Status)
		}
		decision, _ := json.Marshal(map[string]string{
			"decision": "allow", "additionalContext": payload.Event + ":" + payload.EventId,
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "session-judgement", "model": config.Model,
			"choices": []any{map[string]any{"index": 0, "message": map[string]any{
				"role": "assistant", "content": string(decision),
			}, "finish_reason": "stop"}},
		})
	}))
	t.Cleanup(endpoint.Close)
	if err := db.Model(&persistence.AgentProvider{}).Where("actor_ptid = ? AND name = ?", config.ActorID, config.Provider).
		Update("base_url", endpoint.URL).Error; err != nil {
		t.Fatal(err)
	}
	if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	provider := NewProviderService(nil)
	provider.SetAdmissionResolver(turns.admissionResolver)
	conversations := NewConversationService()
	owner := NewTurnService(nil, nil, nil, nil, nil, provider, nil, nil, nil, nil, nil, conversations)
	owner.admissionResolver = turns.admissionResolver
	return conversations, owner, config, db, calls
}

func sessionModelDefinition(config *TurnConfig, name, event string) *model.AgentHookDefinition {
	return &model.AgentHookDefinition{Name: name, Enabled: true, Global: true, Event: event,
		FailurePolicy: "continue", Actions: []*model.AgentHookAction{{
			Kind: "model", ModelSelection: proto.Clone(config.reviewRuntimeSnapshot.ExecutionSelection).(*model.ExecutionSelection),
			Prompt: "Observe this original session event.", TimeoutMs: 5000,
		}}}
}

func TestAgentHookSessionOriginalConversationLifecycleAndRuleReplay(t *testing.T) {
	for _, explicitID := range []bool{false, true} {
		name := "generated"
		if explicitID {
			name = "explicit"
		}
		t.Run(name, func(t *testing.T) {
			conversations, _, config, db, calls := agentSessionModelFixture(t)
			start := putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "start", "SessionStart"))
			end := putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "end", "SessionEnd"))
			var beforeTurns, beforeAttempts int64
			db.Model(&persistence.AgentTurn{}).Count(&beforeTurns)
			db.Model(&persistence.TurnAttempt{}).Count(&beforeAttempts)
			id := ""
			if explicitID {
				id = "explicit-session"
			}
			conversation, err := conversations.CreateConversationWithID(context.Background(), id, config.AgentID,
				config.ActorID, "Session", "", config.Model, config.Provider, config.reviewRuntimeSnapshot.ExecutionSelection)
			if err != nil || calls.Load() != 1 {
				t.Fatal("original creation did not execute exactly one session observation", conversation, calls.Load(), err)
			}
			var row persistence.Conversation
			if err := db.First(&row, "id = ?", conversation.ConversationID).Error; err != nil {
				t.Fatal(err)
			}
			changed := proto.Clone(start.Definition).(*model.AgentHookDefinition)
			changed.Actions[0].Prompt = "Changed rule applies only to a future lifecycle event."
			if _, err := putAgentHookTx(db, config.ActorID, false, &model.PutAgentHookRequest{
				HookId: start.HookId, ExpectedVersion: start.Version, Definition: changed,
			}); err != nil {
				t.Fatal(err)
			}
			replayed, err := conversations.prepareAgentSessionHooksTx(db, &row, "SessionStart", "")
			if err != nil || len(replayed) != 0 || calls.Load() != 1 {
				t.Fatal("rule revision reclaimed an already observed session event", replayed, err)
			}
			if err := conversations.ArchiveConversation(context.Background(), config.ActorID, row.ID, false, row.Version); err != nil {
				t.Fatal(err)
			}
			if calls.Load() != 1 {
				t.Fatal("archiving manufactured a session closure")
			}
			restored, err := conversations.RestoreConversation(context.Background(), config.ActorID, row.ID, row.Version+1)
			if err != nil || calls.Load() != 2 {
				t.Fatal("actual restore did not observe the new lifecycle", restored, err)
			}
			if _, err := conversations.RestoreConversation(context.Background(), config.ActorID, row.ID, row.Version+1); err == nil {
				t.Fatal("stale restore replay was accepted")
			}
			if err := conversations.ArchiveConversation(context.Background(), config.ActorID, row.ID, true, row.Version+2); err != nil {
				t.Fatal(err)
			}
			if calls.Load() != 3 {
				t.Fatal("permanent deletion did not use the original closure owner", calls.Load())
			}
			if err := conversations.DeleteConversations(context.Background(), config.ActorID,
				[]ConversationDeletionTarget{{ConversationID: row.ID, ExpectedVersion: row.Version + 2}}, nil); err == nil {
				t.Fatal("stale closure repeated the observation")
			}
			var runs []persistence.AgentHookRun
			if err := db.Where("conversation_id = ?", row.ID).Order("started_at ASC").Find(&runs).Error; err != nil || len(runs) != 3 {
				t.Fatal(runs, err)
			}
			for _, run := range runs {
				rule, payload, err := checkedAgentSessionHookRun(&run)
				if err != nil || run.Status != "completed" || run.DispatchStartedAt == nil ||
					run.TurnID != "" || run.AttemptID != "" {
					t.Fatal("session journal lost its original turnless source", run, err)
				}
				if run.Event == "SessionEnd" && (payload.CloseReason != "conversation_deleted" || rule.HookId != end.HookId) {
					t.Fatal("closure lost its cause or effective rule", payload, rule)
				}
			}
			if runs[0].HookVersion != 1 || runs[1].HookVersion != 2 {
				t.Fatal("restored session did not capture its own effective revision", runs)
			}
			var afterTurns, afterAttempts int64
			db.Model(&persistence.AgentTurn{}).Count(&afterTurns)
			db.Model(&persistence.TurnAttempt{}).Count(&afterAttempts)
			if afterTurns != beforeTurns || afterAttempts != beforeAttempts {
				t.Fatal("session lifecycle allocated fake execution records")
			}
		})
	}
}

func TestAgentHookSessionContextUsesOriginalRuleAfterConfigurationChanges(t *testing.T) {
	conversations, turns, config, db, _ := agentSessionModelFixture(t)
	rule := putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "context", "SessionStart"))
	conversation, err := conversations.CreateConversation(context.Background(), config.AgentID, config.ActorID,
		"Context", "", config.Model, config.Provider, config.reviewRuntimeSnapshot.ExecutionSelection)
	if err != nil {
		t.Fatal(err)
	}
	// Rebind the fixture's existing admitted Turn to the actual newly created
	// Conversation. The session event itself has no Turn/attempt.
	config.ConversationID = conversation.ConversationID
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
		Update("conversation_id", config.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := deleteAgentHookTx(db, config.ActorID, false, &model.DeleteAgentHookRequest{
		HookId: rule.HookId, ExpectedVersion: rule.Version,
	}); err != nil {
		t.Fatal(err)
	}
	segments, err := turns.agentHookContextSegments(context.Background(), config)
	if err != nil || len(segments) != 1 || len(segments[0].SourceRefs) != 1 {
		t.Fatal("a new Turn lost the original session context after rule removal", segments, err)
	}
	request := &ProviderCallRequest{}
	initializeHookContextLedger(t, turns, config)
	if err := turns.projectAgentHookInput(context.Background(), config, request); err != nil || len(request.Messages) != 1 {
		t.Fatal("original Provider input did not consume session context", request, err)
	}
	var run persistence.AgentHookRun
	if err := db.First(&run, "conversation_id = ?", config.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	changed := append([]byte(nil), run.RuleSnapshot...)
	changed[len(changed)-1] ^= 1
	if err := db.Model(&run).Update("rule_snapshot", changed).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := turns.agentHookContextSegments(context.Background(), config); err == nil {
		t.Fatal("tampered original session rule supplied context")
	}
}

func TestAgentHookSessionModelBudgetAndCancellationAreDurable(t *testing.T) {
	for _, cancelled := range []bool{false, true} {
		name := "budget"
		if cancelled {
			name = "cancel"
		}
		t.Run(name, func(t *testing.T) {
			conversations, _, config, db, calls := agentSessionModelFixture(t)
			def := sessionModelDefinition(config, "bounded", "SessionStart")
			action := def.Actions[0]
			for index := 1; index < int(maxAuxiliaryProviderCalls); index++ {
				def.Actions = append(def.Actions, proto.Clone(action).(*model.AgentHookAction))
			}
			putAgentHookFixture(t, db, config.ActorID, false, def)
			putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "overflow", "SessionStart"))
			row := &persistence.Conversation{ID: "bounded-session", AgentID: config.AgentID,
				ActorPTID: config.ActorID, Status: "active", Version: 1, CreatedAt: time.Now(), UpdatedAt: time.Now()}
			var acquired []*persistence.AgentHookRun
			if err := db.Transaction(func(tx *gorm.DB) error {
				if err := tx.Create(row).Error; err != nil {
					return err
				}
				var err error
				acquired, err = conversations.prepareAgentSessionHooksTx(tx, row, "SessionStart", "")
				return err
			}); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if cancelled {
				cancel()
			}
			if err := conversations.executeAgentSessionHooks(ctx, acquired); err != nil {
				t.Fatal(err)
			}
			wantCalls := int32(maxAuxiliaryProviderCalls)
			if cancelled {
				wantCalls = 0
			}
			if calls.Load() != wantCalls {
				t.Fatal("session observation exceeded its actual model dispatch budget", calls.Load())
			}
			var runs []persistence.AgentHookRun
			db.Where("conversation_id = ?", row.ID).Find(&runs)
			for _, run := range runs {
				if run.EndedAt == nil || run.Status == "started" ||
					(cancelled && (run.Status != "cancelled" || run.DispatchStartedAt != nil)) {
					t.Fatal("lost terminal cancellation/non-execution evidence", run)
				}
			}
			replay, err := conversations.prepareAgentSessionHooksTx(db, row, "SessionStart", "")
			if err != nil || len(replay) != 0 {
				t.Fatal("terminal observation replay reclaimed actions", replay, err)
			}
		})
	}
}

func TestAgentHookSessionHomeFirstTurnUsesSameConversationOwner(t *testing.T) {
	service, db, starter := newHomeCommandTestService(t)
	if err := db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{}); err != nil {
		t.Fatal(err)
	}
	conversations := NewConversationService()
	// No model owner in this fixture: retain honest non-execution while proving
	// the actual Home command transaction and its one original Turn.
	NewTurnService(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, conversations)
	service.admission.SetConversationService(conversations)
	def := agentHookTestDefinition("home-session", "SessionStart")
	def.Global = true
	putAgentHookFixture(t, db, "ptid:actor-1", false, def)
	request := &model.SubmitHomeChatCommandRequest{
		AgentId: "agent-1", Input: "Original Home conversation", RuntimeProfileId: modernChatAgentProfileID,
		ClientIdempotencyKey: "home-session-hook", ExpectedAgentVersion: 3, ReadinessSnapshotId: "readiness-1",
	}
	first, err := service.SubmitChat(context.Background(), "ptid:actor-1", request)
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.SubmitChat(context.Background(), "ptid:actor-1", request)
	if err != nil || first.TurnId != second.TurnId || starter.started != 1 {
		t.Fatal("Home replay repeated lifecycle execution", second, err)
	}
	var runs []persistence.AgentHookRun
	if err := db.Find(&runs).Error; err != nil || len(runs) != 1 || runs[0].TurnID != "" ||
		runs[0].Status != "not_executed" || runs[0].ConversationID != first.ConversationId {
		t.Fatal("Home lost the original session observation", runs, err)
	}
	var count int64
	db.Model(&persistence.AgentTurn{}).Count(&count)
	if count != 1 {
		t.Fatal("session Hook created another Home Turn", count)
	}
}

func TestAgentHookSessionClaimsRollbackAndInputCannotOvertakeInitialization(t *testing.T) {
	conversations, turns, config, db, calls := agentSessionModelFixture(t)
	putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "initialize", "SessionStart"))
	row := &persistence.Conversation{ID: "rollback-session", AgentID: config.AgentID,
		ActorPTID: config.ActorID, Status: "active", Version: 1, CreatedAt: time.Now(), UpdatedAt: time.Now()}
	if err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(row).Error; err != nil {
			return err
		}
		if _, err := conversations.prepareAgentSessionHooksTx(tx, row, "SessionStart", ""); err != nil {
			return err
		}
		return hookConflict("original lifecycle transaction rejected")
	}); err == nil {
		t.Fatal("failed lifecycle transaction committed")
	}
	var count int64
	db.Model(&persistence.AgentHookRun{}).Where("conversation_id = ?", row.ID).Count(&count)
	if count != 0 || calls.Load() != 0 {
		t.Fatal("rolled-back lifecycle published or dispatched a session observation")
	}
	row.ID = config.ConversationID
	if err := db.First(row, "id = ?", row.ID).Error; err != nil {
		t.Fatal(err)
	}
	acquired, err := conversations.prepareAgentSessionHooksTx(db, row, "SessionStart", "")
	if err != nil || len(acquired) != 1 {
		t.Fatal(acquired, err)
	}
	if _, err := turns.submitAgentHookInput(context.Background(), config, "early input"); err == nil {
		t.Fatal("user input overtook its committed pending SessionStart")
	}
	if _, err := turns.agentHookContextSegments(context.Background(), config); err == nil {
		t.Fatal("context assembly ignored unfinished session initialization")
	}
	replay, err := conversations.prepareAgentSessionHooksTx(db, row, "SessionStart", "")
	if err != nil || len(replay) != 0 {
		t.Fatal("pending original action was reclaimed on replay", replay, err)
	}
	if err := conversations.executeAgentSessionHooks(context.Background(), acquired); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 {
		t.Fatal("original session initialization did not execute once")
	}
	if _, err := turns.submitAgentHookInput(context.Background(), config, "settled input"); err != nil {
		t.Fatal("settled initialization blocked later input", err)
	}
}

func TestAgentHookSessionAgentDeletionRetainsOriginalClosureAfterAgentRemoval(t *testing.T) {
	conversations, _, config, db, calls := agentSessionModelFixture(t)
	if err := db.AutoMigrate(&persistence.EvaluationRun{}, &persistence.AgentCapabilityBinding{},
		&persistence.AgentKnowledgeBinding{}, &persistence.AgentWorkspace{}, &persistence.AgentWorkspaceFile{}); err != nil {
		t.Fatal(err)
	}
	putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "close-agent", "SessionEnd"))
	// The fixture's original Turn has finished. Deletion must still pass the
	// real dependency owner before any session observation is claimed.
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).
		Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	agents := NewAgentService()
	agents.SetConversationDeletion(conversations, nil)
	if err := agents.DeleteAgent(context.Background(), config.ActorID, config.AgentID); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 {
		t.Fatal("Agent deletion lost or repeated the original Conversation closure", calls.Load())
	}
	var count int64
	db.Model(&persistence.Agent{}).Where("id = ?", config.AgentID).Count(&count)
	if count != 0 {
		t.Fatal("session observation restored a deleted Agent")
	}
	var run persistence.AgentHookRun
	if err := db.First(&run, "conversation_id = ?", config.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	_, payload, err := checkedAgentSessionHookRun(&run)
	if err != nil || payload.CloseReason != "agent_deleted" || run.Status != "completed" {
		t.Fatal("closure consulted removed Agent configuration instead of its committed source", payload, run, err)
	}
}

func TestAgentHookSessionInterruptedClaimsSettleWithoutRedispatch(t *testing.T) {
	conversations, turns, config, db, calls := agentSessionModelFixture(t)
	putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "recover", "SessionStart"))
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", config.ConversationID).Error; err != nil {
		t.Fatal(err)
	}
	runs, err := conversations.prepareAgentSessionHooksTx(db, &conversation, "SessionStart", "")
	if err != nil || len(runs) != 1 {
		t.Fatal(runs, err)
	}
	cutoff := time.Now().Add(time.Second)
	// A dispatched action has no known outcome after its original caller is
	// lost. Recovery must not turn it into a new judgement.
	if err := reserveAgentSessionHookDispatch(context.Background(), db, runs[0]); err != nil {
		t.Fatal(err)
	}
	changed := sessionModelDefinition(config, "changed", "SessionStart")
	encoded, _ := proto.Marshal(changed)
	if err := db.Model(&persistence.AgentHook{}).Where("id = ?", runs[0].HookID).
		Updates(map[string]any{"version": 2, "definition": encoded}).Error; err != nil {
		t.Fatal(err)
	}
	count, err := turns.ReconcileInterruptedAgentSessionHooks(context.Background(), cutoff)
	if err != nil || count != 1 || calls.Load() != 0 {
		t.Fatal("recovery dispatched or lost its original claim", count, err)
	}
	var stored persistence.AgentHookRun
	if err := db.First(&stored, "id = ?", runs[0].ID).Error; err != nil ||
		stored.Status != "unknown" || stored.ErrorCode != "hook_effect_unknown" || stored.Sequence != 2 {
		t.Fatal(stored, err)
	}
	if _, _, err := checkedAgentSessionHookRun(&stored); err != nil {
		t.Fatal("recovery replaced original rule/payload", err)
	}
	if err := requireSettledAgentSessionStartTx(db, config); err != nil {
		t.Fatal("interrupted session permanently blocked input", err)
	}
	count, err = conversations.ReconcileInterruptedAgentSessionHooks(context.Background(), cutoff)
	if err != nil || count != 0 || calls.Load() != 0 {
		t.Fatal("repeated recovery rewrote terminal history", count, err)
	}
	replay, err := conversations.prepareAgentSessionHooksTx(db, &conversation, "SessionStart", "")
	if err != nil || len(replay) != 0 {
		t.Fatal("changed current rule reclaimed interrupted lifecycle", replay, err)
	}
}

func TestAgentHookSessionRecoveryKeepsCurrentClaimsAndUnsentEvidence(t *testing.T) {
	for _, offset := range []int{-8, 0, 8} {
		t.Run(fmt.Sprintf("UTC%+03d", offset), func(t *testing.T) {
			conversations, _, config, db, calls := agentSessionModelFixture(t)
			putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "unsent", "SessionStart"))
			var conversation persistence.Conversation
			if err := db.First(&conversation, "id = ?", config.ConversationID).Error; err != nil {
				t.Fatal(err)
			}
			runs, err := conversations.prepareAgentSessionHooksTx(db, &conversation, "SessionStart", "")
			if err != nil || len(runs) != 1 {
				t.Fatal(runs, err)
			}
			zone := time.FixedZone("cutoff", offset*60*60)
			for _, cutoff := range []time.Time{runs[0].StartedAt.Add(-125 * time.Second), runs[0].StartedAt} {
				count, err := conversations.ReconcileInterruptedAgentSessionHooks(context.Background(), cutoff.In(zone))
				if err != nil || count != 0 {
					t.Fatal("the same cutoff instant settled a current caller in another timezone", count, err)
				}
			}
			count, err := conversations.ReconcileInterruptedAgentSessionHooks(context.Background(), runs[0].StartedAt.Add(time.Second).In(zone))
			if err != nil || count != 1 || calls.Load() != 0 {
				t.Fatal("expired original claim was not recovered in the cutoff timezone", count, err)
			}
			var stored persistence.AgentHookRun
			if err := db.First(&stored, "id = ?", runs[0].ID).Error; err != nil ||
				stored.Status != "not_executed" || stored.DispatchStartedAt != nil ||
				stored.ErrorCode != "hook_session_dispatch_interrupted" {
				t.Fatal("unsent observation acquired a false effect", stored, err)
			}
		})
	}
}

func TestAgentHookSessionActiveHTTPJudgementCancellationJoinsLifecycle(t *testing.T) {
	conversations, turns, config, db, _ := agentSessionModelFixture(t)
	requestStarted, requestEnded := make(chan struct{}), make(chan struct{})
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		// Read the complete request before waiting; this is an actual in-flight
		// network judgement, not pre-dispatch cancellation.
		var body any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Error(err)
			return
		}
		close(requestStarted)
		<-request.Context().Done()
		close(requestEnded)
	}))
	t.Cleanup(endpoint.Close)
	if err := db.Model(&persistence.AgentProvider{}).Where("actor_ptid = ? AND name = ?", config.ActorID, config.Provider).
		Update("base_url", endpoint.URL).Error; err != nil {
		t.Fatal(err)
	}
	putAgentHookFixture(t, db, config.ActorID, false, sessionModelDefinition(config, "active-cancel", "SessionStart"))
	turns.SetExecutionLifecycle(context.Background())
	callerCtx := context.Background()
	finished := make(chan error, 1)
	go func() {
		_, err := conversations.CreateConversation(callerCtx, config.AgentID, config.ActorID,
			"Active judgement", "", config.Model, config.Provider, config.reviewRuntimeSnapshot.ExecutionSelection)
		finished <- err
	}()
	select {
	case <-requestStarted:
	case <-time.After(5 * time.Second):
		t.Fatal("original HTTP judgement did not start")
	}
	stopCtx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	if err := turns.StopExecutionLifecycle(stopCtx); err != nil {
		t.Fatal("Station shutdown did not join its session caller", err)
	}
	select {
	case <-requestEnded:
	case <-stopCtx.Done():
		t.Fatal("original HTTP request survived lifecycle cancellation")
	}
	select {
	case err := <-finished:
		if err != nil && !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-stopCtx.Done():
		t.Fatal("original session caller did not exit after shutdown join")
	}
	if callerCtx.Err() != nil {
		t.Fatal("lifecycle cancellation cancelled the unrelated caller")
	}
	var run persistence.AgentHookRun
	if err := db.Where("hook_id IN (SELECT id FROM agent_hooks WHERE owner_ptid = ?)", config.ActorID).
		First(&run).Error; err != nil || run.Status != "cancelled" ||
		run.DispatchStartedAt == nil || run.EndedAt == nil {
		t.Fatal("active cancellation lost original dispatch evidence", run, err)
	}
}
