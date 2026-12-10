package cli

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	defaultTimeout          = 5 * time.Minute
	defaultTerminationGrace = 2 * time.Second
	maxOutputBytes          = 2 * 1024 * 1024
	maxOutputLineBytes      = 2 * 1024 * 1024
	maxStderrCaptureLen     = 64 * 1024
)

type FailureKind string

const (
	FailureInvalidCommand FailureKind = "invalid_command"
	FailureBinaryMissing  FailureKind = "binary_missing"
	FailureStart          FailureKind = "start_failed"
	FailureOutput         FailureKind = "output_failed"
	FailureTimeout        FailureKind = "timeout"
	FailureExit           FailureKind = "execution_failed"
	FailureEmptyResponse  FailureKind = "empty_response"
	FailureCleanup        FailureKind = "cleanup_failed"
)

type ExecutionError struct {
	Kind     FailureKind
	Program  string
	ExitCode int
	Cause    error
}

func (e *ExecutionError) Error() string {
	program := filepath.Base(strings.TrimSpace(e.Program))
	switch e.Kind {
	case FailureInvalidCommand:
		return "CLI provider command is invalid"
	case FailureBinaryMissing:
		return fmt.Sprintf("CLI provider binary %q is unavailable", program)
	case FailureStart:
		return fmt.Sprintf("CLI provider %q could not start", program)
	case FailureOutput:
		return fmt.Sprintf("CLI provider %q output could not be processed", program)
	case FailureTimeout:
		return fmt.Sprintf("CLI provider %q timed out", program)
	case FailureExit:
		if e.ExitCode >= 0 {
			return fmt.Sprintf("CLI provider %q exited with status %d", program, e.ExitCode)
		}
		return fmt.Sprintf("CLI provider %q exited with an error", program)
	case FailureEmptyResponse:
		return fmt.Sprintf("CLI provider %q returned no assistant response", program)
	case FailureCleanup:
		return fmt.Sprintf("CLI provider %q did not release its execution resources", program)
	default:
		return "CLI provider execution failed"
	}
}

func (e *ExecutionError) Unwrap() error { return e.Cause }

func IsFailureKind(err error, kind FailureKind) bool {
	var executionErr *ExecutionError
	return errors.As(err, &executionErr) && executionErr.Kind == kind
}

// Executor prepares native launches; ExternalRuntime owns tasks and sessions.
// RunProcess is the sole process supervisor.
type Executor struct {
	RuntimeBaseDir   string
	Managed          ManagedResolver
	Timeout          time.Duration
	TerminationGrace time.Duration
}

type ManagedResolver interface{ BinDir() string }

func NewExecutor() *Executor {
	return &Executor{RuntimeBaseDir: WorkspaceBaseDir(), Timeout: defaultTimeout, TerminationGrace: defaultTerminationGrace}
}

func (e *Executor) SetManagedRuntime(manager ManagedResolver) { e.Managed = manager }

// Stop the exact daemon before its invocation HOME can be released. The stop
// owns a fixed bounded budget independent of the originating request
// cancellation, while still inheriting its values (trace/log context).
func stopTraeDaemon(parent context.Context, program, workDir string, env []string) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 10*time.Second)
	defer cancel()
	_, err := RunProcess(ctx, ProcessRequest{
		Command:   []string{program, "app-server", "daemon", "stop"},
		Workspace: workDir, Environment: env, Timeout: 10 * time.Second,
		TerminationGrace: defaultTerminationGrace,
	}, func(_ context.Context, output io.Reader) error {
		_, err := io.Copy(io.Discard, output)
		return err
	})
	return err
}

type CliVerifyResult struct {
	Available   bool
	Program     string
	Path        string
	Error       string
	InstallHint string
}

func VerifyCliBinary(command []string) CliVerifyResult { return VerifyCliBinaryFor(command, nil) }

func VerifyCliBinaryFor(command []string, extraPathEntries []string) CliVerifyResult {
	if len(command) == 0 || strings.TrimSpace(command[0]) == "" {
		return CliVerifyResult{Error: "CLI provider command is invalid"}
	}
	program := command[0]
	path, err := findProgram(program, extraPathEntries)
	if err != nil {
		return CliVerifyResult{Program: program, InstallHint: installHint(adapterName(program))}
	}
	return CliVerifyResult{Available: true, Program: program, Path: path}
}

func appendStartupArgs(commandArgs, startupArgs []string, delivery PromptDelivery) []string {
	if len(startupArgs) == 0 {
		return commandArgs
	}
	if delivery == PromptViaStdin && len(commandArgs) > 0 && commandArgs[len(commandArgs)-1] == "-" {
		result := append([]string{}, commandArgs[:len(commandArgs)-1]...)
		result = append(result, startupArgs...)
		return append(result, "-")
	}
	return append(commandArgs, startupArgs...)
}

func modelSelectionArgs(adapter, modelID, effort string) []string {
	if adapter == "custom" {
		return nil
	}
	var args []string
	if modelID != "" {
		args = append(args, "--model", modelID)
	}
	if effort != "" {
		switch adapter {
		case "codex", "trae":
			args = append(args, "-c", "model_reasoning_effort="+strconv.Quote(effort))
		case "claude":
			args = append(args, "--effort", effort)
		}
	}
	return args
}

func ValidateStartupArgs(arguments []string) error {
	if len(arguments) > 64 {
		return fmt.Errorf("CLI startup arguments exceed the allowed count")
	}
	for _, argument := range arguments {
		if len(argument) > 4096 || strings.ContainsAny(argument, "\x00\r\n") {
			return fmt.Errorf("CLI startup argument is invalid")
		}
		flag := strings.SplitN(argument, "=", 2)[0]
		switch flag {
		case "--model", "-m", "--effort", "--config", "-c", "--api-key", "--provider",
			"--attach", "--port", "--hostname", "--agent",
			"--settings", "--setting-sources", "--mcp-config", "--append-system-prompt",
			"--system-prompt", "--system-prompt-file", "--append-system-prompt-file",
			"--resume", "--continue", "-r", "--session", "-s", "--session-id", "--fork", "--profile", "-p", "--config-dir",
			"--oss", "--local-provider", "--worktree", "-w",
			"--add-dir", "--directory", "--cwd", "--cd", "-C":
			return fmt.Errorf("CLI startup arguments cannot override model selection or credentials")
		}
		if !strings.HasPrefix(flag, "--") && (strings.HasPrefix(flag, "-m") || strings.HasPrefix(flag, "-c") ||
			strings.HasPrefix(flag, "-p") || strings.HasPrefix(flag, "-w") || strings.HasPrefix(flag, "-s")) {
			return fmt.Errorf("CLI startup arguments cannot override model selection or configuration")
		}
	}
	return nil
}

func installHint(adapter string) string {
	switch adapter {
	case "trae":
		return "Install TRAE CLI and ensure traecli is available on PATH"
	case "codex":
		return "Install Codex CLI and ensure codex is available on PATH"
	case "claude":
		return "Install Claude CLI and ensure claude is available on PATH"
	case "cursor":
		return "Install Cursor Agent and ensure cursor-agent is available on PATH"
	default:
		return "Install the CLI provider and ensure it is available on PATH"
	}
}

func (e *Executor) actorPathEntries(actorPTID string) []string {
	var entries []string
	if e.Managed != nil {
		if binDir := strings.TrimSpace(e.Managed.BinDir()); binDir != "" {
			entries = append(entries, binDir)
		}
	}
	return entries
}

func (e *Executor) resolveProgram(actorPTID, program string) (string, error) {
	return findProgram(program, e.actorPathEntries(actorPTID))
}

func findProgram(program string, extraPathEntries []string) (string, error) {
	if filepath.IsAbs(program) || strings.ContainsAny(program, string(os.PathSeparator)) {
		return findProgramCandidate(program)
	}
	for _, dir := range extraPathEntries {
		if strings.TrimSpace(dir) == "" {
			continue
		}
		candidate, err := filepath.Abs(filepath.Join(dir, program))
		if err != nil {
			continue
		}
		if resolved, err := findProgramCandidate(candidate); err == nil {
			return resolved, nil
		} else if runtime.GOOS == "windows" {
			if _, manifestErr := os.Lstat(candidate + ManagedNPMManifestSuffix); !errors.Is(manifestErr, os.ErrNotExist) {
				return "", err
			}
		}
	}
	return exec.LookPath(program)
}

func findProgramCandidate(program string) (string, error) {
	if runtime.GOOS == "windows" {
		manifest := program
		if !strings.HasSuffix(manifest, ManagedNPMManifestSuffix) {
			manifest += ManagedNPMManifestSuffix
		}
		if _, err := os.Lstat(manifest); err == nil {
			if _, err := ReadManagedNPMManifest(manifest); err != nil {
				return "", err
			}
			return manifest, nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
	}
	return exec.LookPath(program)
}
