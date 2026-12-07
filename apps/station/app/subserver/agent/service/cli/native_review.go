package cli

import (
	"context"
	"errors"
	"io"
	"strconv"
	"strings"
	"time"
)

// NativeReviewConfig is injected only by the Runtime owner, never accepted as
// user startup arguments. Credentials remain outside process argv.
type NativeReviewConfig struct {
	URL          string
	Token        string
	MaxToolCalls int
	// Current Review instructions only. Completed history stays prompt data;
	// no foreground ContextInput or permission is inherited.
	Instructions string
}

type NativeReviewUnavailableError struct{}

func (*NativeReviewUnavailableError) Error() string {
	return "native Review tool restrictions are not verified for this CLI"
}

func nativeReviewLaunch(adapter, model string, config *NativeReviewConfig) ([]string, []string, error) {
	if config == nil {
		return nil, nil, nil
	}
	if config.URL == "" || config.Token == "" {
		return nil, nil, errors.New("native review channel is incomplete")
	}
	switch adapter {
	case "trae":
		if model == "" || model == "default" {
			return nil, nil, errors.New("native Review requires the selected CLI's exact model")
		}
		instructions, err := nativeDeveloperInstructionArgs(config.Instructions)
		if err != nil {
			return nil, nil, err
		}
		args := []string{
			"-c", "mcp_servers.peers_review.url=" + strconv.Quote(config.URL),
			// Review cannot begin inference with a partial initial catalog.
			// Optional MCP startup otherwise permits the first model request
			// before a delayed device tools/list exchange has completed.
			"-c", "mcp_servers.peers_review.required=true",
			"-c", "mcp_servers.peers_review.env_http_headers={Authorization=" + strconv.Quote(NativeToolTokenEnv) + "}",
			"-c", `mcp_servers.peers_review.enabled_tools=["memory","skill_manage"]`,
			"-c", `mcp_servers.peers_review.tools.memory.approval_mode="approve"`,
			"-c", `mcp_servers.peers_review.tools.skill_manage.approval_mode="approve"`,
			"-c", "model_tool_modes={" + strconv.Quote(model) + `="direct"}`,
			"-c", `web_search="disabled"`,
		}
		args = append(args, instructions...)
		// The installed native 0.213.1 vocabulary was observed in direct and
		// deferred modes. Do not leave a code-mode dispatcher able to reach
		// hidden native tools, or let a Skill/plugin install them at startup.
		for _, feature := range []string{"code_mode_host", "multi_agent", "multi_agent_v2",
			"hooks", "plugins", "memories", "skill_search", "skill_mcp_dependency_install"} {
			args = append(args, "--disable", feature)
		}
		args = append(args, "--enable", "skip_host_skill_discovery")
		for _, name := range []string{"Read", "Write", "Edit", "Grep", "Glob", "Bash", "Agent",
			"ListAgents", "Skill", "TaskCreate", "TaskGet", "TaskList", "TaskUpdate", "exec",
			"wait", "CloseAgent", "CronCreate", "CronDelete", "CronList", "Monitor",
			"SendMessage", "TaskOutput", "TaskStop", "WebFetch", "WebSearch"} {
			args = append(args, "--disallowed-tool", name)
		}
		for _, name := range []string{"GoalGet", "GoalCreate", "GoalUpdate"} {
			args = append(args, "--disallowed-tool", name)
		}
		return args, []string{NativeToolTokenEnv + "=Bearer " + config.Token}, nil
	case "codex", "claude", "cursor", "opencode":
		return nil, nil, &NativeReviewUnavailableError{}
	default:
		return nil, nil, errors.New("CLI adapter has no native review channel")
	}
}

func validateNativeReviewVersion(ctx context.Context, program, workspace string, env []string) error {
	checkCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	output := &boundedCapture{limit: 1024}
	_, err := RunProcess(checkCtx, ProcessRequest{
		Command: []string{program, "--version"}, Workspace: workspace, Environment: env, Timeout: 5 * time.Second,
	}, func(_ context.Context, stdout io.Reader) error {
		_, err := io.Copy(output, stdout)
		return err
	})
	if checkCtx.Err() != nil {
		return checkCtx.Err()
	}
	version, _, _ := strings.Cut(strings.TrimSpace(output.String()), "\n")
	if err != nil || len(output.data) >= output.limit || version != "traecli 0.213.1" {
		return &NativeReviewUnavailableError{}
	}
	return nil
}

// Review permissions belong to the Runtime, not the foreground startup
// configuration. Refuse saved arguments that can relax the native tool fence.
func ValidateNativeReviewArgs(arguments []string) error {
	if err := ValidateStartupArgs(arguments); err != nil {
		return err
	}
	for _, argument := range arguments {
		flag := strings.SplitN(argument, "=", 2)[0]
		switch flag {
		case "--force", "--yolo", "--sandbox", "-s", "-y", "-a", "--ask-for-approval", "--search",
			"--dangerously-bypass-approvals-and-sandbox", "--dangerously-bypass-hook-trust", "--full-auto",
			"--dangerously-skip-permissions", "--allow-dangerously-skip-permissions",
			"--permission-mode", "--permission-prompt-tool", "--tools",
			"--allowedTools", "--allowed-tools", "--allowed-tool",
			"--disallowedTools", "--disallowed-tools", "--disallowed-tool",
			"--approve-mcps", "--trust", "--enable", "--disable", "--disabled-tool":
			return errors.New("CLI review startup arguments cannot override native tool restrictions")
		}
		// Native CLIs accept attached short-option values and combined short
		// flags. In particular, -sread-only and -qy must not bypass the same
		// fence as -s and -y.
		if strings.HasPrefix(flag, "-") && !strings.HasPrefix(flag, "--") &&
			strings.ContainsAny(flag[1:], "asy") {
			return errors.New("CLI review startup arguments cannot override native tool restrictions")
		}
	}
	return nil
}
