package sandbox

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

var ErrStreamCleanupUnconfirmed = errors.New("sandbox stream cleanup unconfirmed")

// StreamInput produces protocol input while StreamSink consumes output.
// It must stop on cancellation; the transport owns and joins its pipe.
type StreamInput func(context.Context, io.Writer) error
type StreamSink func(context.Context, string, []byte) error

// StreamClient is optional on the original provisioner client. A deployment
// without this transport cannot launch an interactive native runtime there.
type StreamClient interface {
	ExecStream(context.Context, ExecCall, StreamInput, StreamSink) (*ExecOutcome, error)
}

type execStreamFrame struct {
	Sequence      uint64       `json:"sequence"`
	Type          string       `json:"type"`
	InputSequence uint64       `json:"input_sequence"`
	Data          []byte       `json:"data"`
	Result        *ExecOutcome `json:"result"`
	Error         string       `json:"error"`
}

type execStreamInputFrame struct {
	Sequence uint64 `json:"sequence"`
	Type     string `json:"type"`
	Data     []byte `json:"data,omitempty"`
}

type execStreamInput struct {
	ctx  context.Context
	ack  <-chan struct{}
	send func(string, []byte) error
}

func (input execStreamInput) Write(data []byte) (int, error) {
	n := 0
	for len(data) != 0 {
		if err := input.ctx.Err(); err != nil {
			return n, err
		}
		size := min(len(data), 32*1024)
		if err := input.send("stdin", data[:size]); err != nil {
			return n, err
		}
		select {
		case <-input.ctx.Done():
			return n, input.ctx.Err()
		case <-input.ack:
		}
		n += size
		data = data[size:]
	}
	return n, nil
}

func (c *HTTPClient) ExecStream(
	ctx context.Context, call ExecCall, input StreamInput, sink StreamSink,
) (*ExecOutcome, error) {
	if sink == nil || len(call.Stdin) != 0 {
		return nil, errors.New("stream requires a sink and cannot inherit static stdin")
	}
	if err := ctx.Err(); err != nil {
		return nil, err // no request or remote process exists yet.
	}
	// Task cancellation goes through the existing stream. Keep its transport
	// alive for a bounded cleanup receipt; a cancelled HTTP request loses proof.
	taskCtx, cancelTask := context.WithCancelCause(ctx)
	transportCtx, cancelTransport := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Minute+5*time.Second)
	defer cancelTransport()
	reader, writer := io.Pipe()
	request, err := http.NewRequestWithContext(transportCtx, http.MethodPost, c.baseURL+"/v1/sandboxes/exec-stream", reader)
	if err != nil {
		cancelTask(nil)
		_ = reader.Close()
		_ = writer.Close()
		return nil, err
	}
	request.Header.Set("Content-Type", "application/x-ndjson")
	if c.bearerToken != "" {
		request.Header.Set("Authorization", "Bearer "+c.bearerToken)
	}
	inputDone, cancelDone, launchDone := make(chan struct{}), make(chan struct{}), make(chan struct{})
	ack := make(chan struct{}, 1)
	var sendMu sync.Mutex
	var sequence uint64
	var pendingAck atomic.Uint64
	encoder := json.NewEncoder(writer)
	send := func(kind string, data []byte) error {
		sendMu.Lock()
		defer sendMu.Unlock()
		sequence++
		if kind == "stdin" {
			pendingAck.Store(sequence)
		}
		return encoder.Encode(execStreamInputFrame{Sequence: sequence, Type: kind, Data: data})
	}
	defer func() {
		cancelTransport()
		cancelTask(nil)
		_ = reader.Close()
		_ = writer.Close()
		<-inputDone
		<-cancelDone
	}()
	go func() {
		defer close(inputDone)
		err := encoder.Encode(call)
		close(launchDone)
		if err == nil && input != nil {
			err = input(taskCtx, execStreamInput{ctx: taskCtx, ack: ack, send: send})
		}
		if err == nil && taskCtx.Err() == nil {
			err = send("stdin_close", nil)
		}
		if err != nil {
			cancelTask(err)
		}
		// Keep the request control direction open after stdin EOF.
	}()
	go func() {
		defer close(cancelDone)
		select {
		case <-transportCtx.Done():
			return
		case <-taskCtx.Done():
		}
		timer := time.AfterFunc(5*time.Second, cancelTransport)
		defer timer.Stop()
		select {
		case <-transportCtx.Done():
			return
		case <-launchDone:
		}
		_ = send("cancel", nil)
		_ = writer.Close()
		// Closing request input alone does not prove that the task stopped.
		<-transportCtx.Done()
	}()
	// The original control client timeout is too short for a live protocol.
	httpClient := *c.http
	httpClient.Timeout = 0
	response, err := httpClient.Do(request)
	if err != nil {
		return nil, errors.Join(ErrStreamCleanupUnconfirmed, context.Cause(taskCtx), err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("provisioner stream returned %d", response.StatusCode)
	}
	body := bufio.NewReaderSize(response.Body, 64*1024)
	var responseSequence uint64
	for {
		line, err := body.ReadSlice('\n')
		if err != nil {
			return nil, errors.Join(ErrStreamCleanupUnconfirmed, context.Cause(taskCtx), err)
		}
		var frame execStreamFrame
		if err := json.Unmarshal(line, &frame); err != nil || frame.Sequence != responseSequence+1 {
			return nil, errors.Join(ErrStreamCleanupUnconfirmed, context.Cause(taskCtx),
				errors.New("invalid provisioner stream frame"))
		}
		responseSequence = frame.Sequence
		switch frame.Type {
		case "stdin_ack":
			if frame.Result != nil || frame.Error != "" || len(frame.Data) != 0 ||
				frame.InputSequence == 0 || !pendingAck.CompareAndSwap(frame.InputSequence, 0) {
				return nil, ErrStreamCleanupUnconfirmed
			}
			select {
			case ack <- struct{}{}:
			default:
				return nil, ErrStreamCleanupUnconfirmed
			}
		case "stdout", "stderr":
			if frame.Result != nil || frame.Error != "" || len(frame.Data) > 32*1024 || frame.InputSequence != 0 {
				return nil, ErrStreamCleanupUnconfirmed
			}
			if taskCtx.Err() == nil {
				if err := sink(taskCtx, frame.Type, frame.Data); err != nil {
					cancelTask(err)
				}
			}
		case "exit":
			if frame.Result == nil || frame.Error != "" || len(frame.Data) != 0 || frame.InputSequence != 0 {
				return nil, ErrStreamCleanupUnconfirmed
			}
			if cause := context.Cause(taskCtx); cause != nil {
				return nil, cause
			}
			return frame.Result, nil
		case "error":
			if frame.Result != nil || len(frame.Data) != 0 || frame.InputSequence != 0 {
				return nil, ErrStreamCleanupUnconfirmed
			}
			if frame.Error == "cleanup_unconfirmed" {
				return nil, errors.Join(ErrStreamCleanupUnconfirmed, context.Cause(taskCtx))
			}
			if frame.Error == "execution_cancelled" {
				if cause := context.Cause(taskCtx); cause != nil {
					return nil, cause
				}
				return nil, context.Canceled
			}
			if frame.Error == "execution_failed" {
				return nil, errors.Join(errors.New("sandbox stream execution failed"), context.Cause(taskCtx))
			}
			return nil, ErrStreamCleanupUnconfirmed
		default:
			return nil, ErrStreamCleanupUnconfirmed
		}
	}
}

// RunStream keeps current allocation ownership and actual execution location
// in the existing Executor. No host path or fallback runner is accepted.
func (e *Executor) RunStream(
	ctx context.Context, actorPTID, agentID string, placement *model.ExecutionPlacement,
	call ExecCall, input StreamInput, sink StreamSink,
) (*ExecOutcome, error) {
	if placement == nil || placement.Target != model.ExecutionTarget_EXECUTION_TARGET_WORKSPACE_SANDBOX ||
		placement.SandboxRef == "" || placement.BindingId == "" || placement.BindingRevision == 0 {
		return nil, newTargetForbidden("stream requires an authorized sandbox placement")
	}
	return e.runOwnedStream(ctx, actorPTID, agentID, placement.SandboxRef, placement.WorkspaceRoot, call, input, sink)
}

func (e *Executor) runOwnedStream(ctx context.Context, actorPTID, agentID, ref, root string,
	call ExecCall, input StreamInput, sink StreamSink,
) (*ExecOutcome, error) {
	client, ok := e.client.(StreamClient)
	if !ok {
		return nil, newUnavailable("provisioner native stream transport is unavailable")
	}
	row, err := e.alloc.store.GetActiveForActor(ctx, actorPTID, ref)
	if err != nil {
		return nil, err
	}
	if row == nil || row.AgentID != agentID || row.WorkspaceRoot != root {
		return nil, newTargetForbidden("stream placement does not belong to this actor, agent and workspace")
	}
	if _, err := e.EnsureByRefForActor(ctx, actorPTID, ref); err != nil {
		return nil, err
	}
	call.SandboxRef = ref
	if call.Cwd == "" {
		call.Cwd = root
	}
	return client.ExecStream(ctx, call, input, sink)
}
