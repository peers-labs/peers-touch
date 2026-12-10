package service

import (
	"context"
	"encoding/json"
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
	"google.golang.org/protobuf/reflect/protoreflect"
)

func mcpToolFixture(t *testing.T) (*McpServerService, *ToolRegistryService) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	if err := authority.db.AutoMigrate(&persistence.McpServer{}, &persistence.McpServerRevision{}, &persistence.McpServerCommand{}); err != nil {
		t.Fatal(err)
	}
	svc := NewMcpServerService(authority.db, authority, registry)
	registry.RegisterMcpManagementTools(svc)
	return svc, registry
}

func mcpToolConfig(name, id, url string, version uint64, enabled bool) string {
	selector := ""
	if id != "" {
		selector = fmt.Sprintf(`"server_id":%q,"expected_revision":%d,`, id, version)
	}
	return fmt.Sprintf(`{%s"name":%q,"title":"Personal MCP","transport":"MCP_TRANSPORT_HTTP",`+
		`"execution_owner":"TOOL_EXECUTION_OWNER_STATION","url":%q,"enabled":%t}`, selector, name, url, enabled)
}

func mcpProbeFixture(t *testing.T, requests *atomic.Int32, beforeResponse func()) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var call struct {
			ID     int    `json:"id"`
			Method string `json:"method"`
		}
		if err := json.NewDecoder(r.Body).Decode(&call); err != nil {
			t.Error(err)
			return
		}
		if call.Method == "tools/list" {
			requests.Add(1)
			if beforeResponse != nil {
				beforeResponse()
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"jsonrpc": "2.0", "id": call.ID,
			"result": map[string]interface{}{"tools": []interface{}{
				map[string]interface{}{"name": "echo", "description": "Echo", "inputSchema": map[string]interface{}{"type": "object"}},
			}},
		})
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func seedMcpToolServer(t *testing.T, svc *McpServerService, name, url string) *model.McpServer {
	t.Helper()
	result, err := svc.Upsert(context.Background(), "ptid:person:owner", &model.UpsertMcpServerRequest{
		Server: &model.McpServer{Name: name, Transport: model.McpTransport_MCP_TRANSPORT_HTTP,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION, Url: url},
		IdempotencyKey: "seed-" + name,
	})
	if err != nil {
		t.Fatal(err)
	}
	return result.GetServer()
}

func TestMcpManagementToolOriginalRevisionReceiptReadbackAndReplay(t *testing.T) {
	svc, registry := mcpToolFixture(t)
	var requests atomic.Int32
	url := mcpProbeFixture(t, &requests, nil)
	raw := mcpToolConfig("original", "", url, 0, true)
	meta := approvedCapabilityTool(t, svc.db, "mcp_create", "create", raw)
	createdResult := registry.Dispatch(context.Background(), meta, "mcp_create", raw)
	created := &model.UpsertMcpServerResponse{}
	if createdResult.IsError || protojson.Unmarshal([]byte(createdResult.Content), created) != nil ||
		created.GetServer().GetStatus() != model.McpServerStatus_MCP_SERVER_STATUS_READY ||
		len(created.GetManifests()) != 1 || requests.Load() != 1 {
		t.Fatalf("original MCP discovery failed: %+v requests=%d", createdResult, requests.Load())
	}
	id := created.GetServer().GetServerId()
	refreshRaw := fmt.Sprintf(`{"server_id":%q,"expected_revision":1}`, id)
	refreshMeta := approvedCapabilityTool(t, svc.db, "mcp_refresh", "refresh", refreshRaw)
	refreshResult := registry.Dispatch(context.Background(), refreshMeta, "mcp_refresh", refreshRaw)
	refreshed := &model.RefreshMcpServerResponse{}
	if refreshResult.IsError || protojson.Unmarshal([]byte(refreshResult.Content), refreshed) != nil ||
		refreshed.GetServer().GetRevision() != 2 || requests.Load() != 2 {
		t.Fatalf("original MCP refresh failed: %+v requests=%d", refreshResult, requests.Load())
	}
	updateRaw := mcpToolConfig("renamed", id, url, 2, false)
	updateMeta := approvedCapabilityTool(t, svc.db, "mcp_update", "update", updateRaw)
	updateResult := registry.Dispatch(context.Background(), updateMeta, "mcp_update", updateRaw)
	updated := &model.UpsertMcpServerResponse{}
	if updateResult.IsError || protojson.Unmarshal([]byte(updateResult.Content), updated) != nil ||
		updated.GetServer().GetRevision() != 3 || updated.GetServer().GetEnabled() {
		t.Fatalf("original MCP update failed: %+v", updateResult)
	}
	stale := approvedCapabilityTool(t, svc.db, "mcp_update", "stale", updateRaw)
	if result := registry.Dispatch(context.Background(), stale, "mcp_update", updateRaw); !result.IsError {
		t.Fatal("stale approved version changed the original server")
	}
	current := registry.Dispatch(context.Background(), meta, "mcp_get", fmt.Sprintf(`{"server_id":%q}`, id))
	readback := &model.GetMcpServerResponse{}
	if current.IsError || protojson.Unmarshal([]byte(current.Content), readback) != nil ||
		!proto.Equal(readback.GetServer(), updated.GetServer()) {
		t.Fatalf("current MCP readback diverged from the original owner: got=%s want=%s", current.Content, updateResult.Content)
	}
	deleteRaw := fmt.Sprintf(`{"server_id":%q,"expected_revision":3}`, id)
	deleteMeta := approvedCapabilityTool(t, svc.db, "mcp_delete", "delete", deleteRaw)
	deletedResult := registry.Dispatch(context.Background(), deleteMeta, "mcp_delete", deleteRaw)
	deleted := &model.DeleteMcpServerResponse{}
	if deletedResult.IsError || protojson.Unmarshal([]byte(deletedResult.Content), deleted) != nil ||
		deleted.GetServer().GetEnabled() {
		t.Fatalf("original MCP deletion failed: %+v", deletedResult)
	}
	for _, replay := range []struct {
		name string
		meta *domain.ToolCallMeta
		raw  string
		want proto.Message
	}{
		{"mcp_create", meta, raw, created},
		{"mcp_refresh", refreshMeta, refreshRaw, refreshed},
		{"mcp_update", updateMeta, updateRaw, updated},
		{"mcp_delete", deleteMeta, deleteRaw, deleted},
	} {
		t.Run(replay.name, func(t *testing.T) {
			result := registry.Dispatch(context.Background(), replay.meta, replay.name, replay.raw)
			got := replay.want.ProtoReflect().New().Interface()
			expected := proto.Clone(replay.want)
			field := expected.ProtoReflect().Descriptor().Fields().ByName("replayed")
			expected.ProtoReflect().Set(field, protoreflect.ValueOfBool(true))
			if result.IsError || protojson.Unmarshal([]byte(result.Content), got) != nil || !proto.Equal(expected, got) {
				t.Fatalf("immutable original result changed after deletion: %+v", result)
			}
			if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", replay.meta.ToolCallID).
				Update("approved", false).Error; err != nil {
				t.Fatal(err)
			}
			if result := registry.Dispatch(context.Background(), replay.meta, replay.name, replay.raw); !result.IsError {
				t.Fatal("revoked approval recovered a successful mutation receipt")
			}
		})
	}
	if requests.Load() != 2 {
		t.Fatal("receipt replay repeated a live MCP probe")
	}
	if result := registry.Dispatch(context.Background(), meta, "mcp_get", fmt.Sprintf(`{"server_id":%q}`, id)); !result.IsError {
		t.Fatal("deleted MCP appeared as a live configuration")
	}
}

func TestMcpManagementToolRejectsApprovalBeforeProbeAndMutation(t *testing.T) {
	for _, name := range []string{"mcp_create", "mcp_update", "mcp_refresh", "mcp_delete"} {
		for _, denial := range []string{"actor", "topic", "turn", "arguments", "expired", "unapproved", "policy", "status", "owner", "missing"} {
			t.Run(name+"/"+denial, func(t *testing.T) {
				svc, registry := mcpToolFixture(t)
				var requests atomic.Int32
				url := mcpProbeFixture(t, &requests, nil)
				seed := seedMcpToolServer(t, svc, "seed", url)
				raw := mcpToolConfig("other", "", url, 0, true)
				if name == "mcp_update" {
					raw = mcpToolConfig("other", seed.GetServerId(), url, 1, true)
				} else if name != "mcp_create" {
					raw = fmt.Sprintf(`{"server_id":%q,"expected_revision":1}`, seed.GetServerId())
				}
				meta := approvedCapabilityTool(t, svc.db, name, "denied", raw)
				updates := map[string]interface{}{}
				switch denial {
				case "actor":
					meta.ActorID = "ptid:person:foreign"
				case "topic":
					meta.ConversationID = "foreign"
				case "turn":
					meta.TurnID = "foreign"
				case "arguments":
					raw += " "
				case "expired":
					updates["execution_deadline"] = time.Now().Add(-time.Second)
				case "unapproved":
					updates["approved"] = false
				case "policy":
					updates["approval_policy"] = "auto"
				case "status":
					updates["status"] = persistence.ToolCallStatusSucceeded
				case "owner":
					updates["execution_owner"] = persistence.ToolOwnerClientCapability
				case "missing":
					if err := svc.db.Delete(&persistence.ToolCall{}, "tool_call_id = ?", meta.ToolCallID).Error; err != nil {
						t.Fatal(err)
					}
				}
				if len(updates) > 0 {
					if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).Updates(updates).Error; err != nil {
						t.Fatal(err)
					}
				}
				if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
					t.Fatalf("inexact approval accepted: %+v", result)
				}
				head, err := svc.Get(context.Background(), "ptid:person:owner", &model.GetMcpServerRequest{ServerId: seed.GetServerId()})
				var count int64
				if err != nil || head.GetRevision() != 1 || requests.Load() != 0 ||
					svc.db.Model(&persistence.McpServerCommand{}).Count(&count).Error != nil || count != 1 {
					t.Fatal("refused call probed or changed original MCP state")
				}
			})
		}
	}
}

func TestMcpManagementToolRechecksApprovalAfterLiveProbe(t *testing.T) {
	svc, registry := mcpToolFixture(t)
	var requests atomic.Int32
	url := mcpProbeFixture(t, &requests, func() {
		if err := svc.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", "create").Update("approved", false).Error; err != nil {
			t.Error(err)
		}
	})
	raw := mcpToolConfig("revoked-during-probe", "", url, 0, true)
	meta := approvedCapabilityTool(t, svc.db, "mcp_create", "create", raw)
	if result := registry.Dispatch(context.Background(), meta, "mcp_create", raw); !result.IsError || requests.Load() != 1 {
		t.Fatalf("approval revoked during probe escaped the transaction fence: %+v", result)
	}
	for _, table := range []interface{}{&persistence.McpServer{}, &persistence.McpServerRevision{}, &persistence.McpServerCommand{}} {
		var count int64
		if err := svc.db.Model(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("revoked probe wrote durable MCP state: %T count=%d err=%v", table, count, err)
		}
	}
}

func TestMcpManagementToolInventoryIsolationAndBounds(t *testing.T) {
	svc, registry := mcpToolFixture(t)
	a := seedMcpToolServer(t, svc, "a", "https://example.com/mcp")
	seedMcpToolServer(t, svc, "b", "https://example.com/mcp")
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "read"}
	first := registry.Dispatch(context.Background(), meta, "mcp_list", `{"page_size":1,"include_disabled":true}`)
	var page struct {
		Servers  []json.RawMessage `json:"servers"`
		NextPage int               `json:"nextPage"`
	}
	if first.IsError || json.Unmarshal([]byte(first.Content), &page) != nil || len(page.Servers) != 1 || page.NextPage != 2 {
		t.Fatalf("original bounded page failed: %+v", first)
	}
	second := registry.Dispatch(context.Background(), meta, "mcp_list", `{"page":2,"page_size":1,"include_disabled":true}`)
	page.NextPage = 0
	if second.IsError || json.Unmarshal([]byte(second.Content), &page) != nil || len(page.Servers) != 1 ||
		page.NextPage != 0 || first.Content == second.Content {
		t.Fatal("original MCP page did not advance")
	}
	meta.ActorID = "ptid:person:foreign"
	if result := registry.Dispatch(context.Background(), meta, "mcp_get", fmt.Sprintf(`{"server_id":%q}`, a.GetServerId())); !result.IsError {
		t.Fatal("foreign original MCP configuration was readable")
	}
	foreign := registry.Dispatch(context.Background(), meta, "mcp_list", `{"include_disabled":true}`)
	if foreign.IsError || strings.Contains(foreign.Content, a.GetServerId()) {
		t.Fatal("foreign account original MCP entered inventory")
	}
	for _, raw := range []string{`null`, `{"page_size":101}`, `{"owner_ptid":"other"}`} {
		if result := registry.Dispatch(context.Background(), meta, "mcp_list", raw); !result.IsError {
			t.Fatalf("invalid MCP inventory input accepted: %s", raw)
		}
	}
}

func TestMcpManagementToolsKeepManualDefaultsAndUnavailableOwner(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "read"}
	for _, name := range []string{"mcp_list", "mcp_get", "mcp_create", "mcp_update", "mcp_refresh", "mcp_delete"} {
		if result := registry.Dispatch(context.Background(), meta, name, `{}`); !result.IsError || !strings.Contains(result.Content, "unavailable") {
			t.Fatalf("missing original MCP owner fabricated usability: %s %+v", name, result)
		}
		defs := registry.Definitions([]string{name})
		if len(defs) != 1 {
			t.Fatal("MCP tool missing from original registry")
		}
		if name != "mcp_list" && name != "mcp_get" &&
			capabilityToolManifestSeed(defs[0]).manifest.GetDefaultApprovalPolicy() != model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL {
			t.Fatalf("MCP mutation is not manual: %s", name)
		}
	}
}

func TestMcpManagementToolReceiptFailureRollsBackOriginalMutation(t *testing.T) {
	for _, name := range []string{"mcp_create", "mcp_update", "mcp_refresh", "mcp_delete"} {
		t.Run(name, func(t *testing.T) {
			svc, registry := mcpToolFixture(t)
			seed := seedMcpToolServer(t, svc, "seed", "https://example.com/mcp")
			// Fail the receipt write after the original head/revision writes.
			if err := svc.db.Exec(`CREATE TRIGGER refuse_mcp_receipt BEFORE INSERT ON agent_mcp_server_commands
				BEGIN SELECT RAISE(ABORT, 'receipt write failed'); END`).Error; err != nil {
				t.Fatal(err)
			}
			raw := mcpToolConfig("new", "", "https://example.com/mcp", 0, false)
			if name == "mcp_update" {
				raw = mcpToolConfig("changed", seed.GetServerId(), "https://example.com/mcp", 1, false)
			} else if name != "mcp_create" {
				raw = fmt.Sprintf(`{"server_id":%q,"expected_revision":1}`, seed.GetServerId())
			}
			meta := approvedCapabilityTool(t, svc.db, name, "failure", raw)
			if result := registry.Dispatch(context.Background(), meta, name, raw); !result.IsError {
				t.Fatal("failed original receipt escaped as success")
			}
			head, err := svc.Get(context.Background(), meta.ActorID, &model.GetMcpServerRequest{ServerId: seed.GetServerId()})
			if err != nil || !proto.Equal(seed, head) {
				t.Fatal("receipt failure changed or deleted the original head")
			}
			for _, table := range []interface{}{&persistence.McpServer{}, &persistence.McpServerRevision{}, &persistence.McpServerCommand{}} {
				var count int64
				if err := svc.db.Model(table).Count(&count).Error; err != nil || count != 1 {
					t.Fatalf("failed receipt escaped transaction rollback: %T count=%d err=%v", table, count, err)
				}
			}
		})
	}
}

func TestMcpManagementToolPreservesExecutorSecretsAndClientDiscovery(t *testing.T) {
	for _, client := range []bool{false, true} {
		t.Run(fmt.Sprint(client), func(t *testing.T) {
			svc, registry := mcpToolFixture(t)
			config := &model.McpServer{
				Name: "secured", Transport: model.McpTransport_MCP_TRANSPORT_HTTP,
				ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION, Url: "https://example.com/mcp",
			}
			secrets := &model.McpServerSecrets{Headers: map[string]string{"Authorization": "secret-canary"}}
			if client {
				config.ExecutionOwner = model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY
				config.Enabled = true
				config.EnvKeys, config.HeaderKeys = []string{"CLIENT_TOKEN"}, []string{"Authorization"}
				config.Tools = []*model.McpToolDescriptor{{ToolName: "echo", InputSchemaJson: `{"type":"object"}`}}
				secrets = nil
			}
			created, err := svc.Upsert(context.Background(), "ptid:person:owner", &model.UpsertMcpServerRequest{
				Server: config, IdempotencyKey: "secured", StationSecrets: secrets,
			})
			if err != nil {
				t.Fatal(err)
			}
			raw := mcpToolConfig("secured-new", created.GetServer().GetServerId(), config.GetUrl(), 1, client)
			if client {
				raw = strings.Replace(raw, "TOOL_EXECUTION_OWNER_STATION", "TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY", 1)
			}
			meta := approvedCapabilityTool(t, svc.db, "mcp_update", "update", raw)
			result := registry.Dispatch(context.Background(), meta, "mcp_update", raw)
			updated := &model.UpsertMcpServerResponse{}
			if result.IsError || protojson.Unmarshal([]byte(result.Content), updated) != nil ||
				strings.Contains(result.Content, "secret-canary") || len(updated.GetServer().GetHeaderKeys()) != 1 {
				t.Fatalf("executor declaration or secret boundary changed: %+v", result)
			}
			var record persistence.McpServer
			if err := svc.db.Where("server_id = ?", created.GetServer().GetServerId()).First(&record).Error; err != nil {
				t.Fatal(err)
			}
			if client {
				if len(updated.GetServer().GetTools()) != 1 || updated.GetServer().GetStatus() != model.McpServerStatus_MCP_SERVER_STATUS_READY ||
					updated.GetServer().GetTools()[0].GetProviderToolName() == created.GetServer().GetTools()[0].GetProviderToolName() ||
					strings.Contains(string(record.SecretConfigJSON), "secret-canary") {
					t.Fatal("original client discovery lost its new revision or gained Station secrets")
				}
			} else if !strings.Contains(string(record.SecretConfigJSON), "secret-canary") {
				t.Fatal("public configuration update erased secured executor material")
			}
			injected := strings.TrimSuffix(raw, "}") + `,"station_secrets":{"headers":{"Authorization":"injected"}}}`
			injectedMeta := approvedCapabilityTool(t, svc.db, "mcp_update", "injected", injected)
			if result := registry.Dispatch(context.Background(), injectedMeta, "mcp_update", injected); !result.IsError {
				t.Fatal("model arguments wrote secret material through public management")
			}
		})
	}
}

func TestMcpManagementToolRefusesOversizedResultBeforeCommit(t *testing.T) {
	svc, registry := mcpToolFixture(t)
	created, err := svc.Upsert(context.Background(), "ptid:person:owner", &model.UpsertMcpServerRequest{
		Server: &model.McpServer{
			Name: "large-client", Transport: model.McpTransport_MCP_TRANSPORT_HTTP,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY,
			Url:            "https://example.com/mcp", Enabled: true,
			Tools: []*model.McpToolDescriptor{{ToolName: "large", Description: strings.Repeat("x", maxManagementToolResultBytes),
				InputSchemaJson: `{"type":"object"}`}},
		},
		IdempotencyKey: "large",
	})
	if err != nil {
		t.Fatal(err)
	}
	raw := mcpToolConfig("large-client", created.GetServer().GetServerId(), "https://example.com/mcp", 1, true)
	raw = strings.Replace(raw, "TOOL_EXECUTION_OWNER_STATION", "TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY", 1)
	meta := approvedCapabilityTool(t, svc.db, "mcp_update", "large-update", raw)
	if result := registry.Dispatch(context.Background(), meta, "mcp_update", raw); !result.IsError {
		t.Fatal("oversized discovery result was returned as success")
	}
	head, err := svc.Get(context.Background(), meta.ActorID, &model.GetMcpServerRequest{ServerId: created.GetServer().GetServerId()})
	if err != nil || head.GetRevision() != 1 {
		t.Fatal("unreportable mutation committed despite its bounded result failure")
	}
}

func TestMcpOriginalIdentitySelectorCannotReplaceAnotherNamedServer(t *testing.T) {
	svc, _ := mcpToolFixture(t)
	a := seedMcpToolServer(t, svc, "a", "https://example.com/mcp")
	b := seedMcpToolServer(t, svc, "b", "https://example.com/mcp")
	_, err := svc.Upsert(context.Background(), "ptid:person:owner", &model.UpsertMcpServerRequest{
		Server: &model.McpServer{ServerId: a.GetServerId(), Name: "b", Transport: a.GetTransport(),
			ExecutionOwner: a.GetExecutionOwner(), Url: a.GetUrl()},
		ExpectedRevision: 1, IdempotencyKey: "conflicting-name",
	})
	if err == nil {
		t.Fatal("original server identity selected a different server by name")
	}
	for _, original := range []*model.McpServer{a, b} {
		current, err := svc.Get(context.Background(), original.GetPtid(), &model.GetMcpServerRequest{ServerId: original.GetServerId()})
		if err != nil || !proto.Equal(current, original) {
			t.Fatal("conflicting name changed an original server")
		}
	}
}

func TestMcpOriginalUpdateCannotReviveDeletionDuringProbe(t *testing.T) {
	svc, _ := mcpToolFixture(t)
	var requests atomic.Int32
	var id string
	url := mcpProbeFixture(t, &requests, func() {
		if _, err := svc.Delete(context.Background(), "ptid:person:owner", &model.DeleteMcpServerRequest{
			ServerId: id, ExpectedRevision: 1, IdempotencyKey: "deleted-during-probe",
		}); err != nil {
			t.Error(err)
		}
	})
	seed := seedMcpToolServer(t, svc, "seed", url)
	id = seed.GetServerId()
	_, err := svc.Upsert(context.Background(), "ptid:person:owner", &model.UpsertMcpServerRequest{
		Server: &model.McpServer{ServerId: id, Name: seed.GetName(), Transport: seed.GetTransport(),
			ExecutionOwner: seed.GetExecutionOwner(), Url: url, Enabled: true},
		ExpectedRevision: 1, IdempotencyKey: "update-after-probe",
	})
	if err == nil || requests.Load() != 1 {
		t.Fatal("update revived the deletion that committed while it was probing")
	}
	if _, err := svc.Get(context.Background(), "ptid:person:owner", &model.GetMcpServerRequest{ServerId: id}); err == nil {
		t.Fatal("deleted MCP became visible again")
	}
	var count int64
	if err := svc.db.Model(&persistence.McpServerRevision{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("failed update committed a new source revision")
	}
}
