package runtimev1

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"go.uber.org/goleak"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestMain(m *testing.M) { goleak.VerifyTestMain(m) }

type peerTransport struct{ *pluginrpc.Peer }

func (p peerTransport) OnMethod(method string, h pluginrpc.RequestHandler) { p.Handle(method, h) }

type testExecutor struct {
	capabilities []string
	execute      func(context.Context, *ExecuteRequest, func(*Event) error) (*ExecuteResponse, error)
}

func (e testExecutor) Describe(context.Context, *DescribeRequest) (*DescribeResponse, error) {
	return descriptor(e.capabilities...), nil
}
func (e testExecutor) Execute(ctx context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
	return e.execute(ctx, req, emit)
}
func descriptor(extra ...string) *DescribeResponse {
	return &DescribeResponse{Protocol: Protocol, PluginId: "native-test", Version: "1",
		Capabilities: append([]string{"execute", "cancel"}, extra...)}
}

func TestNativeAccountDescriptorConfinesDeclaredConfiguration(t *testing.T) {
	d := descriptor()
	d.NativeAccountPaths = []string{"config/native-test/auth.json", "data/native-test/settings.json"}
	d.NativeAccountRequired = true
	if err := ValidateDescriptor(d); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"../auth.json", "/auth.json", "config/../auth.json",
		"home/.bashrc", "home/.ssh/id_rsa", "codex/sessions/account.json",
		"data/native-test/history/log.json", "workspace/account.json", "config\\auth.json"} {
		bad := proto.Clone(d).(*DescribeResponse)
		bad.NativeAccountPaths = []string{name}
		if err := ValidateDescriptor(bad); err == nil {
			t.Fatalf("unsafe account declaration admitted: %q", name)
		}
	}
	d.NativeAccountPaths = []string{"config/test/auth.json", "config/test/auth.json"}
	if err := ValidateDescriptor(d); err == nil {
		t.Fatal("duplicate account declaration admitted")
	}
	d.NativeAccountPaths = nil
	if err := ValidateDescriptor(d); err == nil {
		t.Fatal("required account admitted without paths")
	}
}

func TestNativeActivityCapabilitiesRequireOriginalSessionAdmission(t *testing.T) {
	for _, capability := range []string{"native_approval", "native_outputs"} {
		t.Run(capability, func(t *testing.T) {
			for _, missing := range []string{"stream", "native_tools", "native_resume"} {
				capabilities := []string{capability}
				for _, required := range []string{"stream", "native_tools", "native_resume"} {
					if required != missing {
						capabilities = append(capabilities, required)
					}
				}
				if err := ValidateDescriptor(descriptor(capabilities...)); err == nil {
					t.Fatalf("%s admitted without %s", capability, missing)
				}
			}
			d := descriptor("stream", "native_tools", "native_resume", capability)
			if err := ValidateDescriptor(d); err != nil {
				t.Fatal("complete native session capability refused", err)
			}
		})
	}
}

func TestNativeOutputActivityUsesItsAdmittedOriginalSession(t *testing.T) {
	capabilities := []string{"stream", "native_tools", "native_resume", "native_outputs"}
	observed := false
	client := pair(t, testExecutor{capabilities: capabilities,
		execute: func(_ context.Context, _ *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
			if err := emit(&Event{Type: "session_created", SessionId: "original-session"}); err != nil {
				return nil, err
			}
			activity := outputReadRequest().Activity
			if err := emit(&Event{Type: "tool_activity", Activity: activity}); err != nil {
				return nil, err
			}
			return &ExecuteResponse{Status: "completed", SessionId: "original-session", Content: "original completion"}, nil
		},
	})
	_, err := client.Execute(context.Background(), descriptor(capabilities...), request(),
		func(_ context.Context, event *Event) error {
			if event.Type == "tool_activity" {
				observed = true
				if !proto.Equal(event.Activity, outputReadRequest().Activity) {
					t.Error("native output changed its original session or bytes")
				}
			}
			return nil
		})
	if err != nil || !observed {
		t.Fatal("admitted native output could not traverse original Execute", err)
	}
}
func request() *ExecuteRequest {
	return &ExecuteRequest{RequestId: "task", Prompt: "current input", Workspace: "/private/workspace",
		Connection: &Connection{},
		Identity: &ExecutionIdentity{ActorPtid: "actor", AgentId: "agent", ConversationId: "conversation",
			TurnId: "turn", AttemptId: "attempt", RecordId: "original-record", ConfigVersion: "3",
			AdapterId: "native-test", AdapterVersion: "1", TargetId: "default", BindingEpoch: 2}}
}
func pair(t *testing.T, executor Executor) *Client {
	t.Helper()
	host, plugin := net.Pipe()
	peer := pluginrpc.NewPeer(host, host, 8)
	done := make(chan struct{}, 2)
	go func() { _ = peer.Serve(context.Background()); done <- struct{}{} }()
	go func() { _ = Serve(context.Background(), plugin, plugin, executor); done <- struct{}{} }()
	t.Cleanup(func() {
		peer.Close()
		plugin.Close()
		for i := 0; i < 2; i++ {
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Error("runtime SDK did not stop")
			}
		}
	})
	return NewClient(peerTransport{peer})
}

func TestExecuteUsesNativeIdentityAndLateOptionalSession(t *testing.T) {
	for _, session := range []bool{false, true} {
		t.Run(map[bool]string{true: "late-session", false: "no-session"}[session], func(t *testing.T) {
			caps := []string{"stream", "native_tools"}
			if session {
				caps = append(caps, "native_resume")
			}
			client := pair(t, testExecutor{capabilities: caps, execute: func(_ context.Context, req *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
				if req.NativeModel != "" || req.Identity.RecordId != "original-record" || req.Identity.BindingEpoch != 2 {
					t.Error("native selection was replaced by model configuration")
				}
				for _, event := range []*Event{{Type: "text_delta", Content: "native-"},
					{Type: "tool_activity", Activity: &ToolActivity{Id: "item", Kind: "native_tool", Status: "completed", Title: "completed tool"}}} {
					if err := emit(event); err != nil {
						return nil, err
					}
				}
				handle := ""
				if session {
					handle = "native-session"
					if err := emit(&Event{Type: "session_created", SessionId: handle}); err != nil {
						return nil, err
					}
				}
				if err := emit(&Event{Type: "text_delta", Content: "result"}); err != nil {
					return nil, err
				}
				return &ExecuteResponse{Content: "native-result", SessionId: handle, Status: "completed"}, nil
			}})
			d, err := client.Describe(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			sequence := uint64(0)
			out, err := client.Execute(context.Background(), d, request(), func(_ context.Context, event *Event) error {
				sequence++
				if event.Sequence != sequence || event.RequestId != "task" {
					t.Error("runtime event identity lost")
				}
				return nil
			})
			if err != nil || out.Content != "native-result" {
				t.Fatalf("native result: %+v %v", out, err)
			}
		})
	}
}

func TestReviewUsesExecuteWithBoundedNativeChannel(t *testing.T) {
	d := descriptor("native_review")
	client := pair(t, testExecutor{capabilities: []string{"native_review"}, execute: func(_ context.Context, req *ExecuteRequest, _ func(*Event) error) (*ExecuteResponse, error) {
		if req.Review == nil || req.SessionId != "" || req.Review.MaxToolCalls != 8 ||
			req.Environment[req.Review.TokenEnv] != "private-token" {
			t.Error("detached native review identity or channel lost")
		}
		return &ExecuteResponse{Content: "review-complete", Status: "completed"}, nil
	}})
	req := request()
	req.Environment = map[string]string{"PRIVATE_TOKEN": "private-token"}
	req.Review = &ReviewChannel{ReviewId: "review", McpUrl: "http://127.0.0.1/mcp", TokenEnv: "PRIVATE_TOKEN", MaxToolCalls: 8}
	if _, err := client.Execute(context.Background(), d, req, nil); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*ExecuteRequest){
		func(r *ExecuteRequest) { r.Review.MaxToolCalls = 9 },
		func(r *ExecuteRequest) { r.SessionId = "foreground-session" },
		func(r *ExecuteRequest) { r.Environment = nil },
	} {
		invalid := proto.Clone(req).(*ExecuteRequest)
		mutate(invalid)
		if _, err := client.Execute(context.Background(), d, invalid, nil); err == nil {
			t.Fatal("invalid native review admitted")
		}
	}
}

func TestRuntimeWirePreservesTypedSourceAndRejectsExpiredCredentials(t *testing.T) {
	source := &providerv1.Credential{Kind: "bytecloud_jwt", Value: "original-source",
		Fields: map[string]string{"region": "cn"}, ExpiresAt: time.Now().Add(time.Minute).Unix()}
	calls := 0
	client := pair(t, testExecutor{execute: func(_ context.Context, req *ExecuteRequest, _ func(*Event) error) (*ExecuteResponse, error) {
		if !proto.Equal(req.Connection.Credential, source) {
			t.Error("Runtime wire lost typed credential metadata")
		}
		calls++
		return &ExecuteResponse{Content: "typed-source-kept", Status: "completed"}, nil
	}})
	req := request()
	req.Connection.Credential = proto.Clone(source).(*providerv1.Credential)
	if _, err := client.Execute(context.Background(), descriptor(), req, nil); err != nil {
		t.Fatal(err)
	}
	req.Connection.Credential.ExpiresAt = time.Now().Add(-time.Minute).Unix()
	if _, err := client.Execute(context.Background(), descriptor(), req, nil); err == nil || calls != 1 {
		t.Fatal("expired source reached the plugin")
	}
}

func TestCallbackRefusalAndCancelStopActualExecution(t *testing.T) {
	for _, callback := range []bool{true, false} {
		t.Run(map[bool]string{true: "callback", false: "cancel"}[callback], func(t *testing.T) {
			started, stopped := make(chan struct{}), make(chan struct{})
			client := pair(t, testExecutor{capabilities: []string{"stream"}, execute: func(ctx context.Context, _ *ExecuteRequest, emit func(*Event) error) (*ExecuteResponse, error) {
				close(started)
				if callback {
					_ = emit(&Event{Type: "text_delta", Content: "part"})
				}
				<-ctx.Done()
				close(stopped)
				return nil, ctx.Err()
			}})
			done := make(chan error, 1)
			failure := errors.New("consumer refused")
			var sink EventSink
			if callback {
				sink = func(context.Context, *Event) error { return failure }
			}
			go func() {
				_, err := client.Execute(context.Background(), descriptor("stream"), request(), sink)
				done <- err
			}()
			<-started
			if !callback {
				if _, err := client.Execute(context.Background(), descriptor("stream"), request(), nil); err == nil {
					t.Fatal("duplicate runtime request admitted")
				}
				if result, err := client.Cancel(context.Background(), "task"); err != nil || !result.Cancelled {
					t.Fatalf("cancel: %+v %v", result, err)
				}
			}
			select {
			case err := <-done:
				if err == nil || (callback && !errors.Is(err, failure)) {
					t.Fatalf("refusal lost: %v", err)
				}
			case <-time.After(time.Second):
				t.Fatal("execution cancellation blocked")
			}
			<-stopped
		})
	}
}

func TestRejectsInvalidEventsAndTerminalResult(t *testing.T) {
	for _, scenario := range []string{"null", "status", "empty", "text", "sequence", "session", "foreign-tool"} {
		t.Run(scenario, func(t *testing.T) {
			host, plugin := net.Pipe()
			left, right := pluginrpc.NewPeer(host, host, 8), pluginrpc.NewPeer(plugin, plugin, 8)
			client := NewClient(peerTransport{left})
			right.Handle(MethodExecute, func(ctx context.Context, raw json.RawMessage) (any, error) {
				req := &ExecuteRequest{}
				if err := protojson.Unmarshal(raw, req); err != nil {
					return nil, err
				}
				event := &Event{RequestId: req.RequestId, Sequence: 1, Type: "text_delta", Content: "streamed"}
				switch scenario {
				case "sequence":
					event.Sequence = 2
				case "session":
					event.Type, event.SessionId = "session_created", "replaced-session"
				case "foreign-tool":
					event.Type = "tool_call"
				}
				if scenario == "text" || scenario == "sequence" || scenario == "session" || scenario == "foreign-tool" {
					body, _ := marshal(event)
					_, _ = right.Call(ctx, MethodEvent, body)
				}
				if scenario == "null" {
					return nil, nil
				}
				out := &ExecuteResponse{Content: "final", SessionId: req.SessionId, Status: "completed"}
				if scenario == "status" {
					out.Status = "running"
				}
				if scenario == "empty" {
					out.Content = ""
				}
				return marshal(out)
			})
			done := make(chan struct{}, 2)
			go func() { _ = left.Serve(context.Background()); done <- struct{}{} }()
			go func() { _ = right.Serve(context.Background()); done <- struct{}{} }()
			t.Cleanup(func() { left.Close(); right.Close(); <-done; <-done })
			req := request()
			req.SessionId = "original-session"
			if _, err := client.Execute(context.Background(), descriptor("stream", "native_resume"), req, func(context.Context, *Event) error { return nil }); err == nil {
				t.Fatal("invalid native result accepted")
			}
		})
	}
}

func TestCancelWaitsForNativeResourceRelease(t *testing.T) {
	started, cleaning, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	client := pair(t, testExecutor{execute: func(ctx context.Context, _ *ExecuteRequest, _ func(*Event) error) (*ExecuteResponse, error) {
		close(started)
		<-ctx.Done()
		close(cleaning)
		<-release
		return nil, ctx.Err()
	}})
	done := make(chan error, 1)
	go func() { _, err := client.Execute(context.Background(), descriptor(), request(), nil); done <- err }()
	<-started
	cancelled := make(chan error, 1)
	go func() { _, err := client.Cancel(context.Background(), "task"); cancelled <- err }()
	<-cleaning
	select {
	case err := <-cancelled:
		t.Fatal("cancel acknowledged before native resources released", err)
	default:
	}
	close(release)
	if err := <-cancelled; err != nil {
		t.Fatal(err)
	}
	if err := <-done; err == nil {
		t.Fatal("cancelled native task returned success")
	}
}

func TestUncooperativeCancellationRequiresProcessStop(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	client := pair(t, testExecutor{execute: func(context.Context, *ExecuteRequest, func(*Event) error) (*ExecuteResponse, error) {
		close(started)
		<-release
		return &ExecuteResponse{Content: "too late", Status: "completed"}, nil
	}})
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { _, err := client.Execute(ctx, descriptor(), request(), nil); done <- err }()
	<-started
	stop()
	select {
	case err := <-done:
		if !errors.Is(err, ErrCancellationUnconfirmed) {
			t.Fatalf("unreleased native task was treated as cancelled: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("uncooperative cancellation blocked the host")
	}
	close(release)
}
