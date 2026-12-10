package cli

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

type NativeTaskRequest struct {
	ActorPTID, AgentID, ConversationID, RecordID string
	Model, Effort, Prompt, SessionID             string
	// The original Review owner consumes this configuration; foreground
	// instructions arrive only through the frozen ContextInput/ledger.
	GlobalPrompt             string `json:"-"`
	Command, StartupArgs     []string
	Environment, Credentials map[string]string
	AccountPaths             []string
	AccountFiles             []NativeAccountFile
	AccountUpdated           func(context.Context, []NativeAccountFile) error `json:"-"`
	Timeout                  time.Duration
	// Workspace is filled by the actual filesystem owner. It is not a
	// configuration input and never travels as a Station path.
	Workspace    string                      `json:"-"`
	BeforeLaunch func(context.Context) error `json:"-"`
	// The original host waits for the actual native session, persists its
	// binding and judges the current input before the provider receives it.
	SessionInputRequired bool                                                             `json:"session_input_required,omitempty"`
	SessionInput         func(context.Context, string) ([]*runtimev1.ContextInput, error) `json:"-"`
	Review               *NativeReviewConfig
	Recovery             *NativeRecoveryTicket
	Tools                *NativeToolConfig
	Skills               []*runtimev1.SkillPackage
	SkillDelivered       func(context.Context, *runtimev1.SkillReceipt) error `json:"-"`
	ContextInputs        []*runtimev1.ContextInput
	InputFiles           []*runtimev1.InputFile
	InputsPrepared       bool
	InputDelivered       func(context.Context, *runtimev1.InputReceipt) error `json:"-"`
	Interactive          bool
	Approval             NativeApprovalHandler       `json:"-"`
	Hook                 runtimev1.NativeHookHandler `json:"-"`
	protocol             *nativeAppServer
}

func NativeTaskSupported(command []string) bool {
	if len(command) == 0 {
		return false
	}
	switch filepath.Base(command[0]) {
	case "codex", "traecli", "claude", "cursor-agent", "opencode":
		return true
	default:
		return false
	}
}

// PrepareRuntimeEnvironment also serves independently installed native
// adapters. Installation HOME never substitutes for the task's private HOME.
func (e *Executor) PrepareRuntimeEnvironment(actor, home string, configured map[string]string) (map[string]string, error) {
	env, err := environment.Build(filepath.Join(home, "state"), e.actorPathEntries(actor), configured)
	if err != nil {
		return nil, err
	}
	values := make(map[string]string, len(env))
	for _, item := range env {
		key, value, _ := strings.Cut(item, "=")
		values[key] = value
	}
	return values, nil
}

// PrepareNativeTask uses the managed binary and private environment owners.
// Runtime supplies the persistent execution home and prompt, and owns parsing,
// native sessions, approval and result publication.
func (e *Executor) PrepareNativeTask(
	ctx context.Context, req *NativeTaskRequest, home string,
) (ProcessRequest, string, error) {
	if req == nil || !NativeTaskSupported(req.Command) || req.RecordID == "" || !filepath.IsAbs(home) {
		return ProcessRequest{}, "", &ExecutionError{Kind: FailureInvalidCommand}
	}
	if err := ValidateNativeRecoveryTask(req, filepath.Base(home)); err != nil {
		return ProcessRequest{}, "", err
	}
	workspace := req.Workspace
	if workspace == "" {
		workspace = home
	}
	if !filepath.IsAbs(workspace) {
		return ProcessRequest{}, "", &ExecutionError{Kind: FailureInvalidCommand}
	}
	req.Workspace = workspace
	if req.Review != nil && (req.InputsPrepared || len(req.ContextInputs)+len(req.InputFiles) != 0) {
		return ProcessRequest{}, "", fmt.Errorf("detached Review cannot inherit foreground inputs")
	}
	if req.Review != nil && req.Tools != nil {
		return ProcessRequest{}, "", fmt.Errorf("detached Review cannot inherit foreground tool authority")
	}
	adapter := adapterName(req.Command[0])
	if req.SessionInputRequired && (req.SessionInput == nil || !req.Interactive || req.Review != nil) {
		return ProcessRequest{}, "", fmt.Errorf("selected CLI cannot await the original session input owner")
	}
	if req.Interactive && (!NativeApprovalSupported(req.Command) || req.Review != nil || req.Approval == nil) {
		return ProcessRequest{}, "", fmt.Errorf("selected CLI cannot provide the required native approval protocol")
	}
	if len(req.Skills) != 0 && (!NativeSkillsSupported(req.Command) || req.Review != nil) {
		return ProcessRequest{}, "", fmt.Errorf("selected CLI cannot load this task's required native Skill packages")
	}
	if err := ValidateNativeTaskArgs(req.StartupArgs); err != nil {
		return ProcessRequest{}, "", err
	}
	if err := runtimev1.ValidateInputs(req.ContextInputs, req.InputFiles); err != nil {
		return ProcessRequest{}, "", err
	}
	instructionArgs, err := nativeInstructionArgs(adapter, req.ContextInputs, req.InputsPrepared)
	if err != nil {
		return ProcessRequest{}, "", err
	}
	program, err := e.resolveProgram(req.ActorPTID, req.Command[0])
	if err != nil {
		return ProcessRequest{}, "", &ExecutionError{Kind: FailureBinaryMissing, Cause: err}
	}
	env, err := environment.BuildForAdapter(filepath.Join(home, "state"),
		e.actorPathEntries(req.ActorPTID), req.Environment, adapter)
	if err != nil {
		return ProcessRequest{}, "", err
	}
	if len(req.AccountFiles) != 0 {
		if err := ProjectNativeAccount(filepath.Join(home, "state"), req.AccountPaths, req.AccountFiles); err != nil {
			return ProcessRequest{}, "", err
		}
	}
	credentials, err := environment.Credentials(req.Credentials)
	if err != nil {
		return ProcessRequest{}, "", err
	}
	args, delivery := nativeTaskArgs(adapter, req.SessionID)
	if req.Interactive {
		args, delivery = []string{"app-server", "--listen", "stdio://"}, PromptViaStdin
	}
	args = appendStartupArgs(args, req.StartupArgs, delivery)
	if !req.Interactive {
		args = appendStartupArgs(args, modelSelectionArgs(adapter, req.Model, req.Effort), delivery)
	}
	args = appendStartupArgs(args, instructionArgs, delivery)
	if req.Review != nil {
		if adapter != "trae" {
			return ProcessRequest{}, "", &NativeReviewUnavailableError{}
		}
		if err := ValidateNativeReviewArgs(req.StartupArgs); err != nil {
			return ProcessRequest{}, "", err
		}
		if err := validateNativeReviewVersion(ctx, program, home, env); err != nil {
			return ProcessRequest{}, "", err
		}
		nativeArgs, nativeEnv, err := nativeReviewLaunch(adapter, req.Model, req.Review)
		if err != nil {
			return ProcessRequest{}, "", err
		}
		args = appendStartupArgs(args, nativeArgs, delivery)
		env = append(env, nativeEnv...)
	}
	if req.Tools != nil {
		if req.Tools.Hooks != nil && !req.Interactive {
			return ProcessRequest{}, "", fmt.Errorf("native Hooks require the original interactive session protocol")
		}
		if err := validateNativeReviewVersion(ctx, program, home, env); err != nil {
			return ProcessRequest{}, "", err
		}
		nativeArgs, nativeEnv, err := nativeToolLaunch(adapter, req.Tools)
		if err != nil {
			return ProcessRequest{}, "", err
		}
		args = appendStartupArgs(args, nativeArgs, delivery)
		env = append(env, nativeEnv...)
	}
	env = append(env, credentials...)
	if req.SessionInputRequired {
		if err := validateNativeSessionInputProtocol(ctx, program, home, env); err != nil {
			return ProcessRequest{}, "", err
		}
	}
	env = append(env, "PEERS_TOUCH_AGENT_ID="+req.AgentID,
		"PEERS_TOUCH_CONVERSATION_ID="+req.ConversationID,
		"PEERS_TOUCH_EXECUTION_RECORD_ID="+req.RecordID,
		"PEERS_TOUCH_MODEL="+req.Model)
	verifySkills, err := prepareNativeSkills(filepath.Join(home, "state"), adapter, req.Skills)
	if err != nil {
		return ProcessRequest{}, "", err
	}
	receipts := make([]*runtimev1.SkillReceipt, 0, len(req.Skills))
	for _, pack := range req.Skills {
		receipts = append(receipts, &runtimev1.SkillReceipt{
			SkillId: pack.SkillId, Version: pack.Version, Sha256: pack.Sha256, State: "delivered",
		})
	}
	prompt, manifestPath, verifyInputs, inputReceipts, err := prepareNativeInputs(
		filepath.Join(home, "state"), req.Prompt, req.ContextInputs, req.InputFiles, req.InputsPrepared)
	if err != nil {
		return ProcessRequest{}, "", err
	}
	if manifestPath != "" {
		env = append(env, "PEERS_TOUCH_NATIVE_INPUT_MANIFEST="+manifestPath)
	}
	launch := ProcessRequest{
		Command: append([]string{program}, args...), Workspace: workspace, Environment: env,
		Timeout: req.Timeout, TerminationGrace: e.TerminationGrace,
		BeforeLaunch: func(checkCtx context.Context) error {
			if req.BeforeLaunch != nil {
				if err := req.BeforeLaunch(checkCtx); err != nil {
					return err
				}
			}
			if err := verifySkills(checkCtx); err != nil {
				return err
			}
			if err := verifyInputs(checkCtx); err != nil {
				return err
			}
			for _, receipt := range inputReceipts {
				if req.InputDelivered != nil {
					if err := req.InputDelivered(checkCtx, receipt); err != nil {
						return err
					}
				}
			}
			for _, receipt := range receipts {
				if req.SkillDelivered != nil {
					if err := req.SkillDelivered(checkCtx, receipt); err != nil {
						return err
					}
				}
			}
			return nil
		},
	}
	if delivery == PromptViaArgument {
		launch.Command = append(launch.Command, prompt)
	} else {
		launch.Input = &prompt
	}
	if req.Interactive {
		prepareNativeAppServer(req, prompt, workspace, &launch)
	}
	launch.Command, err = ResolveNativeCommand(launch.Command)
	if err != nil {
		return ProcessRequest{}, "", err
	}
	if err := validateNativeWindowsCommand(launch.Command); err != nil {
		return ProcessRequest{}, "", err
	}
	if adapter == "trae" {
		launch.AfterExit = func() error { return stopTraeDaemon(ctx, program, home, env) }
	}
	return launch, adapter, nil
}

func ValidateNativeTaskArgs(arguments []string) error {
	if err := ValidateStartupArgs(arguments); err != nil {
		return err
	}
	for _, arg := range arguments {
		flag, _, _ := strings.Cut(arg, "=")
		switch flag {
		case "--", "resume", "exec", "run", "--last", "--ephemeral",
			"app-server", "--listen", "--stdio", "--session-source",
			"--code-mode-host", "--ws-auth", "--ws-token-file", "--ws-token-sha256",
			"--ws-shared-secret-file", "--ws-issuer", "--ws-audience", "--ws-max-clock-skew-seconds",
			"--worktree", "-w",
			"--json", "--format", "--output-format", "--verbose",
			"--stream-partial-output", "--include-partial-messages":
			return fmt.Errorf("native startup arguments cannot override session or event protocol")
		}
	}
	return nil
}

func nativeTaskArgs(adapter, sessionID string) ([]string, PromptDelivery) {
	switch adapter {
	case "codex", "trae":
		args := []string{"exec"}
		if sessionID != "" {
			args = append(args, "resume", sessionID)
		}
		return append(args, "--json", "--skip-git-repo-check", "-"), PromptViaStdin
	case "claude":
		args := []string{"-p", "--output-format", "stream-json", "--verbose"}
		if sessionID != "" {
			args = append(args, "--resume", sessionID)
		}
		return args, PromptViaStdin
	case "cursor":
		args := []string{"--print", "--output-format", "stream-json"}
		if sessionID != "" {
			args = append(args, "--resume", sessionID)
		}
		return args, PromptViaArgument
	case "opencode":
		args := []string{"run", "--format", "json"}
		if sessionID != "" {
			args = append(args, "--session", sessionID)
		}
		return args, PromptViaStdin
	default:
		return nil, PromptViaStdin
	}
}
