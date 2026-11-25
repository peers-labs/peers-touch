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
		append([]server.Wrapper{stationPresentation}, wrappers...)...,
	)
}
