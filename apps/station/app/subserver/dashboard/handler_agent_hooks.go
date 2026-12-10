package dashboard

import (
	"context"
	"errors"
	"net/http"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	agentservice "github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

func stationHookEndpoint[Q, R any](h *dashboardHandler,
	invoke func(context.Context, agentservice.StationAgentHookManagement, *Q) (*R, error),
) func(context.Context, *Q) (*R, error) {
	return func(ctx context.Context, request *Q) (*R, error) {
		claims := getClaims(ctx)
		if claims == nil || (claims.Role != string(domain.AdminRoleSuper) && claims.Role != string(domain.AdminRoleAdmin)) {
			return nil, server.NewHandlerError(http.StatusForbidden, "Dashboard administrator session is required")
		}
		if h.sub.agentHooks == nil {
			return nil, server.NewHandlerError(http.StatusServiceUnavailable, "Agent Hook owner is unavailable")
		}
		response, err := invoke(ctx, h.sub.agentHooks, request)
		if err == nil {
			return response, nil
		}
		var business *errcode.BizError
		if errors.As(err, &business) {
			return nil, server.NewHandlerError(business.HTTPStatus, business.Message)
		}
		return nil, server.InternalErrorWithCause("Agent Hook request failed", err)
	}
}

func (h *dashboardHandler) agentHookHandlers() []server.Handler {
	auth := func(next server.EndpointHandler) server.EndpointHandler {
		return h.connectionMaterialResponseWrapper()(h.authWrapper()(next))
	}
	return []server.Handler{
		server.NewTypedHandler("dashboard-agent-hooks-list", "/dashboard/api/agent/hooks/list", server.POST,
			stationHookEndpoint(h, func(ctx context.Context, port agentservice.StationAgentHookManagement, _ *model.ListAgentHooksRequest) (*model.ListAgentHooksResponse, error) {
				return port.ListStationAgentHooks(ctx)
			}), auth),
		server.NewTypedHandler("dashboard-agent-hooks-put", "/dashboard/api/agent/hooks/put", server.POST,
			stationHookEndpoint(h, func(ctx context.Context, port agentservice.StationAgentHookManagement, req *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error) {
				return port.PutStationAgentHook(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-agent-hooks-delete", "/dashboard/api/agent/hooks/delete", server.POST,
			stationHookEndpoint(h, func(ctx context.Context, port agentservice.StationAgentHookManagement, req *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error) {
				return port.DeleteStationAgentHook(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-agent-hooks-runs", "/dashboard/api/agent/hooks/runs", server.POST,
			stationHookEndpoint(h, func(ctx context.Context, port agentservice.StationAgentHookManagement, req *model.ListAgentHookRunsRequest) (*model.ListAgentHookRunsResponse, error) {
				return port.ListStationAgentHookRuns(ctx, req)
			}), auth),
	}
}
