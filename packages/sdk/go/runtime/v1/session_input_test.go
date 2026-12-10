package runtimev1

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
)

func TestSessionInputOriginalEventAckPrecedesExecutionAndExactReceipts(t *testing.T) {
	for _, resume := range []bool{false, true} {
		t.Run(map[bool]string{false: "start", true: "resume"}[resume], func(t *testing.T) {
			caps := []string{"stream", "native_resume", "context_inputs", "session_input"}
			input := &ContextInput{Kind: "policy", Content: "current Hook context",
				SourceRefs: []string{"agent-hook:original:version=1:run=original-run"},
				Sha256:     inputBodyHash([]byte("current Hook context"))}
			var observed, judged atomic.Int32
			client := pair(t, testExecutor{capabilities: caps, execute: func(_ context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
				if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
					return nil, err
				}
				if observed.Load() != 1 || judged.Load() != 1 || len(req.ContextInputs) != 1 ||
					!proto.Equal(req.ContextInputs[0], input) {
					return nil, errors.New("original ACK did not finish the session input handoff")
				}
				if err := emit(&Event{Type: "text_delta", Content: input.Content}); err != nil {
					return nil, err
				}
				receipts, err := InputReceipts(req.ContextInputs, req.InputFiles)
				return &ExecuteResponse{Status: "completed", SessionId: "original-session",
					Content: input.Content, InputReceipts: receipts}, err
			}})
			req := request()
			if resume {
				req.SessionId = "original-session"
			}
			out, err := client.ExecuteWithSessionInput(context.Background(), descriptor(caps...), req,
				func(_ context.Context, event *Event) error {
					if event.Type == "session_created" {
						observed.Add(1)
					}
					return nil
				}, nil, nil,
				func(_ context.Context, session string) ([]*ContextInput, error) {
					if session != "original-session" || observed.Load() != 1 {
						return nil, errors.New("input judgement overtook session observation")
					}
					judged.Add(1)
					return []*ContextInput{input}, nil
				})
			if err != nil || out.GetContent() != input.Content || len(req.ContextInputs) != 0 {
				t.Fatal("current input or caller-owned request changed", out, err)
			}
		})
	}
}

func TestSessionInputCancellationJoinsOriginalAcknowledgement(t *testing.T) {
	caps := []string{"stream", "native_resume", "context_inputs", "session_input"}
	entered, joined := make(chan struct{}), make(chan struct{})
	client := pair(t, testExecutor{capabilities: caps, execute: func(_ context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
		_ = emit(&Event{Type: "session_created", SessionId: "original-session"})
		return &ExecuteResponse{Status: "completed", Content: "ignored cancelled ACK"}, nil
	}})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := client.ExecuteWithSessionInput(ctx, descriptor(caps...), request(),
			func(context.Context, *Event) error { return nil }, nil, nil,
			func(inputCtx context.Context, _ string) ([]*ContextInput, error) {
				close(entered)
				defer close(joined)
				<-inputCtx.Done()
				return nil, inputCtx.Err()
			})
		done <- err
	}()
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("original session input owner was not reached")
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancelled session input became success")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("session input cancellation did not join")
	}
	select {
	case <-joined:
	default:
		t.Fatal("execution released before original acknowledgement joined")
	}
}

func TestSessionInputRefusalAndInvalidOrderCannotBecomeSuccess(t *testing.T) {
	for _, scenario := range []string{"refused", "early-text", "repeated", "missing", "missing-receipt"} {
		t.Run(scenario, func(t *testing.T) {
			caps := []string{"stream", "native_resume", "context_inputs", "session_input"}
			input := &ContextInput{Kind: "policy", Content: "current",
				SourceRefs: []string{"agent-hook:original"}, Sha256: inputBodyHash([]byte("current"))}
			var effects atomic.Int32
			client := pair(t, testExecutor{capabilities: caps, execute: func(_ context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
				if scenario == "early-text" {
					_ = emit(&Event{Type: "text_delta", Content: "too early"})
				}
				if scenario != "missing" {
					if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
						// An uncooperative executor cannot turn a refused ACK into success.
						return &ExecuteResponse{Status: "completed", Content: "ignored refusal"}, nil
					}
					if scenario == "repeated" {
						_ = emit(&Event{Type: "session_created", SessionId: "original-session"})
					}
				}
				effects.Add(1)
				return &ExecuteResponse{Status: "completed", Content: "completed",
					SessionId: "original-session"}, nil
			}})
			_, err := client.ExecuteWithSessionInput(context.Background(), descriptor(caps...), request(),
				func(context.Context, *Event) error { return nil }, nil, nil,
				func(context.Context, string) ([]*ContextInput, error) {
					if scenario == "refused" {
						return nil, errors.New("original input denied")
					}
					return []*ContextInput{input}, nil
				})
			if err == nil || (scenario == "refused" || scenario == "early-text") && effects.Load() != 0 {
				t.Fatal("invalid session input became execution/success", effects.Load(), err)
			}
		})
	}
}
