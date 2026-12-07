package runtimev1

import (
	"bytes"
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
)

func nativeApproval() *NativeApprovalRequest {
	return &NativeApprovalRequest{Id: []byte(`9007199254740993`), Method: "vendor/command/permission",
		ThreadId: "original-session", TurnId: "original-turn", ItemId: "command",
		Params: []byte("{  \"vendorExtension\": 9007199254740993 }"), Kind: "command_execution"}
}

func TestNativeApprovalWaitPreservesProgressAndOriginalRequest(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		t.Run(map[bool]string{true: "allow", false: "deny"}[allowed], func(t *testing.T) {
			waiting, progress, decision := make(chan struct{}), make(chan struct{}), make(chan struct{})
			var performed atomic.Bool
			executor := testExecutor{capabilities: []string{"stream", "native_tools", "native_resume", "native_approval"},
				execute: func(ctx context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
					if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
						return nil, err
					}
					result := make(chan error, 1)
					go func() {
						out, err := RequestNativeApproval(ctx, nativeApproval())
						if err == nil && out.Approved {
							performed.Store(true)
						}
						result <- err
					}()
					<-waiting
					if err := emit(&Event{Type: "text_delta", Content: "progress"}); err != nil {
						return nil, err
					}
					close(progress)
					if err := <-result; err != nil {
						return nil, err
					}
					return &ExecuteResponse{Content: "progress", SessionId: "original-session", Status: "completed"}, nil
				}}
			client := pair(t, executor)
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			done := make(chan error, 1)
			go func() {
				_, err := client.ExecuteWithApproval(ctx, descriptor(executor.capabilities...), request(),
					func(context.Context, *Event) error { return nil },
					func(_ context.Context, req *NativeApprovalRequest) (bool, error) {
						if req.ExecutionRequestId != "task" || !bytes.Equal(req.Params, nativeApproval().Params) ||
							!bytes.Equal(req.Id, nativeApproval().Id) {
							t.Error("original native approval bytes changed")
						}
						close(waiting)
						<-progress
						if performed.Load() {
							t.Error("native command executed before approval")
						}
						close(decision)
						return allowed, nil
					})
				done <- err
			}()
			if err := <-done; err != nil {
				t.Fatal(err)
			}
			<-decision
			if performed.Load() != allowed {
				t.Fatal("native command ignored its actual decision")
			}
		})
	}
}

func TestNativeApprovalRefusalAndCancellationJoinOriginalWait(t *testing.T) {
	for _, scenario := range []string{"cancel", "foreign", "repeat", "callback-failure", "ignored-failure"} {
		t.Run(scenario, func(t *testing.T) {
			started, released := make(chan struct{}), make(chan struct{})
			var decisions atomic.Int32
			executor := testExecutor{capabilities: []string{"stream", "native_tools", "native_resume", "native_approval"},
				execute: func(ctx context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
					if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
						return nil, err
					}
					input := nativeApproval()
					if scenario == "foreign" {
						input.ThreadId = "foreign-session"
					}
					_, err := RequestNativeApproval(ctx, input)
					if scenario == "repeat" && err == nil {
						_, err = RequestNativeApproval(ctx, input)
					}
					close(released)
					if scenario == "ignored-failure" {
						return &ExecuteResponse{Content: "false success", SessionId: "original-session", Status: "completed"}, nil
					}
					return nil, err
				}}
			client := pair(t, executor)
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			done := make(chan error, 1)
			go func() {
				_, err := client.ExecuteWithApproval(ctx, descriptor(executor.capabilities...), request(),
					func(context.Context, *Event) error { return nil },
					func(callbackCtx context.Context, _ *NativeApprovalRequest) (bool, error) {
						if decisions.Add(1) == 1 {
							close(started)
						}
						if scenario == "cancel" {
							<-callbackCtx.Done()
							return false, callbackCtx.Err()
						}
						if scenario == "callback-failure" || scenario == "ignored-failure" {
							return false, errors.New("decision refused")
						}
						return true, nil
					})
				done <- err
			}()
			if scenario == "cancel" {
				<-started
				cancel()
			}
			if err := <-done; err == nil {
				t.Fatal("invalid native approval became successful completion")
			}
			select {
			case <-released:
			case <-time.After(time.Second):
				t.Fatal("original approval wait did not release")
			}
			if (scenario == "foreign" && decisions.Load() != 0) || decisions.Load() > 1 {
				t.Fatal("foreign or repeated callback reached the decision owner")
			}
		})
	}
}

func TestNativeApprovalRequiresDeclaredInvocationChannel(t *testing.T) {
	if _, err := RequestNativeApproval(context.Background(), nativeApproval()); err == nil {
		t.Fatal("approval was available outside Execute")
	}
	client := pair(t, testExecutor{execute: func(context.Context, *ExecuteRequest, func(*Event) error) (*ExecuteResponse, error) {
		t.Fatal("unsupported interactive execution started")
		return nil, nil
	}})
	if _, err := client.ExecuteWithApproval(context.Background(), descriptor(), request(), nil,
		func(context.Context, *NativeApprovalRequest) (bool, error) { return true, nil }); err == nil {
		t.Fatal("undeclared native approval was admitted")
	}
	invalid := proto.Clone(nativeApproval()).(*NativeApprovalRequest)
	invalid.ExecutionRequestId, invalid.Id = "task", []byte("1.5")
	if validateApproval(invalid) == nil {
		t.Fatal("fractional native RPC request ID was admitted")
	}
}

func TestNativeActivityCannotReplaceItsOriginalSession(t *testing.T) {
	executor := testExecutor{capabilities: []string{"stream", "native_tools", "native_resume"},
		execute: func(ctx context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
			if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
				return nil, err
			}
			_ = emit(&Event{Type: "tool_activity", Activity: &ToolActivity{Id: "item", Kind: "native_tool",
				Status: "completed", SessionId: "foreign-session", NativeTurnId: "native-turn"}})
			return &ExecuteResponse{Content: "false success", SessionId: "original-session", Status: "completed"}, nil
		}}
	client := pair(t, executor)
	if _, err := client.Execute(context.Background(), descriptor(executor.capabilities...), request(),
		func(context.Context, *Event) error { return nil }); err == nil {
		t.Fatal("foreign native activity was accepted")
	}
}
