package pluginrpc

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"sync"
	"sync/atomic"
	"time"
)

// RequestHandler answers one inbound RPC call from the other side. Returning
// (nil, nil) yields a JSON null result; a *RPCError is forwarded with its
// code, any other error becomes a generic internal-error response.
type RequestHandler func(ctx context.Context, params json.RawMessage) (any, error)

// Peer is a bidirectional JSON-RPC endpoint over a reader/writer pair.
// Plugins answer host calls and may initiate independent calls in reverse.
type Peer struct {
	r      *bufio.Scanner
	input  io.Closer
	output io.Closer
	w      io.Writer

	writeGate chan struct{}
	nextID    atomic.Int64

	pendingMu sync.Mutex
	pending   map[int64]chan Response

	handlerMu sync.RWMutex
	handlers  map[string]RequestHandler

	closeOnce   sync.Once
	closeIOOnce sync.Once
	closed      chan struct{}

	dispatchSem   chan struct{}
	refusalSem    chan struct{}
	activeMu      sync.Mutex
	active        map[int64]context.CancelFunc
	invalidFrames atomic.Int64
}

// NewPeer builds an endpoint. concurrency bounds simultaneous inbound calls;
// non-positive values use the default of 8.
func NewPeer(r io.Reader, w io.Writer, concurrency int) *Peer {
	if concurrency <= 0 {
		concurrency = 8
	}
	br := bufio.NewScanner(r)
	br.Buffer(make([]byte, 64*1024), MaxFrameBytes)
	p := &Peer{
		r:           br,
		w:           w,
		pending:     make(map[int64]chan Response),
		handlers:    make(map[string]RequestHandler),
		closed:      make(chan struct{}),
		dispatchSem: make(chan struct{}, concurrency),
		refusalSem:  make(chan struct{}, 1),
		writeGate:   make(chan struct{}, 1),
		active:      make(map[int64]context.CancelFunc),
	}
	p.input, _ = r.(io.Closer)
	p.output, _ = w.(io.Closer)
	return p
}

// Handle registers the answerer for one method.
func (p *Peer) Handle(method string, h RequestHandler) {
	if h == nil {
		return
	}
	p.handlerMu.Lock()
	p.handlers[method] = h
	p.handlerMu.Unlock()
}

// Serve consumes frames until the reader ends or ctx is cancelled. It must run
// exactly once per Peer.
func (p *Peer) Serve(ctx context.Context) error {
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			p.Close()
		case <-done:
		}
	}()
	defer p.Close()
	for p.r.Scan() {
		p.dispatch(ctx, p.r.Bytes())
		select {
		case <-p.closed:
			return io.ErrClosedPipe
		default:
		}
	}
	return p.r.Err()
}

// Closed is closed when Serve has left.
func (p *Peer) Closed() <-chan struct{} { return p.closed }
func (p *Peer) Close() {
	p.failAllPending(io.ErrClosedPipe)
	p.closeIOOnce.Do(func() {
		if p.input != nil {
			_ = p.input.Close()
		}
		if p.output != nil {
			_ = p.output.Close()
		}
	})
}
func (p *Peer) InvalidFrames() int64 { return p.invalidFrames.Load() }

func (p *Peer) dispatch(ctx context.Context, line []byte) {
	if len(line) > MaxFrameBytes {
		// A request beyond the frame budget is rejected; its id is unknown once
		// parsing fails, so count-and-drop mirrors the host supervisor policy.
		return
	}
	req, resp, err := DecodeFrame(line)
	if err != nil {
		if p.invalidFrames.Add(1) >= 10 {
			p.failAllPending(err)
		}
		return
	}
	if resp != nil {
		p.pendingMu.Lock()
		ch := p.pending[resp.ID]
		delete(p.pending, resp.ID)
		p.pendingMu.Unlock()
		if ch != nil {
			select {
			case ch <- *resp:
			default:
			}
		}
		return
	}
	if req.Method == "$/cancelRequest" {
		var args struct {
			ID int64 `json:"id"`
		}
		if json.Unmarshal(req.Params, &args) == nil {
			p.activeMu.Lock()
			cancel := p.active[args.ID]
			if cancel != nil {
				cancel()
			}
			p.activeMu.Unlock()
		}
		return
	}
	// Admit before starting a goroutine, leaving the reader free for replies
	// and cancellation even when every ordinary handler is occupied.
	select {
	case p.dispatchSem <- struct{}{}:
	default:
		// Only one refusal may wait for output. Never wait on the reader:
		// replies and cancellation must remain readable under saturation.
		select {
		case p.refusalSem <- struct{}{}:
			go func() {
				var releaseOnce sync.Once
				release := func() { releaseOnce.Do(func() { <-p.refusalSem }) }
				defer release()
				if err := p.writeError(req.ID, CodeBusy, "peer busy", release); err != nil {
					p.Close()
				}
			}()
		default:
			// An unread peer exhausted the bounded refusal path. Terminate
			// the transport instead of accumulating queued goroutines.
			p.Close()
		}
		return
	}
	handlerCtx, cancel := context.WithCancel(ctx)
	p.activeMu.Lock()
	if p.active[req.ID] != nil {
		p.activeMu.Unlock()
		cancel()
		<-p.dispatchSem
		// A replay makes the original response ambiguous. Fail the connection
		// and cancel original work rather than leave it running unobserved.
		p.Close()
		return
	}
	p.active[req.ID] = cancel
	p.activeMu.Unlock()
	// Bound simultaneous handlers so a burst of platform events cannot grow
	// goroutines without limit.
	go func() {
		var releaseOnce sync.Once
		release := func() {
			releaseOnce.Do(func() {
				cancel()
				p.activeMu.Lock()
				delete(p.active, req.ID)
				p.activeMu.Unlock()
				<-p.dispatchSem
			})
		}
		defer release()
		result, callErr := p.handle(handlerCtx, req)
		var frame []byte
		var encodeErr error
		if callErr != nil {
			rpcErr, ok := callErr.(*RPCError)
			if !ok {
				rpcErr = &RPCError{Code: -32603, Message: "plugin operation failed"}
			}
			frame, encodeErr = NewErrorResponse(req.ID, rpcErr.Code, rpcErr.Message)
		} else {
			frame, encodeErr = NewResponse(req.ID, result)
		}
		if encodeErr == nil {
			writeCtx, stop := context.WithTimeout(context.Background(), 5*time.Second)
			defer stop()
			_ = p.writeContext(writeCtx, frame, release)
		}
	}()
}

func (p *Peer) handle(ctx context.Context, req *Request) (result any, err error) {
	p.handlerMu.RLock()
	handler := p.handlers[req.Method]
	p.handlerMu.RUnlock()
	if handler == nil {
		return nil, &RPCError{Code: CodeMethodNotFound, Message: "method not found"}
	}
	defer func() {
		if recovered := recover(); recovered != nil {
			err = &RPCError{Code: -32603, Message: "plugin handler panic"}
		}
	}()
	return handler(ctx, req.Params)
}

// Call invokes a method on the other side and waits for its result.
func (p *Peer) Call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	select {
	case <-p.closed:
		return nil, io.ErrClosedPipe
	default:
	}
	id := p.nextID.Add(1)
	ch := make(chan Response, 1)
	p.pendingMu.Lock()
	p.pending[id] = ch
	p.pendingMu.Unlock()
	defer func() {
		p.pendingMu.Lock()
		delete(p.pending, id)
		p.pendingMu.Unlock()
	}()

	frame, err := NewRequest(id, method, params)
	if err != nil {
		return nil, err
	}
	if err := p.writeContext(ctx, frame, nil); err != nil {
		return nil, err
	}
	select {
	case resp := <-ch:
		if resp.Error != nil {
			return nil, resp.Error
		}
		return resp.Result, nil
	case <-ctx.Done():
		frame, _ := NewRequest(0, "$/cancelRequest", struct {
			ID int64 `json:"id"`
		}{id})
		// A stopped reader must not hold cancellation or Stop indefinitely.
		cancelCtx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		_ = p.writeContext(cancelCtx, frame, nil)
		cancel()
		return nil, ctx.Err()
	case <-p.closed:
		return nil, io.ErrClosedPipe
	}
}

// A blocked write is a transport failure: close the pipes so the supervisor
// can terminate the unresponsive child. Closable streams are required for
// bounded cleanup; bytes.Buffer-style in-memory writers must never block.
func (p *Peer) writeContext(ctx context.Context, frame []byte, ready func()) error {
	if len(frame)+1 > MaxFrameBytes {
		return fmt.Errorf("rpc frame exceeds %d bytes", MaxFrameBytes)
	}
	select {
	case p.writeGate <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	case <-p.closed:
		return io.ErrClosedPipe
	}
	// Keep queued responses within the handler limit. Once this response owns
	// the single writer, release its handler before any bytes reach the caller.
	// A caller that receives the response can then submit its next request.
	if ready != nil {
		ready()
	}
	done := make(chan error, 1)
	go func() {
		defer func() { <-p.writeGate }()
		body := append(append([]byte(nil), frame...), '\n')
		n, err := p.w.Write(body)
		if err == nil && n != len(body) {
			err = io.ErrShortWrite
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			p.Close()
		}
		return err
	case <-ctx.Done():
		// A caller cancellation is not evidence that a small framing write
		// blocked. Finish an already-started frame within a bounded grace so
		// cancellation does not tear down unrelated calls on a healthy peer.
		timer := time.NewTimer(100 * time.Millisecond)
		defer timer.Stop()
		select {
		case err := <-done:
			if err != nil {
				p.Close()
			}
			return err
		case <-timer.C:
			p.Close()
			return ctx.Err()
		case <-p.closed:
			return io.ErrClosedPipe
		}
	case <-p.closed:
		return io.ErrClosedPipe
	}
}

func (p *Peer) writeError(id int64, code int, message string, ready func()) error {
	frame, err := NewErrorResponse(id, code, message)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return p.writeContext(ctx, frame, ready)
}

func (p *Peer) failAllPending(err error) {
	p.closeOnce.Do(func() { close(p.closed) })
	p.activeMu.Lock()
	for _, cancel := range p.active {
		cancel()
	}
	p.activeMu.Unlock()
	p.pendingMu.Lock()
	pending := p.pending
	p.pending = make(map[int64]chan Response)
	p.pendingMu.Unlock()
	for _, ch := range pending {
		select {
		case ch <- Response{Error: &RPCError{Code: -32000, Message: err.Error()}}:
		default:
		}
	}
}
