package cli

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
)

// This translates only the native exec wire at its actual process location.
// Capture and publication stay with the same original owners as app-server.
func consumeNativeExecOutput(ctx context.Context, request *NativeTaskRequest, output io.Reader, emit func(any) error) error {
	session := request.SessionID
	scanner := bufio.NewScanner(output)
	scanner.Buffer(make([]byte, 4096), NativeLocationFrameLimit)
	for scanner.Scan() {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		line := append(json.RawMessage(nil), scanner.Bytes()...)
		if len(bytes.TrimSpace(line)) == 0 {
			continue
		}
		var event struct {
			Type      string          `json:"type"`
			ThreadID  string          `json:"thread_id"`
			SessionID string          `json:"session_id"`
			Item      json.RawMessage `json:"item"`
		}
		if json.Unmarshal(line, &event) != nil {
			return errors.New("native exec emitted invalid JSONL")
		}
		switch event.Type {
		case "thread.started", "session.started":
			id := event.ThreadID
			if event.Type == "session.started" {
				id = event.SessionID
			}
			if !validNativeItemID(id) || (session != "" && session != id) {
				return errors.New("native exec changed its original session")
			}
			session = id
		case "item.started", "item.updated", "item.completed":
			var item struct {
				Type string `json:"type"`
			}
			if json.Unmarshal(event.Item, &item) != nil {
				return errors.New("native exec emitted an invalid item")
			}
			switch item.Type {
			case "command_execution", "file_change", "todo_list", "mcp_tool_call",
				"collab_tool_call", "collab_agent_tool_call", "web_search":
				if !validNativeItemID(session) {
					return errors.New("native exec item preceded its original session")
				}
				encodedSession, _ := json.Marshal(session)
				params := append([]byte(`{"threadId":`), encodedSession...)
				params = append(params, []byte(`,"event":`)...)
				params = append(params, line...)
				params = append(params, '}')
				if err := emitNativeItemActivity("exec/"+event.Type, params, emit); err != nil {
					return err
				}
				continue
			}
		}
		if err := emit(line); err != nil {
			return err
		}
	}
	return scanner.Err()
}
