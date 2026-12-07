package sandboxprov

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// This runs both real TCP transports: HTTP stream -> original OCI backend ->
// Docker Engine fixture. The fixture is not a live Docker/vendor acceptance.
func TestHTTPNativeCancellationWaitsForOriginalDockerGroup(t *testing.T) {
	for _, failStop := range []bool{false, true} {
		t.Run(map[bool]string{false: "confirmed", true: "unconfirmed"}[failStop], func(t *testing.T) {
			backend, fixture := newStreamEngineFixture(t, failStop)
			server := httptest.NewServer(ExecStreamHandler(backend))
			defer server.Close()
			reader, writer := io.Pipe()
			defer writer.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, reader)
			if err != nil {
				t.Fatal(err)
			}
			inputDone := make(chan error, 1)
			go func() {
				inputDone <- json.NewEncoder(writer).Encode(ExecRequest{SandboxRef: "owned", Command: "native-cli"})
			}()
			response, err := http.DefaultClient.Do(request)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			if err := <-inputDone; err != nil {
				t.Fatal(err)
			}
			decoder := json.NewDecoder(response.Body)
			var started streamFrame
			if err := decoder.Decode(&started); err != nil || started.Type != "stdout" ||
				string(started.Data) != "approval-request\n" {
				t.Fatalf("original native task not running: %+v err=%v", started, err)
			}
			go func() {
				inputDone <- json.NewEncoder(writer).Encode(streamInputFrame{Sequence: 1, Type: "cancel"})
			}()
			var terminal streamFrame
			if err := decoder.Decode(&terminal); err != nil {
				t.Fatal(err)
			}
			if err := <-inputDone; err != nil {
				t.Fatal(err)
			}
			expected := "execution_cancelled"
			if failStop {
				expected = "cleanup_unconfirmed"
			}
			if terminal.Sequence != 2 || terminal.Type != "error" || terminal.Error != expected || terminal.Result != nil {
				t.Fatalf("original cleanup receipt lost: %+v", terminal)
			}
			fixture.mu.Lock()
			defer fixture.mu.Unlock()
			if fixture.stopped == failStop || fixture.creates != 1 {
				t.Fatalf("receipt preceded group cleanup: stopped=%t creates=%d", fixture.stopped, fixture.creates)
			}
		})
	}
}

type unreadInputBackend struct {
	stopped chan struct{}
}

func (backend unreadInputBackend) ExecStream(
	ctx context.Context, _ ExecRequest, input io.ReadCloser, _ ExecStreamSink,
) (*ExecResult, error) {
	defer close(backend.stopped)
	defer input.Close()
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestHTTPControlIsReadableBehindUnconsumedStdin(t *testing.T) {
	backend := unreadInputBackend{stopped: make(chan struct{})}
	server := httptest.NewServer(ExecStreamHandler(backend))
	defer server.Close()
	reader, writer := io.Pipe()
	defer writer.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, reader)
	if err != nil {
		t.Fatal(err)
	}
	inputDone := make(chan error, 1)
	go func() {
		encoder := json.NewEncoder(writer)
		err := encoder.Encode(ExecRequest{SandboxRef: "owned", Command: "native-cli"})
		if err == nil {
			err = encoder.Encode(streamInputFrame{Sequence: 1, Type: "stdin", Data: make([]byte, streamChunkBytes)})
		}
		if err == nil {
			// No input acknowledgement was received. Control must still pass.
			err = encoder.Encode(streamInputFrame{Sequence: 2, Type: "cancel"})
		}
		inputDone <- err
	}()
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var terminal streamFrame
	if err := json.NewDecoder(response.Body).Decode(&terminal); err != nil {
		t.Fatal(err)
	}
	if err := <-inputDone; err != nil && !errors.Is(err, io.ErrClosedPipe) {
		t.Fatal(err)
	}
	if terminal.Type != "error" || terminal.Error != "execution_cancelled" {
		t.Fatalf("blocked stdin hid cancel: %+v", terminal)
	}
	select {
	case <-backend.stopped:
	default:
		t.Fatal("receipt preceded original backend cleanup")
	}
}

func TestHTTPMalformedInputFailsAfterOwnedCleanup(t *testing.T) {
	for _, frames := range [][]streamInputFrame{
		{{Sequence: 2, Type: "cancel"}},
		{{Sequence: 1, Type: "stdin", Data: make([]byte, streamChunkBytes+1)}},
		{{Sequence: 1, Type: "stdin", Data: []byte("pending")}, {Sequence: 2, Type: "stdin_close"}},
		{{Sequence: 1, Type: "cancel", Data: []byte("not-control")}},
	} {
		backend := unreadInputBackend{stopped: make(chan struct{})}
		server := httptest.NewServer(ExecStreamHandler(backend))
		reader, writer := io.Pipe()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, reader)
		if err != nil {
			t.Fatal(err)
		}
		inputDone := make(chan error, 1)
		go func() {
			encoder := json.NewEncoder(writer)
			err := encoder.Encode(ExecRequest{SandboxRef: "owned", Command: "native-cli"})
			for _, frame := range frames {
				if err != nil {
					break
				}
				err = encoder.Encode(frame)
			}
			inputDone <- err
		}()
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		var terminal streamFrame
		err = json.NewDecoder(response.Body).Decode(&terminal)
		_ = response.Body.Close()
		_ = writer.Close()
		<-inputDone
		cancel()
		server.Close()
		if err != nil || terminal.Type != "error" || terminal.Error != "execution_failed" {
			t.Fatalf("invalid input was reported as task cancellation: %+v err=%v", terminal, err)
		}
		select {
		case <-backend.stopped:
		default:
			t.Fatal("protocol failure preceded owned cleanup")
		}
	}
}
