// Package pluginrpc defines bidirectional stdio JSON-RPC for external plugins.
//
// Wire format: newline-delimited JSON-RPC 2.0 frames on stdin/stdout.
//
// Direction is encoded by the JSON-RPC shape, not the id: a frame with a
// "method" field is a request originating on the other side; a frame without
// one is the response to one of this side's pending calls. This keeps the two
// peers' independent id spaces unambiguous.
package pluginrpc

import (
	"encoding/json"
	"fmt"
	"strconv"
)

// ProtocolMin/Max name the contract range this host speaks.
const (
	ProtocolMin = 1
	ProtocolMax = 4
)

// MaxFrameBytes bounds a single NDJSON frame on both sides.
const MaxFrameBytes = 4 * 1024 * 1024

// Host -> plugin methods. The SDK wire owns only the lifecycle handshake
// methods; channel and bidirectional method names are registered as the
// union in apps/station/app/subserver/channel/pluginrpc/methods.go so the
// host channel layer and external plugins share one wire-string vocabulary.
const (
	MethodInitialize = "initialize"
	MethodHealth     = "health"
	MethodShutdown   = "shutdown"
)

// JSON-RPC error codes. Standard values follow the JSON-RPC 2.0 specification;
// adapter failures use the -32000..-32099 implementation range.
const (
	CodeParseError     = -32700
	CodeInvalidRequest = -32600
	CodeMethodNotFound = -32601
	CodeInvalidParams  = -32602
	// CodeBusy is a transient admission or delivery failure.
	CodeBusy = -32001
	// CodeRejected is a non-retryable adapter rejection.
	CodeRejected = -32002
	// CodeUnauthorized reports rejected/missing platform credentials.
	CodeUnauthorized = -32003
)

// Request is a JSON-RPC call frame (either direction).
type Request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      int64           `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

// Response is a JSON-RPC result/error frame (either direction). Responses
// never carry Method so the reader can distinguish them from new requests.
type Response struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      int64           `json:"id"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *RPCError       `json:"error,omitempty"`
}

// RPCError follows the JSON-RPC error shape.
type RPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (e *RPCError) Error() string { return "rpc error " + strconv.Itoa(e.Code) + ": " + e.Message }

// InitializeParams are sent on first handshake.
type InitializeParams struct {
	ProtocolMin int    `json:"protocol_min"`
	ProtocolMax int    `json:"protocol_max"`
	HostName    string `json:"host_name"`
}

// InitializeResult is the plugin capability declaration.
type InitializeResult struct {
	Protocol     int      `json:"protocol"`
	Name         string   `json:"name"`
	Version      string   `json:"version"`
	Provider     string   `json:"provider"`
	Capabilities []string `json:"capabilities,omitempty"`
}

// HealthResult reports liveness from the plugin.
type HealthResult struct {
	OK      bool   `json:"ok"`
	Message string `json:"message,omitempty"`
}

// NewRequest encodes a call.
func NewRequest(id int64, method string, params any) ([]byte, error) {
	var raw json.RawMessage
	if params != nil {
		b, err := json.Marshal(params)
		if err != nil {
			return nil, err
		}
		raw = b
	}
	return json.Marshal(Request{JSONRPC: "2.0", ID: id, Method: method, Params: raw})
}

// NewResponse encodes a result frame for the given request id.
func NewResponse(id int64, result any) ([]byte, error) {
	raw := json.RawMessage("null")
	if result != nil {
		b, err := json.Marshal(result)
		if err != nil {
			return nil, err
		}
		raw = b
	}
	return json.Marshal(Response{JSONRPC: "2.0", ID: id, Result: raw})
}

// NewErrorResponse encodes an error frame for the given request id.
func NewErrorResponse(id int64, code int, message string) ([]byte, error) {
	return json.Marshal(Response{
		JSONRPC: "2.0",
		ID:      id,
		Error:   &RPCError{Code: code, Message: message},
	})
}

// DecodeFrame parses one NDJSON line into either a request or a response.
// Exactly one of the returned pointers is non-nil.
func DecodeFrame(line []byte) (*Request, *Response, error) {
	var probe struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      *int64          `json:"id"`
		Method  *string         `json:"method"`
		Result  json.RawMessage `json:"result,omitempty"`
		Error   *RPCError       `json:"error,omitempty"`
	}
	if err := json.Unmarshal(line, &probe); err != nil {
		return nil, nil, fmt.Errorf("decode rpc frame: %w", err)
	}
	if probe.JSONRPC != "2.0" {
		return nil, nil, fmt.Errorf("unexpected jsonrpc version")
	}
	if probe.ID == nil || *probe.ID < 0 {
		return nil, nil, fmt.Errorf("invalid rpc frame ID")
	}
	if probe.Method != nil {
		if *probe.Method == "" || (*probe.ID == 0 && *probe.Method != "$/cancelRequest") ||
			len(probe.Result) != 0 || probe.Error != nil {
			return nil, nil, fmt.Errorf("invalid rpc request")
		}
		var req Request
		if err := json.Unmarshal(line, &req); err != nil {
			return nil, nil, fmt.Errorf("decode rpc request: %w", err)
		}
		return &req, nil, nil
	}
	if *probe.ID == 0 || (len(probe.Result) == 0) == (probe.Error == nil) {
		return nil, nil, fmt.Errorf("invalid rpc response")
	}
	var resp Response
	if err := json.Unmarshal(line, &resp); err != nil {
		return nil, nil, fmt.Errorf("decode rpc response: %w", err)
	}
	return nil, &resp, nil
}

// DecodeResponse parses one response frame.
func DecodeResponse(line []byte) (Response, error) {
	_, resp, err := DecodeFrame(line)
	if err != nil {
		return Response{}, err
	}
	if resp == nil {
		return Response{}, fmt.Errorf("frame is a request, not a response")
	}
	return *resp, nil
}

// EncodeResult builds a success frame (used by plugins/test echo).
func EncodeResult(id int64, result any) ([]byte, error) {
	return NewResponse(id, result)
}
