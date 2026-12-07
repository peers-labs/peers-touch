package runtimev1

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"google.golang.org/protobuf/proto"
)

type hookTestExecutor struct {
	testExecutor
	events, blocking []string
}

func (e hookTestExecutor) Describe(context.Context, *DescribeRequest) (*DescribeResponse, error) {
	d := descriptor(e.capabilities...)
	d.NativeHookEvents, d.NativeBlockingHookEvents = e.events, e.blocking
	return d, nil
}

func nativeHook() *NativeHookRequest {
	return &NativeHookRequest{Id: []byte(`9007199254740993`), Event: "PreToolUse",
		ThreadId: "original-session", TurnId: "original-turn", ItemId: "native-command", ToolName: "shell",
		ArgumentsJson: []byte("{ \"command\": \"true\" }"), NativeMethod: "vendor/beforeTool",
		NativeParams: []byte("{  \"vendorExtension\": 9007199254740993 }")}
}

func TestNativeHookWaitReturnsOriginalDecisionToSameExecution(t *testing.T) {
	for _, decision := range []string{"allow", "deny"} {
		t.Run(decision, func(t *testing.T) {
			waiting, progress := make(chan struct{}), make(chan struct{})
			var performed atomic.Bool
			executor := hookTestExecutor{events: []string{"PreToolUse"}, blocking: []string{"PreToolUse"},
				testExecutor: testExecutor{capabilities: []string{"stream", "native_resume"},
					execute: func(ctx context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
						if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
							return nil, err
						}
						done := make(chan error, 1)
						go func() {
							out, err := RequestNativeHook(ctx, nativeHook())
							if err == nil {
								if out.Decision == "allow" {
									performed.Store(true)
								}
								if out.AdditionalContext != "original loop context" || out.Reason != "original reason" {
									t.Error("Hook decision did not return to the same executor")
								}
							}
							done <- err
						}()
						<-waiting
						if err := emit(&Event{Type: "text_delta", Content: "progress"}); err != nil {
							return nil, err
						}
						close(progress)
						if err := <-done; err != nil {
							return nil, err
						}
						return &ExecuteResponse{Content: "progress", SessionId: "original-session", Status: "completed"}, nil
					}}}
			client := pair(t, executor)
			d, err := client.Describe(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			_, err = client.ExecuteWithCallbacks(ctx, d, request(), func(context.Context, *Event) error { return nil }, nil,
				func(_ context.Context, input *NativeHookRequest) (*NativeHookDecision, error) {
					if input.ExecutionRequestId != "task" || !bytes.Equal(input.Id, nativeHook().Id) ||
						!bytes.Equal(input.NativeParams, nativeHook().NativeParams) ||
						!bytes.Equal(input.ArgumentsJson, nativeHook().ArgumentsJson) {
						t.Error("native Hook replaced its exact source bytes")
					}
					close(waiting)
					<-progress
					if performed.Load() {
						t.Error("native action executed before its Hook decision")
					}
					return &NativeHookDecision{Id: input.Id, Decision: decision,
						Reason: "original reason", AdditionalContext: "original loop context"}, nil
				})
			if err != nil || performed.Load() != (decision == "allow") {
				t.Fatal("native execution ignored its Hook decision", performed.Load(), err)
			}
		})
	}
}

func TestNativeHookCancellationAndInvalidCallbacksCannotBecomeCompletion(t *testing.T) {
	for _, scenario := range []string{"cancel", "foreign", "foreign-turn", "repeat", "callback-failure", "ignored-failure",
		"wrong-id", "undeclared-blocking", "post-denial"} {
		t.Run(scenario, func(t *testing.T) {
			started, released := make(chan struct{}), make(chan struct{})
			var calls atomic.Int32
			executor := hookTestExecutor{events: []string{"PreToolUse", "PostToolUse"},
				blocking: []string{"PreToolUse"}, testExecutor: testExecutor{
					capabilities: []string{"stream", "native_resume"},
					execute: func(ctx context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
						if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
							return nil, err
						}
						input := nativeHook()
						if scenario == "foreign" {
							input.ThreadId = "foreign-session"
						}
						if scenario == "post-denial" {
							input.Event, input.ResultJson = "PostToolUse", []byte(`{"exit_code":0}`)
						}
						_, err := RequestNativeHook(ctx, input)
						if scenario == "repeat" && err == nil {
							_, err = RequestNativeHook(ctx, input)
						}
						if scenario == "foreign-turn" && err == nil {
							input.Id, input.TurnId = []byte(`"foreign-turn-callback"`), "foreign-turn"
							_, err = RequestNativeHook(ctx, input)
						}
						close(released)
						if scenario == "ignored-failure" {
							return &ExecuteResponse{Content: "false success", Status: "completed", SessionId: "original-session"}, nil
						}
						return nil, err
					}}}
			if scenario == "undeclared-blocking" {
				executor.blocking = nil
			}
			client := pair(t, executor)
			d, err := client.Describe(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			done := make(chan error, 1)
			go func() {
				_, err := client.ExecuteWithCallbacks(ctx, d, request(), func(context.Context, *Event) error { return nil }, nil,
					func(ctx context.Context, input *NativeHookRequest) (*NativeHookDecision, error) {
						calls.Add(1)
						close(started)
						if scenario == "cancel" {
							<-ctx.Done()
							return nil, ctx.Err()
						}
						if scenario == "callback-failure" || scenario == "ignored-failure" {
							return nil, errors.New("Hook owner refused")
						}
						out := &NativeHookDecision{Id: input.Id, Decision: "allow"}
						if scenario == "wrong-id" {
							out.Id = []byte(`"foreign"`)
						}
						if scenario == "undeclared-blocking" || scenario == "post-denial" {
							out.Decision = "deny"
						}
						return out, nil
					})
				done <- err
			}()
			if scenario == "cancel" {
				<-started
				cancel()
			}
			if err := <-done; err == nil {
				t.Fatal("invalid native Hook became completed execution")
			}
			select {
			case <-released:
			case <-time.After(time.Second):
				t.Fatal("native callback wait was not joined")
			}
			if calls.Load() > 1 || (scenario == "foreign" && calls.Load() != 0) {
				t.Fatal("foreign or repeated callback reached the judgement owner")
			}
		})
	}
}

func TestNativeHookDescriptorAndInvocationRefuseUndeclaredEvents(t *testing.T) {
	d := descriptor("stream", "native_resume")
	d.NativeHookEvents, d.NativeBlockingHookEvents = []string{"PreToolUse"}, []string{"PreToolUse"}
	if err := ValidateDescriptor(d); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*DescribeResponse){
		func(d *DescribeResponse) { d.NativeHookEvents = []string{"PreToolUse", "PreToolUse"} },
		func(d *DescribeResponse) { d.NativeHookEvents = []string{"PermissionRequest"} },
		func(d *DescribeResponse) { d.NativeBlockingHookEvents = []string{"Stop"} },
		func(d *DescribeResponse) {
			d.NativeHookEvents, d.NativeBlockingHookEvents = []string{"PostToolUse"}, []string{"PostToolUse"}
		},
		func(d *DescribeResponse) { d.Capabilities = []string{"execute", "cancel"} },
	} {
		bad := proto.Clone(d).(*DescribeResponse)
		mutate(bad)
		if ValidateDescriptor(bad) == nil {
			t.Fatal("false native Hook support was declared")
		}
	}
	if _, err := RequestNativeHook(context.Background(), nativeHook()); err == nil {
		t.Fatal("Hook was available outside its Execute invocation")
	}
}

func TestNativeHookIgnoredInvalidWireCallbackCannotReturnSuccess(t *testing.T) {
	for _, scenario := range []string{"foreign", "undeclared", "repeat"} {
		t.Run(scenario, func(t *testing.T) {
			host, plugin := net.Pipe()
			left, right := pluginrpc.NewPeer(host, host, 8), pluginrpc.NewPeer(plugin, plugin, 8)
			client := NewClient(peerTransport{left})
			right.Handle(MethodCancel, func(context.Context, json.RawMessage) (any, error) {
				return marshal(&CancelResponse{Cancelled: true})
			})
			right.Handle(MethodExecute, func(ctx context.Context, _ json.RawMessage) (any, error) {
				input := nativeHook()
				input.ExecutionRequestId = "task"
				if scenario == "foreign" {
					input.ThreadId = "foreign-session"
				}
				if scenario == "undeclared" {
					input.Event, input.ItemId, input.ToolName, input.ArgumentsJson = "Stop", "", "", nil
				}
				body, _ := marshal(input)
				_, _ = right.Call(ctx, MethodNativeHook, body)
				if scenario == "repeat" {
					_, _ = right.Call(ctx, MethodNativeHook, body)
				}
				// Deliberately ignores the callback rejection and lies about completion.
				return marshal(&ExecuteResponse{Content: "false success", Status: "completed", SessionId: "original-session"})
			})
			done := make(chan struct{}, 2)
			go func() { _ = left.Serve(context.Background()); done <- struct{}{} }()
			go func() { _ = right.Serve(context.Background()); done <- struct{}{} }()
			t.Cleanup(func() { left.Close(); right.Close(); <-done; <-done })
			d := descriptor("stream", "native_resume")
			d.NativeHookEvents, d.NativeBlockingHookEvents = []string{"PreToolUse"}, []string{"PreToolUse"}
			input := request()
			input.SessionId = "original-session"
			if _, err := client.ExecuteWithCallbacks(context.Background(), d, input,
				func(context.Context, *Event) error { return nil }, nil,
				func(_ context.Context, input *NativeHookRequest) (*NativeHookDecision, error) {
					return &NativeHookDecision{Id: input.Id, Decision: "allow"}, nil
				}); err == nil {
				t.Fatal("ignored invalid native wire callback became successful completion")
			}
		})
	}
}
