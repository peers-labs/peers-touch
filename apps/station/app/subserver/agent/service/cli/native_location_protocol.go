package cli

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"sync"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
)

// These frames transport the original preparation and process owners, not an
// additional Agent API. The execution location chooses its own project root.
// Credentials travel only over the authenticated pipe, never launch argv.
const NativeLocationProtocolVersion = 1
const NativeLocationFrameLimit = 24 * 1024 * 1024

type NativeLocationRequest struct {
	Version           int                                 `json:"version"`
	Action            string                              `json:"action"`
	HomeRef           string                              `json:"home_ref"`
	Ephemeral         bool                                `json:"ephemeral,omitempty"`
	Task              *NativeTaskRequest                  `json:"task,omitempty"`
	Capture           *NativeItemEvent                    `json:"capture,omitempty"`
	Captured          func(*NativeItemEvent) error        `json:"-"`
	Recoveries        []*NativeRecoveryTicket             `json:"recoveries,omitempty"`
	RecoveryConfirmed func(context.Context, string) error `json:"-"`
}

type NativeLocationFrame struct {
	Type          string                      `json:"type"`
	Data          []byte                      `json:"data,omitempty"`
	Skill         *runtimev1.SkillReceipt     `json:"skill,omitempty"`
	Input         *runtimev1.InputReceipt     `json:"input,omitempty"`
	Account       []NativeAccountFile         `json:"account,omitempty"`
	Failure       FailureKind                 `json:"failure,omitempty"`
	FailureStage  string                      `json:"failure_stage,omitempty"`
	ExitCode      int                         `json:"exit_code,omitempty"`
	Tool          *NativeLocationToolExchange `json:"tool,omitempty"`
	RecoveryID    string                      `json:"recovery_id,omitempty"`
	Approval      *NativeApprovalRequest      `json:"approval,omitempty"`
	Approved      *bool                       `json:"approved,omitempty"`
	Capture       *NativeItemEvent            `json:"capture,omitempty"`
	SessionID     string                      `json:"session_id,omitempty"`
	ContextInputs []*runtimev1.ContextInput   `json:"context_inputs,omitempty"`
}

// Only the invocation's existing MCP POST can cross this pipe. The endpoint,
// token and dispatch policy remain at the original Station tool owner.
type NativeLocationToolExchange struct {
	ID      uint64            `json:"id"`
	Body    []byte            `json:"body,omitempty"`
	Headers map[string]string `json:"headers,omitempty"`
	Status  int               `json:"status,omitempty"`
}

type nativeLocationWriter struct {
	mu  sync.Mutex
	out io.Writer
}

func (writer *nativeLocationWriter) send(value any) error {
	body, err := json.Marshal(value)
	if err != nil || len(body) > NativeLocationFrameLimit {
		return errors.New("native location frame exceeds its bound")
	}
	writer.mu.Lock()
	defer writer.mu.Unlock()
	_, err = writer.out.Write(append(body, '\n'))
	return err
}

func nativeLocationScanner(reader io.Reader) *bufio.Scanner {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 4096), NativeLocationFrameLimit+1)
	return scanner
}

func decodeNativeLocation(body []byte, value any) error {
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		return errors.New("native location frame is invalid")
	}
	if decoder.Decode(new(any)) != io.EOF {
		return errors.New("native location frame has trailing content")
	}
	return nil
}

// Keep protocol errors independent of vendor or credential contents.
func nativeLocationFailure(err error) FailureKind {
	if err == nil {
		return ""
	}
	var typed *ExecutionError
	if errors.As(err, &typed) {
		return typed.Kind
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return FailureTimeout
	}
	return FailureStart
}
