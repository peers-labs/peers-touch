package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

func TestPlanNestedToolAllowlist(t *testing.T) {
	if !PlanNestedToolAllowed("web_search") || !PlanNestedToolAllowed(" mcp_read_resource ") {
		t.Fatal("read-only tools should be allowed")
	}
	for _, denied := range []string{
		"local_shell_exec", "platform_file_delete", "future_image_plugin",
		"artifact_create", "agent_delete", "mcp_create", "run_tool_plan",
	} {
		if PlanNestedToolAllowed(denied) {
			t.Fatalf("%s must not be allowed inside a plan", denied)
		}
	}
}

func TestGuardedPlanExecutorDeniesMutationAndAllowsRead(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	var dispatched []string
	registry.Register(&domain.ToolDefinition{
		Name: "web_search",
		Handler: func(_ context.Context, _ *domain.ToolCallMeta, _ json.RawMessage) (*domain.ToolResult, error) {
			dispatched = append(dispatched, "web_search")
			return &domain.ToolResult{Content: `{"results":[]}`}, nil
		},
	})
	registry.Register(&domain.ToolDefinition{
		Name: "local_shell_exec",
		Handler: func(_ context.Context, _ *domain.ToolCallMeta, _ json.RawMessage) (*domain.ToolResult, error) {
			dispatched = append(dispatched, "local_shell_exec")
			return &domain.ToolResult{Content: "should not run"}, nil
		},
	})

	ex := NewGuardedToolPlanExecutor(registry)
	plan := `{"steps":[
		{"id":"search","tool":"web_search","args":{"query":"x"}},
		{"id":"bad","tool":"local_shell_exec","args":{"command":"rm -rf /"}}
	]}`
	res, err := ex.Execute(context.Background(), &domain.ToolCallMeta{
		ActorID: "a", TurnID: "t1", ToolCallID: "outer-call",
	}, plan)
	if err != nil {
		t.Fatal(err)
	}
	if res.OK {
		t.Fatal("plan with a denied nested tool must not be OK")
	}
	if len(dispatched) != 1 || dispatched[0] != "web_search" {
		t.Fatalf("only the allowed read tool may dispatch, got %v", dispatched)
	}
	if !strings.Contains(res.Steps[1].Error, "not allowed inside an automated plan") {
		t.Fatalf("denial message wrong: %+v", res.Steps[1])
	}
}

func TestNestedPlanMetaDerivesAttribution(t *testing.T) {
	outer := &domain.ToolCallMeta{ActorID: "a", TurnID: "t", ToolCallID: "c1"}
	m := nestedPlanMeta(outer, "fetch", 0)
	if m.ToolCallID != "c1:fetch" || m.ActorID != "a" || m.TurnID != "t" {
		t.Fatalf("bad nested meta: %+v", m)
	}
	m2 := nestedPlanMeta(outer, "fetch", 2)
	if m2.ToolCallID != "c1:fetch:retry2" {
		t.Fatalf("retry suffix wrong: %s", m2.ToolCallID)
	}
	if nestedPlanMeta(nil, "x", 0) != nil {
		t.Fatal("nil outer meta must stay nil")
	}
}
