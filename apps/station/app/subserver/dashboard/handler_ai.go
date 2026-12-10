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

// The trusted Dashboard JWT supplies administration authority. Requests contain
// no actor/scope selector and cannot impersonate a Provider owner.
func aiEndpoint[Q, R any](h *dashboardHandler,
	invoke func(context.Context, agentservice.ProviderManagementPort, *Q) (*R, error),
) func(context.Context, *Q) (*R, error) {
	return func(ctx context.Context, request *Q) (*R, error) {
		claims := getClaims(ctx)
		if claims == nil || (claims.Role != string(domain.AdminRoleSuper) && claims.Role != string(domain.AdminRoleAdmin)) {
			return nil, server.NewHandlerError(http.StatusForbidden, "Dashboard administrator session is required")
		}
		if h.sub.aiSvc == nil {
			return nil, server.NewHandlerError(http.StatusServiceUnavailable, "Agent control plane is unavailable")
		}
		result, err := invoke(ctx, h.sub.aiSvc, request)
		if err == nil {
			return result, nil
		}
		return nil, dashboardAIError(err)
	}
}

// dashboardAIError translates provider control-plane failures into the HTTP
// status and Dashboard locale key the web layer renders. It keeps recoverable
// credential/upstream rejections readable instead of collapsing them into a
// generic 500. Vendor response bodies are never forwarded as messages.
func dashboardAIError(err error) error {
	var business *errcode.BizError
	if errors.As(err, &business) {
		return server.NewHandlerError(business.HTTPStatus, business.Message)
	}
	if errors.Is(err, agentservice.ErrProviderCredentialExpired) {
		return server.NewHandlerError(http.StatusUnauthorized, "error.providerCredentialExpired")
	}
	var providerHTTP *agentservice.ProviderHTTPError
	if errors.As(err, &providerHTTP) {
		status := providerHTTP.StatusCode
		if status < 400 || status > 599 {
			status = http.StatusBadGateway
		}
		return server.NewHandlerError(status, dashboardProviderHTTPErrorKey(providerHTTP, status))
	}
	return server.InternalErrorWithCause("Agent control plane request failed", err)
}

// dashboardProviderHTTPErrorKey maps a typed provider HTTP failure to a
// Dashboard locale key. Plugin calls carry a machine kind in Body; built-in
// providers carry raw vendor text, which must never be rendered directly.
func dashboardProviderHTTPErrorKey(providerErr *agentservice.ProviderHTTPError, status int) string {
	if providerErr.Provider == "plugin" {
		switch providerErr.Body {
		case "unauthorized":
			return "error.providerCredentialRejected"
		case "rate_limit":
			return "error.providerRateLimited"
		case "unavailable":
			return "error.providerUnavailable"
		case "invalid_request":
			return "error.providerInvalidRequest"
		}
	}
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return "error.providerCredentialRejected"
	case status == http.StatusTooManyRequests:
		return "error.providerRateLimited"
	case status >= http.StatusInternalServerError:
		return "error.providerUnavailable"
	case status >= http.StatusBadRequest:
		return "error.providerInvalidRequest"
	default:
		return "error.providerRequestFailed"
	}
}

func (h *dashboardHandler) aiHandlers() []server.Handler {
	auth := func(next server.EndpointHandler) server.EndpointHandler {
		return h.connectionMaterialResponseWrapper()(h.authWrapper()(next))
	}
	owner := agentservice.StationProviderOwner()
	return []server.Handler{
		server.NewTypedHandler("dashboard-ai-cli-profile-default", "/dashboard/api/ai/cli/profile/default", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.SetCLIProfileDefaultRequest) (*model.SetCLIProfileDefaultResponse, error) {
				return port.SetCLIProfileDefault(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-model-verify", "/dashboard/api/ai/model/verify", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.VerifyProviderModelRequest) (*model.VerifyProviderModelResponse, error) {
				return port.VerifyModel(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-list", "/dashboard/api/ai/provider/list", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, _ *model.ListProvidersRequest) (*model.ListProvidersResponse, error) {
				return port.List(ctx, owner)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-get", "/dashboard/api/ai/provider/get", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.GetProviderRequest) (*model.GetProviderResponse, error) {
				return port.Get(ctx, owner, req.GetProviderId())
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-create", "/dashboard/api/ai/provider/create", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.CreateProviderRequest) (*model.CreateProviderResponse, error) {
				return port.Create(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-update", "/dashboard/api/ai/provider/update", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.UpdateProviderRequest) (*model.UpdateProviderResponse, error) {
				return port.Update(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-delete", "/dashboard/api/ai/provider/delete", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.DeleteProviderRequest) (*model.DeleteProviderResponse, error) {
				return port.Delete(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-model-list", "/dashboard/api/ai/model/list", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.ListModelsRequest) (*model.ListModelsResponse, error) {
				return port.ListModels(ctx, owner, req.GetProviderId())
			}), auth),
		server.NewTypedHandler("dashboard-ai-model-create", "/dashboard/api/ai/model/create", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.CreateModelRequest) (*model.CreateModelResponse, error) {
				return port.CreateModel(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-model-update", "/dashboard/api/ai/model/update", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.UpdateModelRequest) (*model.UpdateModelResponse, error) {
				return port.UpdateModel(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-credential-set", "/dashboard/api/ai/credential/set", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.SetCredentialRequest) (*model.SetCredentialResponse, error) {
				return port.SetCredential(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-credential-delete", "/dashboard/api/ai/credential/delete", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.DeleteCredentialRequest) (*model.DeleteCredentialResponse, error) {
				return port.DeleteCredential(ctx, owner, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-credential-status", "/dashboard/api/ai/credential/status", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.GetCredentialStatusRequest) (*model.GetCredentialStatusResponse, error) {
				return port.CredentialStatus(ctx, owner, req.GetProviderId())
			}), auth),
		server.NewTypedHandler("dashboard-ai-policy-get", "/dashboard/api/ai/policy/get", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, _ *model.GetProviderPolicyRequest) (*model.GetProviderPolicyResponse, error) {
				return port.Policy(ctx)
			}), auth),
		server.NewTypedHandler("dashboard-ai-policy-set", "/dashboard/api/ai/policy/set", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.SetProviderPolicyRequest) (*model.SetProviderPolicyResponse, error) {
				return port.SetPolicy(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-access-get", "/dashboard/api/ai/access/get", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.GetProviderAccessRequest) (*model.GetProviderAccessResponse, error) {
				return port.Access(ctx, req.GetProviderId())
			}), auth),
		server.NewTypedHandler("dashboard-ai-access-set", "/dashboard/api/ai/access/set", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.SetProviderAccessRequest) (*model.SetProviderAccessResponse, error) {
				return port.SetAccess(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-install-start", "/dashboard/api/ai/install/start", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.InstallProviderRequest) (*model.InstallProviderResponse, error) {
				return port.Install(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-install-status", "/dashboard/api/ai/install/status", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.ProviderInstallStatusRequest) (*model.ProviderInstallStatusResponse, error) {
				return port.InstallStatus(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-model-discover", "/dashboard/api/ai/model/discover", server.POST,
			aiEndpoint(h, func(ctx context.Context, port agentservice.ProviderManagementPort, req *model.DiscoverProviderModelsRequest) (*model.DiscoverProviderModelsResponse, error) {
				return port.Discover(ctx, owner, req.GetProviderId())
			}), auth),
	}
}
