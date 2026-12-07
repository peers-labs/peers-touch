package providerv1

import (
	"bytes"
	"context"
	"errors"
	"testing"
)

// This backend intentionally has neither Connect nor ListModels.
type minimalHTTPBackend struct {
	capabilities []string
}

func (b minimalHTTPBackend) Describe(context.Context, *DescribeRequest) (*DescribeResponse, error) {
	capabilities := b.capabilities
	if capabilities == nil {
		capabilities = []string{"generate", "cancel"}
	}
	return &DescribeResponse{Protocol: Protocol, PluginId: "minimal", Version: "1",
		Kind: "http", Capabilities: capabilities}, nil
}

func (minimalHTTPBackend) Generate(_ context.Context, req *GenerateRequest, _ func(*StreamEvent) error) (*GenerateResponse, error) {
	return &GenerateResponse{Content: "known-model-ok", Model: req.Model, FinishReason: "stop"}, nil
}

func TestMinimalHTTPContractGeneratesWithoutManagementMethods(t *testing.T) {
	client := sdkPair(t, minimalHTTPBackend{})
	ctx := context.Background()
	if _, err := client.Describe(ctx); err != nil {
		t.Fatal(err)
	}
	result, err := client.Generate(ctx, request(), nil)
	if err != nil || result.Content != "known-model-ok" || result.Model != "m" {
		t.Fatalf("minimal generation: %+v %v", result, err)
	}
	if _, err := client.Connect(ctx, request().Connection); err == nil {
		t.Fatal("unavailable connection check succeeded")
	}
	if _, err := client.ListModels(ctx, request().Connection); err == nil {
		t.Fatal("unavailable model discovery succeeded")
	}
	if result, err := client.Cancel(ctx, "unknown"); err != nil || result.Cancelled {
		t.Fatalf("SDK-owned cancel: %+v %v", result, err)
	}
}

func TestDeclaredManagementMethodsMustBeImplemented(t *testing.T) {
	for _, capability := range []string{"connect", "list_models"} {
		t.Run(capability, func(t *testing.T) {
			backend := minimalHTTPBackend{capabilities: []string{"generate", "cancel", capability}}
			var output bytes.Buffer
			err := Serve(context.Background(), bytes.NewReader(nil), &output, backend)
			if err == nil || output.Len() != 0 {
				t.Fatal("invalid capability reached transport startup")
			}
		})
	}
}

type undeclaredManagementBackend struct {
	minimalHTTPBackend
	called *bool
}

func (b undeclaredManagementBackend) Connect(context.Context, *ConnectRequest) (*ConnectResponse, error) {
	*b.called = true
	return nil, errors.New("undeclared check was invoked")
}

func (b undeclaredManagementBackend) ListModels(context.Context, *ListModelsRequest) (*ListModelsResponse, error) {
	*b.called = true
	return nil, errors.New("undeclared discovery was invoked")
}

func TestUndeclaredManagementMethodsAreNotExposed(t *testing.T) {
	called := false
	client := sdkPair(t, undeclaredManagementBackend{called: &called})
	ctx := context.Background()
	if _, err := client.Connect(ctx, request().Connection); err == nil {
		t.Fatal("undeclared check succeeded")
	}
	if _, err := client.ListModels(ctx, request().Connection); err == nil {
		t.Fatal("undeclared discovery succeeded")
	}
	if called {
		t.Fatal("undeclared methods were called")
	}
}

func TestCLIContractStillRequiresManagementAndContext(t *testing.T) {
	capabilities := []string{"connect", "list_models", "generate", "cancel", "cli_context"}
	for index, missing := range capabilities {
		t.Run(missing, func(t *testing.T) {
			remaining := append([]string(nil), capabilities[:index]...)
			remaining = append(remaining, capabilities[index+1:]...)
			descriptor := &DescribeResponse{Protocol: Protocol, PluginId: "cli", Version: "1",
				Kind: "cli", Capabilities: remaining}
			if err := ValidateDescriptor(descriptor); err == nil {
				t.Fatalf("CLI accepted missing %s", missing)
			}
		})
	}
}
