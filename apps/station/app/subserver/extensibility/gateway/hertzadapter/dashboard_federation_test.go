package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"

	federationpb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
)

type fakeDashboardFederation struct {
	federations []*federationpb.FederationSummary
	stations    []*federationpb.MemberStationView
	created     *federationpb.CreateFederationRequest
	joined      *federationpb.JoinFederationRequest
	left        *federationpb.LeaveFederationRequest
	deleted     *federationpb.DeleteFederationRequest
}

func (f *fakeDashboardFederation) ListFederations(context.Context) (*federationpb.ListFederationsResponse, error) {
	return &federationpb.ListFederationsResponse{Federations: f.federations}, nil
}

func (f *fakeDashboardFederation) ListStations(_ context.Context, _ string) (*federationpb.ListMemberStationsResponse, error) {
	return &federationpb.ListMemberStationsResponse{Stations: f.stations}, nil
}

func (f *fakeDashboardFederation) CreateFederation(_ context.Context, req *federationpb.CreateFederationRequest) (*federationpb.CreateFederationResponse, error) {
	f.created = req
	return &federationpb.CreateFederationResponse{}, nil
}

func (f *fakeDashboardFederation) JoinFederation(_ context.Context, req *federationpb.JoinFederationRequest) (*federationpb.JoinFederationResponse, error) {
	f.joined = req
	return &federationpb.JoinFederationResponse{}, nil
}

func (f *fakeDashboardFederation) LeaveFederation(_ context.Context, req *federationpb.LeaveFederationRequest) (*federationpb.LeaveFederationResponse, error) {
	f.left = req
	return &federationpb.LeaveFederationResponse{}, nil
}

func (f *fakeDashboardFederation) DeleteFederation(_ context.Context, req *federationpb.DeleteFederationRequest) (*federationpb.DeleteFederationResponse, error) {
	f.deleted = req
	return &federationpb.DeleteFederationResponse{}, nil
}

func TestDashboardFederationList(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardFederation = &fakeDashboardFederation{
		federations: []*federationpb.FederationSummary{{FederationId: "fed-1", Name: "Ops", Status: "active"}},
		stations:    []*federationpb.MemberStationView{{StationPeerId: "peer-1", StationName: "a"}},
	}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	list := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationList,
		relayJSONBody(t, map[string]struct{}{}), relayAuthHeader(token),
		ut.Header{Key: "Content-Type", Value: "application/json"})
	if list.Result().StatusCode() != http.StatusOK {
		t.Fatalf("list status=%d body=%s", list.Result().StatusCode(), list.Result().Body())
	}
	var wire struct {
		Items []federationpb.FederationSummary `json:"items"`
	}
	if err := json.Unmarshal(list.Result().Body(), &wire); err != nil || len(wire.Items) != 1 {
		t.Fatalf("list wire invalid: %s %v", list.Result().Body(), err)
	}
	if wire.Items[0].FederationId != "fed-1" {
		t.Fatalf("federation wrong: %+v", wire.Items[0])
	}

	stations := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationStations,
		relayJSONBody(t, map[string]string{"federation_id": "fed-1"}), relayAuthHeader(token),
		ut.Header{Key: "Content-Type", Value: "application/json"})
	if stations.Result().StatusCode() != http.StatusOK {
		t.Fatalf("stations status=%d body=%s", stations.Result().StatusCode(), stations.Result().Body())
	}
}

func TestDashboardFederationCommandsAndScope(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fed := &fakeDashboardFederation{}
	h.DashboardFederation = fed
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.federation.manage"]`)
	jsonCT := ut.Header{Key: "Content-Type", Value: "application/json"}

	create := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationCreate,
		relayJSONBody(t, map[string]string{"name": "Fed", "description": "d"}), relayAuthHeader(token), jsonCT)
	if create.Result().StatusCode() != http.StatusOK {
		t.Fatalf("create status=%d body=%s", create.Result().StatusCode(), create.Result().Body())
	}
	if fed.created.GetName() != "Fed" {
		t.Fatalf("create not propagated: %+v", fed.created)
	}

	join := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationJoin,
		relayJSONBody(t, map[string]string{"federation_id": "f", "federation_endpoint": "http://x"}),
		relayAuthHeader(token), jsonCT)
	if join.Result().StatusCode() != http.StatusOK || fed.joined.GetFederationEndpoint() != "http://x" {
		t.Fatalf("join wrong status=%d joined=%+v", join.Result().StatusCode(), fed.joined)
	}

	leave := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationLeave,
		relayJSONBody(t, map[string]string{"federation_id": "f"}), relayAuthHeader(token), jsonCT)
	if leave.Result().StatusCode() != http.StatusOK || fed.left.GetFederationId() != "f" {
		t.Fatalf("leave wrong status=%d", leave.Result().StatusCode())
	}

	del := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationDelete,
		relayJSONBody(t, map[string]string{"federation_id": "f"}), relayAuthHeader(token), jsonCT)
	if del.Result().StatusCode() != http.StatusOK || fed.deleted.GetFederationId() != "f" {
		t.Fatalf("delete wrong status=%d", del.Result().StatusCode())
	}

	readOnly := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	denied := ut.PerformRequest(engine.Engine, "POST", PathDashboardFederationDelete,
		relayJSONBody(t, map[string]string{"federation_id": "f"}), relayAuthHeader(readOnly), jsonCT)
	if denied.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403 without manage scope, got %d", denied.Result().StatusCode())
	}
}
