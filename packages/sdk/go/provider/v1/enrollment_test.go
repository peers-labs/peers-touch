package providerv1

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"google.golang.org/protobuf/encoding/protojson"
)

func enrollmentPeers(t *testing.T) (*pluginrpc.Peer, *pluginrpc.Peer) {
	t.Helper()
	a, b := net.Pipe()
	plugin := pluginrpc.NewPeer(a, a, 4)
	host := pluginrpc.NewPeer(b, b, 4)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go func() { _ = plugin.Serve(ctx) }()
	go func() { _ = host.Serve(ctx) }()
	t.Cleanup(func() { plugin.Close(); host.Close() })
	return plugin, host
}

func enrollDescriptor() *DescribeResponse {
	return &DescribeResponse{PluginId: "llmbox", Version: "0.2.0", Protocol: Protocol}
}

func TestEnrollSuccess(t *testing.T) {
	plugin, host := enrollmentPeers(t)
	host.Handle(MethodEnroll, func(_ context.Context, raw json.RawMessage) (any, error) {
		var req PluginEnrollRequest
		if err := protojson.Unmarshal(raw, &req); err != nil {
			t.Errorf("bad enroll request: %v", err)
		}
		if req.Token != "ppet1_secret" || req.PluginId != "llmbox" || req.Version != "0.2.0" {
			t.Errorf("unexpected enroll request: %+v", &req)
		}
		out, _ := protojson.Marshal(&PluginEnrollResponse{EnrollmentId: "t_abc", InstallationId: "inst-1"})
		return json.RawMessage(out), nil
	})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := Enroll(ctx, plugin, enrollDescriptor(), "ppet1_secret"); err != nil {
		t.Fatalf("Enroll: %v", err)
	}
}

func TestEnrollRejectedDoesNotRetry(t *testing.T) {
	plugin, host := enrollmentPeers(t)
	calls := 0
	host.Handle(MethodEnroll, func(context.Context, json.RawMessage) (any, error) {
		calls++
		return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeUnauthorized, Message: "revoked"}
	})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := Enroll(ctx, plugin, enrollDescriptor(), "bad")
	var rpcErr *pluginrpc.RPCError
	if !errors.As(err, &rpcErr) || rpcErr.Code != pluginrpc.CodeUnauthorized {
		t.Fatalf("want unauthorized RPCError, got %v", err)
	}
	if calls != 1 {
		t.Fatalf("non-404 rejection must not retry, calls=%d", calls)
	}
}

func TestEnrollRetriesMethodNotFound(t *testing.T) {
	plugin, host := enrollmentPeers(t)
	// Handler is registered only after the first -32601 response.
	go func() {
		time.Sleep(120 * time.Millisecond)
		host.Handle(MethodEnroll, func(context.Context, json.RawMessage) (any, error) {
			out, _ := protojson.Marshal(&PluginEnrollResponse{EnrollmentId: "t_retry"})
			return json.RawMessage(out), nil
		})
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	start := time.Now()
	if err := Enroll(ctx, plugin, enrollDescriptor(), "tok"); err != nil {
		t.Fatalf("Enroll should retry and succeed: %v", err)
	}
	if time.Since(start) < 100*time.Millisecond {
		t.Fatalf("expected retry backoff to elapse, took %v", time.Since(start))
	}
}

func TestEnrollFromEnvEmptyIsNoop(t *testing.T) {
	t.Setenv(EnvEnrollmentToken, "")
	if err := EnrollFromEnv(context.Background(), nil, nil); err != nil {
		t.Fatalf("empty token must be a no-op: %v", err)
	}
}
