package hertzadapter

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/cloudwego/hertz/pkg/app"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	agentmodel "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	agentservice "github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
)

const capDashboardAIManage = "admin.dashboard.ai.manage"

const (
	PathDashboardAIProviderCreate = "/api/v1/extensibility/dashboard/ai/providers/create"
	PathDashboardAIProviderUpdate = "/api/v1/extensibility/dashboard/ai/providers/update"
	PathDashboardAIProviderDelete = "/api/v1/extensibility/dashboard/ai/providers/delete"
	PathDashboardAICredentialSet  = "/api/v1/extensibility/dashboard/ai/credentials/set"
	PathDashboardAICredentialDelete = "/api/v1/extensibility/dashboard/ai/credentials/delete"
	PathDashboardAIModelCreate     = "/api/v1/extensibility/dashboard/ai/models/create"
	PathDashboardAIModelUpdate     = "/api/v1/extensibility/dashboard/ai/models/update"
	PathDashboardAIPolicySet        = "/api/v1/extensibility/dashboard/ai/policy/set"
	PathDashboardAIAccessSet       = "/api/v1/extensibility/dashboard/ai/access/set"
)

// AI write operations delegate to the Agent ProviderManagementPort. The
// delegated gateway token carries the dashboard manage capability; the
// station owner is fixed server-side so a caller cannot impersonate an actor.
func (p *productionDashboardAI) CreateProvider(ctx context.Context, req *agentmodel.CreateProviderRequest) (*agentmodel.CreateProviderResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Create(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) UpdateProvider(ctx context.Context, req *agentmodel.UpdateProviderRequest) (*agentmodel.UpdateProviderResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Update(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) DeleteProvider(ctx context.Context, req *agentmodel.DeleteProviderRequest) (*agentmodel.DeleteProviderResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.Delete(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) SetCredential(ctx context.Context, req *agentmodel.SetCredentialRequest) (*agentmodel.SetCredentialResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.SetCredential(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) DeleteCredential(ctx context.Context, req *agentmodel.DeleteCredentialRequest) (*agentmodel.DeleteCredentialResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.DeleteCredential(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) CredentialStatus(ctx context.Context, providerID string) (*agentmodel.GetCredentialStatusResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.CredentialStatus(ctx, agentservice.StationProviderOwner(), providerID)
}

func (p *productionDashboardAI) CreateModel(ctx context.Context, req *agentmodel.CreateModelRequest) (*agentmodel.CreateModelResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.CreateModel(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) UpdateModel(ctx context.Context, req *agentmodel.UpdateModelRequest) (*agentmodel.UpdateModelResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.UpdateModel(ctx, agentservice.StationProviderOwner(), req)
}

func (p *productionDashboardAI) SetPolicy(ctx context.Context, req *agentmodel.SetProviderPolicyRequest) (*agentmodel.SetProviderPolicyResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.SetPolicy(ctx, req)
}

func (p *productionDashboardAI) SetAccess(ctx context.Context, req *agentmodel.SetProviderAccessRequest) (*agentmodel.SetProviderAccessResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.SetAccess(ctx, req)
}

// decodeAICommand parses a proto-backed request using its snake_case JSON
// tags, matching the authoritative Dashboard AI endpoint contract.
func decodeAICommand(c *app.RequestContext, dst any) bool {
	if err := json.Unmarshal(c.Request.Body(), dst); err != nil {
		writeJSON(c, http.StatusBadRequest, map[string]any{
			"allowed": false, "code": "invalid_request", "reason": "invalid AI command JSON",
		})
		return false
	}
	return true
}

// writeAICommandError maps Agent control-plane failures to an HTTP status.
// Vendor response bodies are never forwarded.
func writeAICommandError(c *app.RequestContext, err error) {
	var biz *errcode.BizError
	if errors.As(err, &biz) {
		status := biz.HTTPStatus
		if status < 400 || status > 599 {
			status = http.StatusBadGateway
		}
		writeJSON(c, status, map[string]any{
			"allowed": false, "code": "ai_command_failed", "reason": biz.Message,
		})
		return
	}
	writeJSON(c, http.StatusBadGateway, map[string]any{
		"allowed": false, "code": "ai_command_failed", "reason": err.Error(),
	})
}

func (h *Handler) aiManage(c *app.RequestContext) bool {
	decision, _ := h.authorizeAdmin(context.Background(), c, capDashboardAIManage)
	if !decision.Allow {
		return false
	}
	if h.DashboardAI == nil {
		writeJSON(c, http.StatusServiceUnavailable, map[string]any{
			"allowed": false, "code": "ai_unavailable",
		})
		return false
	}
	return true
}

// DashboardAIProviderCreate handles POST /ai/providers/create.
func (h *Handler) DashboardAIProviderCreate(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.CreateProviderRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.CreateProvider(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIProviderUpdate handles POST /ai/providers/update.
func (h *Handler) DashboardAIProviderUpdate(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.UpdateProviderRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.UpdateProvider(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIProviderDelete handles POST /ai/providers/delete.
func (h *Handler) DashboardAIProviderDelete(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.DeleteProviderRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.DeleteProvider(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// aiCredentialSetWire is the Dashboard applet credential payload. In
// addition to the API key it accepts optional mTLS material for edge providers
// such as the Ollama mTLS gateway. PEM is encoded to base64 before it enters
// the sealed credential vault.
type aiCredentialSetWire struct {
	ProviderID string `json:"provider_id"`
	APIKey     string `json:"api_key"`
	TLS        *struct {
		CACert     string `json:"ca_cert"`
		ClientCert string `json:"client_cert"`
		ClientKey  string `json:"client_key"`
	} `json:"tls"`
}

// DashboardAICredentialSet handles POST /ai/credentials/set.
func (h *Handler) DashboardAICredentialSet(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var wire aiCredentialSetWire
	if !decodeAICommand(c, &wire) {
		return
	}
	req := &agentmodel.SetCredentialRequest{ProviderId: wire.ProviderID}
	if wire.TLS != nil {
		if strings.TrimSpace(wire.TLS.ClientCert) == "" || strings.TrimSpace(wire.TLS.ClientKey) == "" {
			writeJSON(c, http.StatusBadRequest, map[string]any{
				"allowed": false, "code": "invalid_request",
				"reason": "tls.client_cert and tls.client_key are required",
			})
			return
		}
		fields := map[string]string{
			providerv1.TLSClientFieldClientCert: base64.StdEncoding.EncodeToString([]byte(wire.TLS.ClientCert)),
			providerv1.TLSClientFieldClientKey:  base64.StdEncoding.EncodeToString([]byte(wire.TLS.ClientKey)),
		}
		if ca := strings.TrimSpace(wire.TLS.CACert); ca != "" {
			fields[providerv1.TLSClientFieldCACert] = base64.StdEncoding.EncodeToString([]byte(wire.TLS.CACert))
		}
		req.Credential = &providerv1.Credential{
			Kind:   providerv1.CredentialKindTLSClient,
			Fields: fields,
		}
	} else {
		req.ApiKey = wire.APIKey
	}
	resp, err := h.DashboardAI.SetCredential(ctx, req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAICredentialDelete handles POST /ai/credentials/delete.
func (h *Handler) DashboardAICredentialDelete(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.DeleteCredentialRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.DeleteCredential(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIModelCreate handles POST /ai/models/create.
func (h *Handler) DashboardAIModelCreate(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.CreateModelRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.CreateModel(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIModelUpdate handles POST /ai/models/update.
func (h *Handler) DashboardAIModelUpdate(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.UpdateModelRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.UpdateModel(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIPolicySet handles POST /ai/policy/set.
func (h *Handler) DashboardAIPolicySet(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.SetProviderPolicyRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.SetPolicy(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}

// DashboardAIAccessSet handles POST /ai/access/set.
func (h *Handler) DashboardAIAccessSet(ctx context.Context, c *app.RequestContext) {
	if !h.aiManage(c) {
		return
	}
	var req agentmodel.SetProviderAccessRequest
	if !decodeAICommand(c, &req) {
		return
	}
	resp, err := h.DashboardAI.SetAccess(ctx, &req)
	if err != nil {
		writeAICommandError(c, err)
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{"allowed": true, "data": resp})
}
