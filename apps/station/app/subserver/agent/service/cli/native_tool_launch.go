package cli

import (
	"errors"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// NativeToolConfig is an invocation channel to the original ToolDispatch
// owner. It contains no copied tool handlers, credentials or permission policy.
type NativeToolConfig struct {
	URL, Token   string
	Names        []string
	MaxToolCalls int
	Hooks        *NativeHookConfig
}

func NativeToolChannelSupported(command []string) bool {
	return len(command) != 0 && filepath.Base(command[0]) == "traecli"
}

var nativeToolName = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)

func nativeToolLaunch(adapter string, config *NativeToolConfig) ([]string, []string, error) {
	if adapter != "trae" {
		return nil, nil, errors.New("native Peers tool channel is not verified for this CLI")
	}
	if config == nil || config.URL == "" || config.Token == "" ||
		(config.Hooks == nil && (config.MaxToolCalls <= 0 || len(config.Names) == 0)) ||
		(len(config.Names) != 0 && config.MaxToolCalls <= 0) || config.MaxToolCalls < 0 {
		return nil, nil, errors.New("native Peers tool channel is incomplete")
	}
	seen := make(map[string]bool)
	names := make([]string, 0, len(config.Names))
	args := []string{
		"-c", "mcp_servers.peers_turn.url=" + strconv.Quote(config.URL),
		"-c", "mcp_servers.peers_turn.env_http_headers={Authorization=" + strconv.Quote(NativeToolTokenEnv) + "}",
	}
	for _, name := range config.Names {
		if !nativeToolName.MatchString(name) || seen[name] {
			return nil, nil, errors.New("native Peers tool name is invalid or duplicated")
		}
		seen[name] = true
		if name == nativeHookToolName {
			return nil, nil, errors.New("native Hook callback cannot be a foreground tool")
		}
		names = append(names, strconv.Quote(name))
		// Native approval only admits reaching Station. The original tool's
		// policy, grant and human approval are still enforced there.
		args = append(args, "-c", "mcp_servers.peers_turn.tools."+strconv.Quote(name)+`.approval_mode="approve"`)
	}
	if config.Hooks != nil {
		hookArgs, err := nativeHookLaunch(adapter, config.Hooks)
		if err != nil {
			return nil, nil, err
		}
		args = append(args, hookArgs...)
		names = append(names, strconv.Quote(nativeHookToolName))
	}
	args = append(args, "-c", "mcp_servers.peers_turn.enabled_tools=["+strings.Join(names, ",")+"]")
	return args, []string{NativeToolTokenEnv + "=Bearer " + config.Token}, nil
}
