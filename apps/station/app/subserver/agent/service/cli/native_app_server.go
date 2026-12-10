package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"sync"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

// NativeApprovalRequest retains the provider's request and task identities.
// The callback only decides permission; it must never execute the described tool.
type NativeApprovalRequest struct {
	ID       json.RawMessage `json:"id"`
	Method   string          `json:"method"`
	ThreadID string          `json:"thread_id"`
	TurnID   string          `json:"turn_id"`
	ItemID   string          `json:"item_id"`
	// Bytes retain the exact native JSON across location-frame encoding.
	// RawMessage would compact its whitespace when the frame is marshalled.
	Params []byte `json:"params"`
	// SDK projections declare kind without changing original vendor parameters.
	Kind string `json:"kind,omitempty"`
}

type NativeApprovalHandler func(context.Context, NativeApprovalRequest) (bool, error)

// nativeAppServer translates one native task over the original RunProcess
// pipes. It owns no Conversation, approval storage, process or tool execution.
type nativeAppServer struct {
	request             *NativeTaskRequest
	prompt              string
	cwd                 string
	outgoing            chan []byte
	done                chan struct{}
	doneOnce            sync.Once
	failed              chan struct{}
	failMu              sync.Mutex
	failure             error
	textByItem          map[string]string
	textCompleted       map[string]bool
	approvalItemPending map[string]bool
	approvalItemKind    map[string]string
	mcpItems            map[string]*nativeMCPItem
	hookTrust           []nativeHookMetadata
}

type nativeMCPItem struct {
	server, tool, arguments string
	admitted                bool
}

func NativeApprovalSupported(command []string) bool {
	if len(command) == 0 {
		return false
	}
	adapter := adapterName(command[0])
	return adapter == "codex" || adapter == "trae"
}

func prepareNativeAppServer(request *NativeTaskRequest, prompt, cwd string, launch *ProcessRequest) {
	protocol := &nativeAppServer{
		request: request, prompt: prompt, cwd: cwd,
		outgoing: make(chan []byte, 8), done: make(chan struct{}), failed: make(chan struct{}),
		textByItem: make(map[string]string), textCompleted: make(map[string]bool),
		approvalItemPending: make(map[string]bool),
		approvalItemKind:    make(map[string]string),
		mcpItems:            make(map[string]*nativeMCPItem),
	}
	request.protocol = protocol
	launch.Input = nil
	launch.InputStream = protocol.writeInput
}

func (p *nativeAppServer) writeInput(ctx context.Context, writer io.Writer) error {
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-p.failed:
			return p.failureError()
		case body := <-p.outgoing:
			if _, err := writer.Write(append(body, '\n')); err != nil {
				return err
			}
		case <-p.done:
			return nil
		}
	}
}

func (p *nativeAppServer) fail(err error) {
	p.failMu.Lock()
	defer p.failMu.Unlock()
	if p.failure == nil {
		p.failure = err
		close(p.failed)
	}
}

func (p *nativeAppServer) failureError() error {
	p.failMu.Lock()
	defer p.failMu.Unlock()
	return p.failure
}

func (p *nativeAppServer) send(ctx context.Context, value any) error {
	body, err := json.Marshal(value)
	if err != nil || len(body) > NativeLocationFrameLimit {
		return errors.New("native protocol input exceeds its bound")
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case p.outgoing <- body:
		return nil
	}
}

func (p *nativeAppServer) call(ctx context.Context, id, method string, params any) error {
	return p.send(ctx, struct {
		ID     string `json:"id"`
		Method string `json:"method"`
		Params any    `json:"params"`
	}{id, method, params})
}

type nativeRPCMessage struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
	Error  json.RawMessage `json:"error"`
}

func NativeRPCRequestIdentity(raw json.RawMessage) (string, error) {
	return runtimev1.NativeRPCRequestIdentity(raw)
}

func nativeObject(raw json.RawMessage) (map[string]json.RawMessage, error) {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(raw, &object); err != nil || object == nil {
		return nil, errors.New("native protocol object is invalid")
	}
	return object, nil
}

func nativeString(object map[string]json.RawMessage, key string) string {
	var text string
	_ = json.Unmarshal(object[key], &text)
	return text
}

func (p *nativeAppServer) consume(ctx context.Context, stdout io.Reader, emit func(any) error) error {
	taskCtx, cancel := context.WithCancel(ctx)
	var callbacks sync.WaitGroup
	defer func() {
		cancel()
		callbacks.Wait()
		p.doneOnce.Do(func() { close(p.done) })
	}()
	approvalSlots := make(chan struct{}, 8)
	seen := make(map[string]bool)
	if err := p.call(taskCtx, "peers.initialize", "initialize", map[string]any{
		"clientInfo":   map[string]string{"name": "peers_touch", "version": "1"},
		"capabilities": map[string]bool{"experimentalApi": p.request.SessionInputRequired},
	}); err != nil {
		return err
	}
	stage, threadID, turnID := "initialize", "", ""
	var currentInputReceipts []*runtimev1.InputReceipt
	completed := false
	scanner := nativeLocationScanner(stdout)
	total, count := 0, 0
	for scanner.Scan() {
		total += len(scanner.Bytes()) + 1
		count++
		if total > 64*1024*1024 || count > 100000 {
			return errors.New("native app server output exceeds its bound")
		}
		if err := p.failureError(); err != nil {
			return err
		}
		var message nativeRPCMessage
		if err := json.Unmarshal(scanner.Bytes(), &message); err != nil {
			return errors.New("native app server emitted invalid JSON")
		}
		if message.Method == "" {
			key, err := NativeRPCRequestIdentity(message.ID)
			if err != nil || key != "s:peers."+stage || completed {
				return errors.New("native app server response does not match the outstanding request")
			}
			if len(message.Error) != 0 && !bytes.Equal(message.Error, []byte("null")) {
				return errors.New("native app server rejected " + stage)
			}
			result, err := nativeObject(message.Result)
			if err != nil {
				return err
			}
			switch stage {
			case "initialize":
				if err := p.send(taskCtx, map[string]any{"method": "initialized"}); err != nil {
					return err
				}
				if p.request.Tools != nil && p.request.Tools.Hooks != nil {
					stage = "hooks"
					if err := p.call(taskCtx, "peers.hooks", "hooks/list",
						map[string]any{"cwds": []string{p.cwd}}); err != nil {
						return err
					}
					continue
				}
				stage = "thread"
				if err := p.startThread(taskCtx); err != nil {
					return err
				}
			case "hooks", "hooks_verified":
				hook, err := nativeHookTrustInventory(message.Result, p.cwd, p.request.Tools.Hooks)
				if err != nil {
					return err
				}
				if stage == "hooks" {
					p.hookTrust = hook
					stage = "hook_trust"
					if err := p.call(taskCtx, "peers.hook_trust", "config/batchWrite",
						nativeHookTrustWrite(hook)); err != nil {
						return err
					}
					continue
				}
				for index, verified := range hook {
					if verified.Key != p.hookTrust[index].Key ||
						verified.Hash != p.hookTrust[index].Hash ||
						verified.DisplayOrder != p.hookTrust[index].DisplayOrder ||
						verified.Trust != "trusted" {
						return errors.New("native Hook exact hash trust was not confirmed")
					}
				}
				stage = "thread"
				if err := p.startThread(taskCtx); err != nil {
					return err
				}
			case "hook_trust":
				stage = "hooks_verified"
				if err := p.call(taskCtx, "peers.hooks_verified", "hooks/list",
					map[string]any{"cwds": []string{p.cwd}}); err != nil {
					return err
				}
			case "thread":
				thread, err := nativeObject(result["thread"])
				if err != nil {
					return err
				}
				threadID = nativeString(thread, "id")
				if threadID == "" || (p.request.SessionID != "" && threadID != p.request.SessionID) {
					return errors.New("native app server changed the original session")
				}
				var currentInputs []*runtimev1.ContextInput
				if p.request.SessionInputRequired {
					currentInputs, err = p.request.SessionInput(taskCtx, threadID)
					if err != nil {
						return err
					}
				}
				contexts, err := nativeSessionInputContext(currentInputs)
				if err != nil {
					return err
				}
				if err := emit(map[string]any{"type": "thread.started", "thread_id": threadID}); err != nil {
					return err
				}
				params := map[string]any{
					"threadId":       threadID,
					"input":          []any{map[string]any{"type": "text", "text": p.prompt, "text_elements": []any{}}},
					"approvalPolicy": "untrusted", "approvalsReviewer": "user",
				}
				if len(contexts) != 0 {
					params["additionalContext"] = contexts
				}
				if p.request.Model != "" {
					params["model"] = p.request.Model
				}
				if p.request.Effort != "" {
					params["effort"] = p.request.Effort
				}
				stage = "turn"
				if err := p.call(taskCtx, "peers.turn", "turn/start", params); err != nil {
					return err
				}
				currentInputReceipts, err = runtimev1.InputReceipts(currentInputs, nil)
				if err != nil {
					return err
				}
			case "turn":
				turn, err := nativeObject(result["turn"])
				if err != nil || nativeString(turn, "id") == "" {
					return errors.New("native app server did not establish its Turn")
				}
				if turnID != "" && turnID != nativeString(turn, "id") {
					return errors.New("native app server changed its Turn")
				}
				turnID, stage = nativeString(turn, "id"), "running"
				for _, receipt := range currentInputReceipts {
					if p.request.InputDelivered != nil {
						if err := p.request.InputDelivered(taskCtx, receipt); err != nil {
							return err
						}
					}
				}
				currentInputReceipts = nil
			default:
				return errors.New("native app server emitted an unexpected response")
			}
			continue
		}
		if completed {
			// Closing stdin terminates this invocation. Shutdown notifications
			// carry no new task events or authority.
			if len(message.ID) != 0 {
				return errors.New("native app server requested work after completion")
			}
			continue
		}
		params, err := nativeObject(message.Params)
		if err != nil {
			return err
		}
		if len(message.ID) != 0 {
			key, err := NativeRPCRequestIdentity(message.ID)
			if err != nil || seen[key] || threadID == "" || turnID == "" ||
				nativeString(params, "threadId") != threadID || nativeString(params, "turnId") != turnID {
				return errors.New("native approval request has a stale or repeated identity")
			}
			seen[key] = true
			if message.Method == "mcpServer/elicitation/request" {
				if err := p.admitOriginalMCPRequest(params); err != nil {
					return err
				}
				// This admits transport to the invocation's registered Peers
				// channel. Its original dispatcher still owns tool permission,
				// budget and execution. Never persist vendor session trust.
				if err := p.send(taskCtx, struct {
					ID     json.RawMessage `json:"id"`
					Result any             `json:"result"`
				}{message.ID, map[string]any{"action": "accept", "content": map[string]any{}}}); err != nil {
					return err
				}
				continue
			}
			if message.Method != "item/commandExecution/requestApproval" &&
				message.Method != "item/fileChange/requestApproval" {
				return errors.New("native server request is unsupported")
			}
			itemID := nativeString(params, "itemId")
			if itemID == "" || p.request.Approval == nil {
				return errors.New("native approval has no original permission owner")
			}
			if pending, known := p.approvalItemPending[itemID]; known && !pending {
				return errors.New("native approval requested work for a completed item")
			}
			kind := "command_execution"
			if message.Method == "item/fileChange/requestApproval" {
				kind = "file_change"
			}
			if previous := p.approvalItemKind[itemID]; previous != "" && previous != kind {
				return errors.New("native approval changed its original item kind")
			}
			p.approvalItemPending[itemID] = true
			p.approvalItemKind[itemID] = kind
			select {
			case approvalSlots <- struct{}{}:
			default:
				return errors.New("native approval concurrency exceeds its bound")
			}
			request := NativeApprovalRequest{
				ID: append(json.RawMessage(nil), message.ID...), Method: message.Method,
				ThreadID: threadID, TurnID: turnID, ItemID: itemID,
				Params: append(json.RawMessage(nil), message.Params...),
			}
			callbacks.Add(1)
			go func() {
				defer callbacks.Done()
				defer func() { <-approvalSlots }()
				approved, err := p.request.Approval(taskCtx, request)
				if err == nil && taskCtx.Err() == nil {
					decision := "decline"
					if approved {
						decision = "accept"
					}
					err = p.send(taskCtx, struct {
						ID     json.RawMessage `json:"id"`
						Result any             `json:"result"`
					}{request.ID, map[string]string{"decision": decision}})
				}
				if err != nil && taskCtx.Err() == nil {
					p.fail(err)
					cancel()
				}
			}()
			continue
		}
		if err := p.notification(params, message.Method, threadID, &turnID, emit, &completed, message.Params); err != nil {
			return err
		}
		if completed {
			cancel()
			p.doneOnce.Do(func() { close(p.done) })
		}
		if taskCtx.Err() != nil && !completed {
			if err := p.failureError(); err != nil {
				return err
			}
			return taskCtx.Err()
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	if err := p.failureError(); err != nil {
		return err
	}
	if !completed {
		return errors.New("native app server task completion is missing")
	}
	return ctx.Err()
}

func (p *nativeAppServer) startThread(ctx context.Context) error {
	params := map[string]any{
		"cwd": p.cwd, "approvalPolicy": "untrusted", "approvalsReviewer": "user",
		"sandbox": "workspace-write",
	}
	if p.request.Model != "" {
		params["model"] = p.request.Model
	}
	method := "thread/start"
	if p.request.SessionID != "" {
		method = "thread/resume"
		params["threadId"] = p.request.SessionID
	}
	return p.call(ctx, "peers.thread", method, params)
}

func (p *nativeAppServer) notification(params map[string]json.RawMessage, method, threadID string,
	turnID *string, emit func(any) error, completed *bool, original json.RawMessage,
) error {
	switch method {
	case "turn/started", "turn/completed", "item/started", "item/completed",
		"item/agentMessage/delta", "item/reasoning/textDelta", "item/reasoning/summaryTextDelta",
		"item/commandExecution/outputDelta", "item/fileChange/outputDelta", "item/fileChange/patchUpdated":
		if threadID == "" || nativeString(params, "threadId") != threadID {
			return errors.New("native event belongs to another session")
		}
	default:
		return nil
	}
	if method == "turn/started" || method == "turn/completed" {
		turn, err := nativeObject(params["turn"])
		if err != nil || nativeString(turn, "id") == "" {
			return errors.New("native Turn event is invalid")
		}
		if *turnID != "" && *turnID != nativeString(turn, "id") {
			return errors.New("native event belongs to another Turn")
		}
		*turnID = nativeString(turn, "id")
		if method == "turn/started" {
			return nil
		}
		if nativeString(turn, "status") != "completed" {
			return errors.New("native Turn did not complete successfully")
		}
		for _, pending := range p.approvalItemPending {
			if pending {
				return errors.New("native Turn completed without its original approval item outcome")
			}
		}
		*completed = true
		return emit(map[string]any{"type": "turn.completed"})
	}
	if *turnID == "" || nativeString(params, "turnId") != *turnID {
		return errors.New("native item belongs to another Turn")
	}
	switch method {
	case "item/agentMessage/delta":
		id, delta := nativeString(params, "itemId"), nativeString(params, "delta")
		if id == "" || p.textCompleted[id] {
			return errors.New("native text has an invalid or completed item")
		}
		p.textByItem[id] += delta
		return emit(map[string]any{"type": "text.delta", "content": delta})
	case "item/reasoning/textDelta", "item/reasoning/summaryTextDelta":
		return emit(map[string]any{"type": "thinking", "content": nativeString(params, "delta")})
	case "item/started", "item/completed", "item/commandExecution/outputDelta",
		"item/fileChange/outputDelta", "item/fileChange/patchUpdated":
		if method != "item/started" && method != "item/completed" {
			return emitNativeItemActivity(method, original, emit)
		}
		item, err := nativeObject(params["item"])
		if err != nil {
			return err
		}
		kind := nativeString(item, "type")
		if NativeItemKind(kind) == "mcp_tool_call" {
			if err := p.observeOriginalMCPItem(method, item); err != nil {
				return err
			}
		}
		if kind == "agentMessage" && method == "item/completed" {
			id, text := nativeString(item, "id"), nativeString(item, "text")
			if id == "" || p.textCompleted[id] || !strings.HasPrefix(text, p.textByItem[id]) {
				return errors.New("native completed text differs from its streamed item")
			}
			remaining := strings.TrimPrefix(text, p.textByItem[id])
			p.textCompleted[id] = true
			delete(p.textByItem, id)
			if remaining != "" {
				return emit(map[string]any{"type": "text.delta", "content": remaining})
			}
			return nil
		}
		if kind == "agentMessage" || kind == "reasoning" {
			return nil
		}
		if method == "item/completed" {
			if expected := p.approvalItemKind[nativeString(item, "id")]; expected != "" &&
				expected != NativeItemKind(kind) {
				return errors.New("native result changed its original approval item kind")
			}
			p.approvalItemPending[nativeString(item, "id")] = false
		}
		return emitNativeItemActivity(method, original, emit)
	}
	return nil
}

func nativeMCPArguments(raw json.RawMessage) (string, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var arguments map[string]any
	if decoder.Decode(&arguments) != nil || arguments == nil || decoder.Decode(new(any)) != io.EOF {
		return "", errors.New("native MCP arguments are invalid")
	}
	body, err := json.Marshal(arguments)
	return string(body), err
}

func (p *nativeAppServer) observeOriginalMCPItem(method string, item map[string]json.RawMessage) error {
	id := nativeString(item, "id")
	arguments, err := nativeMCPArguments(item["arguments"])
	if id == "" || err != nil {
		return errors.New("native MCP item has no original identity or arguments")
	}
	observed := &nativeMCPItem{server: nativeString(item, "server"), tool: nativeString(item, "tool"),
		arguments: arguments}
	if method == "item/started" {
		if _, known := p.approvalItemPending[id]; known || len(p.mcpItems) >= 8 {
			return errors.New("native MCP item is repeated or exceeds its bound")
		}
		p.mcpItems[id] = observed
		p.approvalItemPending[id] = true
		return nil
	}
	if original := p.mcpItems[id]; original != nil {
		if original.server != observed.server || original.tool != observed.tool || original.arguments != arguments {
			return errors.New("native MCP outcome changed its original item")
		}
		delete(p.mcpItems, id)
	}
	return nil
}

func (p *nativeAppServer) admitOriginalMCPRequest(params map[string]json.RawMessage) error {
	if p.request.Tools == nil || p.request.Tools.URL == "" || p.request.Tools.Token == "" ||
		nativeString(params, "serverName") != "peers_turn" || nativeString(params, "mode") != "form" {
		return errors.New("native MCP elicitation is outside the original Peers channel")
	}
	schema, err := nativeObject(params["requestedSchema"])
	if err != nil || len(schema) != 2 || nativeString(schema, "type") != "object" {
		return errors.New("native MCP elicitation requires unsupported user input")
	}
	properties, err := nativeObject(schema["properties"])
	if err != nil || len(properties) != 0 {
		return errors.New("native MCP elicitation requires unsupported user input")
	}
	meta, err := nativeObject(params["_meta"])
	if err != nil || nativeString(meta, "codex_approval_kind") != "mcp_tool_call" {
		return errors.New("native MCP elicitation has no original tool request")
	}
	arguments, err := nativeMCPArguments(meta["tool_params"])
	if err != nil {
		return err
	}
	var matched *nativeMCPItem
	for _, item := range p.mcpItems {
		if item.server != "peers_turn" || item.arguments != arguments {
			continue
		}
		if matched != nil {
			return errors.New("native MCP elicitation has ambiguous original items")
		}
		matched = item
	}
	if matched == nil || matched.admitted || !containsNativeTool(p.request.Tools.Names, matched.tool) {
		return errors.New("native MCP elicitation has no original registered pending tool")
	}
	matched.admitted = true
	return nil
}

func containsNativeTool(names []string, name string) bool {
	for _, candidate := range names {
		if candidate == name {
			return true
		}
	}
	return false
}

func emitNativeItemActivity(method string, params json.RawMessage, emit func(any) error) error {
	event := &NativeItemEvent{Method: method, Params: append([]byte(nil), params...)}
	item, err := DecodeNativeItem(event)
	if err != nil {
		return err
	}
	return emit(map[string]any{"type": "activity", "activity": map[string]any{
		"id": item.ItemID, "kind": item.Kind, "status": item.Status, "title": item.Kind,
		"native_item": event,
	}})
}

// ConsumeNativeTaskOutput preserves the existing bounded event consumer while
// translating the interactive provider protocol. RunProcess remains the sole
// process and pipe supervisor.
func ConsumeNativeTaskOutput(ctx context.Context, request *NativeTaskRequest, output io.Reader, consume OutputConsumer) error {
	if request == nil {
		return consume(ctx, output)
	}
	translate := func(emit func(any) error) error {
		return request.protocol.consume(ctx, output, emit)
	}
	if request.protocol == nil {
		if len(request.Command) == 0 {
			return consume(ctx, output)
		}
		adapter := adapterName(request.Command[0])
		if adapter != "codex" && adapter != "trae" {
			return consume(ctx, output)
		}
		translate = func(emit func(any) error) error {
			return consumeNativeExecOutput(ctx, request, output, emit)
		}
	}
	reader, writer := io.Pipe()
	done := make(chan error, 1)
	go func() {
		err := consume(ctx, reader)
		_ = reader.CloseWithError(err)
		done <- err
	}()
	stop := context.AfterFunc(ctx, func() {
		_ = reader.CloseWithError(ctx.Err())
		_ = writer.CloseWithError(ctx.Err())
	})
	defer stop()
	err := translate(func(value any) error {
		if envelope, ok := value.(map[string]any); ok {
			if activity, ok := envelope["activity"].(map[string]any); ok {
				if item, ok := activity["native_item"].(*NativeItemEvent); ok {
					if err := CaptureNativeItemOutputs(ctx, request.Workspace, item); err != nil {
						return err
					}
				}
			}
		}
		body, err := json.Marshal(value)
		if err != nil {
			return err
		}
		_, err = writer.Write(append(body, '\n'))
		return err
	})
	_ = writer.CloseWithError(err)
	return errors.Join(err, <-done)
}
