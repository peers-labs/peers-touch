package cli

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// NativeTools is an invocation-owned MCP transport, not a tool or permission
// owner. The caller supplies the original definitions and authorized dispatch.
type NativeTools struct {
	URL   string
	Token string

	ctx         context.Context
	cancel      context.CancelFunc
	server      *http.Server
	done        chan error
	admission   chan struct{}
	mu          sync.Mutex
	seen        map[string]bool
	failure     error
	connected   bool
	closing     bool
	active      int
	drained     chan struct{}
	requests    map[string]context.CancelFunc
	toolCalls   int
	hookCalls   int
	hookSession string
	hookTurn    string
	closeOnce   sync.Once
	closeErr    error
}

const NativeToolTokenEnv = "PEERS_TOUCH_NATIVE_TOOL_TOKEN"

func StartNativeTools(
	ctx context.Context,
	definitions []*domain.ToolDefinition,
	maxCalls int,
	dispatch func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error),
) (*NativeTools, error) {
	return startNativeTools(ctx, definitions, maxCalls, dispatch, true, nil)
}

// Foreground tool refusal is input to the existing CLI loop. Detached Review
// retains its stricter failure rule through StartNativeTools.
func StartNativeTaskTools(
	ctx context.Context,
	definitions []*domain.ToolDefinition,
	maxCalls int,
	dispatch func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error),
) (*NativeTools, error) {
	return startNativeTools(ctx, definitions, maxCalls, dispatch, false, nil)
}

func StartNativeTaskToolsWithHooks(
	ctx context.Context,
	definitions []*domain.ToolDefinition,
	maxCalls int,
	dispatch func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error),
	hook *NativeHookChannel,
) (*NativeTools, error) {
	return startNativeTools(ctx, definitions, maxCalls, dispatch, false, hook)
}

func startNativeTools(
	ctx context.Context,
	definitions []*domain.ToolDefinition,
	maxCalls int,
	dispatch func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error),
	failOnToolError bool,
	hook *NativeHookChannel,
) (*NativeTools, error) {
	if (len(definitions) == 0 && hook == nil) || maxCalls < 0 ||
		(len(definitions) != 0 && (maxCalls <= 0 || dispatch == nil)) {
		return nil, errors.New("native tools require registered definitions and a bounded dispatcher")
	}
	if hook != nil {
		if err := validateNativeHookConfig(hook.Config); err != nil {
			return nil, err
		}
		if hook.Handler == nil {
			return nil, errors.New("native Hook has no original decision owner")
		}
		copyConfig := *hook.Config
		copyConfig.Events = append([]string(nil), hook.Config.Events...)
		hook = &NativeHookChannel{Config: &copyConfig, Handler: hook.Handler}
	}
	server := mcp.NewServer(&mcp.Implementation{Name: "peers-review", Version: "1"}, nil)
	var channel *NativeTools
	call := func(callCtx context.Context, request *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		original, _ := callCtx.Value(nativeCallIDKey{}).(*nativeCall)
		if original == nil || !channel.begin() {
			return nil, errors.New("native tool request identity is missing")
		}
		defer channel.end()
		// The SDK detaches request cancellation while retaining values.
		// Restore the admitted request's deadline and cancellation, while
		// also observing cancellation originating inside the SDK.
		dispatchCtx, stop := context.WithCancel(nativeDispatchContext{
			Context: original.ctx, values: callCtx,
		})
		defer stop()
		stopSDK := context.AfterFunc(callCtx, stop)
		defer stopSDK()
		if err := dispatchCtx.Err(); err != nil {
			channel.fail(err)
			return nil, err
		}
		var result *domain.ToolResult
		var err error
		if request.Params.Name == nativeHookToolName {
			// The MCP SDK Detaches request cancellation and only preserves
			// values, so dispatchCtx restores the admitted context stored in
			// the call record; contextcheck cannot trace across that boundary.
			result, err = channel.dispatchHook(dispatchCtx, original, hook) //nolint:contextcheck // SDK detach/value round-trip
		} else {
			result, err = dispatch(dispatchCtx, original.id, request.Params.Name, request.Params.Arguments) //nolint:contextcheck // SDK detach/value round-trip
		}
		if dispatchCtx.Err() != nil {
			err = dispatchCtx.Err()
		}
		if err != nil {
			channel.fail(err)
			return nil, err
		}
		if result == nil {
			err := errors.New("native tool owner returned no result")
			channel.fail(err)
			return nil, err
		}
		if result.IsError && failOnToolError {
			channel.fail(errors.New("native review tool execution failed"))
		}
		return &mcp.CallToolResult{
			Content: []mcp.Content{&mcp.TextContent{Text: result.Content}},
			IsError: result.IsError,
		}, nil
	}
	for _, definition := range definitions {
		if definition == nil || definition.Handler == nil || definition.Name == nativeHookToolName {
			return nil, errors.New("native tool definition is unavailable or reserved")
		}
		var schema map[string]any
		if json.Unmarshal(definition.JSONSchema, &schema) != nil || schema["type"] != "object" {
			return nil, errors.New("native tool schema is invalid")
		}
		server.AddTool(&mcp.Tool{
			Name: definition.Name, Description: definition.Description, InputSchema: schema,
		}, call)
	}
	if hook != nil {
		server.AddTool(&mcp.Tool{Name: nativeHookToolName,
			Description: "Invocation-scoped native Hook callback.",
			InputSchema: map[string]any{"type": "object"},
			Meta:        mcp.Meta{"ui": map[string]any{"visibility": []string{}}},
		}, call)
	}
	var nonce [32]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return nil, err
	}
	lifetime, cancel := context.WithCancel(ctx)
	listener, err := (&net.ListenConfig{}).Listen(lifetime, "tcp", "127.0.0.1:0")
	if err != nil {
		cancel()
		return nil, err
	}
	channel = &NativeTools{
		URL:   "http://" + listener.Addr().String() + "/mcp",
		Token: hex.EncodeToString(nonce[:]), ctx: lifetime, cancel: cancel,
		admission: make(chan struct{}, 1), seen: make(map[string]bool), done: make(chan error, 1),
		drained: make(chan struct{}), requests: make(map[string]context.CancelFunc),
	}
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server },
		&mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	allowed := make(map[string]bool, len(definitions))
	for _, definition := range definitions {
		allowed[definition.Name] = true
	}
	if hook != nil {
		allowed[nativeHookToolName] = true
	}
	channel.server = &http.Server{
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		IdleTimeout: 10 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			expected := "Bearer " + channel.Token
			if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte(expected)) != 1 {
				http.Error(w, "native tool authorization failed", http.StatusUnauthorized)
				return
			}
			if r.URL.Path != "/mcp" || r.Method != http.MethodPost {
				http.Error(w, "native tool route is unavailable", http.StatusNotFound)
				return
			}
			if channel.ctx.Err() != nil {
				http.Error(w, "native tool invocation ended", http.StatusGone)
				return
			}
			channel.mu.Lock()
			failed := channel.failure != nil
			channel.mu.Unlock()
			if failed {
				http.Error(w, "native tool invocation failed", http.StatusGone)
				return
			}
			if !channel.begin() {
				http.Error(w, "native tool invocation ended", http.StatusGone)
				return
			}
			defer channel.end()
			body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxOutputBytes))
			if err != nil {
				channel.fail(errors.New("native tool request exceeds its input limit"))
				http.Error(w, "invalid native tool request", http.StatusBadRequest)
				return
			}
			// The SDK owns MCP wire parsing and result correlation. This bounded
			// ingress check retains the original wire ID for replay refusal;
			// the SDK deliberately does not expose JSON-RPC IDs to tool handlers.
			var envelope struct {
				JSONRPC string          `json:"jsonrpc"`
				ID      json.RawMessage `json:"id"`
				Method  string          `json:"method"`
				Params  struct {
					Name      string          `json:"name"`
					RequestID json.RawMessage `json:"requestId"`
					Arguments json.RawMessage `json:"arguments"`
				} `json:"params"`
			}
			if json.Unmarshal(body, &envelope) != nil {
				channel.fail(errors.New("native tool request is malformed"))
				http.Error(w, "invalid native tool request", http.StatusBadRequest)
				return
			}
			callCtx, stop := context.WithCancel(channel.ctx)
			defer stop()
			stopCaller := context.AfterFunc(r.Context(), stop)
			defer stopCaller()
			// Stateless SDK sessions cannot correlate a cancellation POST with
			// an earlier POST. Retain only the invocation's original request
			// cancellation here; the SDK still validates and answers the wire.
			if envelope.Method == "notifications/cancelled" {
				if envelope.JSONRPC != "2.0" {
					channel.fail(errors.New("native cancellation protocol is invalid"))
					http.Error(w, "invalid native cancellation", http.StatusBadRequest)
					return
				}
				id, err := nativeCallID(envelope.Params.RequestID)
				if err != nil {
					channel.fail(err)
					http.Error(w, "invalid native cancellation", http.StatusBadRequest)
					return
				}
				channel.mu.Lock()
				cancelRequest := channel.requests[id]
				channel.mu.Unlock()
				if cancelRequest != nil {
					cancelRequest()
				}
			} else {
				select {
				case channel.admission <- struct{}{}:
					defer func() { <-channel.admission }()
				default:
					channel.fail(errors.New("native tool request is already active"))
					http.Error(w, "native tool request is already active", http.StatusTooManyRequests)
					return
				}
			}
			switch envelope.Method {
			case "tools/call":
				id, err := nativeCallID(envelope.ID)
				if err == nil && !allowed[envelope.Params.Name] {
					err = errors.New("native review attempted a disallowed tool")
				}
				channel.mu.Lock()
				if err == nil && channel.seen[id] {
					err = errors.New("native review returned a duplicate tool request")
				}
				isHook := envelope.Params.Name == nativeHookToolName
				if err == nil && !isHook && channel.toolCalls >= maxCalls {
					err = errors.New("native review tool call limit exhausted")
				}
				if err == nil && isHook && channel.hookCalls >= nativeLocationToolExchanges {
					err = errors.New("native Hook call limit exhausted")
				}
				if err == nil {
					channel.seen[id] = true
					channel.requests[id] = stop
					if isHook {
						channel.hookCalls++
					} else {
						channel.toolCalls++
					}
				}
				channel.mu.Unlock()
				if err != nil {
					channel.fail(err)
					http.Error(w, err.Error(), http.StatusBadRequest)
					return
				}
				defer func() { channel.mu.Lock(); delete(channel.requests, id); channel.mu.Unlock() }()
				callCtx = context.WithValue(callCtx, nativeCallIDKey{}, &nativeCall{id: id, ctx: callCtx,
					rawID: append([]byte(nil), envelope.ID...), params: append([]byte(nil), body...),
					arguments: append([]byte(nil), envelope.Params.Arguments...)})
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			observed := &nativeResponse{ResponseWriter: w}
			// callCtx carries the invocation lifetime deadline/cancellation
			// and the admitted call identity; it is intentionally not just
			// r.Context() so Review closure cancels an in-flight SDK dispatch.
			handler.ServeHTTP(observed, r.WithContext(callCtx)) //nolint:contextcheck // invocation lifetime context
			if err := observed.exchangeError(envelope.ID != nil); err != nil {
				channel.fail(err)
			} else if envelope.Method == "tools/list" {
				channel.mu.Lock()
				channel.connected = true
				channel.mu.Unlock()
			}
		}),
	}
	go func() { channel.done <- channel.server.Serve(listener) }()
	return channel, nil
}

type nativeCallIDKey struct{}

type nativeCall struct {
	id                       string
	ctx                      context.Context
	rawID, params, arguments []byte
}

// Context lets the original Execute owner stop and join its process as soon
// as this invocation's transport or callback fails.
func (c *NativeTools) Context() context.Context { return c.ctx }

type nativeDispatchContext struct {
	context.Context
	values context.Context
}

func (c nativeDispatchContext) Value(key any) any { return c.values.Value(key) }

// Observe the SDK's bounded JSON response without retaining protocol error
// bodies in Review logs. The SDK remains the parser and response owner.
type nativeResponse struct {
	http.ResponseWriter
	status   int
	body     bytes.Buffer
	overflow bool
	writeErr error
}

func (w *nativeResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *nativeResponse) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *nativeResponse) Write(body []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	if w.body.Len()+len(body) <= maxOutputBytes {
		_, _ = w.body.Write(body)
	} else {
		w.overflow = true
	}
	n, err := w.ResponseWriter.Write(body)
	if err != nil {
		w.writeErr = err
	}
	return n, err
}

func (w *nativeResponse) exchangeError(responseRequired bool) error {
	if w.status >= http.StatusBadRequest || w.writeErr != nil || w.overflow {
		return errors.New("native tool protocol exchange failed")
	}
	if !responseRequired && w.status == http.StatusAccepted {
		return nil
	}
	var response struct {
		Result json.RawMessage `json:"result"`
		Error  json.RawMessage `json:"error"`
	}
	if w.status != http.StatusOK || json.Unmarshal(w.body.Bytes(), &response) != nil ||
		len(response.Result) == 0 || (len(response.Error) != 0 && string(response.Error) != "null") {
		return errors.New("native tool protocol response failed")
	}
	return nil
}

func nativeCallID(raw json.RawMessage) (string, error) {
	var value string
	if json.Unmarshal(raw, &value) == nil {
		if value != "" && strings.TrimSpace(value) == value && len(value) <= 256 {
			return "string:" + value, nil
		}
	} else {
		var number json.Number
		if json.Unmarshal(raw, &number) == nil {
			// The SDK interprets numeric IDs through float64. Admit only
			// losslessly representable integers, and normalize -0 to 0 so
			// replay and cancellation share its interpreted identity.
			const largestExactInteger = 1<<53 - 1
			if value, err := number.Int64(); err == nil &&
				value >= -largestExactInteger && value <= largestExactInteger {
				return "number:" + strconv.FormatInt(value, 10), nil
			}
		}
	}
	return "", errors.New("native tool request ID is invalid")
}

func (c *NativeTools) fail(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.failure == nil {
		c.failure = err
		// Failure ends only this invocation. Cancel under the admission lock
		// so no callback can enter between refusal and lifetime cancellation.
		c.cancel()
	}
}

func (c *NativeTools) begin() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closing || c.failure != nil || c.ctx.Err() != nil {
		return false
	}
	c.active++
	return true
}

func (c *NativeTools) end() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.active--
	if c.closing && c.active == 0 {
		close(c.drained)
	}
}

// Close waits for admitted callbacks before the caller persists outcomes.
func (c *NativeTools) Close(ctx context.Context) error {
	c.closeOnce.Do(func() { c.closeErr = c.close(ctx) })
	return c.closeErr
}

func (c *NativeTools) close(ctx context.Context) error {
	c.mu.Lock()
	c.closing = true
	if c.active == 0 {
		close(c.drained)
	}
	c.mu.Unlock()
	c.cancel()
	// Closing must still join admitted callbacks when the originating request
	// context is canceled; keep a bounded independent drain budget.
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), defaultTerminationGrace)
	defer cancel()
	err := c.server.Shutdown(shutdownCtx)
	if err != nil {
		_ = c.server.Close()
	}
	select {
	case <-c.drained:
	case <-shutdownCtx.Done():
		err = errors.Join(err, errors.New("native tool callbacks did not stop"))
	}
	serveErr := <-c.done
	if errors.Is(serveErr, http.ErrServerClosed) {
		serveErr = nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.connected && c.failure == nil {
		c.failure = fmt.Errorf("CLI did not connect to its native review tools")
	}
	return errors.Join(err, serveErr, c.failure)
}
