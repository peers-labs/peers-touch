package cli

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"google.golang.org/protobuf/proto"
)

// NativeLocationTransport is supplied by the original allocation/device
// owner. This callback neither resolves a project path nor starts a process.
type NativeLocationTransport func(context.Context,
	func(context.Context, io.Writer) error, func(context.Context, []byte) error) (int, error)

// RunNativeLocation retains the authenticated pipe until the location-local
// RunProcess owner reports its actual shutdown. User cancellation goes through
// the pipe first; a lost or contradictory receipt retains state as cleanup_failed.
func RunNativeLocation(ctx context.Context, request NativeLocationRequest,
	transport NativeLocationTransport, consume OutputConsumer, started func(),
) error {
	if transport == nil || (request.Action == "run" && (request.Task == nil || consume == nil)) {
		return &ExecutionError{Kind: FailureInvalidCommand}
	}
	if request.Action == "capture" && (request.Capture == nil || request.Captured == nil ||
		request.Task != nil || consume != nil || len(request.Recoveries) != 0 || request.Ephemeral) {
		return &ExecutionError{Kind: FailureInvalidCommand}
	}
	if request.Action == "run" {
		if err := ValidateNativeRecoveryTask(request.Task, request.HomeRef); err != nil {
			return err
		}
	}
	body, err := json.Marshal(request)
	if err != nil || len(body) > NativeLocationFrameLimit {
		return &ExecutionError{Kind: FailureInvalidCommand}
	}
	var expectedInputs []*runtimev1.InputReceipt
	if request.Task != nil {
		expectedInputs, err = runtimev1.InputReceipts(request.Task.ContextInputs, request.Task.InputFiles)
		if err != nil {
			return err
		}
	}
	timeout := defaultTimeout
	if request.Task != nil && request.Task.Timeout > 0 {
		timeout = request.Task.Timeout
	}
	taskCtx, cancelTask := context.WithTimeout(ctx, timeout)
	defer cancelTask()
	toolReplies := make(chan NativeLocationFrame, 2)
	tools, err := newNativeLocationToolForwarder(taskCtx, request.Task, toolReplies)
	if err != nil {
		return err
	}
	defer tools.close()
	pipeCtx, cancelPipe := context.WithTimeout(context.WithoutCancel(ctx), timeout+20*time.Second)
	defer cancelPipe()
	stopDeadline := context.AfterFunc(taskCtx, func() {
		// Allow the exact child and its daemon to join. This does not
		// extend model execution; no launch is sent after cancellation.
		timer := time.AfterFunc(15*time.Second, cancelPipe)
		context.AfterFunc(pipeCtx, func() { timer.Stop() })
	})
	defer stopDeadline()
	launch := make(chan struct{}, 1)
	recoveryAcks := make(chan NativeLocationFrame, 1)
	sessionInputs := make(chan NativeLocationFrame, 1)
	complete := make(chan struct{})
	var nativeReader *io.PipeReader
	var nativeWriter *io.PipeWriter
	outputDone := make(chan error, 1)
	if consume != nil {
		nativeReader, nativeWriter = io.Pipe()
		defer nativeReader.Close()
		defer nativeWriter.Close()
		go func() {
			consumeErr := consume(taskCtx, nativeReader)
			_ = nativeReader.CloseWithError(consumeErr)
			if consumeErr != nil {
				cancelTask()
			}
			outputDone <- consumeErr
		}()
	} else {
		outputDone <- nil
	}
	var outputErr error
	var refreshedAccount []NativeAccountFile
	var prepared, running, finished, captured bool
	var sessionInputSeen bool
	var remoteFailure FailureKind
	var remoteFailureStage string
	skillIndex, inputIndex := 0, 0
	input := func(inputCtx context.Context, writer io.Writer) error {
		frames := &nativeLocationWriter{out: writer}
		failureSignal := tools.failureNotification()
		if err := frames.send(request); err != nil {
			return err
		}
		for {
			select {
			case <-complete:
				return nil
			case <-inputCtx.Done():
				return inputCtx.Err()
			case <-failureSignal:
				failureSignal = nil
				cancelTask()
			case <-taskCtx.Done():
				if err := frames.send(NativeLocationFrame{Type: "cancel"}); err != nil {
					return err
				}
				select {
				case <-complete:
					return nil
				case <-inputCtx.Done():
					return inputCtx.Err()
				}
			case <-launch:
				if taskCtx.Err() == nil {
					if err := frames.send(NativeLocationFrame{Type: "launch"}); err != nil {
						return err
					}
				}
			case ack := <-recoveryAcks:
				if err := frames.send(ack); err != nil {
					return err
				}
			case reply := <-sessionInputs:
				if err := frames.send(reply); err != nil {
					return err
				}
			case reply := <-toolReplies:
				if reply.Type == "approval-response" {
					tools.approvalReplied(reply.Approval)
				} else {
					tools.replied(reply.Tool.ID)
				}
				if err := frames.send(reply); err != nil {
					return err
				}
			}
		}
	}
	failOutput := func(failure error) {
		if outputErr == nil {
			outputErr = failure
		}
		cancelTask()
	}
	accept := func(frameCtx context.Context, frame NativeLocationFrame) error {
		if finished {
			return errors.New("native location emitted output after shutdown")
		}
		switch frame.Type {
		case "capture":
			if request.Action != "capture" || captured ||
				ValidateNativeOutputSnapshots(frameCtx, frame.Capture) != nil ||
				ValidateNativeRecaptureMetadata(request.Capture, frame.Capture) != nil {
				return errors.New("native recapture differs from its original item")
			}
			if err := request.Captured(frame.Capture); err != nil {
				return err
			}
			captured = true
		case "recovered":
			if request.Action != "cleanup" || frame.RecoveryID == "" {
				return errors.New("native recovery receipt has no original cleanup")
			}
			var original *NativeRecoveryTicket
			for _, ticket := range request.Recoveries {
				if !ticket.ShutdownConfirmed {
					original = ticket
					break
				}
			}
			if original == nil || original.ID != frame.RecoveryID {
				return errors.New("native recovery receipt differs from its original invocation")
			}
			if request.RecoveryConfirmed != nil {
				if err := request.RecoveryConfirmed(pipeCtx, original.ID); err != nil {
					return err
				}
			}
			original.ShutdownConfirmed = true
			recoveryAcks <- NativeLocationFrame{Type: "recovery-ack", RecoveryID: original.ID}
		case "prepared":
			if prepared || request.Action != "run" {
				return errors.New("native preparation receipt is duplicated")
			}
			prepared = true
			if request.Task.BeforeLaunch != nil {
				if err := request.Task.BeforeLaunch(taskCtx); err != nil {
					failOutput(err)
					return nil
				}
			}
			launch <- struct{}{}
		case "input":
			if !prepared || (running && !sessionInputSeen) || inputIndex >= len(expectedInputs) ||
				!proto.Equal(frame.Input, expectedInputs[inputIndex]) {
				return errors.New("native input receipt differs from the admitted input")
			}
			inputIndex++
			if request.Task.InputDelivered != nil {
				if err := request.Task.InputDelivered(taskCtx, frame.Input); err != nil {
					failOutput(err)
				}
			}
		case "skill":
			if !prepared || running || skillIndex >= len(request.Task.Skills) {
				return errors.New("native Skill receipt is unexpected")
			}
			pack := request.Task.Skills[skillIndex]
			expected := &runtimev1.SkillReceipt{SkillId: pack.SkillId, Version: pack.Version,
				Sha256: pack.Sha256, State: "delivered"}
			if !proto.Equal(frame.Skill, expected) {
				return errors.New("native Skill receipt differs from the admitted package")
			}
			skillIndex++
			if request.Task.SkillDelivered != nil {
				if err := request.Task.SkillDelivered(taskCtx, frame.Skill); err != nil {
					failOutput(err)
				}
			}
		case "started":
			if !prepared || running || inputIndex != len(expectedInputs) ||
				skillIndex != len(request.Task.Skills) {
				return errors.New("native start precedes complete resource delivery")
			}
			running = true
			if started != nil {
				started()
			}
		case "stdout":
			if !running || nativeWriter == nil || len(frame.Data) > 32*1024 {
				return errors.New("native output has no admitted process")
			}
			if request.Task.SessionInputRequired && !sessionInputSeen {
				return errors.New("native output preceded its original current input handoff")
			}
			if outputErr == nil {
				if _, err := nativeWriter.Write(frame.Data); err != nil {
					failOutput(err)
				}
			}
		case "session-input-request":
			if !running || sessionInputSeen || !request.Task.SessionInputRequired ||
				request.Task.SessionInput == nil || frame.SessionID == "" ||
				(request.Task.SessionID != "" && frame.SessionID != request.Task.SessionID) ||
				inputIndex != len(expectedInputs) {
				return errors.New("native current input has no original pending session")
			}
			sessionInputSeen = true
			inputs, err := request.Task.SessionInput(taskCtx, frame.SessionID)
			if err != nil {
				failOutput(err)
				return nil
			}
			if _, err := nativeSessionInputContext(inputs); err != nil {
				failOutput(err)
				return nil
			}
			receipts, err := runtimev1.InputReceipts(inputs, nil)
			if err != nil {
				failOutput(err)
				return nil
			}
			expectedInputs = append(expectedInputs, receipts...)
			sessionInputs <- NativeLocationFrame{Type: "session-input-response",
				SessionID: frame.SessionID, ContextInputs: inputs}
		case "account":
			if !running || frame.Account == nil || request.Task.AccountUpdated == nil ||
				refreshedAccount != nil || ValidateNativeAccountFiles(request.Task.AccountPaths, frame.Account) != nil {
				return errors.New("native account refresh is not an approved account package")
			}
			refreshedAccount = frame.Account
		case "tool-request", "tool-cancel", "approval-request":
			if !running || tools == nil {
				return errors.New("native tool request precedes an admitted process")
			}
			return tools.accept(frameCtx, frame)
		case "complete":
			switch frame.FailureStage {
			case "", "recovery", "acknowledgement", "review-removal", "state-removal",
				"recovery-receipt", "recovery-process-handle", "recovery-process-membership",
				"recovery-daemon-executable", "recovery-start-receipt", "recovery-review-cwd",
				"recovery-process-shutdown":
			default:
				return errors.New("native cleanup failure stage is invalid")
			}
			remoteFailureStage = frame.FailureStage
			if frame.Failure == "" && request.Action == "run" &&
				(!running || inputIndex != len(expectedInputs) ||
					request.Task.SessionInputRequired && !sessionInputSeen) {
				return errors.New("native success has no complete admitted process input")
			}
			if frame.Failure == "" && request.Action == "capture" && !captured {
				return errors.New("native recapture success has no original bytes")
			}
			finished, remoteFailure = true, frame.Failure
			if nativeWriter != nil {
				_ = nativeWriter.Close()
			}
			close(complete)
		default:
			return errors.New("native location event is unknown")
		}
		return nil
	}
	// Transport chunks can split JSON lines anywhere. No additional queue
	// or goroutine stands between output backpressure and the remote process.
	var pending []byte
	var sinkMu sync.Mutex
	sink := func(sinkCtx context.Context, data []byte) error {
		sinkMu.Lock()
		defer sinkMu.Unlock()
		for _, value := range data {
			if value != '\n' {
				pending = append(pending, value)
				if len(pending) > NativeLocationFrameLimit {
					return errors.New("native location output exceeds its bound")
				}
				continue
			}
			var frame NativeLocationFrame
			if err := decodeNativeLocation(pending, &frame); err != nil {
				return err
			}
			pending = pending[:0]
			if err := accept(sinkCtx, frame); err != nil {
				return err
			}
		}
		return nil
	}
	exitCode, transportErr := transport(pipeCtx, input, sink)
	cancelPipe()
	tools.close()
	if nativeWriter != nil {
		_ = nativeWriter.Close()
	}
	consumeErr := <-outputDone
	if transportErr != nil || exitCode != 0 || !finished || len(pending) != 0 ||
		remoteFailure == FailureCleanup {
		cause := transportErr
		if cause == nil {
			switch {
			case exitCode != 0:
				cause = errors.New("native location cleanup helper exited unsuccessfully")
			case !finished:
				cause = errors.New("native location cleanup completion receipt is missing")
			case len(pending) != 0:
				cause = errors.New("native location cleanup completion frame is incomplete")
			default:
				cause = errors.New("native location cleanup failed at " + remoteFailureStage)
			}
		}
		return &ExecutionError{Kind: FailureCleanup, Cause: cause}
	}
	if refreshedAccount != nil {
		saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		saveErr := request.Task.AccountUpdated(saveCtx, refreshedAccount)
		cancel()
		if saveErr != nil {
			return saveErr
		}
	}
	if outputErr != nil {
		return outputErr
	}
	if err := tools.failureError(); err != nil {
		return err
	}
	if consumeErr != nil {
		return consumeErr
	}
	if taskCtx.Err() != nil {
		return taskCtx.Err()
	}
	if remoteFailure != "" {
		var cause error
		if remoteFailureStage != "" {
			cause = errors.New("native cleanup failed at " + remoteFailureStage)
		}
		return &ExecutionError{Kind: remoteFailure, Cause: cause}
	}
	return nil
}
