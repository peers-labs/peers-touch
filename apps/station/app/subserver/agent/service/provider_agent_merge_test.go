package service

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestPluginConfigurationCannotQualifyAsCredentialOnlyRenewal(t *testing.T) {
	db := openRuntimeAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	caps := runtimeAuthorityAdmission("plugin-provider", "model", 1).Capabilities
	provider := &persistence.AgentProvider{
		ID: "plugin-record", Scope: ProviderScopeStation, Name: "plugin-provider",
		RuntimeKind: "http", Protocol: "plugin:review", Version: 7,
		BaseURL: "https://approved.example/v1",
		Config:  json.RawMessage(`{"routing_application":"before"}`),
	}
	before, err := directProviderConnectionFingerprint(provider, nil, nil, caps)
	if err != nil {
		t.Fatal(err)
	}
	provider.Version++
	provider.Config = json.RawMessage(`{"routing_application":"after"}`)
	after, err := directProviderConnectionFingerprint(provider, nil, nil, caps)
	if err != nil {
		t.Fatal(err)
	}
	original := &model.RuntimeSnapshot{
		RuntimeKind: model.RuntimeKind_RUNTIME_KIND_DIRECT_MODEL,
		ProviderId:  provider.Name, ModelId: "model",
		ProviderConfigVersion: "7", Capabilities: caps,
	}
	candidate := proto.Clone(original).(*model.RuntimeSnapshot)
	candidate.ProviderConfigVersion = "8"
	config := runtimeAuthorityConfig("turn-1", "attempt-2")
	config.ExistingTurnID = "turn-1"
	source := &persistence.TurnAttempt{
		ID: "attempt-1", TurnID: "turn-1", Status: "failed",
		ProviderConnectionFingerprint: before,
	}
	allowed, err := safeOriginalCredentialRenewalTx(db, config, source, original, candidate, after)
	if err != nil || allowed || before != "" || after != "" {
		t.Fatalf("plugin behavior was classified as credential-only renewal: %t %v", allowed, err)
	}
}

func TestGeminiConsumesOriginalToolMediaThroughSharedDispatch(t *testing.T) {
	body := toolModelMediaBody(t, "image/png")
	_, turns, config, batch, messages, _ := toolModelFixture(t, "image/png", body)
	config.RuntimeCapabilities.Resolution = []*model.RuntimeCapability{{CapabilityId: "protocol", ReasonCode: "gemini"}}
	observations, err := turns.admitToolMediaObservations(context.Background(), config, batch, messages)
	if err != nil || len(observations) != 1 || !bytes.Equal(observations[0].Media.Body, body) {
		t.Fatalf("Gemini receipt media admission: %v", err)
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		encoded, _ := json.Marshal(payload)
		if r.URL.Path != "/v1beta/openai/chat/completions" ||
			!strings.Contains(string(encoded), "data:image/png;base64,") {
			t.Error("Gemini lost the receipt-bound image or endpoint")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"choices":[{"message":{"content":"read original"},"finish_reason":"stop"}]}`))
	}))
	defer upstream.Close()
	openAdmissionTestDB(t, t.Name()+"-provider")
	providers := NewProviderConfigService()
	provider, err := providers.Create(context.Background(), ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "google", BaseURL: upstream.URL,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(context.Background(), CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: provider.Name, APIKey: "fixture-key",
	}); err != nil {
		t.Fatal(err)
	}
	modelID := catalog.Find("google").Models[0].ID
	if _, err := providers.SetAccess(context.Background(), provider.Name, 0,
		[]persistence.ProviderAccessGrant{{ActorPTID: config.ActorID, ModelID: modelID}}); err != nil {
		t.Fatal(err)
	}
	service := NewProviderService(nil)
	service.SetAdmissionResolver(NewRuntimeAdmissionResolver(providers, NewModelConfigService()))
	result, err := service.Call(context.Background(), &ProviderCallRequest{
		UserID: config.ActorID, ProviderID: provider.ID, Model: modelID, Messages: messages,
		ThinkingMode: domain.ThinkingModeAuto, ToolObservations: observations,
	})
	if err != nil || result.Content != "read original" {
		t.Fatalf("shared Gemini dispatch: %+v %v", result, err)
	}
	for _, protocol := range []string{"anthropic", "ollama", "cli", "plugin:review"} {
		if providerSupportsReceiptMedia(protocol) {
			t.Fatalf("undeclared receipt transport admitted: %s", protocol)
		}
	}
}

func TestLogicalArtifactPatchAfterRequiresExactSuccessfulReceipt(t *testing.T) {
	for _, scenario := range []string{"success", "before", "foreign-fence", "failed", "missing-source"} {
		t.Run(scenario, func(t *testing.T) {
			f := newArtifactSourceFixture(t)
			if err := f.db.AutoMigrate(&persistence.ToolResult{}, &persistence.ToolDispatchOutbox{}); err != nil {
				t.Fatal(err)
			}
			var call persistence.ToolCall
			f.db.First(&call, "tool_call_id = ?", f.row.ToolCallID)
			call.ToolName, call.CapabilityID = "local_file_patch", "filesystem.patch"
			call.AttemptID, call.CapabilitySessionID, call.FencingToken = "attempt-patch", "session-patch", 4
			call.ResultID = "result-patch"
			if scenario == "failed" {
				call.Status = persistence.ToolCallStatusFailed
			}
			f.db.Save(&call)
			f.db.Model(&persistence.ToolBatch{}).Where("id = ?", call.ToolBatchID).Update("attempt_id", call.AttemptID)
			source := &model.ToolArtifactSource{
				ConversationId: call.ConversationID, TurnId: call.TurnID, AttemptId: call.AttemptID,
				ToolCallId: call.ToolCallID, DeviceId: call.TargetDeviceID,
				CapabilitySessionId: call.CapabilitySessionID, FencingToken: call.FencingToken,
				RequestId: "request-patch", Role: model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER,
			}
			if scenario == "before" {
				source.Role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_BEFORE
			}
			if scenario == "foreign-fence" {
				source.FencingToken++
			}
			encoded, err := protojson.Marshal(source)
			if err != nil {
				t.Fatal(err)
			}
			f.row.ToolSourceJSON, f.row.ClientLocalRef, f.row.MIMEType = string(encoded), f.row.ID, "text/plain"
			if scenario == "missing-source" {
				f.row.ToolSourceJSON = ""
			}
			f.db.Save(&f.row)
			for _, row := range []any{
				&persistence.ToolResult{ID: call.ResultID, ToolCallID: call.ToolCallID, ToolBatchID: call.ToolBatchID,
					TurnID: call.TurnID, AttemptID: call.AttemptID, Status: persistence.ToolReceiptStatusApplied},
				&persistence.ToolDispatchOutbox{RequestID: "request-patch", ActorID: call.ActorID,
					ToolCallID: call.ToolCallID, TargetDeviceID: call.TargetDeviceID,
					CapabilitySessionID: call.CapabilitySessionID, FencingToken: call.FencingToken,
					DispatchSequence: 1, Envelope: []byte("{}")},
			} {
				if err := f.db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			_, version, err := f.svc.ClaimVersion(context.Background(), f.row.ActorPTID, f.request)
			if scenario == "success" {
				if err != nil || version.SHA256 != f.row.SHA256 {
					t.Fatalf("successful patch After version: %+v %v", version, err)
				}
			} else if err == nil {
				t.Fatalf("invalid patch source accepted: %s", scenario)
			}
		})
	}
}
