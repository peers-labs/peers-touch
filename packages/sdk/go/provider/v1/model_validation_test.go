package providerv1

import (
	"context"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
)

func validDescriptor() *DescribeResponse {
	return &DescribeResponse{Protocol: Protocol, PluginId: "independent", Version: "1", Kind: "http",
		Capabilities: []string{"connect", "list_models", "generate", "cancel"},
		Models:       []*Model{{Id: "m", ContextWindow: 8192, Protocols: []string{"responses"}}}}
}

func TestDescriptorRejectsImplicitKindsAndProtocols(t *testing.T) {
	if err := ValidateDescriptor(validDescriptor()); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*DescribeResponse){
		func(d *DescribeResponse) { d.Kind = "" },
		func(d *DescribeResponse) { d.Models[0].Protocols = nil },
		func(d *DescribeResponse) { d.Models[0].Protocols = []string{"plugin:vendor"} },
		func(d *DescribeResponse) { d.Capabilities = append(d.Capabilities, "implicit-fallback") },
		func(d *DescribeResponse) { d.Kind = "cli" },
		func(d *DescribeResponse) { d.Capabilities = []string{"generate"} },
		func(d *DescribeResponse) { d.Capabilities = append(d.Capabilities, "prepare_backend") },
		func(d *DescribeResponse) { d.Capabilities = append(d.Capabilities, "native_review") },
		func(d *DescribeResponse) { d.Capabilities = append(d.Capabilities, "cli_context") },
	} {
		d := proto.Clone(validDescriptor()).(*DescribeResponse)
		mutate(d)
		if ValidateDescriptor(d) == nil {
			t.Fatal("invalid descriptor accepted")
		}
	}
}

type exchangingBackend struct{ testBackend }

func (exchangingBackend) Describe(context.Context, *DescribeRequest) (*DescribeResponse, error) {
	return validDescriptor(), nil
}

func (exchangingBackend) Connect(context.Context, *ConnectRequest) (*ConnectResponse, error) {
	return &ConnectResponse{Ready: true, Exchange: &DerivedCredential{
		Credential: &Credential{Kind: "bearer", Value: "derived"},
		ExpiresAt:  time.Now().Add(time.Minute).Unix(),
	}}, nil
}

func TestOptionalConnectionTransportsTypedExchange(t *testing.T) {
	client := sdkPair(t, exchangingBackend{})
	if _, err := client.Describe(context.Background()); err != nil {
		t.Fatal(err)
	}
	result, err := client.Connect(context.Background(), &Connection{
		ProviderId: "p", BaseUrl: "https://models.example",
		Credential: &Credential{Kind: "bytecloud_jwt", Value: "source"},
	})
	if err != nil || result.Exchange.GetCredential().GetKind() != "bearer" {
		t.Fatalf("connection result: %v", err)
	}
	if err := ValidateExchange(result.Exchange, time.Now()); err != nil {
		t.Fatal(err)
	}
}
