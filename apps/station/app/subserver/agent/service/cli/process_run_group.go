package cli

import (
	"context"
	"os"
	"time"
)

// The RunProcess invocation retains its OS resource until pipe and process
// shutdown join. Windows owns a kernel Job; Unix retains the original group.
type runProcessGroup interface {
	setTerminationGrace(time.Duration)
	attach(*os.Process) error
	identity() (*nativeProcessIdentity, error)
	resume() error
	terminate() error
	kill() error
	shutdown(time.Duration) error
	close()
}

func superviseRunProcessGroup(ctx context.Context, group runProcessGroup, processDone <-chan struct{}, grace time.Duration) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		defer close(done)
		select {
		case <-processDone:
			return
		case <-ctx.Done():
		}
		_ = group.terminate()
		if grace <= 0 {
			grace = defaultTerminationGrace
		}
		timer := time.NewTimer(grace)
		defer timer.Stop()
		select {
		case <-processDone:
		case <-timer.C:
			_ = group.kill()
		}
	}()
	return done
}
