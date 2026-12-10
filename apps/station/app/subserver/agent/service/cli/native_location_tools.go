package cli

import (
	"bytes"
	"context"
	"crypto/subtle"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"
)

const nativeLocationToolExchanges = 256

func nativeLocationToolChannel(task *NativeTaskRequest) (endpoint, token string) {
	if task == nil {
		return "", ""
	}
	if task.Tools != nil {
		return task.Tools.URL, task.Tools.Token
	}
	if task.Review != nil {
		return task.Review.URL, task.Review.Token
	}
	return "", ""
}

func nativeLocationToolHeaders(headers http.Header) map[string]string {
	result := make(map[string]string)
	for _, name := range []string{"Content-Type", "Accept", "Mcp-Protocol-Version"} {
		if value := headers.Get(name); value != "" {
			result[name] = value
		}
	}
	return result
}

func validateNativeLocationTool(exchange *NativeLocationToolExchange, response bool) error {
	if exchange == nil || exchange.ID == 0 || exchange.ID > nativeLocationToolExchanges ||
		len(exchange.Body) > maxOutputBytes || len(exchange.Headers) > 3 ||
		(!response && exchange.Status != 0) ||
		(response && (exchange.Status < 200 || exchange.Status > 599)) {
		return errors.New("native tool pipe exchange is invalid")
	}
	for name, value := range exchange.Headers {
		if (name != "Content-Type" && name != "Accept" && name != "Mcp-Protocol-Version") ||
			len(value) > 4096 {
			return errors.New("native tool pipe header is invalid")
		}
	}
	return nil
}

// This proxy forwards wire bytes only. It has no definitions, tool handlers,
// grants, permission decisions, or model budget of its own.
type nativeLocationToolProxy struct {
	ctx       context.Context
	cancel    context.CancelFunc
	writer    *nativeLocationWriter
	server    *http.Server
	done      chan error
	ready     chan struct{}
	token     string
	mu        sync.Mutex
	next      uint64
	pending   map[uint64]chan *NativeLocationToolExchange
	seen      map[uint64]bool
	active    sync.WaitGroup
	approvals map[string]*nativeLocationApprovalWait
}

func startNativeLocationToolProxy(ctx context.Context, task *NativeTaskRequest,
	writer *nativeLocationWriter,
) (*nativeLocationToolProxy, error) {
	endpoint, token := nativeLocationToolChannel(task)
	if endpoint == "" && token == "" && (task == nil || !task.Interactive) {
		return nil, nil
	}
	if (endpoint == "") != (token == "") || (task.Tools != nil && task.Review != nil) {
		return nil, errors.New("native tool pipe channel is incomplete")
	}
	lifetime, cancel := context.WithCancel(ctx)
	proxy := &nativeLocationToolProxy{ctx: lifetime, cancel: cancel, writer: writer,
		done: make(chan error, 1), ready: make(chan struct{}), token: token,
		pending: make(map[uint64]chan *NativeLocationToolExchange), seen: make(map[uint64]bool),
		approvals: make(map[string]*nativeLocationApprovalWait)}
	if task.Interactive {
		task.Approval = proxy.approve
	}
	if endpoint == "" {
		return proxy, nil
	}
	listener, err := (&net.ListenConfig{}).Listen(lifetime, "tcp", "127.0.0.1:0")
	if err != nil {
		cancel()
		return nil, err
	}
	proxy.server = &http.Server{ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		IdleTimeout: 10 * time.Second, Handler: http.HandlerFunc(proxy.serve)}
	local := "http://" + listener.Addr().String() + "/mcp"
	// Copy the injected transport projection; never mutate a caller's config.
	if task.Tools != nil {
		config := *task.Tools
		config.URL = local
		task.Tools = &config
	} else {
		config := *task.Review
		config.URL = local
		task.Review = &config
	}
	go func() { proxy.done <- proxy.server.Serve(listener) }()
	return proxy, nil
}

func (proxy *nativeLocationToolProxy) serve(w http.ResponseWriter, r *http.Request) {
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+proxy.token)) != 1 {
		http.Error(w, "native tool authorization failed", http.StatusUnauthorized)
		return
	}
	if r.Method != http.MethodPost || r.URL.Path != "/mcp" {
		http.Error(w, "native tool route is unavailable", http.StatusNotFound)
		return
	}
	select {
	case <-proxy.ready:
	case <-proxy.ctx.Done():
		http.Error(w, "native tool invocation ended", http.StatusGone)
		return
	case <-r.Context().Done():
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxOutputBytes))
	if err != nil {
		http.Error(w, "native tool request exceeds its bound", http.StatusBadRequest)
		return
	}
	proxy.mu.Lock()
	// One ordinary POST plus its cancellation POST. Never wait for a slot
	// while holding a request body or create an unbounded goroutine queue.
	if proxy.ctx.Err() != nil || len(proxy.pending) >= 2 || proxy.next >= nativeLocationToolExchanges {
		proxy.mu.Unlock()
		http.Error(w, "native tool pipe is unavailable", http.StatusTooManyRequests)
		return
	}
	proxy.next++
	id := proxy.next
	reply := make(chan *NativeLocationToolExchange, 1)
	proxy.pending[id] = reply
	proxy.active.Add(1)
	// Sending under this lock preserves the exact monotonically assigned
	// transport order, independently of the native JSON-RPC request IDs.
	err = proxy.writer.send(NativeLocationFrame{Type: "tool-request",
		Tool: &NativeLocationToolExchange{ID: id, Body: body, Headers: nativeLocationToolHeaders(r.Header)}})
	proxy.mu.Unlock()
	defer func() {
		proxy.mu.Lock()
		delete(proxy.pending, id)
		proxy.mu.Unlock()
		proxy.active.Done()
	}()
	if err != nil {
		proxy.cancel()
		return
	}
	select {
	case response := <-reply:
		for name, value := range response.Headers {
			w.Header().Set(name, value)
		}
		w.WriteHeader(response.Status)
		_, _ = w.Write(response.Body)
	case <-r.Context().Done():
		_ = proxy.writer.send(NativeLocationFrame{Type: "tool-cancel", Tool: &NativeLocationToolExchange{ID: id}})
	case <-proxy.ctx.Done():
	}
}

func (proxy *nativeLocationToolProxy) accept(exchange *NativeLocationToolExchange) error {
	if proxy == nil || validateNativeLocationTool(exchange, true) != nil {
		return errors.New("native tool pipe response is invalid")
	}
	proxy.mu.Lock()
	defer proxy.mu.Unlock()
	if exchange.ID > proxy.next {
		return errors.New("native tool pipe response has no request")
	}
	if proxy.seen[exchange.ID] {
		return errors.New("native tool pipe response is duplicated")
	}
	proxy.seen[exchange.ID] = true
	if reply := proxy.pending[exchange.ID]; reply != nil {
		select {
		case reply <- exchange:
		default:
			return errors.New("native tool pipe response is duplicated")
		}
	}
	// A response may arrive after the native HTTP caller canceled. It does
	// not restore that request, and the original owner has already joined it.
	return nil
}

func (proxy *nativeLocationToolProxy) close() error {
	if proxy == nil {
		return nil
	}
	proxy.cancel()
	if proxy.server == nil {
		proxy.active.Wait()
		return nil
	}
	err := proxy.server.Close()
	proxy.active.Wait()
	serveErr := <-proxy.done
	if errors.Is(serveErr, http.ErrServerClosed) {
		serveErr = nil
	}
	return errors.Join(err, serveErr)
}

type nativeLocationToolForwarder struct {
	ctx             context.Context
	cancel          context.CancelFunc
	endpoint        string
	token           string
	client          *http.Client
	replies         chan NativeLocationFrame
	mu              sync.Mutex
	next            uint64
	pending         map[uint64]context.CancelFunc
	active          sync.WaitGroup
	approval        NativeApprovalHandler
	approvalSeen    map[string]bool
	approvalPending map[string]bool
	failureSignal   chan struct{}
	failure         error
}

func newNativeLocationToolForwarder(ctx context.Context, task *NativeTaskRequest,
	replies chan NativeLocationFrame,
) (*nativeLocationToolForwarder, error) {
	endpoint, token := nativeLocationToolChannel(task)
	if endpoint == "" && token == "" && (task == nil || !task.Interactive) {
		return nil, nil
	}
	if task != nil && task.Interactive && task.Approval == nil {
		return nil, errors.New("native approval forwarding has no original permission owner")
	}
	lifetime, cancel := context.WithCancel(ctx)
	forwarder := &nativeLocationToolForwarder{ctx: lifetime, cancel: cancel, endpoint: endpoint, token: token,
		replies: replies, pending: make(map[uint64]context.CancelFunc),
		approval: task.Approval, approvalSeen: make(map[string]bool), approvalPending: make(map[string]bool),
		failureSignal: make(chan struct{})}
	if endpoint == "" && token == "" {
		return forwarder, nil
	}
	address, err := url.Parse(endpoint)
	if err != nil || address.Scheme != "http" || address.User != nil ||
		address.Path != "/mcp" || address.RawQuery != "" || address.Fragment != "" ||
		address.Port() == "" || !net.ParseIP(address.Hostname()).IsLoopback() || token == "" ||
		(task.Tools != nil && task.Review != nil) {
		cancel()
		return nil, errors.New("native tool forwarding requires the original loopback owner")
	}
	forwarder.client = &http.Client{Transport: &http.Transport{Proxy: nil, MaxConnsPerHost: 2},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return forwarder, nil
}

func (forwarder *nativeLocationToolForwarder) accept(ctx context.Context, frame NativeLocationFrame) error {
	if frame.Type == "approval-request" {
		return forwarder.acceptApproval(frame.Approval)
	}
	if forwarder == nil || validateNativeLocationTool(frame.Tool, false) != nil {
		return errors.New("native tool pipe request has no admitted owner")
	}
	exchange := frame.Tool
	forwarder.mu.Lock()
	defer forwarder.mu.Unlock()
	if frame.Type == "tool-cancel" {
		if exchange.ID > forwarder.next || len(exchange.Body) != 0 || len(exchange.Headers) != 0 {
			return errors.New("native tool cancellation has no admitted request")
		}
		if cancel := forwarder.pending[exchange.ID]; cancel != nil {
			cancel()
		}
		return nil
	}
	if exchange.ID != forwarder.next+1 || len(forwarder.pending) >= 2 || forwarder.ctx.Err() != nil {
		return errors.New("native tool pipe request order or capacity is invalid")
	}
	forwarder.next++
	callCtx, cancel := context.WithCancel(ctx)
	// The forwarder owns its lifetime; closing it must cancel in-flight posts
	// even after the originating frame context ends.
	stopOnClose := context.AfterFunc(forwarder.ctx, cancel) //nolint:contextcheck // forwarder-owned lifetime, distinct from the per-frame ctx
	forwarder.pending[exchange.ID] = cancel
	forwarder.active.Add(1)
	go func() {
		defer forwarder.active.Done()
		defer stopOnClose()
		defer cancel()
		response := forwarder.post(callCtx, exchange)
		// Retain admission while waiting for the sole pipe writer. The
		// caller releases it only as that writer sends the response.
		select {
		case forwarder.replies <- NativeLocationFrame{Type: "tool-response", Tool: response}:
		case <-forwarder.ctx.Done():
		}
	}()
	return nil
}

func (forwarder *nativeLocationToolForwarder) replied(id uint64) {
	forwarder.mu.Lock()
	delete(forwarder.pending, id)
	forwarder.mu.Unlock()
}

func (forwarder *nativeLocationToolForwarder) post(ctx context.Context,
	exchange *NativeLocationToolExchange,
) *NativeLocationToolExchange {
	failure := &NativeLocationToolExchange{ID: exchange.ID, Status: http.StatusBadGateway,
		Body: []byte("native tool owner exchange failed")}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, forwarder.endpoint, bytes.NewReader(exchange.Body))
	if err != nil {
		return failure
	}
	for name, value := range exchange.Headers {
		request.Header.Set(name, value)
	}
	request.Header.Set("Authorization", "Bearer "+forwarder.token)
	response, err := forwarder.client.Do(request)
	if err != nil {
		return failure
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maxOutputBytes+1))
	if err != nil || len(body) > maxOutputBytes {
		return failure
	}
	return &NativeLocationToolExchange{ID: exchange.ID, Status: response.StatusCode,
		Headers: nativeLocationToolHeaders(response.Header), Body: body}
}

func (forwarder *nativeLocationToolForwarder) close() {
	if forwarder == nil {
		return
	}
	forwarder.cancel()
	forwarder.active.Wait()
	if forwarder.client != nil {
		forwarder.client.CloseIdleConnections()
	}
}

type nativeLocationApprovalWait struct {
	request NativeApprovalRequest
	reply   chan bool
}

func (proxy *nativeLocationToolProxy) approve(ctx context.Context, request NativeApprovalRequest) (bool, error) {
	key, err := NativeRPCRequestIdentity(request.ID)
	if err != nil {
		return false, err
	}
	proxy.mu.Lock()
	if proxy.ctx.Err() != nil || len(proxy.approvals) >= 8 || proxy.approvals[key] != nil {
		proxy.mu.Unlock()
		return false, errors.New("native approval forwarding is unavailable")
	}
	reply := make(chan bool, 1)
	proxy.approvals[key] = &nativeLocationApprovalWait{request: request, reply: reply}
	proxy.active.Add(1)
	proxy.mu.Unlock()
	defer proxy.active.Done()
	if err := proxy.writer.send(NativeLocationFrame{Type: "approval-request", Approval: &request}); err != nil {
		return false, err
	}
	select {
	case approved := <-reply:
		return approved, nil
	case <-ctx.Done():
		return false, ctx.Err()
	case <-proxy.ctx.Done():
		return false, proxy.ctx.Err()
	}
}

func (proxy *nativeLocationToolProxy) acceptApproval(frame NativeLocationFrame) error {
	if proxy == nil || frame.Approval == nil || frame.Approved == nil {
		return errors.New("native approval reply is invalid")
	}
	key, err := NativeRPCRequestIdentity(frame.Approval.ID)
	if err != nil {
		return err
	}
	proxy.mu.Lock()
	defer proxy.mu.Unlock()
	wait := proxy.approvals[key]
	if wait == nil || wait.request.Method != frame.Approval.Method ||
		wait.request.ThreadID != frame.Approval.ThreadID || wait.request.TurnID != frame.Approval.TurnID ||
		wait.request.ItemID != frame.Approval.ItemID || !bytes.Equal(wait.request.ID, frame.Approval.ID) ||
		!bytes.Equal(wait.request.Params, frame.Approval.Params) {
		return errors.New("native approval reply has no original pending request")
	}
	delete(proxy.approvals, key)
	wait.reply <- *frame.Approved
	return nil
}

func (forwarder *nativeLocationToolForwarder) acceptApproval(request *NativeApprovalRequest) error {
	if forwarder == nil || request == nil || forwarder.approval == nil {
		return errors.New("native approval request has no original permission owner")
	}
	key, err := NativeRPCRequestIdentity(request.ID)
	if err != nil {
		return err
	}
	forwarder.mu.Lock()
	defer forwarder.mu.Unlock()
	if forwarder.ctx.Err() != nil || forwarder.approvalSeen[key] ||
		len(forwarder.approvalSeen) >= nativeLocationToolExchanges || len(forwarder.approvalPending) >= 8 {
		return errors.New("native approval request is repeated or exceeds its bound")
	}
	forwarder.approvalSeen[key], forwarder.approvalPending[key] = true, true
	forwarder.active.Add(1)
	go func() {
		defer forwarder.active.Done()
		approved, err := forwarder.approval(forwarder.ctx, *request)
		if err != nil {
			forwarder.mu.Lock()
			if forwarder.failure == nil {
				forwarder.failure = err
				close(forwarder.failureSignal)
			}
			forwarder.mu.Unlock()
			forwarder.cancel()
			return
		}
		select {
		case forwarder.replies <- NativeLocationFrame{Type: "approval-response", Approval: request, Approved: &approved}:
		case <-forwarder.ctx.Done():
		}
	}()
	return nil
}

func (forwarder *nativeLocationToolForwarder) approvalReplied(request *NativeApprovalRequest) {
	key, _ := NativeRPCRequestIdentity(request.ID)
	forwarder.mu.Lock()
	delete(forwarder.approvalPending, key)
	forwarder.mu.Unlock()
}

func (forwarder *nativeLocationToolForwarder) failureNotification() <-chan struct{} {
	if forwarder == nil {
		return nil
	}
	return forwarder.failureSignal
}

func (forwarder *nativeLocationToolForwarder) failureError() error {
	if forwarder == nil {
		return nil
	}
	forwarder.mu.Lock()
	defer forwarder.mu.Unlock()
	return forwarder.failure
}
