package cli

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/BurntSushi/toml"
	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

func nativeInstructionSource(kind, ref, body string) *runtimev1.ContextInput {
	sum := sha256.Sum256([]byte(body))
	return &runtimev1.ContextInput{Kind: kind, SourceRefs: []string{ref},
		Content: body, Sha256: hex.EncodeToString(sum[:])}
}

func TestNativeInstructionsKeepOriginalSourcesAndPriority(t *testing.T) {
	for _, adapter := range []string{"codex", "trae"} {
		t.Run(adapter, func(t *testing.T) {
			profile := "原始 Profile 🧭\r\nquotes: \"\\\t\b\n"
			contexts := []*runtimev1.ContextInput{
				nativeInstructionSource("identity", "agent:original:version=7:identity", profile),
				nativeInstructionSource("memory", "memory:original:version=2", "confirmed reference"),
				nativeInstructionSource("config", "executor:original:config=3:global_prompt", "original executor rules"),
			}
			arguments, err := nativeInstructionArgs(adapter, contexts, true)
			if err != nil || len(arguments) != 2 || arguments[0] != "-c" {
				t.Fatal("native instruction entrypoint is missing", err)
			}
			var config struct {
				Instructions string `toml:"developer_instructions"`
			}
			if _, err := toml.Decode(arguments[1], &config); err != nil {
				t.Fatal("exact source bytes became invalid native TOML", err)
			}
			if !strings.Contains(config.Instructions, profile) ||
				!strings.Contains(config.Instructions, "agent:original:version=7:identity") ||
				!strings.Contains(config.Instructions, contexts[0].Sha256) ||
				!strings.Contains(config.Instructions, "original executor rules") ||
				strings.Contains(config.Instructions, "confirmed reference") ||
				strings.Index(config.Instructions, profile) > strings.Index(config.Instructions, "original executor rules") {
				t.Fatal("native instructions changed original source, order or resource priority")
			}
			arguments, err = nativeInstructionArgs(adapter, nil, true)
			if err != nil || len(arguments) != 2 || arguments[1] != `developer_instructions=""` {
				t.Fatal("resume can inherit removed Profile instructions")
			}
		})
	}
}

func TestNativeInstructionsDoNotRewriteProjectHierarchy(t *testing.T) {
	project := t.TempDir()
	work := filepath.Join(project, "nested")
	if err := os.Mkdir(work, 0700); err != nil {
		t.Fatal(err)
	}
	original := map[string]string{
		"AGENTS.md":        "original root rule\r\n",
		"nested/AGENTS.md": "original nested rule\r\n",
	}
	for name, content := range original {
		if err := os.WriteFile(filepath.Join(project, name), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > arguments\ncat > input\ncat AGENTS.md > actual-project-rule\n"), 0700); err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	contexts, files := nativeCapturedInputs()
	contexts = append([]*runtimev1.ContextInput{
		nativeInstructionSource("identity", "agent:original:version=7:identity", "original Profile rules"),
	}, contexts...)
	executor := NewExecutor()
	request := &NativeTaskRequest{ActorPTID: "actor", RecordID: "original", Command: []string{binary},
		Workspace: work, SessionID: "original-session", Prompt: "current user",
		ContextInputs: contexts, InputFiles: files, InputsPrepared: true}
	launch, _, err := executor.PrepareNativeTask(context.Background(), request, home)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := RunProcess(context.Background(), launch, func(_ context.Context, reader io.Reader) error {
		_, err := io.Copy(io.Discard, reader)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	input, err := os.ReadFile(filepath.Join(work, "input"))
	if err != nil || strings.Contains(string(input), "original Profile rules") ||
		!strings.Contains(string(input), "confirmed original memory") ||
		!strings.Contains(string(input), "original CRLF bytes") {
		t.Fatal("Profile or material reached the wrong native input layer", err)
	}
	arguments, err := os.ReadFile(filepath.Join(work, "arguments"))
	if err != nil || !strings.Contains(string(arguments), "developer_instructions=") ||
		!strings.Contains(string(arguments), "original Profile rules") ||
		!strings.Contains(string(arguments), "original-session") {
		t.Fatal("original native child lost rule or resume identity", err)
	}
	for name, expected := range original {
		body, err := os.ReadFile(filepath.Join(project, name))
		if err != nil || string(body) != expected {
			t.Fatal("native delivery changed the original project hierarchy", name, err)
		}
	}
	actual, err := os.ReadFile(filepath.Join(work, "actual-project-rule"))
	if err != nil || string(actual) != original["nested/AGENTS.md"] {
		t.Fatal("actual child did not remain at its original nested project", err)
	}
}

func TestNativeInstructionsRefuseUnsupportedPriorityBeforeState(t *testing.T) {
	for _, adapter := range []string{"claude", "cursor-agent", "opencode"} {
		t.Run(adapter, func(t *testing.T) {
			home := t.TempDir()
			request := &NativeTaskRequest{RecordID: "original", Command: []string{adapter},
				InputsPrepared: true, ContextInputs: []*runtimev1.ContextInput{
					nativeInstructionSource("identity", "agent:original:version=7", "original Profile"),
				}}
			if _, _, err := NewExecutor().PrepareNativeTask(context.Background(), request, home); err == nil ||
				!strings.Contains(err.Error(), "instruction priority") {
				t.Fatal("unsupported native priority silently became user text", err)
			}
			if _, err := os.Stat(filepath.Join(home, "state")); !os.IsNotExist(err) {
				t.Fatal("unsupported native instruction created execution state")
			}
		})
	}
	for _, arguments := range [][]string{{"-c", `developer_instructions="replacement"`},
		{`--config=project_doc_max_bytes=0`}, {"--append-system-prompt", "replacement"}} {
		if err := ValidateNativeTaskArgs(arguments); err == nil {
			t.Fatal("user configuration replaced the owned instruction hierarchy")
		}
	}
}
