package service

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
)

func nativeItemModelHookFixture(t *testing.T) (toolDispatchFixture, *TurnService, *TurnConfig) {
	t.Helper()
	return nativeItemModelHookFixtureForCLI(t, "codex")
}

func nativeItemModelHookFixtureForCLI(t *testing.T, name string) (toolDispatchFixture, *TurnService, *TurnConfig) {
	t.Helper()
	restore := setupTestCatalog()
	httpCatalog := *catalog.Find("test-provider")
	f, turns, config := nativeApprovalFixtureForCLI(t, name)
	t.Cleanup(restore)
	if err := catalog.Register(httpCatalog); err != nil {
		t.Fatal(err)
	}
	seedTestProvider(t, f.db, config.ActorID, "test-provider", true, `{"api_key":"test-key"}`)
	admission, err := turns.admissionResolver.Resolve(context.Background(), config.ActorID, "test-provider", "test-model")
	if err != nil {
		t.Fatal(err)
	}
	if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal(err)
	}
	var rules []*model.AgentHookRule
	for _, event := range []string{"PostToolUse", "PostToolUseFailure"} {
		rule := lifecycleModelHook(config, event)
		rule.Definition.Actions[0].ModelSelection = admission.ExecutionSelection
		rules = append(rules, rule)
	}
	pinLifecycleHookRules(t, turns, config, f.db, rules...)
	turns.providerService = NewProviderService(nil)
	turns.providerService.SetAdmissionResolver(turns.admissionResolver)
	return f, turns, config
}

func nativeItemHookActivity(t *testing.T, event *cli.NativeItemEvent) *externalruntime.Activity {
	t.Helper()
	item, err := cli.DecodeNativeItem(event)
	if err != nil {
		t.Fatal(err)
	}
	return &externalruntime.Activity{ID: item.ItemID, Kind: item.Kind, Status: item.Status,
		Title: "Original command", NativeItem: event}
}

func TestAgentHookNativeItemObservesOriginalAutomaticOutcomeOnce(t *testing.T) {
	for _, status := range []string{"completed", "failed", "declined"} {
		t.Run(status, func(t *testing.T) {
			f, turns, config := nativeItemModelHookFixture(t)
			judgements := 0
			lifecycleModelEndpoint(t, f.db, &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"},
				func() string {
					judgements++
					var originals int64
					f.db.Model(&persistence.TurnEvent{}).Where("event_type = ?", "external_activity").Count(&originals)
					if originals != 1 {
						t.Error("post-tool judgement preceded its original durable outcome", originals)
					}
					return `{"decision":"allow","additionalContext":"observed actual native item"}`
				})
			exit := 0
			if status == "failed" {
				exit = 7
			}
			original := nativeResultTestEvent(status, exit)
			activity := nativeItemHookActivity(t, original)
			if err := turns.admitAgentHookSupport(context.Background(), config); err != nil {
				t.Fatal("actual builtin post-tool observation was not admitted", err)
			}
			for repeat := 0; repeat < 2; repeat++ {
				if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
					t.Fatal("original automatic tool outcome failed", err)
				}
			}
			want := 1
			if status == "declined" {
				want = 0
			}
			var runs []persistence.AgentHookRun
			if err := f.db.Find(&runs).Error; err != nil || len(runs) != want || judgements != want {
				t.Fatal("native automatic item Hook was omitted or duplicated", runs, judgements, err)
			}
			for _, run := range runs {
				payload := &model.AgentHookPayload{}
				var source nativeItemHookSource
				if proto.Unmarshal(run.Payload, payload) != nil ||
					json.Unmarshal(payload.NativeExtensionJson, &source) != nil ||
					source.EventSeq <= 0 || source.ItemSHA256 != hashBytes(original.Params) ||
					!bytes.Equal(payload.ResultJson, original.Params) ||
					!bytes.Contains(payload.ResultJson, []byte("9007199254740993")) ||
					payload.ToolCallId != "native-item" || !strings.HasPrefix(run.NativeInvocationID, "native-item-") {
					t.Fatal("native Hook changed its original item, output or source", payload)
				}
				if (run.Event == "PostToolUseFailure") != (status == "failed") {
					t.Fatal("native Hook changed the actual failed outcome", run.Event)
				}
			}
			segments, err := turns.agentHookContextSegments(context.Background(), config)
			if err != nil || len(segments) != want {
				t.Fatal("native observation context lost its original event", segments, err)
			}
			for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolResult{}, &persistence.ToolBatch{},
				&persistence.ToolContinuation{}, &persistence.ToolDispatchOutbox{}} {
				var count int64
				if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("automatic native observation fabricated a call or receipt", count, err)
				}
			}
			changed := nativeResultTestEvent(status, exit+1)
			if err := turns.persistNativeArtifacts(context.Background(), config, nativeItemHookActivity(t, changed)); err == nil {
				t.Fatal("changed original native completion replay was admitted")
			}
			var originals []persistence.TurnEvent
			if err := f.db.Where("event_type = ?", "external_activity").Find(&originals).Error; err != nil || len(originals) != 1 {
				t.Fatal("changed native replay left another durable outcome", len(originals), err)
			}
			if want != 0 {
				f.db.Model(&persistence.TurnEvent{}).Where("id = ?", originals[0].ID).Update("payload", "{}")
				if _, err := turns.agentHookContextSegments(context.Background(), config); err == nil {
					t.Fatal("changed durable original native event became valid context")
				}
			}
		})
	}
}

func TestAgentHookNativeItemLargeOutputKeepsOriginalAndRecordsNonExecution(t *testing.T) {
	f, turns, config := nativeItemModelHookFixture(t)
	judgements := 0
	lifecycleModelEndpoint(t, f.db, &TurnConfig{ActorID: config.ActorID, Provider: "test-provider", Model: "test-model"},
		func() string { judgements++; return `{"decision":"allow"}` })
	original := nativeResultTestEvent("completed", 0)
	original.Params = []byte(strings.Replace(string(original.Params), `"aggregatedOutput":`,
		`"largeOriginal":`+`"`+strings.Repeat("x", 600<<10)+`","aggregatedOutput":`, 1))
	if err := turns.persistNativeArtifacts(context.Background(), config, nativeItemHookActivity(t, original)); err != nil {
		t.Fatal("oversized observation stopped its original native task", err)
	}
	var run persistence.AgentHookRun
	if err := f.db.First(&run).Error; err != nil || run.Status != "not_executed" || judgements != 0 {
		t.Fatal("oversized native event executed or lost its action journal", run.Status, judgements, err)
	}
	payload := &model.AgentHookPayload{}
	if proto.Unmarshal(run.Payload, payload) != nil || payload.ErrorCode != "hook_event_payload_exceeds_limit" ||
		len(payload.ArgumentsJson)+len(payload.ResultJson) != 0 {
		t.Fatal("oversized native output was silently truncated", payload)
	}
	var event persistence.TurnEvent
	if err := f.db.Where("event_type = ?", "external_activity").First(&event).Error; err != nil {
		t.Fatal(err)
	}
	retained, _, err := nativeItemFromTurnEvent(&event, config)
	if err != nil || !bytes.Equal(retained.Params, original.Params) {
		t.Fatal("original oversized output was not retained", err)
	}
}
