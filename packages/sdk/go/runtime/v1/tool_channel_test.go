package runtimev1

import (
	"context"
	"testing"
)

func TestNativeToolChannelUsesSameExecutorAndRequiresDeclaredAuthority(t *testing.T) {
	calls := 0
	client := pair(t, testExecutor{capabilities: []string{"tool_channel"}, execute: func(_ context.Context, req *ExecuteRequest, _ func(*Event) error) (*ExecuteResponse, error) {
		calls++
		if req.Tools == nil || req.Tools.McpUrl != "http://127.0.0.1/mcp" || req.Environment[req.Tools.TokenEnv] != "private-token" {
			t.Fatal("executor lost invocation channel")
		}
		return &ExecuteResponse{Status: "completed", Content: "completed"}, nil
	}})
	req := request()
	req.Tools = &ToolChannel{McpUrl: "http://127.0.0.1/mcp", TokenEnv: "PRIVATE_TOKEN", MaxToolCalls: 3}
	req.Environment = map[string]string{"PRIVATE_TOKEN": "private-token"}
	if _, err := client.Execute(context.Background(), descriptor("tool_channel"), req, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := client.Execute(context.Background(), descriptor(), req, nil); err == nil {
		t.Fatal("undeclared native tool channel admitted")
	}
	delete(req.Environment, "PRIVATE_TOKEN")
	if _, err := client.Execute(context.Background(), descriptor("tool_channel"), req, nil); err == nil {
		t.Fatal("unbound native tool channel admitted")
	}
	if calls != 1 {
		t.Fatalf("refused channel launched executor: %d", calls)
	}
}
