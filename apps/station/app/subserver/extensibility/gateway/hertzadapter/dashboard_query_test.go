package hertzadapter

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/cloudwego/hertz/pkg/common/ut"

	dashdomain "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
)

type fakeDashboardQuery struct {
	stats       *dashdomain.OverviewStats
	actors      []dashdomain.ActorSummary
	auditLogs   []dashdomain.DashboardAuditLog
	actorRows   *dashdomain.ActorListResult
	actorLimit  int
	auditLimit  int
	listQuery   dashdomain.ActorListQuery
	sessions    []dashdomain.PeersSessionInfo
	sessLimit   int
	subservers  []dashdomain.SubServerInfo
	systemInfo  *dashdomain.SystemInfo
	storage     *dashdomain.StorageInfo
	auditPage   []dashdomain.DashboardAuditLog
	auditTotal  int64
	auditPageN  int
	auditSizeN  int
	friendStats *dashdomain.FriendChatStatsResponse
}

func (f *fakeDashboardQuery) OverviewStats(context.Context) (*dashdomain.OverviewStats, error) {
	return f.stats, nil
}

func (f *fakeDashboardQuery) RecentActors(_ context.Context, limit int) ([]dashdomain.ActorSummary, error) {
	f.actorLimit = limit
	return f.actors, nil
}

func (f *fakeDashboardQuery) RecentAuditLogs(_ context.Context, limit int) ([]dashdomain.DashboardAuditLog, error) {
	f.auditLimit = limit
	return f.auditLogs, nil
}

func (f *fakeDashboardQuery) ListActors(_ context.Context, query dashdomain.ActorListQuery) (*dashdomain.ActorListResult, error) {
	f.listQuery = query
	return f.actorRows, nil
}

func (f *fakeDashboardQuery) NodesOverview(context.Context) (*dashdomain.NodesOverview, error) {
	return &dashdomain.NodesOverview{}, nil
}

func (f *fakeDashboardQuery) ActiveSessions(_ context.Context, limit int) ([]dashdomain.PeersSessionInfo, error) {
	f.sessLimit = limit
	return f.sessions, nil
}

func (f *fakeDashboardQuery) Subservers(context.Context) ([]dashdomain.SubServerInfo, error) {
	return f.subservers, nil
}

func (f *fakeDashboardQuery) SystemInfo(context.Context) (*dashdomain.SystemInfo, error) {
	return f.systemInfo, nil
}

func (f *fakeDashboardQuery) StorageInfo(context.Context) (*dashdomain.StorageInfo, error) {
	return f.storage, nil
}

func (f *fakeDashboardQuery) AuditLogs(_ context.Context, page, pageSize int) ([]dashdomain.DashboardAuditLog, int64, error) {
	f.auditPageN = page
	f.auditSizeN = pageSize
	return f.auditPage, f.auditTotal, nil
}

func (f *fakeDashboardQuery) FriendChatStats(context.Context) (*dashdomain.FriendChatStatsResponse, error) {
	return f.friendStats, nil
}

func TestDashboardReadEndpointsUseDelegatedCapability(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	query := &fakeDashboardQuery{
		stats: &dashdomain.OverviewStats{
			Actors: dashdomain.ActorStats{Total: 42, Active: 7},
			Nodes:  dashdomain.NodeStats{Registered: 3},
		},
		actors: []dashdomain.ActorSummary{{PTID: "ptid-1", PreferredUsername: "alice"}},
		auditLogs: []dashdomain.DashboardAuditLog{{
			ID:        9,
			Username:  "admin",
			Action:    "actor.list",
			Resource:  "actors",
			CreatedAt: time.Date(2026, 12, 20, 1, 2, 3, 0, time.UTC),
		}},
		actorRows: &dashdomain.ActorListResult{Total: 1, Page: 2, Items: []dashdomain.ActorDetail{{PTID: "ptid-2"}}},
	}
	h.Dashboard = query
	token := issueAdminToken(t, engine, "admin")

	statsReq := ut.PerformRequest(engine.Engine, "GET", PathDashboardOverviewStats, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if statsReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("stats status=%d body=%s", statsReq.Result().StatusCode(), statsReq.Result().Body())
	}
	var statsWire struct {
		Allowed bool                     `json:"allowed"`
		Data    dashdomain.OverviewStats `json:"data"`
	}
	if err := json.Unmarshal(statsReq.Result().Body(), &statsWire); err != nil || !statsWire.Allowed {
		t.Fatalf("stats wire invalid: %s %v", statsReq.Result().Body(), err)
	}
	if statsWire.Data.Actors.Total != 42 || statsWire.Data.Nodes.Registered != 3 {
		t.Fatalf("unexpected stats: %+v", statsWire.Data)
	}

	actorsReq := ut.PerformRequest(engine.Engine, "GET", PathDashboardRecentActors+"?limit=999", nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if actorsReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("actors status=%d body=%s", actorsReq.Result().StatusCode(), actorsReq.Result().Body())
	}
	var actorsWire struct {
		Allowed bool                      `json:"allowed"`
		Items   []dashdomain.ActorSummary `json:"items"`
	}
	if err := json.Unmarshal(actorsReq.Result().Body(), &actorsWire); err != nil || !actorsWire.Allowed || len(actorsWire.Items) != 1 {
		t.Fatalf("actors wire invalid: %s %v", actorsReq.Result().Body(), err)
	}
	if actorsWire.Items[0].PreferredUsername != "alice" || query.actorLimit != maxDashboardRecentLimit {
		t.Fatalf("actor projection/limit wrong: %+v limit=%d", actorsWire.Items, query.actorLimit)
	}

	auditReq := ut.PerformRequest(engine.Engine, "GET", PathDashboardRecentAuditLogs+"?limit=2", nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if auditReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("audit status=%d body=%s", auditReq.Result().StatusCode(), auditReq.Result().Body())
	}
	var auditWire struct {
		Allowed bool                           `json:"allowed"`
		Items   []dashdomain.DashboardAuditLog `json:"items"`
	}
	if err := json.Unmarshal(auditReq.Result().Body(), &auditWire); err != nil || !auditWire.Allowed || len(auditWire.Items) != 1 {
		t.Fatalf("audit wire invalid: %s %v", auditReq.Result().Body(), err)
	}
	if auditWire.Items[0].Action != "actor.list" || query.auditLimit != 2 {
		t.Fatalf("audit projection/limit wrong: %+v limit=%d", auditWire.Items, query.auditLimit)
	}

	listReq := ut.PerformRequest(engine.Engine, "GET", PathDashboardActors+"?page=2&page_size=5&search=ali", nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if listReq.Result().StatusCode() != http.StatusOK {
		t.Fatalf("actors list status=%d body=%s", listReq.Result().StatusCode(), listReq.Result().Body())
	}
	var listWire struct {
		Allowed bool                       `json:"allowed"`
		Data    dashdomain.ActorListResult `json:"data"`
	}
	if err := json.Unmarshal(listReq.Result().Body(), &listWire); err != nil || !listWire.Allowed || listWire.Data.Total != 1 {
		t.Fatalf("actors list wire invalid: %s %v", listReq.Result().Body(), err)
	}
	if query.listQuery.Page != 2 || query.listQuery.PageSize != 5 || query.listQuery.Search != "ali" {
		t.Fatalf("actor query not propagated: %+v", query.listQuery)
	}
}

func TestDashboardActiveSessionsEndpoint(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	query := &fakeDashboardQuery{
		sessions: []dashdomain.PeersSessionInfo{{
			SessionID:         "sess-1",
			ActorPTID:         "ptid:bob",
			PreferredUsername: "bob",
			DeviceType:        "desktop",
		}},
	}
	h.Dashboard = query
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardActiveSessions+"?limit=7", nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("sessions status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Allowed bool                          `json:"allowed"`
		Items   []dashdomain.PeersSessionInfo `json:"items"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Allowed || len(wire.Items) != 1 {
		t.Fatalf("sessions wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Items[0].SessionID != "sess-1" || query.sessLimit != 7 {
		t.Fatalf("session/limit wrong: %+v limit=%d", wire.Items[0], query.sessLimit)
	}
}

func TestDashboardStorageInfoEndpoint(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	query := &fakeDashboardQuery{
		storage: &dashdomain.StorageInfo{
			Driver: "postgres",
			Pool: &dashdomain.StoragePoolStats{
				MaxOpenConnections: 25,
				OpenConnections:    4,
				InUse:              2,
				Idle:               2,
			},
			Tables: []dashdomain.StorageTableCount{{Group: "public", Table: "actors", Rows: 12}},
		},
	}
	h.Dashboard = query
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardStorageInfo, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("storage status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Allowed bool                   `json:"allowed"`
		Data    dashdomain.StorageInfo `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Allowed {
		t.Fatalf("storage wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Data.Driver != "postgres" || wire.Data.Pool == nil || wire.Data.Pool.OpenConnections != 4 {
		t.Fatalf("storage pool projection wrong: %+v", wire.Data)
	}
	if len(wire.Data.Tables) != 1 || wire.Data.Tables[0].Table != "actors" || wire.Data.Tables[0].Rows != 12 {
		t.Fatalf("storage tables projection wrong: %+v", wire.Data.Tables)
	}
}

func TestDashboardAuditLogsEndpointPaginatesAndUsesSnakeCase(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	query := &fakeDashboardQuery{
		auditTotal: 2,
		auditPage: []dashdomain.DashboardAuditLog{{
			ID: 5, Username: "carol", Action: "actor.repair", Resource: "actors",
			IPAddress: "10.0.0.9", UserAgent: "dashboard-test",
			CreatedAt: time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC),
		}},
	}
	h.Dashboard = query
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardAuditLogs+"?page=2&page_size=15", nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("audit status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	body := w.Result().Body()
	var wire struct {
		Allowed bool                           `json:"allowed"`
		Items   []dashdomain.DashboardAuditLog `json:"items"`
		Total   int64                          `json:"total"`
		Page    int                            `json:"page"`
	}
	if err := json.Unmarshal(body, &wire); err != nil || !wire.Allowed || wire.Total != 2 || wire.Page != 2 {
		t.Fatalf("audit wire invalid: %s %v", body, err)
	}
	if len(wire.Items) != 1 || wire.Items[0].Username != "carol" || wire.Items[0].IPAddress != "10.0.0.9" {
		t.Fatalf("audit item wrong: %+v", wire.Items)
	}
	if query.auditPageN != 2 || query.auditSizeN != 15 {
		t.Fatalf("pagination not propagated: page=%d size=%d", query.auditPageN, query.auditSizeN)
	}
	// The wire contract is snake_case; the GORM model tags must keep it that way.
	if !bytes.Contains(body, []byte(`"ip_address":"10.0.0.9"`)) || !bytes.Contains(body, []byte(`"user_agent":"dashboard-test"`)) {
		t.Fatalf("audit wire missing snake_case fields: %s", body)
	}
}

func TestDashboardTransportStatsEndpoint(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	query := &fakeDashboardQuery{
		friendStats: &dashdomain.FriendChatStatsResponse{
			Sessions: 3, Messages: 42, FriendRequests: 1, Outbox: 0, Attachments: 2,
		},
	}
	h.Dashboard = query
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardTransportStats, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + token})
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("transport status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Allowed bool                               `json:"allowed"`
		Data    dashdomain.FriendChatStatsResponse `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Allowed {
		t.Fatalf("transport wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Data.Sessions != 3 || wire.Data.Messages != 42 || wire.Data.Attachments != 2 {
		t.Fatalf("transport stats wrong: %+v", wire.Data)
	}
}

func TestDashboardReadEndpointsRequireToken(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardOverviewStats, nil)
	if w.Result().StatusCode() != http.StatusUnauthorized {
		t.Fatalf("expected 401 without delegated token, got %d", w.Result().StatusCode())
	}
}
