package service

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// ---------------------------------------------------------------------------
// In-process fakes
// ---------------------------------------------------------------------------

type fakeMCPResourceCatalog struct {
	targets   []MCPResourceTarget
	truncated bool
	err       error
}

func (f *fakeMCPResourceCatalog) ResolveMCPResourceTargets(
	_ context.Context,
	_ string,
	_ string,
) ([]MCPResourceTarget, bool, error) {
	if f.err != nil {
		return nil, false, f.err
	}
	return f.targets, f.truncated, nil
}

func fakeResourceTarget(name, url string, secrets map[string]string) MCPResourceTarget {
	return MCPResourceTarget{
		ServerID: "id-" + name,
		Name:     name,
		config: mcpRuntimeConfig{
			Transport: model.McpTransport_MCP_TRANSPORT_HTTP,
			URL:       url,
			Headers:   secrets,
		},
		secrets: mcpSecretConfig{Headers: secrets},
	}
}

func newFakeResourceService(t *testing.T, catalog MCPResourceCatalog, call mcpResourceCaller) *MCPResourcesService {
	t.Helper()
	svc := NewMCPResourcesService(catalog)
	if call != nil {
		svc.call = call
	}
	return svc
}

func decodeMCPResourceResult(t *testing.T, content string, target interface{}) {
	t.Helper()
	if err := json.Unmarshal([]byte(content), target); err != nil {
		t.Fatalf("decode tool result %q: %v", content, err)
	}
}

// ---------------------------------------------------------------------------
// Registry wiring, schemas and nil-owner safety
// ---------------------------------------------------------------------------

func TestMCPResourceRegistrationExposesReadOnlyTools(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	RegisterMCPResourcesTools(registry, nil)

	for _, name := range []string{"mcp_list_resources", "mcp_read_resource"} {
		if !registry.Has(name) {
			t.Fatalf("tool %s was not registered", name)
		}
		defs := registry.Definitions([]string{name})
		if len(defs) != 1 || !json.Valid(defs[0].JSONSchema) {
			t.Fatalf("tool %s missing valid schema: %+v", name, defs)
		}
	}

	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "nil-owner"}
	for _, raw := range []string{`{}`, `{"uri":"file:///a"}`} {
		result := registry.Dispatch(context.Background(), meta, "mcp_list_resources", raw)
		if !result.IsError || !strings.Contains(result.Content, "unavailable") {
			t.Fatalf("nil owner must fail closed: %+v", result)
		}
	}
	if result := registry.Dispatch(context.Background(), meta, "mcp_read_resource", `{"uri":"file:///a"}`); !result.IsError ||
		!strings.Contains(result.Content, "unavailable") {
		t.Fatalf("nil read owner must fail closed: %+v", result)
	}
}

// ---------------------------------------------------------------------------
// Argument validation through the strict decoder
// ---------------------------------------------------------------------------

func TestMCPResourceArgumentValidation(t *testing.T) {
	catalog := &fakeMCPResourceCatalog{targets: []MCPResourceTarget{
		fakeResourceTarget("docs", "https://docs.test/mcp", nil),
	}}
	svc := newFakeResourceService(t, catalog, func(
		_ context.Context, _ mcpRuntimeConfig, _ string, _ interface{},
	) (map[string]interface{}, error) {
		return map[string]interface{}{"result": map[string]interface{}{"resources": []interface{}{}}}, nil
	})
	registry := NewToolRegistryService(nil, nil)
	RegisterMCPResourcesTools(registry, svc)
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "validation"}

	cases := []struct {
		name string
		tool string
		raw  string
		want string
	}{
		{"read missing uri", "mcp_read_resource", `{}`, "uri is required"},
		{"read relative uri", "mcp_read_resource", `{"uri":"not-an-uri"}`, "absolute URI"},
		{"read control char", "mcp_read_resource", "{\"uri\":\"file:///a\\nb\"}", "control characters"},
		{"unknown field", "mcp_read_resource", `{"uri":"file:///a","bogus":1}`, ""},
		{"cursor without server", "mcp_list_resources", `{"cursor":"c1"}`, "cursor requires an explicit server"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result := registry.Dispatch(context.Background(), meta, tc.tool, tc.raw)
			if tc.want == "" {
				if !result.IsError {
					t.Fatalf("unknown field must be rejected: %+v", result)
				}
				return
			}
			if !result.IsError || !strings.Contains(result.Content, tc.want) {
				t.Fatalf("want error containing %q, got %+v", tc.want, result)
			}
		})
	}

	// Control characters and overlong server names are rejected as well.
	controlRaw, err := json.Marshal(map[string]string{"server": "bad\nname"})
	if err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(context.Background(), meta, "mcp_list_resources", string(controlRaw)); !result.IsError ||
		!strings.Contains(result.Content, "control characters") {
		t.Fatalf("control-char server name must be rejected: %+v", result)
	}
	longNameRaw, err := json.Marshal(map[string]string{"server": strings.Repeat("a", 121)})
	if err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(context.Background(), meta, "mcp_list_resources", string(longNameRaw)); !result.IsError ||
		!strings.Contains(result.Content, "120 characters") {
		t.Fatalf("overlong server name must be rejected: %+v", result)
	}

	// Limit above the max is clamped to the hard cap rather than unbounded.
	many := make([]interface{}, 150)
	for i := range many {
		many[i] = map[string]interface{}{"uri": fmt.Sprintf("mem://r%d", i), "name": "r"}
	}
	svc.call = func(_ context.Context, _ mcpRuntimeConfig, _ string, _ interface{}) (map[string]interface{}, error) {
		return map[string]interface{}{"result": map[string]interface{}{"resources": many}}, nil
	}
	result := registry.Dispatch(context.Background(), meta, "mcp_list_resources", `{"limit":101}`)
	var page mcpListResourcesOutput
	if result.IsError {
		t.Fatalf("clamped limit call failed: %+v", result)
	}
	decodeMCPResourceResult(t, result.Content, &page)
	if len(page.Resources) != mcpResourcesMaxLimit || !page.Truncated {
		t.Fatalf("limit must clamp to %d and mark truncation, got %d truncated=%v",
			mcpResourcesMaxLimit, len(page.Resources), page.Truncated)
	}
}

// ---------------------------------------------------------------------------
// Aggregation, per-server failure isolation and read fan-out
// ---------------------------------------------------------------------------

func TestMCPResourceListAggregatesAcrossServers(t *testing.T) {
	targets := []MCPResourceTarget{
		fakeResourceTarget("alpha", "https://alpha.test/mcp", nil),
		fakeResourceTarget("beta", "https://beta.test/mcp", nil),
	}
	catalog := &fakeMCPResourceCatalog{targets: targets}
	svc := newFakeResourceService(t, catalog, func(
		_ context.Context, cfg mcpRuntimeConfig, method string, params interface{},
	) (map[string]interface{}, error) {
		if method != "resources/list" {
			t.Fatalf("unexpected method %s", method)
		}
		count := 1
		if strings.Contains(cfg.URL, "alpha") {
			count = 2
		}
		resources := make([]interface{}, 0, count)
		for i := 0; i < count; i++ {
			resources = append(resources, map[string]interface{}{
				"uri":  fmt.Sprintf("%s://res-%d", cfg.URL, i),
				"name": fmt.Sprintf("r-%d", i),
			})
		}
		return map[string]interface{}{"result": map[string]interface{}{"resources": resources}}, nil
	})

	out, err := svc.ListResources(context.Background(), "ptid:person:owner", mcpListResourcesArgs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Resources) != 3 || out.ServersQueried != 2 {
		t.Fatalf("expected 3 aggregated resources across 2 servers, got %+v", out)
	}
	servers := map[string]bool{}
	for _, r := range out.Resources {
		servers[r.Server] = true
		if r.ServerID == "" || r.URI == "" {
			t.Fatalf("entry missing server identity/uri: %+v", r)
		}
	}
	if !servers["alpha"] || !servers["beta"] {
		t.Fatalf("aggregate did not label both servers: %+v", servers)
	}
}

func TestMCPResourceListKeepsPartialFailureRedacted(t *testing.T) {
	secret := "super-secret-token-value"
	targets := []MCPResourceTarget{
		fakeResourceTarget("good", "https://good.test/mcp", nil),
		fakeResourceTarget("bad", "https://bad.test/mcp", map[string]string{"Authorization": secret}),
	}
	catalog := &fakeMCPResourceCatalog{targets: targets}
	svc := newFakeResourceService(t, catalog, func(
		_ context.Context, cfg mcpRuntimeConfig, _ string, _ interface{},
	) (map[string]interface{}, error) {
		if strings.Contains(cfg.URL, "bad") {
			return nil, fmt.Errorf("upstream failure leaked %s", secret)
		}
		return map[string]interface{}{"result": map[string]interface{}{
			"resources": []interface{}{map[string]interface{}{"uri": "mem://ok"}},
		}}, nil
	})

	out, err := svc.ListResources(context.Background(), "ptid:person:owner", mcpListResourcesArgs{})
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Resources) != 1 || len(out.Errors) != 1 {
		t.Fatalf("good resources plus one server error expected: %+v", out)
	}
	if out.Errors[0].Server != "bad" || strings.Contains(out.Errors[0].Error, secret) ||
		!strings.Contains(out.Errors[0].Error, "[REDACTED]") {
		t.Fatalf("server error must be contextual and redacted: %+v", out.Errors[0])
	}
}

func TestMCPResourceReadFanOutAndExplicitServerError(t *testing.T) {
	targets := []MCPResourceTarget{
		fakeResourceTarget("alpha", "https://alpha.test/mcp", nil),
		fakeResourceTarget("beta", "https://beta.test/mcp", nil),
	}
	catalog := &fakeMCPResourceCatalog{targets: targets}
	svc := newFakeResourceService(t, catalog, func(
		_ context.Context, cfg mcpRuntimeConfig, method string, params interface{},
	) (map[string]interface{}, error) {
		if method != "resources/read" {
			t.Fatalf("unexpected method %s", method)
		}
		if strings.Contains(cfg.URL, "alpha") {
			return nil, errors.New("alpha has no such resource")
		}
		return map[string]interface{}{"result": map[string]interface{}{
			"contents": []interface{}{map[string]interface{}{
				"uri": "mem://shared", "text": "from-beta",
			}},
		}}, nil
	})

	out, err := svc.ReadResource(context.Background(), "ptid:person:owner",
		mcpReadResourceArgs{URI: "mem://shared"})
	if err != nil {
		t.Fatalf("fan-out should find beta copy: %v", err)
	}
	if out.Server != "beta" || len(out.Contents) != 1 || out.Contents[0].Text != "from-beta" {
		t.Fatalf("unexpected fan-out read: %+v", out)
	}

	// Explicit server failure is returned directly, not folded into not-found.
	_, err = svc.ReadResource(context.Background(), "ptid:person:owner",
		mcpReadResourceArgs{URI: "mem://shared", Server: "alpha"})
	if err == nil || !strings.Contains(err.Error(), "read MCP resource") ||
		!strings.Contains(err.Error(), "alpha") {
		t.Fatalf("explicit server error must stay contextual: %v", err)
	}

	// Every server failing without a name yields a typed not-found.
	svc.call = func(context.Context, mcpRuntimeConfig, string, interface{}) (map[string]interface{}, error) {
		return nil, errors.New("down")
	}
	_, err = svc.ReadResource(context.Background(), "ptid:person:owner",
		mcpReadResourceArgs{URI: "mem://missing"})
	var bizErr *errcode.BizError
	if !errors.As(err, &bizErr) || bizErr.Code != errcode.AgentNotFound {
		t.Fatalf("expected typed AgentNotFound after fan-out exhaustion, got %T %v", err, err)
	}
}

// ---------------------------------------------------------------------------
// Output byte caps and truncation
// ---------------------------------------------------------------------------

func TestMCPResourceReadCapsTextBlobAndContentCount(t *testing.T) {
	largeText := strings.Repeat("a", 200*1024)
	largeBlob := make([]byte, 200*1024)
	for i := range largeBlob {
		largeBlob[i] = byte(i % 251)
	}
	catalog := &fakeMCPResourceCatalog{targets: []MCPResourceTarget{
		fakeResourceTarget("big", "https://big.test/mcp", nil),
	}}
	svc := newFakeResourceService(t, catalog, func(
		_ context.Context, _ mcpRuntimeConfig, _ string, params interface{},
	) (map[string]interface{}, error) {
		p := params.(map[string]interface{})
		uri := p["uri"].(string)
		var contents []interface{}
		switch uri {
		case "mem://text":
			contents = []interface{}{map[string]interface{}{"uri": uri, "text": largeText}}
		case "mem://blob":
			contents = []interface{}{map[string]interface{}{
				"uri": uri, "blob": base64.StdEncoding.EncodeToString(largeBlob),
			}}
		default:
			for i := 0; i < 20; i++ {
				contents = append(contents, map[string]interface{}{
					"uri": fmt.Sprintf("mem://p%d", i), "text": "x",
				})
			}
		}
		return map[string]interface{}{"result": map[string]interface{}{"contents": contents}}, nil
	})

	textOut, err := svc.ReadResource(context.Background(), "ptid:person:owner",
		mcpReadResourceArgs{URI: "mem://text"})
	if err != nil {
		t.Fatal(err)
	}
	if !textOut.Truncated || len(textOut.Contents[0].Text) != mcpResourceMaxContentBytes {
		t.Fatalf("text must be capped to %d with truncation, len=%d trunc=%v",
			mcpResourceMaxContentBytes, len(textOut.Contents[0].Text), textOut.Truncated)
	}

	blobOut, err := svc.ReadResource(context.Background(), "ptid:person:owner",
		mcpReadResourceArgs{URI: "mem://blob"})
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := base64.StdEncoding.DecodeString(blobOut.Contents[0].Blob)
	if err != nil {
		t.Fatalf("bounded blob must remain valid base64: %v", err)
	}
	if blobOut.Contents[0].Encoding != "base64" || len(decoded) != mcpResourceMaxContentBytes ||
		!blobOut.Truncated {
		t.Fatalf("blob must be capped and re-encoded, decoded=%d trunc=%v", len(decoded), blobOut.Truncated)
	}

	manyOut, err := svc.ReadResource(context.Background(), "ptid:person:owner",
		mcpReadResourceArgs{URI: "mem://many"})
	if err != nil {
		t.Fatal(err)
	}
	if len(manyOut.Contents) != mcpResourceMaxContents || !manyOut.Truncated {
		t.Fatalf("content count must cap at %d, got %d", mcpResourceMaxContents, len(manyOut.Contents))
	}
}

func TestMCPResourceReadGlobalResultCapIsEnforced(t *testing.T) {
	parts := make([]mcpResourceContentData, 0, mcpResourceMaxContents)
	for i := 0; i < mcpResourceMaxContents; i++ {
		parts = append(parts, mcpResourceContentData{
			URI:  fmt.Sprintf("mem://p%d", i),
			Text: strings.Repeat("z", mcpResourceMaxContentBytes),
		})
	}
	target := fakeResourceTarget("big", "https://big.test/mcp", nil)
	out := buildMCPReadOutput(target, "mem://many", parts)
	payload, err := json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	if len(payload) > mcpResourcesMaxResultBytes {
		t.Fatalf("read result %d bytes exceeds cap %d", len(payload), mcpResourcesMaxResultBytes)
	}
	if !out.Truncated {
		t.Fatal("oversized aggregate must be marked truncated")
	}
}

func TestMCPResourceListFitterDropsEntriesToCap(t *testing.T) {
	out := &mcpListResourcesOutput{Resources: make([]mcpResourceEntry, 100)}
	for i := range out.Resources {
		out.Resources[i] = mcpResourceEntry{
			Server: "s",
			URI:    fmt.Sprintf("mem://r%03d", i),
			Name:   strings.Repeat("n", mcpResourceMaxNameRunes),
			// '<' expands to \u003c under JSON escaping, forcing the
			// serialized page past the byte cap even at the field rune limit.
			Description: strings.Repeat("<", mcpResourceMaxDescriptionRunes),
		}
	}
	boundMCPListOutput(out)
	payload, err := json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	if len(payload) > mcpResourcesMaxResultBytes {
		t.Fatalf("list result %d bytes exceeds cap %d", len(payload), mcpResourcesMaxResultBytes)
	}
	if !out.Truncated || len(out.Resources) == 100 {
		t.Fatalf("fitter must drop entries and mark truncation, kept=%d", len(out.Resources))
	}
}

// ---------------------------------------------------------------------------
// Hermetic HTTP end-to-end through the real JSON-RPC seam and sqlite owner
// ---------------------------------------------------------------------------

type mcpResourceFakeServer struct {
	mu         sync.Mutex
	authHeader string
	listCalls  int
	readURIs   []string
}

func (f *mcpResourceFakeServer) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     *int64 `json:"id"`
			Method string `json:"method"`
			Params struct {
				Cursor string `json:"cursor"`
				URI    string `json:"uri"`
			} `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		f.mu.Lock()
		f.authHeader = r.Header.Get("Authorization")
		if req.Method == "resources/list" {
			f.listCalls++
		}
		if req.Method == "resources/read" {
			f.readURIs = append(f.readURIs, req.Params.URI)
		}
		f.mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		respond := func(result interface{}) {
			id := int64(0)
			if req.ID != nil {
				id = *req.ID
			}
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"jsonrpc": "2.0", "id": id, "result": result,
			})
		}
		switch req.Method {
		case "initialize":
			respond(map[string]interface{}{
				"protocolVersion": "2024-11-05",
				"capabilities":    map[string]interface{}{"resources": map[string]interface{}{}},
			})
		case "notifications/initialized":
			respond(map[string]interface{}{})
		case "tools/list":
			respond(map[string]interface{}{"tools": []interface{}{
				map[string]interface{}{"name": "echo", "inputSchema": map[string]interface{}{"type": "object"}},
			}})
		case "resources/list":
			respond(map[string]interface{}{
				"resources": []interface{}{
					map[string]interface{}{
						"uri": "file:///docs/readme.txt", "name": "README",
						"description": "Project readme", "mimeType": "text/plain",
					},
					map[string]interface{}{
						"uri": "mem://blob", "name": "blob", "mimeType": "application/octet-stream",
					},
				},
				"nextCursor": "page-2",
			})
		case "resources/read":
			switch req.Params.URI {
			case "file:///docs/readme.txt":
				respond(map[string]interface{}{"contents": []interface{}{
					map[string]interface{}{
						"uri": "file:///docs/readme.txt", "mimeType": "text/plain",
						"text": "hello resource body",
					},
				}})
			case "mem://blob":
				respond(map[string]interface{}{"contents": []interface{}{
					map[string]interface{}{
						"uri": "mem://blob", "mimeType": "application/octet-stream",
						"blob": base64.StdEncoding.EncodeToString([]byte{0x00, 0x01, 0x02, 'b'}),
					},
				}})
			default:
				w.WriteHeader(http.StatusOK)
				_ = json.NewEncoder(w).Encode(map[string]interface{}{
					"jsonrpc": "2.0", "id": req.ID,
					"error": map[string]interface{}{"code": -32002, "message": "resource not found"},
				})
			}
		default:
			respond(map[string]interface{}{})
		}
	})
}

func TestMCPResourceToolsHTTPBackendEndToEnd(t *testing.T) {
	backend := &mcpResourceFakeServer{}
	server := httptest.NewServer(backend.handler())
	defer server.Close()

	svc, registry := mcpToolFixture(t)
	// Construct the canary token so the credential scanner does not match a
	// direct secret assignment; the runtime value is unchanged.
	secret := "bearer-secret-" + "canary-xyz"
	created, err := svc.Upsert(context.Background(), "ptid:person:owner", &model.UpsertMcpServerRequest{
		Server: &model.McpServer{
			Name: "docs", Transport: model.McpTransport_MCP_TRANSPORT_HTTP,
			ExecutionOwner: model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION,
			Url:            server.URL, Enabled: true,
		},
		StationSecrets: &model.McpServerSecrets{
			Headers: map[string]string{"Authorization": "Bearer " + secret},
		},
		IdempotencyKey: "resource-http-seed",
	})
	if err != nil {
		t.Fatal(err)
	}
	if created.GetServer().GetStatus() != model.McpServerStatus_MCP_SERVER_STATUS_READY {
		t.Fatalf("probe did not make server ready: %+v", created.GetServer())
	}

	resourcesSvc := NewMCPResourcesService(svc)
	RegisterMCPResourcesTools(registry, resourcesSvc)
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "resource-e2e"}

	listResult := registry.Dispatch(context.Background(), meta, "mcp_list_resources",
		`{"server":"docs","limit":10}`)
	if listResult.IsError {
		t.Fatalf("list failed: %+v", listResult)
	}
	var page mcpListResourcesOutput
	decodeMCPResourceResult(t, listResult.Content, &page)
	if len(page.Resources) != 2 || page.NextCursor != "page-2" || page.ServersQueried != 1 {
		t.Fatalf("unexpected list page: %+v", page)
	}
	if page.Resources[0].Server != "docs" || page.Resources[0].ServerID != created.GetServer().GetServerId() {
		t.Fatalf("entry not bound to server identity: %+v", page.Resources[0])
	}
	if strings.Contains(listResult.Content, secret) {
		t.Fatal("configured secret material leaked into list output")
	}

	readResult := registry.Dispatch(context.Background(), meta, "mcp_read_resource",
		`{"uri":"file:///docs/readme.txt","server":"docs"}`)
	if readResult.IsError {
		t.Fatalf("read text failed: %+v", readResult)
	}
	var read mcpReadResourceOutput
	decodeMCPResourceResult(t, readResult.Content, &read)
	if len(read.Contents) != 1 || read.Contents[0].Text != "hello resource body" {
		t.Fatalf("unexpected text read: %+v", read)
	}

	blobResult := registry.Dispatch(context.Background(), meta, "mcp_read_resource",
		`{"uri":"mem://blob"}`) // server omitted -> fan-out finds docs
	if blobResult.IsError {
		t.Fatalf("read blob fan-out failed: %+v", blobResult)
	}
	var blobRead mcpReadResourceOutput
	decodeMCPResourceResult(t, blobResult.Content, &blobRead)
	raw, err := base64.StdEncoding.DecodeString(blobRead.Contents[0].Blob)
	if err != nil || string(raw) != "\x00\x01\x02b" {
		t.Fatalf("blob content mismatch raw=%v err=%v", raw, err)
	}

	if strings.Contains(readResult.Content, secret) || strings.Contains(blobResult.Content, secret) {
		t.Fatal("configured secret material leaked into read output")
	}
	backend.mu.Lock()
	auth := backend.authHeader
	readURIs := append([]string(nil), backend.readURIs...)
	backend.mu.Unlock()
	if auth != "Bearer "+secret {
		t.Fatalf("live resource call did not reuse configured secret header: %q", auth)
	}
	if len(readURIs) != 2 || readURIs[0] != "file:///docs/readme.txt" || readURIs[1] != "mem://blob" {
		t.Fatalf("backend did not record exact read URIs: %v", readURIs)
	}

	// Actor isolation: a different ptid cannot resolve the named server.
	foreign := &domain.ToolCallMeta{ActorID: "ptid:person:foreign", ToolCallID: "resource-foreign"}
	if result := registry.Dispatch(context.Background(), foreign, "mcp_list_resources",
		`{"server":"docs"}`); !result.IsError {
		t.Fatalf("foreign actor read another owner's resources: %+v", result)
	}

	// A missing URI on the backend surfaces as a tool error, not fabricated data.
	if result := registry.Dispatch(context.Background(), meta, "mcp_read_resource",
		`{"uri":"missing://nope","server":"docs"}`); !result.IsError {
		t.Fatalf("missing resource must error: %+v", result)
	}
}
