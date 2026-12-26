package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"
)

type fakeDashboardAccessGate struct {
	policy    *AccessPolicyWire
	codes     []InviteCodeWire
	updated   UpdateAccessPolicyRequest
	created   CreateInviteCodeRequest
	revokedID string
}

func (f *fakeDashboardAccessGate) GetPolicy(context.Context) (*AccessPolicyWire, error) {
	return f.policy, nil
}

func (f *fakeDashboardAccessGate) UpdatePolicy(_ context.Context, req UpdateAccessPolicyRequest, _ string) (*AccessPolicyWire, error) {
	f.updated = req
	return &AccessPolicyWire{Mode: req.Mode, AllowedEmails: req.AllowedEmails}, nil
}

func (f *fakeDashboardAccessGate) ListInviteCodes(context.Context, bool) ([]InviteCodeWire, error) {
	return f.codes, nil
}

func (f *fakeDashboardAccessGate) CreateInviteCode(_ context.Context, req CreateInviteCodeRequest, _ string) (*InviteCodeWire, error) {
	f.created = req
	return &InviteCodeWire{ID: "ic-1", Code: req.Code, Note: req.Note}, nil
}

func (f *fakeDashboardAccessGate) RevokeInviteCode(_ context.Context, id string) (*InviteCodeWire, error) {
	f.revokedID = id
	return &InviteCodeWire{ID: id, Revoked: true}, nil
}

func TestDashboardAccessPolicyGet(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardAccessGate = &fakeDashboardAccessGate{
		policy: &AccessPolicyWire{Mode: "invite_only", AllowedEmails: []string{"a@example.com"}},
	}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardAccessPolicy, nil, relayAuthHeader(token))
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("policy status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Allowed bool             `json:"allowed"`
		Data    AccessPolicyWire `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Allowed {
		t.Fatalf("policy wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Data.Mode != "invite_only" || len(wire.Data.AllowedEmails) != 1 {
		t.Fatalf("policy wrong: %+v", wire.Data)
	}
}

func TestDashboardAccessPolicyUpdateAndInviteCodes(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	gate := &fakeDashboardAccessGate{codes: []InviteCodeWire{{ID: "ic-9", Code: "INV9"}}}
	h.DashboardAccessGate = gate
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.access_gate.manage"]`)
	jsonCT := ut.Header{Key: "Content-Type", Value: "application/json"}

	policyReq := ut.PerformRequest(engine.Engine, "POST", PathDashboardAccessPolicy,
		relayJSONBody(t, map[string]any{"mode": "closed", "allowed_usernames": []string{"alice"}}),
		relayAuthHeader(token), jsonCT)
	if policyReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("policy update status=%d body=%s", policyReq.Result().StatusCode(), policyReq.Result().Body())
	}
	if gate.updated.Mode != "closed" || len(gate.updated.AllowedUsernames) != 1 {
		t.Fatalf("policy update not propagated: %+v", gate.updated)
	}

	listReq := ut.PerformRequest(engine.Engine, "GET", PathDashboardInviteCodes, nil, relayAuthHeader(token))
	if listReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("codes list status=%d body=%s", listReq.Result().StatusCode(), listReq.Result().Body())
	}
	var listWire struct {
		Items []InviteCodeWire `json:"items"`
	}
	if err := json.Unmarshal(listReq.Result().Body(), &listWire); err != nil || len(listWire.Items) != 1 {
		t.Fatalf("codes wire invalid: %s %v", listReq.Result().Body(), err)
	}

	createReq := ut.PerformRequest(engine.Engine, "POST", PathDashboardInviteCodeCreate,
		relayJSONBody(t, map[string]any{"code": "INVNEW", "note": "ops", "max_uses": 3}),
		relayAuthHeader(token), jsonCT)
	if createReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("create status=%d body=%s", createReq.Result().StatusCode(), createReq.Result().Body())
	}
	if gate.created.Code != "INVNEW" || gate.created.MaxUses != 3 {
		t.Fatalf("create not propagated: %+v", gate.created)
	}

	revokeReq := ut.PerformRequest(engine.Engine, "POST", PathDashboardInviteCodeRevoke,
		relayJSONBody(t, map[string]string{"id": "ic-9"}), relayAuthHeader(token), jsonCT)
	if revokeReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("revoke status=%d body=%s", revokeReq.Result().StatusCode(), revokeReq.Result().Body())
	}
	if gate.revokedID != "ic-9" {
		t.Fatalf("revoke not propagated: %s", gate.revokedID)
	}
}

func TestDashboardAccessManageRequiresScope(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardAccessGate = &fakeDashboardAccessGate{}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardAccessPolicy,
		relayJSONBody(t, map[string]string{"mode": "open"}),
		relayAuthHeader(token), ut.Header{Key: "Content-Type", Value: "application/json"})
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403 without manage scope, got %d", w.Result().StatusCode())
	}
}
