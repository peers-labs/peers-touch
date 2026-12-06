// native-cli-runtime exposes the existing CLI owners through a location-local
// pipe. Its invocation-local MCP proxy has no tool or session state owner.
package main

import (
	"context"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/managed"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	project, err := os.Getwd()
	var custody io.Writer
	if os.Getenv("PEERS_TOUCH_NATIVE_JOB_CUSTODY") == "1" {
		custody = os.Stderr
	}
	if err == nil {
		err = cli.ServeNativeLocation(ctx, project, os.Stdin, os.Stdout,
			managed.NewManager(filepath.Join(project, ".peers-touch-runtime", "cli")), custody)
	}
	if err != nil {
		// No raw request or vendor error is safe on a diagnostic pipe.
		_, _ = os.Stderr.WriteString("native execution location failed\n")
		os.Exit(1)
	}
}
