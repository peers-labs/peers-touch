package providerv1

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"google.golang.org/protobuf/encoding/protojson"
)

// EnvEnrollmentToken is the managed startup credential injected by Station.
// It is carried only in the plugin process environment (never argv).
const EnvEnrollmentToken = "PEERS_PLUGIN_ENROLLMENT_TOKEN"

// MethodEnroll is the plugin->host reverse RPC that admits a generation.
const MethodEnroll = "plugin.enroll"

const (
	enrollAttempts     = 3
	enrollFirstBackoff = 50 * time.Millisecond
)

// EnrollFromEnv performs enrollment when PEERS_PLUGIN_ENROLLMENT_TOKEN is set.
// An empty token means a legacy (off) package and is a no-op so old plugins
// keep working against a host that does not enforce enrollment.
func EnrollFromEnv(ctx context.Context, peer *pluginrpc.Peer, descriptor *DescribeResponse) error {
	token := strings.TrimSpace(os.Getenv(EnvEnrollmentToken))
	if token == "" {
		return nil
	}
	return Enroll(ctx, peer, descriptor, token)
}

// Enroll presents the generation token to the host and waits for the
// enrollment acknowledgement. A method-not-found response is retried a few
// times as defense-in-depth for handler registration ordering; the host is
// expected to register the handler before Serve starts.
func Enroll(ctx context.Context, peer *pluginrpc.Peer, descriptor *DescribeResponse, token string) error {
	if peer == nil || descriptor == nil {
		return errors.New("enrollment requires a peer and descriptor")
	}
	req := &PluginEnrollRequest{
		Token:         token,
		PluginId:      descriptor.PluginId,
		Version:       descriptor.Version,
		InstanceNonce: newNonce(),
		SdkProtocol:   int32(Protocol),
	}
	body, err := protojson.Marshal(req)
	if err != nil {
		return err
	}

	var lastErr error
	for attempt := 0; attempt < enrollAttempts; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		raw, callErr := peer.Call(ctx, MethodEnroll, json.RawMessage(body))
		if callErr == nil {
			if len(raw) == 0 || string(raw) == "null" {
				return errors.New("enrollment returned no result")
			}
			var resp PluginEnrollResponse
			if err := protojson.Unmarshal(raw, &resp); err != nil {
				return errors.New("invalid enrollment response")
			}
			if strings.TrimSpace(resp.EnrollmentId) == "" {
				return errors.New("enrollment response missing enrollment id")
			}
			return nil
		}
		lastErr = callErr

		var rpcErr *pluginrpc.RPCError
		if errors.As(callErr, &rpcErr) && rpcErr.Code == pluginrpc.CodeMethodNotFound && attempt < enrollAttempts-1 {
			backoff := enrollFirstBackoff * time.Duration(1<<attempt)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(backoff):
			}
			continue
		}
		return callErr
	}
	return lastErr
}

func newNonce() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		// rand failure is non-recoverable for correlation only; fall back to
		// an empty nonce rather than blocking enrollment.
		return ""
	}
	return hex.EncodeToString(b[:])
}
