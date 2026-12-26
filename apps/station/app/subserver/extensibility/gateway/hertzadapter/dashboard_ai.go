package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	agentmodel "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	agentservice "github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

const PathDashboardAIProviders = "/api/v1/extensibility/dashboard/ai/providers"

const (
	PathDashboardAIProviderGet      = "/api/v1/extensibility/dashboard/ai/providers/get"
	PathDashboardAICredentialStatus = "/api/v1/extensibility/dashboard/ai/credentials/status"
	PathDashboardAIModelList        = "/api/v1/extensibility/dashboard/ai/models/list"
	PathDashboardAIModelDiscover    = "/api/v1/extensibility/dashboard/ai/models/discover"
	PathDashboardAIPolicyGet        = "/api/v1/extensibility/dashboard/ai/policy/get"
	PathDashboardAIAccessGet        = "/api/v1/extensibility/dashboard/ai/access/get"

	PathDashboardAIProviderPlugins          = "/api/v1/extensibility/dashboard/ai/provider-plugins/list"
	PathDashboardAIProviderPluginActivate   = "/api/v1/extensibility/dashboard/ai/provider-plugins/activate"
	PathDashboardAIProviderPluginDeactivate = "/api/v1/extensibility/dashboard/ai/provider-plugins/deactivate"
	PathDashboardAIProviderPluginRestart    = "/api/v1/extensibility/dashboard/ai/provider-plugins/restart"
	PathDashboardAIProviderPluginUninstall  = "/api/v1/extensibility/dashboard/ai/provider-plugins/uninstall"
	PathDashboardAIProviderPluginJobStatus  = "/api/v1/extensibility/dashboard/ai/provider-plugins/install-status"

	PathDashboardAIInstall       = "/api/v1/extensibility/dashboard/ai/install/start"
	PathDashboardAIInstallStatus = "/api/v1/extensibility/dashboard/ai/install/status"
)

// DashboardAI is the seam for the AI provider surface. The production
// implementation resolves the running agent subserver ProviderManagementPort
// from global server options, matching the Dashboard JWT wiring.
type DashboardAI interface {
	ListProviders(ctx context.Context) (*agentmodel.ListProvidersResponse, error)
	GetProvider(ctx context.Context, providerID string) (*agentmodel.GetProviderResponse, error)
	CreateProvider(ctx context.Context, req *agentmodel.CreateProviderRequest) (*agentmodel.CreateProviderResponse, error)
	UpdateProvider(ctx context.Context, req *agentmodel.UpdateProviderRequest) (*agentmodel.UpdateProviderResponse, error)
	DeleteProvider(ctx context.Context, req *agentmodel.DeleteProviderRequest) (*agentmodel.DeleteProviderResponse, error)
	SetCredential(ctx context.Context, req *agentmodel.SetCredentialRequest) (*agentmodel.SetCredentialResponse, error)
	DeleteCredential(ctx context.Context, req *agentmodel.DeleteCredentialRequest) (*agentmodel.DeleteCredentialResponse, error)
	CredentialStatus(ctx context.Context, providerID string) (*agentmodel.GetCredentialStatusResponse, error)
	ListModels(ctx context.Context, providerID string) (*agentmodel.ListModelsResponse, error)
	DiscoverModels(ctx context.Context, providerID string) (*agentmodel.DiscoverProviderModelsResponse, error)
	CreateModel(ctx context.Context, req *agentmodel.CreateModelRequest) (*agentmodel.CreateModelResponse, error)
	UpdateModel(ctx context.Context, req *agentmodel.UpdateModelRequest) (*agentmodel.UpdateModelResponse, error)
	Policy(ctx context.Context) (*agentmodel.GetProviderPolicyResponse, error)
	SetPolicy(ctx context.Context, req *agentmodel.SetProviderPolicyRequest) (*agentmodel.SetProviderPolicyResponse, error)
	Access(ctx context.Context, providerID string) (*agentmodel.GetProviderAccessResponse, error)
	SetAccess(ctx context.Context, req *agentmodel.SetProviderAccessRequest) (*agentmodel.SetProviderAccessResponse, error)
	ListProviderPlugins(ctx context.Context) (*agentmodel.ListProviderPluginsResponse, error)
	ActivateProviderPlugin(ctx context.Context, req *agentmodel.ActivateProviderPluginRequest) (*agentmodel.ActivateProviderPluginResponse, error)
	DeactivateProviderPlugin(ctx context.Context, req *agentmodel.DeactivateProviderPluginRequest) (*agentmodel.DeactivateProviderPluginResponse, error)
	RestartProviderPlugin(ctx context.Context, req *agentmodel.RestartProviderPluginRequest) (*agentmodel.RestartProviderPluginResponse, error)
	UninstallProviderPlugin(ctx context.Context, req *agentmodel.UninstallProviderPluginRequest) (*agentmodel.UninstallProviderPluginResponse, error)
	ProviderPluginInstallJob(ctx context.Context, jobID string) (*agentmodel.ProviderPluginInstallJob, error)
	InstallProvider(ctx context.Context, req *agentmodel.InstallProviderRequest) (*agentmodel.InstallProviderResponse, error)
	InstallStatus(ctx context.Context, req *agentmodel.ProviderInstallStatusRequest) (*agentmodel.ProviderInstallStatusResponse, error)
}

type aiManagementProvider interface {
	ProviderManagement() agentservice.ProviderManagementPort
}

type productionDashboardAI struct{}

func newProductionDashboardAI() DashboardAI {
	return &productionDashboardAI{}
}

func (p *productionDashboardAI) port() (agentservice.ProviderManagementPort, error) {
	opts := server.GetOptions()
	if opts != nil {
		for _, sub := range opts.SubserverInstances {
			if provider, ok := sub.(aiManagementProvider); ok {
				if port := provider.ProviderManagement(); port != nil {
					return port, nil
				}
			}
		}
	}
	return nil, errAIAvailable
}

var errAIAvailable = aiUnavailableError{}

type aiUnavailableError struct{}

func (aiUnavailableError) Error() string { return "AI provider management is unavailable" }

func (p *productionDashboardAI) ListProviders(ctx context.Context) (*agentmodel.ListProvidersResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	// The Dashboard applet presents station-wide providers, not an actor-scoped set.
	return port.List(ctx, agentservice.StationProviderOwner())
}

func (p *productionDashboardAI) GetProvider(ctx context.Context, providerID string) (*agentmodel.GetProviderResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Get(ctx, agentservice.StationProviderOwner(), providerID)
}

func (p *productionDashboardAI) ListModels(ctx context.Context, providerID string) (*agentmodel.ListModelsResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.ListModels(ctx, agentservice.StationProviderOwner(), providerID)
}

func (p *productionDashboardAI) DiscoverModels(ctx context.Context, providerID string) (*agentmodel.DiscoverProviderModelsResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Discover(ctx, agentservice.StationProviderOwner(), providerID)
}

type aiProviderPluginControl interface {
	ProviderPluginControl() providerplugin.ControlPort
}

func (p *productionDashboardAI) pluginControl() (providerplugin.ControlPort, error) {
	opts := server.GetOptions()
	if opts != nil {
		for _, sub := range opts.SubserverInstances {
			if control, ok := sub.(aiProviderPluginControl); ok {
				if port := control.ProviderPluginControl(); port != nil {
					return port, nil
				}
			}
		}
	}
	return nil, errAIAvailable
}

func (p *productionDashboardAI) ListProviderPlugins(ctx context.Context) (*agentmodel.ListProviderPluginsResponse, error) {
	port, err := p.pluginControl()
	if err != nil {
		return nil, err
	}
	return port.ListPlugins(ctx)
}

func (p *productionDashboardAI) ActivateProviderPlugin(ctx context.Context, req *agentmodel.ActivateProviderPluginRequest) (*agentmodel.ActivateProviderPluginResponse, error) {
	port, err := p.pluginControl()
	if err != nil {
		return nil, err
	}
	return port.Activate(ctx, req)
}

func (p *productionDashboardAI) DeactivateProviderPlugin(ctx context.Context, req *agentmodel.DeactivateProviderPluginRequest) (*agentmodel.DeactivateProviderPluginResponse, error) {
	port, err := p.pluginControl()
	if err != nil {
		return nil, err
	}
	return port.Deactivate(ctx, req)
}

func (p *productionDashboardAI) RestartProviderPlugin(ctx context.Context, req *agentmodel.RestartProviderPluginRequest) (*agentmodel.RestartProviderPluginResponse, error) {
	port, err := p.pluginControl()
	if err != nil {
		return nil, err
	}
	return port.Restart(ctx, req)
}

func (p *productionDashboardAI) UninstallProviderPlugin(ctx context.Context, req *agentmodel.UninstallProviderPluginRequest) (*agentmodel.UninstallProviderPluginResponse, error) {
	port, err := p.pluginControl()
	if err != nil {
		return nil, err
	}
	return port.Uninstall(ctx, req)
}

func (p *productionDashboardAI) ProviderPluginInstallJob(ctx context.Context, jobID string) (*agentmodel.ProviderPluginInstallJob, error) {
	port, err := p.pluginControl()
	if err != nil {
		return nil, err
	}
	return port.GetInstallJob(ctx, jobID)
}

func (p *productionDashboardAI) InstallProvider(ctx context.Context, req *agentmodel.InstallProviderRequest) (*agentmodel.InstallProviderResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Install(ctx, req)
}

func (p *productionDashboardAI) InstallStatus(ctx context.Context, req *agentmodel.ProviderInstallStatusRequest) (*agentmodel.ProviderInstallStatusResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.InstallStatus(ctx, req)
}

func (p *productionDashboardAI) Policy(ctx context.Context) (*agentmodel.GetProviderPolicyResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Policy(ctx)
}

func (p *productionDashboardAI) Access(ctx context.Context, providerID string) (*agentmodel.GetProviderAccessResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Access(ctx, providerID)
}

// DashboardAIProviders handles GET /dashboard/ai/providers.
func (h *Handler) DashboardAIProviders(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	resp, err := h.DashboardAI.ListProviders(ctx)
	if err != nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "ai_providers_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": resp.GetProviders()})
}

type dashboardAIProviderIDRequest struct {
	ProviderID string `json:"provider_id"`
}

// DashboardAIProviderGet handles POST /dashboard/ai/providers/get. It is the
// read-parity counterpart of the legacy /dashboard/api/ai/provider/get control
// plane so the acceptance fixture can migrate to a delegated owner token.
func (h *Handler) DashboardAIProviderGet(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	var req dashboardAIProviderIDRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid provider get JSON"})
		return
	}
	req.ProviderID = strings.TrimSpace(req.ProviderID)
	if req.ProviderID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.GetProvider(ctx, req.ProviderID)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAICredentialStatus handles POST /dashboard/ai/credentials/status.
func (h *Handler) DashboardAICredentialStatus(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	var req dashboardAIProviderIDRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid credential status JSON"})
		return
	}
	req.ProviderID = strings.TrimSpace(req.ProviderID)
	if req.ProviderID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.CredentialStatus(ctx, req.ProviderID)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIModelList handles POST /dashboard/ai/models/list.
func (h *Handler) DashboardAIModelList(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	var req dashboardAIProviderIDRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.ProviderID = strings.TrimSpace(req.ProviderID)
	if req.ProviderID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.ListModels(ctx, req.ProviderID)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIModelDiscover handles POST /dashboard/ai/models/discover. It
// actively queries the upstream provider, so it requires the manage capability.
func (h *Handler) DashboardAIModelDiscover(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req dashboardAIProviderIDRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.ProviderID = strings.TrimSpace(req.ProviderID)
	if req.ProviderID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.DiscoverModels(ctx, req.ProviderID)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIPolicyGet handles POST /dashboard/ai/policy/get.
func (h *Handler) DashboardAIPolicyGet(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	resp, err := h.DashboardAI.Policy(ctx)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIAccessGet handles POST /dashboard/ai/access/get.
func (h *Handler) DashboardAIAccessGet(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{"allowed": false, "code": "ai_unavailable"})
		return
	}
	var req dashboardAIProviderIDRequest
	if !decodeAICommand(c, &req) {
		return
	}
	req.ProviderID = strings.TrimSpace(req.ProviderID)
	if req.ProviderID == "" {
		writeJSON(c, http.StatusBadRequest, map[string]any{"allowed": false, "code": "provider_id_required"})
		return
	}
	resp, err := h.DashboardAI.Access(ctx, req.ProviderID)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}
