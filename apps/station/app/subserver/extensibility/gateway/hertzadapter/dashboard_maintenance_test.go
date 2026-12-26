package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	dashapp "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
)

type fakeDashboardMaintenance struct {
	result  *dashapp.ActorMaintenanceResult
	err     error
	gotPTID string
	gotOp   string
	gotConf string
}

func (f *fakeDashboardMaintenance) RepairActor(
	_ context.Context,
	ptid, operation, confirm string,
) (*dashapp.ActorMaintenanceResult, error) {
	f.gotPTID, f.gotOp, f.gotConf = ptid, operation, confirm
	return f.result, f.err
}

// issueScopedAdminToken mints an admin token requesting exactly the given
// JSON-encoded scope list. The catalog already declares the repair capability
// for RoleAdmin, so a requested scope is granted; an unrequested one is absent.
func issueScopedAdminToken(t *testing.T, engine *server.Hertz, scopesJSON string) string {
	t.Helper()
	body := `{"pluginId":"peers.dashboard","pluginVersion":"0.1.0","installationId":"inst-d","scopes":` +
		scopesJSON + `,"ttlSeconds":300}`
	w := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-admin"},
		ut.Header{Key: "X-Test-Role", Value: "admin"})
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("issue status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var out struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(w.Result().Body(), &out); err != nil || out.Token == "" {
		t.Fatalf("issue response invalid: %s %v", w.Result().Body(), err)
	}
	return out.Token
}

func TestDashboardActorRepairHandlerSuccessAndMapping(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	maint := &fakeDashboardMaintenance{
		result: &dashapp.ActorMaintenanceResult{
			PTID:      "ptid:bob",
			Operation: dashapp.MaintenanceRepairVerification,
		},
	}
	h.DashboardMaintenance = maint
	token := issueScopedAdminToken(t, engine,
		`["admin.overview.read","admin.dashboard.read","admin.dashboard.actor.repair"]`)

	body := `{"ptid":"ptid:bob","operation":"repair-verification"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardActorRepair,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("repair status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Allowed bool                                `json:"allowed"`
		Data    dashapp.ActorMaintenanceResult      `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Allowed {
		t.Fatalf("repair wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Data.PTID != "ptid:bob" || maint.gotOp != "repair-verification" {
		t.Fatalf("operation not propagated: %+v fake=%+v", wire.Data, maint)
	}
}

func TestDashboardActorRepairConfirmationRequired(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardMaintenance = &fakeDashboardMaintenance{err: dashapp.ErrConfirmationRequired}
	token := issueScopedAdminToken(t, engine,
		`["admin.dashboard.actor.repair"]`)

	body := `{"ptid":"ptid:bob","operation":"reset-identity-keys"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardActorRepair,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire map[string]any
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil {
		t.Fatal(err)
	}
	if wire["code"] != "confirmation_required" || wire["confirm"] != dashapp.ResetIdentityConfirmToken {
		t.Fatalf("unexpected confirmation wire: %v", wire)
	}
}

func TestDashboardActorRepairNotFound(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardMaintenance = &fakeDashboardMaintenance{err: dashapp.ErrActorNotFound}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.actor.repair"]`)

	body := `{"ptid":"ptid:missing","operation":"repair-verification"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardActorRepair,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusNotFound {
		t.Fatalf("expected 404, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
}

func TestDashboardActorRepairRequiresCapability(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	// Token without the repair scope: issuance itself restricts scopes, so ask
	// for only dashboard read and expect adjudication to deny the repair cap.
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	body := `{"ptid":"ptid:bob","operation":"repair-verification"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardActorRepair,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403 for missing repair scope, got %d body=%s",
			w.Result().StatusCode(), w.Result().Body())
	}
}

func TestDashboardActorRepairRequiresToken(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	body := `{"ptid":"ptid:bob","operation":"repair-verification"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardActorRepair,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"})
	if w.Result().StatusCode() != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", w.Result().StatusCode())
	}
}
