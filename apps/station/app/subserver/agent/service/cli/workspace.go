package cli

import (
	"os"
	"strings"
)

const defaultBaseDir = "/var/lib/peers-touch/agent-workspaces"

// WorkspaceBaseDir returns the configured root for per-actor agent
// workspaces. The same root owns managed CLI runtimes.
func WorkspaceBaseDir() string {
	if base := strings.TrimSpace(os.Getenv("PEERS_AGENT_WORKSPACE_BASE")); base != "" {
		return base
	}
	return defaultBaseDir
}
