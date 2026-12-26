package hertzadapter

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"

	nativeRelay "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/relay"
)

type fakeDashboardRelay struct {
	items     []nativeRelay.RelayAttachment
	imported  nativeRelay.InvitationPackage
	mutatedID string
	mutateOp  string
}

func (f *fakeDashboardRelay) ListAttachments(context.Context) ([]nativeRelay.RelayAttachment, error) {
	return f.items, nil
}

func (f *fakeDashboardRelay) ImportAttachment(_ context.Context, invitation nativeRelay.InvitationPackage) (*nativeRelay.RelayAttachment, error) {
	f.imported = invitation
	return &nativeRelay.RelayAttachment{RelayPeerID: invitation.RelayPeerID, State: "imported"}, nil
}

func (f *fakeDashboardRelay) DeleteAttachment(_ context.Context, id string) (*nativeRelay.RelayAttachment, error) {
	f.mutatedID = id
	f.mutateOp = "delete"
	return &nativeRelay.RelayAttachment{RelayPeerID: id, State: "deleted"}, nil
}

func (f *fakeDashboardRelay) RetryAttachment(_ context.Context, id string) (*nativeRelay.RelayAttachment, error) {
	f.mutatedID = id
	f.mutateOp = "retry"
	return &nativeRelay.RelayAttachment{RelayPeerID: id, State: "retrying"}, nil
}

func relayJSONBody(t *testing.T, value any) *ut.Body {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	return &ut.Body{Body: bytes.NewReader(raw), Len: len(raw)}
}

func relayAuthHeader(token string) ut.Header {
	return ut.Header{Key: "Authorization", Value: "Bearer " + token}
}

func TestDashboardRelayListEndpoint(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardRelay = &fakeDashboardRelay{
		items: []nativeRelay.RelayAttachment{{RelayPeerID: "relay-1", State: "ready"}},
	}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardRelayAttachments, nil, relayAuthHeader(token))
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("relay list status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Allowed bool                          `json:"allowed"`
		Items   []nativeRelay.RelayAttachment `json:"items"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Allowed || len(wire.Items) != 1 {
		t.Fatalf("relay list wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Items[0].RelayPeerID != "relay-1" || wire.Items[0].State != "ready" {
		t.Fatalf("relay item wrong: %+v", wire.Items[0])
	}
}

func TestDashboardRelayMutationEndpoints(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	relay := &fakeDashboardRelay{}
	h.DashboardRelay = relay
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.relay.manage"]`)
	jsonCT := ut.Header{Key: "Content-Type", Value: "application/json"}

	deleteReq := ut.PerformRequest(engine.Engine, "POST", PathDashboardRelayDelete,
		relayJSONBody(t, map[string]string{"relay_peer_id": "relay-9"}), relayAuthHeader(token), jsonCT)
	if deleteReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("delete status=%d body=%s", deleteReq.Result().StatusCode(), deleteReq.Result().Body())
	}
	if relay.mutateOp != "delete" || relay.mutatedID != "relay-9" {
		t.Fatalf("delete not propagated: op=%s id=%s", relay.mutateOp, relay.mutatedID)
	}

	retryReq := ut.PerformRequest(engine.Engine, "POST", PathDashboardRelayRetry,
		relayJSONBody(t, map[string]string{"relay_peer_id": "relay-9"}), relayAuthHeader(token), jsonCT)
	if retryReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("retry status=%d body=%s", retryReq.Result().StatusCode(), retryReq.Result().Body())
	}
	if relay.mutateOp != "retry" {
		t.Fatalf("retry not propagated: %s", relay.mutateOp)
	}

	importBody := map[string]any{
		"schema_version": 1, "relay_peer_id": "relay-new", "control_origin": "peer",
		"dial_addresses": []string{"/ip4/127.0.0.1/tcp/1"}, "invite_token": "tok",
	}
	importReq := ut.PerformRequest(engine.Engine, "POST", PathDashboardRelayImport,
		relayJSONBody(t, importBody), relayAuthHeader(token), jsonCT)
	if importReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("import status=%d body=%s", importReq.Result().StatusCode(), importReq.Result().Body())
	}
	if relay.imported.RelayPeerID != "relay-new" || relay.imported.InviteToken != "tok" {
		t.Fatalf("import not propagated: %+v", relay.imported)
	}
}

func TestDashboardRelayMutationRequiresManageScope(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardRelay = &fakeDashboardRelay{}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardRelayDelete,
		relayJSONBody(t, map[string]string{"relay_peer_id": "r"}),
		relayAuthHeader(token), ut.Header{Key: "Content-Type", Value: "application/json"})
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403 without manage scope, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
}
