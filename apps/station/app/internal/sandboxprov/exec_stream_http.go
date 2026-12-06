package sandboxprov

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
)

// StreamBackend is an optional execution transport on the original backend.
// Allocation, image policy and container ownership remain on Backend.
type StreamBackend interface {
	ExecStream(context.Context, ExecRequest, io.ReadCloser, ExecStreamSink) (*ExecResult, error)
}

// streamFrame keeps stdout and stderr separate and proves a terminal result.
// A dropped connection before that result never proves cleanup to the caller.
type streamFrame struct {
	Sequence      uint64      `json:"sequence"`
	Type          string      `json:"type"`
	InputSequence uint64      `json:"input_sequence,omitempty"`
	Data          []byte      `json:"data,omitempty"`
	Result        *ExecResult `json:"result,omitempty"`
	Error         string      `json:"error,omitempty"`
}

type streamInputFrame struct {
	Sequence uint64 `json:"sequence"`
	Type     string `json:"type"`
	Data     []byte `json:"data,omitempty"`
}

// Only one stdin chunk may await consumption. Its acknowledgement provides
// backpressure without blocking the control reader behind native stdin.
// Cancellation therefore remains readable even when the task stops reading.
type streamBody struct {
	ctx         context.Context
	cancel      context.CancelFunc
	raw         *bufio.Reader
	chunks      chan streamInputFrame
	pending     []byte
	pendingSeq  uint64
	outstanding atomic.Bool
	closing     atomic.Bool
	failed      atomic.Bool
	done        chan struct{}
	closeOnce   sync.Once
	close       func() error
	ack         func(uint64) error
}

func (body *streamBody) Read(data []byte) (int, error) {
	if len(data) == 0 {
		return 0, nil
	}
	if len(body.pending) == 0 {
		select {
		case <-body.ctx.Done():
			return 0, body.ctx.Err()
		case chunk, ok := <-body.chunks:
			if !ok {
				return 0, io.EOF
			}
			body.pending, body.pendingSeq = chunk.Data, chunk.Sequence
		}
	}
	n := copy(data, body.pending)
	body.pending = body.pending[n:]
	if len(body.pending) == 0 {
		body.outstanding.Store(false)
		if err := body.ack(body.pendingSeq); err != nil {
			body.fail()
			return n, err
		}
	}
	return n, nil
}

func (body *streamBody) fail() {
	body.failed.Store(true)
	body.cancel()
}

func (body *streamBody) Close() error {
	var err error
	body.closeOnce.Do(func() {
		body.closing.Store(true)
		err = body.close()
	})
	return err
}

func (body *streamBody) consume() {
	defer close(body.done)
	chunksClosed := false
	defer func() {
		if !chunksClosed {
			close(body.chunks)
		}
	}()
	var sequence uint64
	total := 0
	for {
		line, err := body.raw.ReadSlice('\n')
		if err != nil {
			if !body.closing.Load() {
				body.fail()
			}
			return
		}
		var frame streamInputFrame
		if len(line) > 64*1024 || json.Unmarshal(line, &frame) != nil || frame.Sequence != sequence+1 {
			body.fail()
			return
		}
		sequence = frame.Sequence
		switch frame.Type {
		case "stdin":
			if chunksClosed || len(frame.Data) == 0 || len(frame.Data) > streamChunkBytes ||
				total+len(frame.Data) > maxStreamBytes || !body.outstanding.CompareAndSwap(false, true) {
				body.fail()
				return
			}
			total += len(frame.Data)
			body.chunks <- frame // capacity one; outstanding forbids a second chunk.
		case "stdin_close":
			if chunksClosed || len(frame.Data) != 0 || body.outstanding.Load() {
				body.fail()
				return
			}
			close(body.chunks)
			chunksClosed = true
		case "cancel":
			if len(frame.Data) != 0 {
				body.fail()
				return
			}
			body.cancel()
			return
		default:
			body.fail()
			return
		}
	}
}

// ExecStreamHandler uses net/http's full duplex support. The request starts
// with one bounded JSON launch line followed by sequenced stdin/control frames.
// The same response remains open until the original owner proves cleanup.
func ExecStreamHandler(backend StreamBackend) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		controller := http.NewResponseController(w)
		if err := controller.EnableFullDuplex(); err != nil {
			http.Error(w, "full duplex transport unavailable", http.StatusServiceUnavailable)
			return
		}
		body := bufio.NewReaderSize(r.Body, 1<<20)
		_ = controller.SetReadDeadline(time.Now().Add(5 * time.Second))
		line, err := body.ReadSlice('\n')
		_ = controller.SetReadDeadline(time.Time{})
		var request ExecRequest
		if err != nil || json.Unmarshal(line, &request) != nil || ValidateStreamRequest(request) != nil {
			http.Error(w, "invalid stream launch", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/x-ndjson")
		w.WriteHeader(http.StatusOK)
		if controller.Flush() != nil {
			return
		}
		encoder := json.NewEncoder(w)
		var sequence uint64
		var sendMu sync.Mutex
		send := func(frame streamFrame) error {
			sendMu.Lock()
			defer sendMu.Unlock()
			sequence++
			frame.Sequence = sequence
			_ = controller.SetWriteDeadline(time.Now().Add(30 * time.Second))
			if err := encoder.Encode(frame); err != nil {
				return err
			}
			return controller.Flush()
		}
		executionCtx, cancel := context.WithCancel(r.Context())
		defer cancel()
		input := &streamBody{
			ctx: executionCtx, cancel: cancel, raw: body,
			chunks: make(chan streamInputFrame, 1), done: make(chan struct{}),
			ack: func(inputSequence uint64) error {
				return send(streamFrame{Type: "stdin_ack", InputSequence: inputSequence})
			},
			close: func() error {
				// Server Body.Close may otherwise drain a producer waiting for
				// another native request. End only the read direction before join.
				_ = controller.SetReadDeadline(time.Now())
				return r.Body.Close()
			}}
		go input.consume()
		result, err := backend.ExecStream(executionCtx, request, input,
			func(_ context.Context, kind string, data []byte) error {
				return send(streamFrame{Type: kind, Data: data})
			})
		_ = input.Close()
		<-input.done
		frame := streamFrame{Type: "exit", Result: result}
		if err != nil || input.failed.Load() {
			frame.Type, frame.Result, frame.Error = "error", nil, "execution_failed"
			if errors.Is(err, ErrCleanupUnconfirmed) {
				frame.Error = "cleanup_unconfirmed"
			} else if !input.failed.Load() && (errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)) {
				frame.Error = "execution_cancelled"
			}
		}
		_ = send(frame)
	})
}
