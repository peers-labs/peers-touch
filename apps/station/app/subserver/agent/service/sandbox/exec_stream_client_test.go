package sandbox

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/internal/sandboxprov"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
)

// The transport test uses the actual HTTP handler and client over TCP. It is
// not a live Docker/vendor acceptance: only the backend is a protocol fixture.
type duplexBackend struct {
	stopped chan struct{}
}

func (backend duplexBackend) ExecStream(
	ctx context.Context, request sandboxprov.ExecRequest, input io.ReadCloser, sink sandboxprov.ExecStreamSink,
) (*sandboxprov.ExecResult, error) {
	defer close(backend.stopped)
	defer input.Close()
	if request.SandboxRef != "owned" || request.Command != "native-cli" {
		return nil, errors.New("unexpected launch identity")
	}
	if err := sink(ctx, "stdout", []byte("approval-request\n")); err != nil {
		return nil, err
	}
	line, err := bufio.NewReader(input).ReadString('\n')
	if err != nil || line != "approved\n" {
		return nil, errors.New("missing response to the original request")
	}
	if err := sink(ctx, "stderr", []byte("separate diagnostic\n")); err != nil {
		return nil, err
	}
	if err := sink(ctx, "stdout", []byte("completed\n")); err != nil {
		return nil, err
	}
	return &sandboxprov.ExecResult{ExitCode: 7}, nil
}

func TestProvisionerNativeHTTPDuplex(t *testing.T) {
	backend := duplexBackend{stopped: make(chan struct{})}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer exact-secret" {
			t.Error("stream did not preserve original bearer auth")
		}
		sandboxprov.ExecStreamHandler(backend).ServeHTTP(w, r)
	}))
	defer srv.Close()
	client := NewHTTPClient(srv.URL, time.Second).WithBearerToken("exact-secret")
	asked := make(chan struct{})
	var stdout, stderr bytes.Buffer
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := client.ExecStream(ctx, ExecCall{SandboxRef: "owned", Command: "native-cli", Cwd: "/workspace"},
		func(ctx context.Context, input io.Writer) error {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-asked:
			}
			if _, err := io.WriteString(input, "approved\n"); err != nil {
				return err
			}
			// A real protocol producer waits for the next native request.
			// Terminal output must stop and join it without requiring EOF.
			<-ctx.Done()
			return ctx.Err()
		},
		func(_ context.Context, kind string, data []byte) error {
			if kind == "stderr" {
				stderr.Write(data)
			} else {
				stdout.Write(data)
				if string(data) == "approval-request\n" {
					close(asked)
				}
			}
			return nil
		})
	if err != nil || out == nil || out.ExitCode != 7 ||
		stdout.String() != "approval-request\ncompleted\n" || stderr.String() != "separate diagnostic\n" {
		t.Fatalf("result=%+v stdout=%q stderr=%q err=%v", out, stdout.String(), stderr.String(), err)
	}
	select {
	case <-backend.stopped:
	default:
		t.Fatal("terminal result preceded backend release")
	}
}

func TestProvisionerStreamNeverInventsCleanup(t *testing.T) {
	for _, response := range []string{
		`{"sequence":1,"type":"stdout","data":"aGVsbG8="}` + "\n",
		`{"sequence":2,"type":"exit","result":{"exit_code":0}}` + "\n",
		`{"sequence":1,"type":"error","error":"cleanup_unconfirmed"}` + "\n",
		`{"sequence":1,"type":"exit"}` + "\n",
		`{"sequence":1,"type":"stdin_ack","input_sequence":1}` + "\n",
		`{"sequence":1,"type":"exit","input_sequence":1,"result":{"exit_code":0}}` + "\n",
	} {
		t.Run(strings.TrimSpace(response), func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_ = http.NewResponseController(w).EnableFullDuplex()
				_, _ = io.WriteString(w, response)
			}))
			defer srv.Close()
			_, err := NewHTTPClient(srv.URL, time.Second).ExecStream(context.Background(),
				ExecCall{Command: "native-cli"}, nil, func(context.Context, string, []byte) error { return nil })
			if !errors.Is(err, ErrStreamCleanupUnconfirmed) {
				t.Fatalf("lost/invalid terminal result = %v", err)
			}
		})
	}
}

type streamingFakeClient struct {
	fakeClient
	streamCalls int
	lastCall    ExecCall
}

func (client *streamingFakeClient) ExecStream(_ context.Context, call ExecCall, _ StreamInput, _ StreamSink) (*ExecOutcome, error) {
	client.streamCalls++
	client.lastCall = call
	return &ExecOutcome{ExitCode: 0}, nil
}

func TestNativeStreamUsesOriginalAllocationOwner(t *testing.T) {
	client := &streamingFakeClient{fakeClient: fakeClient{probeOK: true}}
	executor, store := newTestExecutor(client)
	seedSandbox(t, store, "owned", "actor", StateAllocated)
	seedSandbox(t, store, "foreign", "other", StateAllocated)
	seedSandbox(t, store, "released", "actor", StateReleased)
	for _, tuple := range []struct{ actor, agent, ref string }{
		{"actor", "g", "foreign"}, {"actor", "g", "released"},
		{"actor", "wrong-agent", "owned"}, {"actor", "g", "missing"},
	} {
		_, err := executor.RunStream(context.Background(), tuple.actor, tuple.agent, placementFor(tuple.ref),
			ExecCall{Command: "native-cli"}, nil, nil)
		if bizErr(t, err).Code != errcode.AgentSandboxExecutionTargetForbidden || client.allocCalls != 0 || client.streamCalls != 0 {
			t.Fatalf("foreign/stale placement executed: %+v err=%v", tuple, err)
		}
	}
	_, err := executor.RunStream(context.Background(), "actor", "g", placementFor("owned"),
		ExecCall{SandboxRef: "request-cannot-substitute-ref", Command: "native-cli"}, nil, nil)
	if err != nil || client.streamCalls != 1 || client.lastCall.SandboxRef != "owned" || client.lastCall.Cwd != "/workspace" {
		t.Fatalf("original allocation launch=%+v calls=%d err=%v", client.lastCall, client.streamCalls, err)
	}
}

// A consumer failure still needs the original owner's terminal receipt.
func TestProvisionerStreamConsumerFailureCancelsInput(t *testing.T) {
	var once sync.Once
	disconnected := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = http.NewResponseController(w).EnableFullDuplex()
		defer once.Do(func() { close(disconnected) })
		_ = json.NewEncoder(w).Encode(execStreamFrame{Sequence: 1, Type: "stdout", Data: []byte("ask")})
		_ = http.NewResponseController(w).Flush()
		_, _ = io.Copy(io.Discard, r.Body)
	}))
	defer srv.Close()
	expected := errors.New("consumer failure")
	_, err := NewHTTPClient(srv.URL, time.Second).ExecStream(context.Background(),
		ExecCall{Command: "native-cli"},
		func(ctx context.Context, _ io.Writer) error { <-ctx.Done(); return ctx.Err() },
		func(context.Context, string, []byte) error { return expected })
	if !errors.Is(err, expected) || !errors.Is(err, ErrStreamCleanupUnconfirmed) {
		t.Fatalf("consumer failure=%v", err)
	}
	select {
	case <-disconnected:
	case <-time.After(time.Second):
		t.Fatal("network producer was left alive")
	}
}

type cancelStreamBackend struct {
	stopped      chan struct{}
	stdinClosed  chan struct{}
	readInput    bool
	cleanupError bool
}

func (backend cancelStreamBackend) ExecStream(
	ctx context.Context, _ sandboxprov.ExecRequest, input io.ReadCloser, sink sandboxprov.ExecStreamSink,
) (*sandboxprov.ExecResult, error) {
	defer close(backend.stopped)
	defer input.Close()
	if err := sink(ctx, "stdout", []byte("running")); err != nil {
		return nil, err
	}
	if backend.readInput {
		if _, err := io.Copy(io.Discard, input); err != nil {
			return nil, err
		}
		close(backend.stdinClosed)
	}
	<-ctx.Done()
	if backend.cleanupError {
		return nil, errors.Join(ctx.Err(), sandboxprov.ErrCleanupUnconfirmed)
	}
	return nil, ctx.Err()
}

func TestProvisionerCancellationRetainsOriginalCleanupReceipt(t *testing.T) {
	for _, cleanupError := range []bool{false, true} {
		t.Run(map[bool]string{false: "confirmed", true: "unconfirmed"}[cleanupError], func(t *testing.T) {
			backend := cancelStreamBackend{stopped: make(chan struct{}), cleanupError: cleanupError}
			srv := httptest.NewServer(sandboxprov.ExecStreamHandler(backend))
			defer srv.Close()
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			producerEnded := make(chan struct{})
			_, err := NewHTTPClient(srv.URL, time.Second).ExecStream(ctx, ExecCall{SandboxRef: "owned", Command: "native-cli"},
				func(ctx context.Context, _ io.Writer) error {
					defer close(producerEnded)
					<-ctx.Done()
					return ctx.Err()
				},
				func(context.Context, string, []byte) error { cancel(); return nil })
			if !errors.Is(err, context.Canceled) || errors.Is(err, ErrStreamCleanupUnconfirmed) != cleanupError {
				t.Fatalf("cancel lost the original cleanup result: %v", err)
			}
			select {
			case <-backend.stopped:
			default:
				t.Fatal("cancellation returned before remote cleanup")
			}
			select {
			case <-producerEnded:
			default:
				t.Fatal("cancellation did not join its input producer")
			}
		})
	}
}

func TestProvisionerCancellationAfterNativeStdinEOF(t *testing.T) {
	backend := cancelStreamBackend{
		stopped: make(chan struct{}), stdinClosed: make(chan struct{}), readInput: true,
	}
	srv := httptest.NewServer(sandboxprov.ExecStreamHandler(backend))
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() { <-backend.stdinClosed; cancel() }()
	_, err := NewHTTPClient(srv.URL, time.Second).ExecStream(ctx, ExecCall{SandboxRef: "owned", Command: "native-cli"},
		func(_ context.Context, input io.Writer) error {
			_, err := io.WriteString(input, "initial-request\n")
			return err
		}, func(context.Context, string, []byte) error { return nil })
	if !errors.Is(err, context.Canceled) || errors.Is(err, ErrStreamCleanupUnconfirmed) {
		t.Fatalf("stdin EOF destroyed cancellation authority: %v", err)
	}
}

func TestProvisionerConsumerFailureUsesConfirmedCancellation(t *testing.T) {
	backend := cancelStreamBackend{stopped: make(chan struct{})}
	srv := httptest.NewServer(sandboxprov.ExecStreamHandler(backend))
	defer srv.Close()
	expected := errors.New("original consumer rejected event")
	_, err := NewHTTPClient(srv.URL, time.Second).ExecStream(context.Background(),
		ExecCall{SandboxRef: "owned", Command: "native-cli"}, nil,
		func(context.Context, string, []byte) error { return expected })
	if !errors.Is(err, expected) || errors.Is(err, ErrStreamCleanupUnconfirmed) {
		t.Fatalf("consumer cause/cleanup proof lost: %v", err)
	}
}

func TestProvisionerStalledNativeInputCannotHideCancellation(t *testing.T) {
	backend := cancelStreamBackend{stopped: make(chan struct{})}
	srv := httptest.NewServer(sandboxprov.ExecStreamHandler(backend))
	defer srv.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	_, err := NewHTTPClient(srv.URL, time.Second).ExecStream(ctx,
		ExecCall{SandboxRef: "owned", Command: "native-cli"},
		func(ctx context.Context, input io.Writer) error {
			// The backend deliberately never reads stdin or acknowledges it.
			_, err := input.Write(bytes.Repeat([]byte("x"), 64*1024))
			return err
		}, func(context.Context, string, []byte) error { cancel(); return nil })
	if !errors.Is(err, context.Canceled) || errors.Is(err, ErrStreamCleanupUnconfirmed) {
		t.Fatalf("blocked native stdin prevented remote cancellation: %v", err)
	}
}

func TestProvisionerCancellationWithoutReceiptIsBoundedAndUnconfirmed(t *testing.T) {
	disconnected := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(disconnected)
		_ = http.NewResponseController(w).EnableFullDuplex()
		_ = json.NewEncoder(w).Encode(execStreamFrame{Sequence: 1, Type: "stdout", Data: []byte("running")})
		_ = http.NewResponseController(w).Flush()
		_, _ = io.Copy(io.Discard, r.Body)
		// Simulate an owner unable to prove cleanup. EOF is not a receipt.
		<-r.Context().Done()
	}))
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := time.Now()
	_, err := NewHTTPClient(server.URL, time.Second).ExecStream(ctx,
		ExecCall{SandboxRef: "owned", Command: "native-cli"}, nil,
		func(context.Context, string, []byte) error { cancel(); return nil })
	if !errors.Is(err, context.Canceled) || !errors.Is(err, ErrStreamCleanupUnconfirmed) || time.Since(started) > 7*time.Second {
		t.Fatalf("missing remote cleanup receipt: elapsed=%s err=%v", time.Since(started), err)
	}
	select {
	case <-disconnected:
	case <-time.After(time.Second):
		t.Fatal("receipt timeout retained the network producer")
	}
}
