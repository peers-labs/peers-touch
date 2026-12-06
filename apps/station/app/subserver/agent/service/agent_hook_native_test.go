package service

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestAgentHookNativePublicSDKUsesOriginalLoopJournalAndNoToolDispatch(t *testing.T) {
	for _, scenario := range []string{"allow", "deny", "failed"} {
		t.Run(scenario, func(t *testing.T) {
			defer setupTestCatalog()()
			f, turns, config, request, _, home := nativePluginArtifactFixture(t)
			seedTestProvider(t, f.db, config.ActorID, "test-provider", true, `{"api_key":"test-key"}`)
			admission, err := turns.admissionResolver.Resolve(context.Background(), config.ActorID, "test-provider", "test-model")
			if err != nil {
				t.Fatal(err)
			}
			if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
				t.Fatal(err)
			}
			var rules []*model.AgentHookRule
			for _, event := range []string{"PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop"} {
				rule := lifecycleModelHook(config, event)
				rule.Definition.Actions[0].ModelSelection = admission.ExecutionSelection
				rules = append(rules, rule)
			}
			pinLifecycleHookRules(t, turns, config, f.db, rules...)
			turns.providerService = NewProviderService(nil)
			turns.providerService.SetAdmissionResolver(turns.admissionResolver)
			initializeHookContextLedger(t, turns, config)
			judgements, stopCount := 0, 0
			var active *runtimev1.NativeHookRequest
			decisionConfig := &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"}
			lifecycleModelEndpoint(t, f.db, decisionConfig, func() string {
				judgements++
				switch active.Event {
				case "PreToolUse":
					if _, err := os.Stat(filepath.Join(home, "hook-marker")); !os.IsNotExist(err) {
						t.Error("native action executed before the Hook judgement", err)
					}
					if scenario == "deny" {
						return `{"decision":"deny","reason":"refused original tool"}`
					}
					return `{"decision":"allow","additionalContext":"original native context"}`
				case "PostToolUse", "PostToolUseFailure":
					if _, err := os.Stat(filepath.Join(home, "hook-marker")); err != nil {
						t.Error("post-tool Hook preceded actual execution", err)
					}
					return `{"decision":"allow","additionalContext":"observed original outcome"}`
				case "Stop":
					stopCount++
					if stopCount == 1 {
						return `{"decision":"deny","reason":"complete the missing work"}`
					}
					return `{"decision":"allow"}`
				}
				t.Error("unexpected native lifecycle event", active.Event)
				return `{"decision":"allow"}`
			})
			request.Snapshot = config.reviewRuntimeSnapshot
			request.UserInput = "native-hooks"
			if scenario == "failed" {
				request.UserInput = "native-hooks-failed"
			}
			var originals []*runtimev1.NativeHookRequest
			request.HookDispatch = func(ctx context.Context, source *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
				active = proto.Clone(source).(*runtimev1.NativeHookRequest)
				originals = append(originals, active)
				return turns.dispatchExternalRuntimeHook(ctx, config, source)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			output, err := turns.externalRuntime.ExecuteTurn(ctx, request,
				func(ctx context.Context, delta externalruntime.Delta) error {
					if delta.Activity != nil && delta.Activity.NativeItem != nil {
						return turns.persistNativeItemResult(ctx, config, delta.Activity.NativeItem)
					}
					return nil
				})
			want := 4
			if scenario == "deny" {
				want = 3
			}
			if err != nil || output == nil || judgements != want || stopCount != 2 {
				t.Fatal("native Hook did not run through original public SDK execution", output, judgements, stopCount, err)
			}
			_, markerErr := os.Stat(filepath.Join(home, "hook-marker"))
			if (scenario == "deny") != os.IsNotExist(markerErr) {
				t.Fatal("native tool ignored the original pre-tool decision", markerErr)
			}
			if _, err := os.Stat(filepath.Join(home, "continued-marker")); err != nil {
				t.Fatal("Stop did not continue the same native task", err)
			}
			for _, original := range originals {
				active = original
				if _, err := turns.dispatchExternalRuntimeHook(ctx, config, original); err != nil {
					t.Fatal("original journal replay failed", err)
				}
			}
			if judgements != want {
				t.Fatal("native replay executed Hook actions again", judgements)
			}
			var runs []persistence.AgentHookRun
			if err := f.db.Order("started_at ASC, id ASC").Find(&runs).Error; err != nil || len(runs) != want {
				t.Fatal("native callback lost original action journal", runs, err)
			}
			for _, run := range runs {
				payload := &model.AgentHookPayload{}
				source := &runtimev1.NativeHookRequest{}
				if proto.Unmarshal(run.Payload, payload) != nil || protojson.Unmarshal(payload.NativeExtensionJson, source) != nil ||
					payload.TurnId != config.TurnID || payload.AttemptId != config.AttemptID || run.NativeInvocationID == "" {
					t.Fatal("native callback lost original host identity and source", payload)
				}
				if payload.Event == "PreToolUse" &&
					(string(source.Id) != "9007199254740993" || string(source.NativeParams) != "{  \"originalVendor\": 9007199254740993 }" ||
						!bytes.Equal(payload.ArgumentsJson, source.ArgumentsJson)) {
					t.Fatal("native original parameters were reconstructed")
				}
				if payload.Event == "PostToolUseFailure" &&
					(payload.ErrorCode != "native_exit_7" || !bytes.Equal(payload.ResultJson, []byte("{ \"exit_code\": 7 }"))) {
					t.Fatal("native failed result was lost", payload)
				}
			}
			segments, err := turns.agentHookContextSegments(ctx, config)
			if err != nil || (scenario != "deny" && len(segments) != 2) {
				t.Fatal("native context lost its original journal source", segments, err)
			}
			changed := proto.Clone(originals[0]).(*runtimev1.NativeHookRequest)
			changed.ArgumentsJson = []byte(`{"command":"different"}`)
			if _, err := turns.dispatchExternalRuntimeHook(ctx, config, changed); err == nil || judgements != want {
				t.Fatal("changed native replay reached a new judgement")
			}
			for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolBatch{}, &persistence.ToolContinuation{}, &persistence.ToolDispatchOutbox{}} {
				var count int64
				if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("native Hook created another tool execution or loop", count, err)
				}
			}
			var turn persistence.AgentTurn
			if err := f.db.First(&turn, "id = ?", config.TurnID).Error; err != nil ||
				turn.ProviderContinuationCount != 0 || turn.ProviderAuxiliaryCount != uint32(want) {
				t.Fatal("native Hook changed original budget ownership", turn, err)
			}
			// A mutated durable callback cannot become a valid context source.
			body := &model.AgentHookPayload{}
			_ = proto.Unmarshal(runs[0].Payload, body)
			body.NativeExtensionJson = []byte(`{"event":"Stop"}`)
			encoded, _ := proto.Marshal(body)
			f.db.Model(&persistence.AgentHookRun{}).Where("id = ?", runs[0].ID).Update("payload", encoded)
			if _, err := turns.agentHookContextSegments(ctx, config); err == nil {
				t.Fatal("native context accepted a changed original callback")
			}
		})
	}
}

func TestAgentHookNativeCallbackWithoutRulesStillChecksOriginalSource(t *testing.T) {
	defer setupTestCatalog()()
	f, turns, config, request, _, _ := nativePluginArtifactFixture(t)
	if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	binding := bindingTuple(loadExternalRuntimeBinding(t, f.db, config.ConversationID))
	if err := turns.externalRuntime.persistCreatedSession(context.Background(), request, binding, "original-native-session"); err != nil {
		t.Fatal(err)
	}
	source := &runtimev1.NativeHookRequest{ExecutionRequestId: "original-invocation", Id: []byte(`1`),
		Event: "Stop", ThreadId: "foreign", TurnId: config.TurnID, NativeMethod: "vendor/beforeStop", NativeParams: []byte(`{}`)}
	if _, err := turns.dispatchExternalRuntimeHook(context.Background(), config, source); err == nil ||
		!strings.Contains(err.Error(), "session") {
		t.Fatal("foreign native Hook with no configured rules was admitted", err)
	}
	source.ThreadId = "original-native-session"
	out, err := turns.dispatchExternalRuntimeHook(context.Background(), config, source)
	if err != nil || out.Decision != "allow" || string(out.Id) != "1" {
		t.Fatal("original callback without rules did not return allow", out, err)
	}
	// Decode the callback source as JSON to confirm it contains no host fields.
	var sourceFields map[string]any
	body, _ := protojson.Marshal(source)
	if json.Unmarshal(body, &sourceFields) != nil || sourceFields["actorPtid"] != nil {
		t.Fatal("native callback acquired host authority fields")
	}
}
