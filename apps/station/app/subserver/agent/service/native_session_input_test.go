package service

import (
	"context"
	"strings"
	"testing"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestRuntimePluginCurrentSessionInputUsesOriginalJournalAndLedgerBeforeWork(t *testing.T) {
	for _, deny := range []bool{false, true} {
		t.Run(map[bool]string{false: "allow", true: "deny"}[deny], func(t *testing.T) {
			restore := setupTestCatalog()
			f, turns, config, request, _, _ := nativePluginArtifactFixture(t)
			t.Cleanup(restore)
			seedTestProvider(t, f.db, config.ActorID, "test-provider", true, `{"api_key":"test-key"}`)
			admission, err := turns.admissionResolver.Resolve(context.Background(), config.ActorID, "test-provider", "test-model")
			if err != nil {
				t.Fatal(err)
			}
			if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
				t.Fatal(err)
			}
			var rules []*model.AgentHookRule
			for _, event := range []string{"SessionStart", "UserPromptSubmit"} {
				rule := lifecycleModelHook(config, event)
				rule.Definition.Actions[0].ModelSelection = admission.ExecutionSelection
				rules = append(rules, rule)
			}
			pinLifecycleHookRules(t, turns, config, f.db, rules...)
			turns.providerService = NewProviderService(nil)
			turns.providerService.SetAdmissionResolver(turns.admissionResolver)
			judgements := 0
			lifecycleModelEndpoint(t, f.db, &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"},
				func() string {
					judgements++
					if judgements == 1 {
						return `{"decision":"allow","additionalContext":"actual current SessionStart context"}`
					}
					var count int64
					f.db.Model(&persistence.AgentHookRun{}).Where("event = ? AND status = ?", "SessionStart", "completed").Count(&count)
					if count != 1 {
						t.Error("input judgement overtook actual SessionStart settlement")
					}
					if deny {
						return `{"decision":"deny","reason":"current input rejected"}`
					}
					return `{"decision":"allow","additionalContext":"actual current UserPromptSubmit context"}`
				})
			initializeHookContextLedger(t, turns, config)
			request.Snapshot = config.reviewRuntimeSnapshot
			request.UserInput = "original submitted input"
			request.SessionStarted = func(ctx context.Context, session string) error {
				return turns.startExternalRuntimeSessionHooks(ctx, config, session)
			}
			request.SessionInput = func(ctx context.Context, session string) ([]*runtimev1.ContextInput, error) {
				return turns.prepareExternalRuntimeSessionInput(ctx, config, session, request.UserInput)
			}
			request.BeforeLaunch = func(ctx context.Context) error { return turns.validatePinnedRuntimeAuthority(ctx, config) }
			receipts, textEvents := 0, 0
			out, err := turns.externalRuntime.ExecuteTurn(context.Background(), request,
				func(_ context.Context, delta externalruntime.Delta) error {
					if delta.Type == "external_resource" {
						receipts++
					} else if delta.Type == "text" {
						textEvents++
					}
					return nil
				})
			if deny {
				if err == nil || textEvents != 0 || receipts != 0 || judgements != 2 {
					t.Fatal("denied current input reached plugin work", out, err, textEvents, receipts, judgements)
				}
				return
			}
			if err != nil || out == nil || receipts != 2 || judgements != 2 ||
				!strings.Contains(out.Content, "actual current SessionStart context") ||
				!strings.Contains(out.Content, "actual current UserPromptSubmit context") {
				t.Fatal("original plugin input handoff lost context or receipt", out, err, receipts, judgements)
			}
			attempt := readConnectionTestAttempt(t, f.db, config.AttemptID)
			var ledger model.ContextLedger
			if protojson.Unmarshal([]byte(attempt.ContextLedger), &ledger) != nil || len(ledger.Segments) != 2 {
				t.Fatal("current context bypassed original attempt ledger")
			}
			hash, err := contextLedgerHash(&ledger)
			if err != nil || hash != ledger.PromptHash {
				t.Fatal("current context corrupted original ledger", err)
			}
			for _, segment := range ledger.Segments {
				if segment.DecisionReason != "agent_hook_context" || len(segment.SourceRefs) != 1 ||
					!strings.HasPrefix(segment.SourceRefs[0], "agent-hook:") {
					t.Fatal("current input has no original journal source", segment)
				}
			}
			var inputRun persistence.AgentHookRun
			if err := f.db.Where("event = ?", "UserPromptSubmit").First(&inputRun).Error; err != nil {
				t.Fatal(err)
			}
			payload := &model.AgentHookPayload{}
			if proto.Unmarshal(inputRun.Payload, payload) != nil || payload.Input != request.UserInput ||
				inputRun.NativeInvocationID != "" {
				t.Fatal("host input was disguised as a native Hook", payload)
			}
			assertNoPersistedToolExecution(t, f.db)
		})
	}
}
