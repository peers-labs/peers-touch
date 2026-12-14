package accessendpoint

import (
	"context"
	"strings"

	"github.com/peers-labs/peers-touch/station/frame/core/server"
	model "github.com/peers-labs/peers-touch/station/frame/touch/model"
	peerpb "github.com/peers-labs/peers-touch/station/frame/touch/model/peer"
	"google.golang.org/protobuf/proto"
)

const Path = "/.well-known/peers-touch/access"
const maxRequestBytes = 64 * 1024
const presentationHeader = "X-Peers-Touch-Station-Presentation"

type presentationKey struct{}

func WantsStationPresentation(ctx context.Context) bool {
	requested, _ := ctx.Value(presentationKey{}).(bool)
	return requested
}

type requestOriginKey struct{}

// RequestOrigin returns the externally-reachable origin the client used to
// reach the access endpoint, derived from forwarding headers/Host. It is
// empty when the request carries no usable host.
func RequestOrigin(ctx context.Context) string {
	origin, _ := ctx.Value(requestOriginKey{}).(string)
	return origin
}

// RequestOriginContext reflects the origin the client dialed so a station
// reachable on multiple origins (plain HTTP control plane + HTTPS TLS edge)
// can sign endpoint/identity statements matching the caller's requested
// origin. The bootstrap layer still constrains the value to configured
// origins.
func RequestOriginContext(next server.EndpointHandler) server.EndpointHandler {
	return func(ctx context.Context, req server.Request, resp server.Response) error {
		headers := req.Header()
		header := func(name string) string {
			for key, value := range headers {
				if strings.EqualFold(key, name) {
					return strings.TrimSpace(value)
				}
			}
			return ""
		}
		host := header("X-Forwarded-Host")
		if host == "" {
			host = header("Host")
		}
		if host != "" {
			scheme := strings.ToLower(header("X-Forwarded-Proto"))
			if scheme == "" {
				scheme = "http"
			}
			if comma := strings.IndexByte(scheme, ','); comma >= 0 {
				scheme = strings.TrimSpace(scheme[:comma])
			}
			ctx = context.WithValue(ctx, requestOriginKey{}, scheme+"://"+host)
		}
		return next(ctx, req, resp)
	}
}

func stationPresentation(next server.EndpointHandler) server.EndpointHandler {
	return func(ctx context.Context, req server.Request, resp server.Response) error {
		for name, value := range req.Header() {
			if strings.EqualFold(name, presentationHeader) && value == "1" {
				ctx = context.WithValue(ctx, presentationKey{}, true)
				break
			}
		}
		return next(ctx, req, resp)
	}
}

type Provider interface {
	AccessEndpoint(
		context.Context,
		*peerpb.AccessEndpointRequest,
	) (*peerpb.AccessEndpointResponse, error)
}

func Handler(provider Provider, wrappers ...server.Wrapper) server.Handler {
	return server.NewCanonicalProtobufHandler(
		"access-endpoint-discovery",
		Path,
		server.POST,
		func() *peerpb.AccessEndpointRequest {
			return &peerpb.AccessEndpointRequest{}
		},
		provider.AccessEndpoint,
		server.CanonicalProtobufHandlerOptions{
			MaxBodyBytes: maxRequestBytes,
			ErrorCodes: server.CanonicalProtobufErrorCodes{
				Unauthorized:           int32(model.ErrorCode_ERROR_CODE_UNAUTHORIZED),
				InvalidQueryParameters: int32(model.ErrorCode_ERROR_CODE_INVALID_QUERY_PARAMETERS),
				InvalidRequestBody:     int32(model.ErrorCode_ERROR_CODE_INVALID_REQUEST_BODY),
				InvalidProtobuf:        int32(model.ErrorCode_ERROR_CODE_INVALID_PROTOBUF),
				FailedToReadBody:       int32(model.ErrorCode_ERROR_CODE_FAILED_TO_READ_BODY),
				PayloadTooLarge:        int32(model.ErrorCode_ERROR_CODE_INVALID_REQUEST_BODY),
				InternalServer:         int32(model.ErrorCode_ERROR_CODE_INTERNAL_SERVER_ERROR),
			},
			ProjectError: func(failure server.RouteError) ([]byte, error) {
				return proto.MarshalOptions{Deterministic: true}.Marshal(
					&model.ErrorResponse{
						Code:    model.ErrorCode(failure.StableCode),
						Message: failure.Message,
					},
				)
			},
		},
		append([]server.Wrapper{RequestOriginContext, stationPresentation}, wrappers...)...,
	)
}
