package cli

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"time"
)

// ProcessRequest contains an already authorized launch. The caller owns its
// workspace, private environment, protocol and result; this owner joins every
// pipe and terminates the exact process group on every exit path.
type ProcessRequest struct {
	Command     []string
	Workspace   string
	Environment []string
	Input       *string
	// InputStream produces protocol input while OutputConsumer reads stdout.
	// It must observe cancellation. RunProcess owns and closes the pipe and
	// joins the producer before AfterExit; it cannot coexist with static Input.
	InputStream      func(context.Context, io.Writer) error
	Timeout          time.Duration
	TerminationGrace time.Duration
	BeforeLaunch     func(context.Context) error
	Started          func()
	// ProcessStarted receives the actual Start handle before notification or
	// pipe consumption. Recovery records cannot use caller-supplied PIDs.
	ProcessStarted func(*os.Process) error
	// Only recovery Bind installs this callback. The identity comes from the
	// retained group/Job, never from the wire or a native output PID.
	processIdentityStarted func(context.Context, *nativeProcessIdentity) error
	AfterExit              func() error
	// Installation progress reads the same supervised stderr pipe. The
	// observer must consume to EOF or return; failure cancels the owned group.
	StderrConsumer OutputConsumer
}

type boundedCapture struct {
	data  []byte
	limit int
}

func (w *boundedCapture) Write(data []byte) (int, error) {
	remaining := w.limit - len(w.data)
	if remaining > 0 {
		if remaining > len(data) {
			remaining = len(data)
		}
		w.data = append(w.data, data[:remaining]...)
	}
	return len(data), nil
}

func (w *boundedCapture) String() string { return string(w.data) }

type ProcessResult struct {
	Stderr string
}

type OutputConsumer func(context.Context, io.Reader) error

func RunProcess(ctx context.Context, request ProcessRequest, consume OutputConsumer) (result *ProcessResult, resultErr error) {
	if len(request.Command) == 0 || request.Command[0] == "" ||
		request.Workspace == "" || consume == nil ||
		(request.Input != nil && request.InputStream != nil) {
		return nil, &ExecutionError{Kind: FailureInvalidCommand}
	}
	timeout := request.Timeout
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	execCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	program := request.Command[0]
	// The process-group supervisor is the sole termination owner: it sends
	// SIGTERM to the whole group, then escalates to SIGKILL. The exec context
	// must stay detached from cancellation so os/exec never applies its
	// child-only default kill or races the group teardown. Cancellation and
	// timeout still reach the supervisor through execCtx below.
	command := exec.CommandContext(context.WithoutCancel(execCtx), program, request.Command[1:]...)
	command.Dir, command.Env = request.Workspace, request.Environment
	group, err := prepareRunProcessGroup(command)
	if err != nil {
		return nil, &ExecutionError{Kind: FailureStart, Program: program, Cause: err}
	}
	group.setTerminationGrace(request.TerminationGrace)
	defer group.close()
	stdout, err := command.StdoutPipe()
	if err != nil {
		return nil, &ExecutionError{Kind: FailureStart, Program: program, Cause: err}
	}
	defer stdout.Close()
	stderr, err := command.StderrPipe()
	if err != nil {
		return nil, &ExecutionError{Kind: FailureStart, Program: program, Cause: err}
	}
	defer stderr.Close()
	var stdin io.WriteCloser
	if request.Input != nil || request.InputStream != nil {
		stdin, err = command.StdinPipe()
		if err != nil {
			return nil, &ExecutionError{Kind: FailureStart, Program: program, Cause: err}
		}
		defer stdin.Close()
	}
	if request.BeforeLaunch != nil {
		if err := request.BeforeLaunch(execCtx); err != nil {
			return nil, err
		}
	}
	if err := execCtx.Err(); err != nil {
		return nil, err
	}
	if err := command.Start(); err != nil {
		return nil, &ExecutionError{Kind: FailureStart, Program: program, Cause: err}
	}
	cleanupConfirmed := false
	if request.AfterExit != nil {
		defer func() {
			if !cleanupConfirmed {
				return
			}
			if err := request.AfterExit(); err != nil {
				resultErr = errors.Join(&ExecutionError{Kind: FailureCleanup, Program: program, Cause: err}, resultErr)
			}
		}()
	}
	startReceiptErr := group.attach(command.Process)
	if startReceiptErr == nil && request.processIdentityStarted != nil {
		identity, err := group.identity()
		startReceiptErr = err
		if err == nil {
			startReceiptErr = request.processIdentityStarted(execCtx, identity)
		}
	}
	if startReceiptErr == nil {
		startReceiptErr = execCtx.Err()
	}
	if startReceiptErr == nil && request.ProcessStarted != nil {
		startReceiptErr = request.ProcessStarted(command.Process)
	}
	if startReceiptErr == nil {
		startReceiptErr = execCtx.Err()
	}
	if startReceiptErr == nil {
		startReceiptErr = group.resume()
	}
	if startReceiptErr != nil {
		cancel()
	}
	if startReceiptErr == nil && request.Started != nil {
		request.Started()
	}
	stderrCapture := &boundedCapture{limit: maxStderrCaptureLen}
	stderrDone := make(chan struct{})
	var stderrErr error
	go func() {
		defer close(stderrDone)
		if request.StderrConsumer != nil {
			stderrErr = request.StderrConsumer(execCtx, io.TeeReader(stderr, stderrCapture))
			if stderrErr != nil {
				cancel()
			}
			_, _ = io.Copy(stderrCapture, stderr)
		} else {
			_, _ = io.Copy(stderrCapture, stderr)
		}
	}()
	processDone := make(chan struct{})
	supervisorDone := superviseRunProcessGroup(execCtx, group, processDone, request.TerminationGrace)
	// A child may emit output before it finishes reading input. Drain both
	// directions concurrently so either full pipe cannot stall cancellation.
	inputDone := make(chan error, 1)
	inputCtx, stopInput := context.WithCancel(execCtx)
	defer stopInput()
	if stdin != nil {
		stopClose := context.AfterFunc(inputCtx, func() { _ = stdin.Close() })
		defer stopClose()
	}
	go func() {
		var writeErr error
		if stdin != nil {
			if request.InputStream != nil {
				writeErr = request.InputStream(inputCtx, stdin)
			} else {
				_, writeErr = io.WriteString(stdin, *request.Input)
			}
			_ = stdin.Close()
			if writeErr != nil && inputCtx.Err() == nil {
				cancel()
			}
		}
		inputDone <- writeErr
	}()
	outputErr := consume(execCtx, stdout)
	if outputErr != nil {
		cancel()
	}
	// A protocol producer may be waiting for another request when stdout
	// ends. Stop only that producer; successful process exit must not become
	// cancellation of the task. Static input still must be fully delivered.
	if request.InputStream != nil {
		stopInput()
	}
	inputErr := <-inputDone
	if request.InputStream != nil && outputErr == nil && execCtx.Err() == nil &&
		errors.Is(inputErr, context.Canceled) {
		inputErr = nil
	}
	waitErr := command.Wait()
	close(processDone)
	<-supervisorDone
	shutdownErr := group.shutdown(request.TerminationGrace)
	<-stderrDone
	result = &ProcessResult{Stderr: stderrCapture.String()}
	if shutdownErr != nil {
		return result, &ExecutionError{Kind: FailureCleanup, Program: program, Cause: shutdownErr}
	}
	cleanupConfirmed = true
	switch {
	case startReceiptErr != nil:
		// The original group has already confirmed zero members. A denied
		// receipt or cancelled custody wait failed Start, not its cleanup.
		return result, &ExecutionError{Kind: FailureStart, Program: program, Cause: startReceiptErr}
	case outputErr != nil && !errors.Is(outputErr, context.Canceled) && !errors.Is(outputErr, context.DeadlineExceeded):
		return result, outputErr
	case stderrErr != nil:
		return result, &ExecutionError{Kind: FailureOutput, Program: program, Cause: stderrErr}
	case ctx.Err() != nil:
		return result, ctx.Err()
	case errors.Is(execCtx.Err(), context.DeadlineExceeded):
		return result, &ExecutionError{Kind: FailureTimeout, Program: program, Cause: execCtx.Err()}
	case inputErr != nil:
		return result, &ExecutionError{Kind: FailureStart, Program: program, Cause: inputErr}
	case outputErr != nil:
		return result, outputErr
	case waitErr != nil:
		code := -1
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			code = exitErr.ExitCode()
		}
		return result, &ExecutionError{Kind: FailureExit, Program: program, ExitCode: code, Cause: waitErr}
	default:
		return result, nil
	}
}
