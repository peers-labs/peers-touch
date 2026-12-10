package providerv1

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

const Protocol = 1

const (
	MethodDescribe   = "provider.describe"
	MethodConnect    = "provider.connect"
	MethodListModels = "provider.listModels"
	MethodGenerate   = "provider.generate"
	MethodCancel     = "provider.cancel"
	MethodEvent      = "provider.event"
)

// Backend is implemented in the vendor's independent repository. Generate
// performs one HTTP model call.
// It must stop upstream work when ctx is cancelled or emit fails, and isolate
// request-scoped state by Connection and request ID.
type Backend interface {
	Describe(context.Context, *DescribeRequest) (*DescribeResponse, error)
	Generate(context.Context, *GenerateRequest, func(*StreamEvent) error) (*GenerateResponse, error)
}

// Connector checks a connection when the adapter declares "connect".
// HTTP adapters may omit it; a check does not create a persistent session.
type Connector interface {
	Connect(context.Context, *ConnectRequest) (*ConnectResponse, error)
}

// ModelLister discovers models when the adapter declares "list_models".
// HTTP adapters may instead use a static catalog or Station-configured models.
type ModelLister interface {
	ListModels(context.Context, *ListModelsRequest) (*ListModelsResponse, error)
}

type Transport interface {
	Call(context.Context, string, any) (json.RawMessage, error)
	OnMethod(string, pluginrpc.RequestHandler)
}

// Error exposes a typed, credential-free failure category.
type Error struct{ Details *ProviderError }

func (e *Error) Error() string { return "provider error: " + e.Details.GetKind() }

func marshal(message proto.Message) (json.RawMessage, error) {
	if message == nil || !message.ProtoReflect().IsValid() {
		return nil, fmt.Errorf("provider response is missing")
	}
	return protojson.Marshal(message)
}

func call(ctx context.Context, transport Transport, method string, in, out proto.Message) error {
	body, err := marshal(in)
	if err != nil {
		return err
	}
	raw, err := transport.Call(ctx, method, body)
	if err != nil {
		return err
	}
	if string(raw) == "null" || len(raw) == 0 {
		return fmt.Errorf("provider returned no result")
	}
	if err := protojson.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("invalid provider response for %s", method)
	}
	return nil
}
