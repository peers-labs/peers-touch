package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
	"google.golang.org/protobuf/encoding/protojson"
)

// enrollmentVerifier is implemented by *providerplugin.TokenService.
type enrollmentVerifier interface {
	Verify(ctx context.Context, plaintext, pluginID, version string) (*providerplugin.EnrollmentClaim, error)
}

// enrollmentGate is a one-shot per-process-generation completion fence.
type enrollmentGate struct {
	once  sync.Once
	ch    chan struct{}
	claim *providerplugin.EnrollmentClaim
	err   error
}

func newEnrollmentGate() *enrollmentGate {
	return &enrollmentGate{ch: make(chan struct{})}
}

func (g *enrollmentGate) succeed(claim *providerplugin.EnrollmentClaim) {
	g.once.Do(func() { g.claim = claim; close(g.ch) })
}

func (g *enrollmentGate) fail(err error) {
	g.once.Do(func() { g.err = err; close(g.ch) })
}

// terminalError returns the resolved gate error without waiting, or nil when
// the gate has not settled.
func (g *enrollmentGate) terminalError() error {
	select {
	case <-g.ch:
		return g.err
	default:
		return nil
	}
}

// wait blocks until the first enroll resolves or the timeout elapses.
func (g *enrollmentGate) wait(ctx context.Context, timeout time.Duration) (*providerplugin.EnrollmentClaim, error) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-g.ch:
		return g.claim, g.err
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-timer.C:
		return nil, &providerplugin.EnrollmentError{Kind: providerplugin.EnrollmentTimeout, Reason: "enroll did not complete"}
	}
}

// enrollHandler builds the pre-Serve host handler for plugin.enroll.
func enrollHandler(gate *enrollmentGate, verifier enrollmentVerifier) pluginrpc.RequestHandler {
	return func(ctx context.Context, raw json.RawMessage) (any, error) {
		var req providerv1.PluginEnrollRequest
		if err := protojson.Unmarshal(raw, &req); err != nil {
			enrollErr := &providerplugin.EnrollmentError{Kind: providerplugin.EnrollmentInvalid, Reason: "bad enroll request"}
			gate.fail(enrollErr)
			return nil, &pluginrpc.RPCError{Code: pluginrpc.CodeInvalidParams, Message: "invalid enrollment request"}
		}
		claim, err := verifier.Verify(ctx, req.Token, req.PluginId, req.Version)
		if err != nil {
			gate.fail(err)
			return nil, enrollmentRPCError(err)
		}
		gate.succeed(claim)
		out, err := protojson.Marshal(&providerv1.PluginEnrollResponse{
			EnrollmentId:   claim.TokenID,
			InstallationId: claim.InstallationID,
		})
		if err != nil {
			return nil, &pluginrpc.RPCError{Code: -32603, Message: "enrollment response failed"}
		}
		return json.RawMessage(out), nil
	}
}

func enrollmentRPCError(err error) *pluginrpc.RPCError {
	var enrollmentErr *providerplugin.EnrollmentError
	if errors.As(err, &enrollmentErr) {
		switch enrollmentErr.Kind {
		case providerplugin.EnrollmentRevoked:
			return &pluginrpc.RPCError{Code: pluginrpc.CodeUnauthorized, Message: "enrollment revoked"}
		case providerplugin.EnrollmentUnsupported:
			return &pluginrpc.RPCError{Code: pluginrpc.CodeInvalidRequest, Message: "enrollment unsupported"}
		case providerplugin.EnrollmentTimeout:
			return &pluginrpc.RPCError{Code: pluginrpc.CodeBusy, Message: "enrollment timeout"}
		default:
			return &pluginrpc.RPCError{Code: pluginrpc.CodeUnauthorized, Message: "enrollment rejected"}
		}
	}
	return &pluginrpc.RPCError{Code: pluginrpc.CodeUnauthorized, Message: "enrollment rejected"}
}
