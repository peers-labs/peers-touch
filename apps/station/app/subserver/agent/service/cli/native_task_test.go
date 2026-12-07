package cli

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeLiteralDefaultIsNotAnUnspecifiedModel(t *testing.T) {
	for _, adapter := range []string{"codex", "trae", "claude", "cursor", "opencode"} {
		arguments := modelSelectionArgs(adapter, "default", "")
		if len(arguments) != 2 || arguments[0] != "--model" || arguments[1] != "default" {
			t.Fatalf("%s silently converted a restricted model to native default: %v", adapter, arguments)
		}
	}
	if arguments := modelSelectionArgs("codex", "", ""); len(arguments) != 0 {
		t.Fatal("blank native selection acquired a model argument")
	}
}

func TestNativeLaunchPinsModelSessionAndProtocol(t *testing.T) {
	for _, program := range []string{"codex", "traecli", "claude", "cursor-agent", "opencode"} {
		t.Run(program, func(t *testing.T) {
			binary := filepath.Join(t.TempDir(), program)
			if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
				t.Fatal(err)
			}
			req := &NativeTaskRequest{ActorPTID: "actor", RecordID: "original-record",
				Command: []string{binary}, Model: "exact-model", SessionID: "original-session", Prompt: "current input"}
			launch, _, err := NewExecutor().PrepareNativeTask(context.Background(), req, t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			argv := strings.Join(launch.Command, "\n")
			if !strings.Contains(argv, "original-session") || !strings.Contains(argv, "exact-model") ||
				strings.Contains(argv, "--last") || strings.Contains(argv, "--continue") ||
				strings.Contains(argv, "--ephemeral") {
				t.Fatal("native launch changed identity or protocol", argv)
			}
			if program == "cursor-agent" {
				if launch.Input != nil || launch.Command[len(launch.Command)-1] != "current input" {
					t.Fatal("native argument prompt was lost")
				}
			} else if launch.Input == nil || *launch.Input != "current input" {
				t.Fatal("native stdin prompt was lost")
			}
		})
	}
	for _, arg := range []string{"resume", "--last", "--ephemeral", "--", "--output-format=text", "--format=json", "--resume=other"} {
		if err := ValidateNativeTaskArgs([]string{arg}); err == nil {
			t.Fatalf("stored startup argument %q changed native identity or protocol", arg)
		}
	}
}

func TestNativeStartupCannotReplaceFreshOrBoundSessionBeforeLaunch(t *testing.T) {
	for _, session := range []string{"", "original-session"} {
		for _, arguments := range [][]string{
			{"--session", "foreign"}, {"--session=foreign"},
			{"-s", "foreign"}, {"-s=foreign"}, {"-sforeign"}, {"--fork"},
		} {
			t.Run(session+"/"+strings.Join(arguments, "_"), func(t *testing.T) {
				binary := filepath.Join(t.TempDir(), "opencode")
				if err := os.WriteFile(binary, []byte("#!/bin/sh\necho invoked > \"$(dirname \"$0\")/invocations\"\n"), 0700); err != nil {
					t.Fatal(err)
				}
				home := t.TempDir()
				req := &NativeTaskRequest{
					ActorPTID: "actor", RecordID: "original-record", Command: []string{binary},
					SessionID: session, StartupArgs: arguments, Prompt: "original current input",
				}
				launch, _, prepareErr := NewExecutor().PrepareNativeTask(context.Background(), req, home)
				if prepareErr == nil {
					_, _ = RunProcess(context.Background(), launch, nil)
				}
				if _, err := os.Stat(filepath.Join(filepath.Dir(binary), "invocations")); !os.IsNotExist(err) {
					t.Fatal("configured session selector reached the native process", err)
				}
				if _, err := os.Stat(filepath.Join(home, "state")); !os.IsNotExist(err) {
					t.Fatal("configured session selector created private runtime state", err)
				}
				if prepareErr == nil || ValidateStartupArgs(arguments) == nil {
					t.Fatal("configured session selector bypassed the shared startup owner", arguments)
				}
			})
		}
	}
}
