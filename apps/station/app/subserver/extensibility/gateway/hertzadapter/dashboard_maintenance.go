package hertzadapter

import (
	"context"
	"encoding/json"
	"errors"
	"sync"

	"github.com/cloudwego/hertz/pkg/app"

	dashapp "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	dashinfra "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/infrastructure"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
)

// capDashboardActorRepair guards privileged actor repair/reset commands. It is
// a write capability distinct from admin.dashboard.read and must be declared by
// the peers.dashboard applet manifest delegated scopes.
const capDashboardActorRepair = "admin.dashboard.actor.repair"

// PathDashboardActorRepair is the command endpoint for actor verification
// repair / identity-key reset. PTID is carried in the body to keep the route
// static and match the applet manifest allowlist.
const PathDashboardActorRepair = "/api/v1/extensibility/dashboard/actors/repair"

// DashboardMaintenance is the command seam for privileged actor repair.
type DashboardMaintenance interface {
	RepairActor(ctx context.Context, ptid, operation, confirm string) (*dashapp.ActorMaintenanceResult, error)
}

type productionDashboardMaintenance struct {
	mu  sync.Mutex
	svc *dashapp.ActorMaintenanceService
}

func newProductionDashboardMaintenance() DashboardMaintenance {
	return &productionDashboardMaintenance{}
}

func (p *productionDashboardMaintenance) RepairActor(
	ctx context.Context,
	ptid, operation, confirm string,
) (*dashapp.ActorMaintenanceResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.svc == nil {
		rds, err := store.GetRDS(ctx)
		if err != nil {
			return nil, err
		}
		p.svc = dashapp.NewActorMaintenanceService(dashinfra.NewActorMaintenanceStore(rds))
	}
	return p.svc.Repair(ctx, ptid, dashapp.MaintenanceOperation(operation), confirm)
}

type dashboardActorRepairRequest struct {
	PTID      string `json:"ptid"`
	Operation string `json:"operation"`
	Confirm   string `json:"confirm"`
}

// DashboardActorRepair handles POST /dashboard/actors/repair for the applet.
func (h *Handler) DashboardActorRepair(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardActorRepair)
	if !decision.Allow {
		return
	}
	if h.DashboardMaintenance == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "dashboard_maintenance_unavailable"})
		return
	}

	var req dashboardActorRepairRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid JSON body"})
		return
	}

	result, err := h.DashboardMaintenance.RepairActor(ctx, req.PTID, req.Operation, req.Confirm)
	if err != nil {
		switch {
		case errors.Is(err, dashapp.ErrActorNotFound):
			writeJSON(c, 404, map[string]any{"allowed": false, "code": "actor_not_found"})
		case errors.Is(err, dashapp.ErrConfirmationRequired):
			writeJSON(c, 400, map[string]any{
				"allowed": false,
				"code":    "confirmation_required",
				"reason":  "identity reset requires the confirmation token",
				"confirm": dashapp.ResetIdentityConfirmToken,
			})
		default:
			writeJSON(c, 500, map[string]any{"allowed": false, "code": "dashboard_repair_failed", "reason": err.Error()})
		}
		return
	}

	writeJSON(c, 200, map[string]any{"allowed": true, "data": result})
}
