package hertzadapter

import (
	"context"
	"encoding/json"

	"github.com/cloudwego/hertz/pkg/app"

	federationdomain "github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	federationpb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

const capDashboardFederationManage = "admin.dashboard.federation.manage"

const (
	PathDashboardFederationList     = "/api/v1/extensibility/dashboard/federation/list"
	PathDashboardFederationStations = "/api/v1/extensibility/dashboard/federation/stations"
	PathDashboardFederationCreate   = "/api/v1/extensibility/dashboard/federation/create"
	PathDashboardFederationJoin     = "/api/v1/extensibility/dashboard/federation/join"
	PathDashboardFederationLeave    = "/api/v1/extensibility/dashboard/federation/leave"
	PathDashboardFederationDelete   = "/api/v1/extensibility/dashboard/federation/delete"
)

// DashboardFederation is the seam for federation management. The production
// implementation resolves the running federation subserver's ManagementPort
// from the global server options, the same resolution the Dashboard JWT
// subserver performs.
type DashboardFederation interface {
	ListFederations(ctx context.Context) (*federationpb.ListFederationsResponse, error)
	ListStations(ctx context.Context, federationID string) (*federationpb.ListMemberStationsResponse, error)
	CreateFederation(ctx context.Context, req *federationpb.CreateFederationRequest) (*federationpb.CreateFederationResponse, error)
	JoinFederation(ctx context.Context, req *federationpb.JoinFederationRequest) (*federationpb.JoinFederationResponse, error)
	LeaveFederation(ctx context.Context, req *federationpb.LeaveFederationRequest) (*federationpb.LeaveFederationResponse, error)
	DeleteFederation(ctx context.Context, req *federationpb.DeleteFederationRequest) (*federationpb.DeleteFederationResponse, error)
}

type federationManagementProvider interface {
	FederationManagement() federationdomain.ManagementPort
}

type productionDashboardFederation struct{}

func newProductionDashboardFederation() DashboardFederation {
	return &productionDashboardFederation{}
}

func (p *productionDashboardFederation) port() (federationdomain.ManagementPort, error) {
	opts := server.GetOptions()
	if opts != nil {
		for _, sub := range opts.SubserverInstances {
			if provider, ok := sub.(federationManagementProvider); ok {
				if port := provider.FederationManagement(); port != nil {
					return port, nil
				}
			}
		}
	}
	return nil, errFederationUnavailable
}

var errFederationUnavailable = federationUnavailableError{}

type federationUnavailableError struct{}

func (federationUnavailableError) Error() string { return "federation control plane is unavailable" }

func (p *productionDashboardFederation) ListFederations(ctx context.Context) (*federationpb.ListFederationsResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.ListManagedFederations(ctx)
}

func (p *productionDashboardFederation) ListStations(ctx context.Context, federationID string) (*federationpb.ListMemberStationsResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.ListManagedStations(ctx, &federationpb.ListMemberStationsRequest{FederationId: federationID})
}

func (p *productionDashboardFederation) CreateFederation(ctx context.Context, req *federationpb.CreateFederationRequest) (*federationpb.CreateFederationResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.CreateFederation(ctx, req)
}

func (p *productionDashboardFederation) JoinFederation(ctx context.Context, req *federationpb.JoinFederationRequest) (*federationpb.JoinFederationResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.JoinFederation(ctx, req)
}

func (p *productionDashboardFederation) LeaveFederation(ctx context.Context, req *federationpb.LeaveFederationRequest) (*federationpb.LeaveFederationResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.LeaveFederation(ctx, req)
}

func (p *productionDashboardFederation) DeleteFederation(ctx context.Context, req *federationpb.DeleteFederationRequest) (*federationpb.DeleteFederationResponse, error) {
	port, err := p.port()
	if err != nil {
		return nil, err
	}
	return port.DeleteFederation(ctx, req)
}

// DashboardFederationList handles POST /federation/list (the legacy control
// plane uses POST for all federation calls).
func (h *Handler) DashboardFederationList(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardFederation == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "federation_unavailable"})
		return
	}
	resp, err := h.DashboardFederation.ListFederations(ctx)
	if err != nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "federation_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": resp.GetFederations()})
}

// DashboardFederationStations handles POST /federation/stations.
func (h *Handler) DashboardFederationStations(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardFederation == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "federation_unavailable"})
		return
	}
	var req struct {
		FederationID string `json:"federation_id"`
	}
	_ = json.Unmarshal(c.Request.Body(), &req)
	resp, err := h.DashboardFederation.ListStations(ctx, req.FederationID)
	if err != nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "federation_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": resp.GetStations()})
}

func (h *Handler) federationCommand(
	ctx context.Context,
	c *app.RequestContext,
	capability string,
	decode func() (any, error),
	invoke func(context.Context, any) (any, error),
) {
	decision, _ := h.authorizeAdmin(ctx, c, capability)
	if !decision.Allow {
		return
	}
	if h.DashboardFederation == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "federation_unavailable"})
		return
	}
	payload, err := decode()
	if err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid JSON body"})
		return
	}
	resp, err := invoke(ctx, payload)
	if err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "federation_command_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": resp})
}

// DashboardFederationCreate handles POST /federation/create.
func (h *Handler) DashboardFederationCreate(ctx context.Context, c *app.RequestContext) {
	h.federationCommand(ctx, c, capDashboardFederationManage,
		func() (any, error) {
			var req federationpb.CreateFederationRequest
			err := json.Unmarshal(c.Request.Body(), &req)
			return &req, err
		},
		func(ctx context.Context, payload any) (any, error) {
			return h.DashboardFederation.CreateFederation(ctx, payload.(*federationpb.CreateFederationRequest))
		})
}

// DashboardFederationJoin handles POST /federation/join.
func (h *Handler) DashboardFederationJoin(ctx context.Context, c *app.RequestContext) {
	h.federationCommand(ctx, c, capDashboardFederationManage,
		func() (any, error) {
			var req federationpb.JoinFederationRequest
			err := json.Unmarshal(c.Request.Body(), &req)
			return &req, err
		},
		func(ctx context.Context, payload any) (any, error) {
			return h.DashboardFederation.JoinFederation(ctx, payload.(*federationpb.JoinFederationRequest))
		})
}

// DashboardFederationLeave handles POST /federation/leave.
func (h *Handler) DashboardFederationLeave(ctx context.Context, c *app.RequestContext) {
	h.federationCommand(ctx, c, capDashboardFederationManage,
		func() (any, error) {
			var req federationpb.LeaveFederationRequest
			err := json.Unmarshal(c.Request.Body(), &req)
			return &req, err
		},
		func(ctx context.Context, payload any) (any, error) {
			return h.DashboardFederation.LeaveFederation(ctx, payload.(*federationpb.LeaveFederationRequest))
		})
}

// DashboardFederationDelete handles POST /federation/delete.
func (h *Handler) DashboardFederationDelete(ctx context.Context, c *app.RequestContext) {
	h.federationCommand(ctx, c, capDashboardFederationManage,
		func() (any, error) {
			var req federationpb.DeleteFederationRequest
			err := json.Unmarshal(c.Request.Body(), &req)
			return &req, err
		},
		func(ctx context.Context, payload any) (any, error) {
			return h.DashboardFederation.DeleteFederation(ctx, payload.(*federationpb.DeleteFederationRequest))
		})
}
