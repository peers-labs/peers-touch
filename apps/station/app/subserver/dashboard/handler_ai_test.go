package dashboard

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	agentservice "github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/infrastructure"
	federationdomain "github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	federationpb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type aiPortTest struct {
	agentservice.ProviderManagementPort
	owner agentservice.ProviderOwner
	calls int
}

type federationPortTest struct {
	federationdomain.ManagementPort
	calls int
}

type stationHookPortTest struct {
	agentservice.StationAgentHookManagement
	calls int
}

func (p *stationHookPortTest) ListStationAgentHooks(context.Context) (*model.ListAgentHooksResponse, error) {
	p.calls++
	return &model.ListAgentHooksResponse{}, nil
}

func (p *federationPortTest) ListManagedFederations(context.Context) (*federationpb.ListFederationsResponse, error) {
	p.calls++
	return &federationpb.ListFederationsResponse{}, nil
}

func (p *aiPortTest) List(_ context.Context, owner agentservice.ProviderOwner) (*model.ListProvidersResponse, error) {
	p.calls++
	p.owner = owner
	return &model.ListProvidersResponse{}, nil
}

func TestAIControlPlaneRequiresLiveAdministratorJWT(t *testing.T) {
	secret := "ai-auth-test-process-secret"
	ownerPTID := "ptid:v1:actor:peers:p:ai-admin"
	t.Setenv("PEERS_AUTH_SECRET", secret)
	coreauth.Init(coreauth.Config{Secret: secret, AccessTTL: time.Hour})
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.DashboardAuditLog{}); err != nil {
		t.Fatal(err)
	}
	audit := infrastructure.NewAuditRepository(db)
	platformProvider := coreauth.NewJWTProvider(secret, time.Hour)
	_, ownerToken, err := platformProvider.Authenticate(context.Background(), coreauth.Credentials{
		SubjectID: ownerPTID, SessionID: "owner-session",
	})
	if err != nil {
		t.Fatal(err)
	}
	port := &aiPortTest{}
	hookPort := &stationHookPortTest{}
	federationPort := &federationPortTest{}
	h := &dashboardHandler{sub: &subServer{
		auditSvc:      application.NewAuditService(audit),
		ownerChecker:  fakeOwnerChecker{owners: map[string]bool{ownerPTID: true}},
		aiSvc:         port,
		agentHooks:    hookPort,
		federationSvc: federationPort,
	}}
	loginToken := ownerToken.Value
	invoke := func(route server.Handler, token string) int {
		t.Helper()
		headers := map[string]string{"Content-Type": "application/json"}
		if token != "" {
			headers["Authorization"] = "Bearer " + token
		}
		req := &connectionMaterialRequest{path: route.Path(), headers: headers, body: []byte("{}")}
		resp := &connectionMaterialResponse{headers: map[string]string{}}
		endpoint := route.Handler()
		for _, wrapper := range route.Wrappers() {
			endpoint = wrapper(endpoint)
		}
		err := endpoint(context.Background(), req, resp)
		if resp.headers["Cache-Control"] != "no-store" {
			t.Fatal("AI management response can be cached")
		}
		if token == "" || resp.status == 401 {
			if err != nil || resp.status != 401 {
				t.Fatalf("authentication failure escaped the response boundary: %d %v", resp.status, err)
			}
			var body map[string]any
			if err := json.Unmarshal(resp.body.Bytes(), &body); err != nil || body["error"] == nil {
				t.Fatalf("authentication failure has no JSON body: %q %v", resp.body.String(), err)
			}
		}
		var handlerErr *server.HandlerError
		if errors.As(err, &handlerErr) {
			return handlerErr.Code
		}
		if err != nil {
			t.Fatal(err)
		}
		if resp.status == 0 {
			return 200
		}
		return resp.status
	}
	routes := h.aiHandlers()
	if len(routes) != 20 {
		t.Fatalf("control plane registration count = %d", len(routes))
	}
	for _, route := range routes {
		if got := invoke(route, ""); got != 401 {
			t.Fatalf("unauthenticated %s status = %d", route.Name(), got)
		}
	}
	hookRoutes := h.agentHookHandlers()
	if len(hookRoutes) != 4 {
		t.Fatalf("Hook control plane registration count = %d", len(hookRoutes))
	}
	for _, route := range hookRoutes {
		if got := invoke(route, ""); got != 401 {
			t.Fatalf("unauthenticated %s status = %d", route.Name(), got)
		}
	}
	hookList := findDashboardHandler(t, hookRoutes, "dashboard-agent-hooks-list")
	if got := invoke(hookList, loginToken); got != 200 || hookPort.calls != 1 {
		t.Fatalf("administrator cannot reach original Hook owner: %d", got)
	}
	federationRoutes := h.federationHandlers()
	if len(federationRoutes) != 6 {
		t.Fatalf("Federation control plane registration count = %d", len(federationRoutes))
	}
	for _, route := range federationRoutes {
		if got := invoke(route, ""); got != 401 {
			t.Fatalf("unauthenticated %s status = %d", route.Name(), got)
		}
	}
	federationList := findDashboardHandler(t, federationRoutes, "dashboard-federation-list")
	if got := invoke(federationList, loginToken); got != 200 || federationPort.calls != 1 {
		t.Fatalf("administrator cannot consume Federation management port: %d", got)
	}
	list := findDashboardHandler(t, routes, "dashboard-ai-provider-list")
	if got := invoke(list, loginToken); got != 200 || port.calls != 1 ||
		port.owner != agentservice.StationProviderOwner() {
		t.Fatalf("administrator did not delegate Station ownership: %d %+v", got, port.owner)
	}
	consumerProvider := coreauth.NewJWTProvider(secret, time.Hour)
	_, actorToken, err := consumerProvider.Authenticate(context.Background(), coreauth.Credentials{
		SubjectID: "ptid:person:consumer", SessionID: "actor-session",
		Attributes: map[string]string{"role": "super"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := invoke(list, actorToken.Value); got != 403 || port.calls != 1 {
		t.Fatalf("non-owner actor gained management authority: %d", got)
	}
	if got := invoke(hookList, actorToken.Value); got != 403 || hookPort.calls != 1 {
		t.Fatalf("non-owner actor gained Station Hook authority: %d", got)
	}
	if got := invoke(federationList, actorToken.Value); got != 403 || federationPort.calls != 1 {
		t.Fatalf("non-owner actor gained Federation governance authority: %d", got)
	}
	other := coreauth.NewJWTProvider("different-jwt-test-secret", time.Hour)
	_, forged, err := other.Authenticate(context.Background(), coreauth.Credentials{
		SubjectID: ownerPTID, SessionID: "owner-session",
		Attributes: map[string]string{"role": "super"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := invoke(list, forged.Value); got != 401 {
		t.Fatalf("forged JWT gained management authority: %d", got)
	}
	if got := invoke(hookList, forged.Value); got != 401 {
		t.Fatalf("forged JWT gained Station Hook authority: %d", got)
	}
	// Removing the PTID from the authoritative owner roster takes effect on the
	// next request (no cached elevated role).
	checker := h.sub.ownerChecker.(fakeOwnerChecker)
	delete(checker.owners, ownerPTID)
	h.sub.ownerChecker = checker
	if got := invoke(list, loginToken); got != 403 || port.calls != 1 {
		t.Fatalf("removed owner retained management authority: %d", got)
	}
	if got := invoke(hookList, loginToken); got != 403 || hookPort.calls != 1 {
		t.Fatalf("removed owner retained Station Hook authority: %d", got)
	}
	if got := invoke(federationList, loginToken); got != 403 {
		t.Fatalf("removed owner retained Federation governance authority: %d", got)
	}
}
