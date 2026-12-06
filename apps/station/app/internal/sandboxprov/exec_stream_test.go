package sandboxprov

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func dockerOutput(kind byte, data string) []byte {
	header := make([]byte, 8)
	header[0] = kind
	binary.BigEndian.PutUint32(header[4:], uint32(len(data)))
	return append(header, data...)
}

func TestDockerNativeStreamPreservesPipesAndBounds(t *testing.T) {
	raw := append(dockerOutput(1, strings.Repeat("a", streamChunkBytes+9)), dockerOutput(2, "diagnostic")...)
	var stdout, stderr bytes.Buffer
	err := readDockerStream(context.Background(), bytes.NewReader(raw), len(raw), func(_ context.Context, kind string, data []byte) error {
		if len(data) > streamChunkBytes {
			t.Fatalf("unbounded chunk: %d", len(data))
		}
		if kind == "stdout" {
			stdout.Write(data)
		} else {
			stderr.Write(data)
		}
		return nil
	})
	if err != nil || stdout.Len() != streamChunkBytes+9 || stderr.String() != "diagnostic" {
		t.Fatalf("stream stdout=%d stderr=%q err=%v", stdout.Len(), stderr.String(), err)
	}
	for _, stream := range [][]byte{
		raw[:len(raw)-1],
		dockerOutput(3, "invalid channel"),
		dockerOutput(1, strings.Repeat("x", 100)),
	} {
		if err := readDockerStream(context.Background(), bytes.NewReader(stream), 50, func(context.Context, string, []byte) error {
			t.Fatal("invalid frame must fail before delivery")
			return nil
		}); err == nil {
			t.Fatal("invalid or oversized stream accepted")
		}
	}
	errExpected := errors.New("consumer rejected output")
	if err := readDockerStream(context.Background(), bytes.NewReader(dockerOutput(1, "data")), 100,
		func(context.Context, string, []byte) error { return errExpected }); !errors.Is(err, errExpected) {
		t.Fatalf("consumer failure = %v", err)
	}
}

func TestNativeStreamGroupComesFromPrelaunchHandshake(t *testing.T) {
	group, err := readStreamGroup(bytes.NewReader(append(dockerOutput(1, "token:"), dockerOutput(1, "4567\n")...)), "token")
	if err != nil || group != 4567 {
		t.Fatalf("group=%d err=%v", group, err)
	}
	for _, data := range []string{"other:4567\n", "token:1\n", "token:-4\n", "token:4\nextra", "token:not-a-pid\n"} {
		if _, err := readStreamGroup(bytes.NewReader(dockerOutput(1, data)), "token"); err == nil {
			t.Fatalf("invalid group accepted: %q", data)
		}
	}
	if _, err := readStreamGroup(bytes.NewReader(dockerOutput(1, "token:7")), "token"); !errors.Is(err, io.EOF) {
		t.Fatalf("missing handshake end = %v", err)
	}
}

func TestNativeStreamRejectsInvalidPlacementBeforeDocker(t *testing.T) {
	backend := NewOCICLIBBackend(Policy{}).WithRunner(func(context.Context, string, ...string) ([]byte, error) {
		t.Fatal("invalid launch must not contact Docker")
		return nil, nil
	})
	for _, request := range []ExecRequest{
		{SandboxRef: "owned", Command: "native-cli", Cwd: "/etc"},
		{SandboxRef: "owned", Command: "native-cli", Cwd: "/workspace/../../etc"},
		{SandboxRef: "owned", Command: "native-cli", Stdin: []byte("ambiguous input")},
		{SandboxRef: "owned", Command: "native-cli", MaxOutputBytes: maxStreamBytes + 1},
		{Command: "native-cli"},
	} {
		if _, err := backend.ExecStream(context.Background(), request, nil,
			func(context.Context, string, []byte) error { return nil }); !errors.Is(err, ErrPolicyRejected) {
			t.Fatalf("invalid request accepted: %+v err=%v", request, err)
		}
	}
}

func TestDockerStreamStartObservesCancellation(t *testing.T) {
	client, remote := net.Pipe()
	defer client.Close()
	defer remote.Close()
	started, ended := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(ended)
		request, err := http.ReadRequest(bufio.NewReader(remote))
		if err != nil {
			return
		}
		_, _ = io.Copy(io.Discard, request.Body)
		close(started)
		var byteBuffer [1]byte
		_, _ = remote.Read(byteBuffer[:])
	}()
	engine := &dockerClient{version: "v1.43", dialer: func(context.Context) (net.Conn, error) { return client, nil }}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := engine.execStartStream(ctx, "native-exec", false)
		result <- err
	}()
	<-started
	cancel()
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("cancelled Docker start succeeded")
		}
	case <-time.After(time.Second):
		t.Fatal("Docker start ignored cancellation")
	}
	<-ended
}

type streamEngineFixture struct {
	mu       sync.Mutex
	created  execCreateBody
	creates  int
	running  bool
	failStop bool
	stopped  bool
	conn     net.Conn
}

func newStreamEngineFixture(t *testing.T, failStop bool) (*OCICLIBBackend, *streamEngineFixture) {
	t.Helper()
	fixture := &streamEngineFixture{failStop: failStop}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		switch {
		case strings.HasSuffix(request.URL.Path, "/exec"):
			fixture.mu.Lock()
			defer fixture.mu.Unlock()
			if err := json.NewDecoder(request.Body).Decode(&fixture.created); err != nil {
				t.Error(err)
			}
			fixture.creates++
			fixture.running = true
			_, _ = io.WriteString(w, `{"Id":"native-exec"}`)
		case strings.HasSuffix(request.URL.Path, "/json"):
			fixture.mu.Lock()
			defer fixture.mu.Unlock()
			_ = json.NewEncoder(w).Encode(execInspectResponse{Running: fixture.running, ExitCode: 7})
		case strings.HasSuffix(request.URL.Path, "/start"):
			var start struct{ Tty bool }
			_ = json.NewDecoder(request.Body).Decode(&start)
			if start.Tty {
				t.Error("native protocol was attached to a PTY")
			}
			conn, _, err := w.(http.Hijacker).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			defer conn.Close()
			fixture.mu.Lock()
			fixture.conn = conn
			token := fixture.created.Cmd[6]
			fixture.mu.Unlock()
			// Include the first frame in the HTTP read-ahead buffer.
			_, _ = conn.Write(append([]byte("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n"),
				dockerOutput(1, token+":4567\n")...))
			input := bufio.NewReader(conn)
			ack, err := input.ReadString('\n')
			if err != nil || ack != token+"\n" {
				return
			}
			if _, err := conn.Write(dockerOutput(1, "approval-request\n")); err != nil {
				return
			}
			answer, err := input.ReadString('\n')
			if err != nil || answer != "approved\n" {
				return
			}
			_, _ = conn.Write(dockerOutput(2, "diagnostic\n"))
			_, _ = conn.Write(dockerOutput(1, "completed\n"))
			fixture.mu.Lock()
			fixture.running = false
			fixture.mu.Unlock()
		default:
			http.NotFound(w, request)
		}
	}))
	t.Cleanup(server.Close)
	dial := func(ctx context.Context) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", strings.TrimPrefix(server.URL, "http://"))
	}
	engine := &dockerClient{
		version: "v1.43", dialer: dial,
		http: &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return dial(ctx) },
		}},
	}
	t.Cleanup(func() { engine.http.CloseIdleConnections() })
	backend := NewOCICLIBBackend(Policy{}).WithRunner(func(_ context.Context, _ string, args ...string) ([]byte, error) {
		if args[0] == "inspect" {
			return []byte("true"), nil
		}
		fixture.mu.Lock()
		defer fixture.mu.Unlock()
		if len(args) != 7 || args[0] != "exec" || args[1] != "wbox-owned" || args[6] != "4567" {
			t.Errorf("cleanup did not target the original group: %q", args)
		}
		if failStop {
			return nil, errors.New("group still alive")
		}
		fixture.stopped, fixture.running = true, false
		if fixture.conn != nil {
			_ = fixture.conn.Close()
		}
		return nil, nil
	})
	backend.streamDocker = engine
	return backend, fixture
}

func TestOCINativeStreamUsesDockerDuplexAndOriginalGroup(t *testing.T) {
	backend, fixture := newStreamEngineFixture(t, false)
	reader, writer := io.Pipe()
	defer writer.Close()
	var stdout, stderr bytes.Buffer
	result, err := backend.ExecStream(context.Background(),
		ExecRequest{SandboxRef: "owned", Command: "native-cli", Cwd: "/workspace/project", Env: []string{"HOME=/workspace/private"}},
		reader, func(_ context.Context, kind string, data []byte) error {
			if kind == "stderr" {
				stderr.Write(data)
			} else {
				stdout.Write(data)
				if string(data) == "approval-request\n" {
					_, err := io.WriteString(writer, "approved\n")
					return err
				}
			}
			return nil
		})
	if err != nil || result == nil || result.ExitCode != 7 ||
		stdout.String() != "approval-request\ncompleted\n" || stderr.String() != "diagnostic\n" {
		t.Fatalf("result=%+v stdout=%q stderr=%q err=%v", result, stdout.String(), stderr.String(), err)
	}
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	if !fixture.stopped || fixture.creates != 1 || fixture.created.Tty ||
		fixture.created.WorkingDir != "/workspace/project" || len(fixture.created.Env) != 1 {
		t.Fatalf("original execution ownership lost: %+v", fixture)
	}
}

func TestOCINativeCancellationRequiresRemoteGroupStop(t *testing.T) {
	for _, failStop := range []bool{false, true} {
		t.Run(map[bool]string{false: "stopped", true: "unconfirmed"}[failStop], func(t *testing.T) {
			backend, fixture := newStreamEngineFixture(t, failStop)
			reader, writer := io.Pipe()
			defer writer.Close()
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			result, err := backend.ExecStream(ctx, ExecRequest{SandboxRef: "owned", Command: "native-cli"},
				reader, func(context.Context, string, []byte) error { cancel(); return nil })
			if result != nil || !errors.Is(err, context.Canceled) ||
				errors.Is(err, ErrCleanupUnconfirmed) != failStop {
				t.Fatalf("cancel result=%+v err=%v", result, err)
			}
			fixture.mu.Lock()
			defer fixture.mu.Unlock()
			if fixture.stopped == failStop || fixture.creates != 1 {
				t.Fatalf("cleanup evidence incorrect: stopped=%t creates=%d", fixture.stopped, fixture.creates)
			}
		})
	}
}
