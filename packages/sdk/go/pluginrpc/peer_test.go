package pluginrpc

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"go.uber.org/goleak"
)

func TestMain(m *testing.M) { goleak.VerifyTestMain(m) }

func peers(t *testing.T, concurrency int) (*Peer, *Peer) {
	t.Helper()
	a, b := net.Pipe()
	left, right := NewPeer(a, a, concurrency), NewPeer(b, b, concurrency)
	done := make(chan struct{}, 2)
	go func() { _ = left.Serve(context.Background()); done <- struct{}{} }()
	go func() { _ = right.Serve(context.Background()); done <- struct{}{} }()
	t.Cleanup(func() {
		left.Close()
		right.Close()
		for i := 0; i < 2; i++ {
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Error("peer did not stop")
			}
		}
	})
	return left, right
}

func TestPeerCancellationWhileHandlersBusy(t *testing.T) {
	left, right := peers(t, 1)
	started, stopped := make(chan struct{}), make(chan struct{})
	right.Handle("wait", func(ctx context.Context, _ json.RawMessage) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { _, err := left.Call(ctx, "wait", nil); done <- err }()
	<-started
	_, err := left.Call(context.Background(), "busy", nil)
	var rpcErr *RPCError
	if !errors.As(err, &rpcErr) || rpcErr.Code != CodeBusy {
		t.Fatalf("busy: %v", err)
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("cancel: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("call did not cancel")
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("handler did not cancel")
	}
}

func TestPeerBlockedWriteAndEOF(t *testing.T) {
	input, writer := io.Pipe()
	output, outputWriter := io.Pipe()
	defer writer.Close()
	defer output.Close()
	peer := NewPeer(input, outputWriter, 1)
	done := make(chan struct{})
	go func() { _ = peer.Serve(context.Background()); close(done) }()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if _, err := peer.Call(ctx, "never-read", nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("blocked write: %v", err)
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("blocked writer leaked peer")
	}
}

type observedFrameWriter struct {
	net.Conn
	started chan struct{}
	once    sync.Once
}

func (w *observedFrameWriter) Write(data []byte) (int, error) {
	w.once.Do(func() { close(w.started) })
	return w.Conn.Write(data)
}

func TestPeerCancellationWhileSaturatedAndOutputBlocked(t *testing.T) {
	host, remote := net.Pipe()
	writer := &observedFrameWriter{Conn: host, started: make(chan struct{})}
	peer := NewPeer(host, writer, 1)
	started, stopped, served := make(chan struct{}), make(chan struct{}), make(chan struct{})
	peer.Handle("wait", func(ctx context.Context, _ json.RawMessage) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	})
	go func() { _ = peer.Serve(context.Background()); close(served) }()
	callDone := make(chan struct{})
	t.Cleanup(func() {
		peer.Close()
		remote.Close()
		<-served
		<-callDone
	})
	writeRequest := func(id int64, method string, params any) {
		t.Helper()
		frame, err := NewRequest(id, method, params)
		if err != nil {
			t.Fatal(err)
		}
		_ = remote.SetWriteDeadline(time.Now().Add(time.Second))
		if _, err := remote.Write(append(frame, '\n')); err != nil {
			t.Fatal(err)
		}
	}
	writeRequest(10, "wait", nil)
	<-started
	go func() {
		_, _ = peer.Call(context.Background(), "unread-outbound", nil)
		close(callDone)
	}()
	<-writer.started
	writeRequest(11, "busy", nil)
	writeRequest(0, "$/cancelRequest", map[string]int64{"id": 10})
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("blocked refusal output prevented reading cancellation")
	}
	select {
	case <-peer.Closed():
		t.Fatal("cancellation was replaced by closing the entire transport")
	default:
	}
}

func TestPeerRefusalQueueRemainsBounded(t *testing.T) {
	host, remote := net.Pipe()
	writer := &observedFrameWriter{Conn: host, started: make(chan struct{})}
	peer := NewPeer(host, writer, 1)
	started, stopped, served := make(chan struct{}), make(chan struct{}), make(chan struct{})
	peer.Handle("wait", func(ctx context.Context, _ json.RawMessage) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	})
	go func() { _ = peer.Serve(context.Background()); close(served) }()
	t.Cleanup(func() { peer.Close(); remote.Close(); <-served })
	send := func(id int64) {
		t.Helper()
		frame, _ := NewRequest(id, "wait", nil)
		_ = remote.SetWriteDeadline(time.Now().Add(time.Second))
		if _, err := remote.Write(append(frame, '\n')); err != nil {
			t.Fatal(err)
		}
	}
	send(10)
	<-started
	send(11)
	<-writer.started // The sole refusal now owns blocked output.
	send(12)
	send(13) // One refusal may queue behind the single writer.
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("overflowing the refusal budget did not cancel owned work")
	}
	select {
	case <-served:
	case <-time.After(time.Second):
		t.Fatal("overflowing the refusal budget did not terminate transport")
	}
}

type delayedFrameWriter struct {
	net.Conn
	started chan struct{}
	resume  chan struct{}
	once    sync.Once
}

func (w *delayedFrameWriter) Write(data []byte) (int, error) {
	w.once.Do(func() {
		close(w.started)
		<-w.resume
	})
	return w.Conn.Write(data)
}

func TestPeerCancellationDuringHealthyFrameWritePreservesOtherCalls(t *testing.T) {
	a, b := net.Pipe()
	writer := &delayedFrameWriter{Conn: a, started: make(chan struct{}), resume: make(chan struct{})}
	left, right := NewPeer(a, writer, 4), NewPeer(b, b, 4)
	done := make(chan struct{}, 2)
	go func() { _ = left.Serve(context.Background()); done <- struct{}{} }()
	go func() { _ = right.Serve(context.Background()); done <- struct{}{} }()
	t.Cleanup(func() { left.Close(); right.Close(); <-done; <-done })
	right.Handle("wait", func(ctx context.Context, _ json.RawMessage) (any, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	})
	right.Handle("echo", func(context.Context, json.RawMessage) (any, error) { return "still-alive", nil })
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() { _, err := left.Call(ctx, "wait", nil); result <- err }()
	<-writer.started
	cancel()
	close(writer.resume)
	if err := <-result; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled call: %v", err)
	}
	checkCtx, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	if raw, err := left.Call(checkCtx, "echo", nil); err != nil || string(raw) != `"still-alive"` {
		t.Fatalf("healthy pipe was closed by a request cancellation: %s %v", raw, err)
	}
}

func TestPeerRedactsFailuresAndEncodesNull(t *testing.T) {
	left, right := peers(t, 1)
	right.Handle("panic", func(context.Context, json.RawMessage) (any, error) { panic("secret-key") })
	right.Handle("error", func(context.Context, json.RawMessage) (any, error) { return nil, errors.New("secret-key") })
	right.Handle("null", func(context.Context, json.RawMessage) (any, error) { return nil, nil })
	for _, method := range []string{"panic", "error"} {
		_, err := left.Call(context.Background(), method, nil)
		if err == nil || strings.Contains(err.Error(), "secret-key") {
			t.Fatalf("unsafe failure: %v", err)
		}
	}
	raw, err := left.Call(context.Background(), "null", nil)
	if err != nil || string(raw) != "null" {
		t.Fatalf("null response: %s %v", raw, err)
	}
}

type responseReturnWriter struct {
	net.Conn
	written chan struct{}
	resume  chan struct{}
	once    sync.Once
}

func (w *responseReturnWriter) Write(data []byte) (int, error) {
	n, err := w.Conn.Write(data)
	w.once.Do(func() {
		close(w.written)
		<-w.resume
	})
	return n, err
}

func TestPeerBusyResponseReleasesAdmissionBeforeCallerReceivesIt(t *testing.T) {
	host, remote := net.Pipe()
	writer := &responseReturnWriter{
		Conn: host, written: make(chan struct{}), resume: make(chan struct{}),
	}
	peer := NewPeer(host, writer, 1)
	started, stopped, served := make(chan struct{}), make(chan struct{}), make(chan struct{})
	peer.Handle("wait", func(ctx context.Context, _ json.RawMessage) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	})
	go func() { _ = peer.Serve(context.Background()); close(served) }()
	t.Cleanup(func() {
		close(writer.resume)
		peer.Close()
		remote.Close()
		select {
		case <-served:
		case <-time.After(time.Second):
			t.Error("peer did not stop")
		}
	})
	send := func(id int64, method string, params any) error {
		frame, err := NewRequest(id, method, params)
		if err != nil {
			return err
		}
		_ = remote.SetWriteDeadline(time.Now().Add(time.Second))
		_, err = remote.Write(append(frame, '\n'))
		return err
	}
	if err := send(7, "wait", nil); err != nil {
		t.Fatal(err)
	}
	<-started
	if err := send(8, "busy", nil); err != nil {
		t.Fatal(err)
	}
	_ = remote.SetReadDeadline(time.Now().Add(time.Second))
	first, err := bufio.NewReader(remote).ReadBytes('\n')
	if err != nil {
		t.Fatal(err)
	}
	_, response, err := DecodeFrame(first)
	if err != nil || response == nil || response.Error == nil || response.Error.Code != CodeBusy {
		t.Fatalf("expected delivered busy response: %s %v", first, err)
	}
	if err := send(9, "busy", nil); err != nil {
		t.Fatal(err)
	}
	if err := send(0, "$/cancelRequest", map[string]int64{"id": 7}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("delivered busy response prevented reading cancellation")
	}
	select {
	case <-peer.Closed():
		t.Fatal("delivered busy response retained admission and closed a healthy peer")
	default:
	}
}

func TestPeerResponseReleasesAdmissionBeforeCallerReceivesIt(t *testing.T) {
	a, b := net.Pipe()
	writer := &responseReturnWriter{Conn: b, written: make(chan struct{}), resume: make(chan struct{})}
	left, right := NewPeer(a, a, 1), NewPeer(b, writer, 1)
	done := make(chan struct{}, 2)
	go func() { _ = left.Serve(context.Background()); done <- struct{}{} }()
	go func() { _ = right.Serve(context.Background()); done <- struct{}{} }()
	var resumeOnce sync.Once
	resume := func() { resumeOnce.Do(func() { close(writer.resume) }) }
	t.Cleanup(func() { resume(); left.Close(); right.Close(); <-done; <-done })
	right.Handle("first", func(context.Context, json.RawMessage) (any, error) { return "first", nil })
	admitted := make(chan struct{})
	right.Handle("next", func(context.Context, json.RawMessage) (any, error) {
		close(admitted)
		return "next", nil
	})
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if _, err := left.Call(ctx, "first", nil); err != nil {
		t.Fatal(err)
	}
	<-writer.written
	result := make(chan error, 1)
	go func() {
		raw, err := left.Call(ctx, "next", nil)
		if err == nil && string(raw) != `"next"` {
			err = fmt.Errorf("unexpected next response: %s", raw)
		}
		result <- err
	}()
	select {
	case <-admitted:
		resume()
	case <-ctx.Done():
		t.Fatal("a completed response retained the only handler admission")
	}
	if err := <-result; err != nil {
		t.Fatalf("next call: %v", err)
	}
}

func TestPeerReplayCancelsOriginalWork(t *testing.T) {
	host, remote := net.Pipe()
	peer := NewPeer(host, host, 2)
	started, stopped, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	peer.Handle("wait", func(ctx context.Context, _ json.RawMessage) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	})
	go func() { _ = peer.Serve(context.Background()); close(done) }()
	t.Cleanup(func() { peer.Close(); remote.Close(); <-done })
	frame, _ := NewRequest(7, "wait", nil)
	if _, err := remote.Write(append(frame, '\n')); err != nil {
		t.Fatal(err)
	}
	<-started
	_, _ = remote.Write(append(frame, '\n'))
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("replay left original work running")
	}
}

func TestDecodeRejectsAmbiguousFrames(t *testing.T) {
	for _, frame := range []string{
		`{"jsonrpc":"2.0","result":{}}`,
		`{"jsonrpc":"2.0","id":1}`,
		`{"jsonrpc":"2.0","id":1,"result":{},"error":{"code":1,"message":"x"}}`,
		`{"jsonrpc":"2.0","id":1,"method":""}`,
		`{"jsonrpc":"2.0","id":1,"method":"x","result":{}}`,
	} {
		if _, _, err := DecodeFrame([]byte(frame)); err == nil {
			t.Fatalf("accepted %s", frame)
		}
	}
}
