package cli

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

func TestNativeTaskToolRefusalReturnsToOriginalLoop(t *testing.T) {
	calls := 0
	channel, err := StartNativeTaskTools(context.Background(), nativeTestDefinitions(), 2,
		func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error) {
			calls++
			if calls == 1 {
				return &domain.ToolResult{Content: "original permission refused", IsError: true}, nil
			}
			return &domain.ToolResult{Content: "original success"}, nil
		})
	if err != nil {
		t.Fatal(err)
	}
	if status, _, err := nativeTestPost(context.Background(), channel, `{"jsonrpc":"2.0","id":0,"method":"tools/list","params":{}}`); err != nil || status != 200 {
		t.Fatalf("tool discovery: %d %v", status, err)
	}
	for _, id := range []string{"1", "2"} {
		status, body, err := nativeTestPost(context.Background(), channel, `{"jsonrpc":"2.0","id":`+id+`,"method":"tools/call","params":{"name":"memory","arguments":{}}}`)
		if err != nil || status != 200 || !strings.Contains(string(body), "original") {
			t.Fatalf("refusal stopped native loop: %d %s %v", status, body, err)
		}
	}
	if err := channel.Close(context.Background()); err != nil || calls != 2 {
		t.Fatalf("native refusal changed Review semantics or hid execution: %d %v", calls, err)
	}
}

func TestNativeToolLaunchPreservesStationApprovalAndPrivateToken(t *testing.T) {
	config := &NativeToolConfig{URL: "http://127.0.0.1/mcp", Token: "private-token", Names: []string{"local_file_read", "memory"}, MaxToolCalls: 3}
	args, env, err := nativeToolLaunch("trae", config)
	if err != nil || strings.Contains(strings.Join(args, " "), config.Token) || len(env) != 1 ||
		!strings.Contains(strings.Join(args, " "), "enabled_tools") {
		t.Fatalf("native channel confused authority or exposed token: %v %v", args, err)
	}
	config.Names = []string{`unsafe"]`}
	if _, _, err := nativeToolLaunch("trae", config); err == nil {
		t.Fatal("native tool name changed configuration")
	}
	if _, _, err := nativeToolLaunch("codex", config); err == nil {
		t.Fatal("unverified adapter accepted required Peers tools")
	}
}
