package handler

import (
	"context"
	"errors"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	serverwrapper "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/server/wrapper"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type grantTestRequest struct {
	headers map[string]string
}

func (r grantTestRequest) Context() context.Context  { return context.Background() }
func (r grantTestRequest) Header() map[string]string { return r.headers }
func (r grantTestRequest) Method() server.Method     { return server.POST }
func (r grantTestRequest) Path() string              { return "/agent/tool/grant/list" }
func (r grantTestRequest) Body() []byte              { return nil }

func newGrantHandlerFixture(t *testing.T) (*ToolGrantHandlers, *gorm.DB) {
	t.Helper()
	dsn := "file:tool-grant-handler-" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&persistence.AgentToolGrant{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return NewToolGrantHandlers(service.NewToolGrantService(db)), db
}

func grantSubject(actorID string) context.Context {
	return coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: actorID})
}

// invokeListThroughDeviceWrapper exercises the same wrapper composition used
// in agent.go so the X-Device-ID -> context propagation is covered.
func invokeListThroughDeviceWrapper(
	t *testing.T,
	h *ToolGrantHandlers,
	ctx context.Context,
	headers map[string]string,
	request *model.ListToolGrantsRequest,
) (*model.ListToolGrantsResponse, error) {
	t.Helper()
	var response *model.ListToolGrantsResponse
	endpoint := serverwrapper.DeviceID()(func(ctx context.Context, _ server.Request, _ server.Response) error {
		var err error
		response, err = h.HandleListToolGrants(ctx, request)
		return err
	})
	err := endpoint(ctx, grantTestRequest{headers: headers}, nil)
	return response, err
}

func TestToolGrantHandlerListUsesSubjectAndDeviceHeader(t *testing.T) {
	h, db := newGrantHandlerFixture(t)
	grant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file",
		Capability: "filesystem.write", ResourceRef: "handler-ref-0001", DeviceID: "device-1",
	}
	if _, err := persistence.NewToolGrantStore(db).Put(
		"actor-1", "device-1", "decision-1", "batch", "", "", grant, nil,
	); err != nil {
		t.Fatal(err)
	}

	resp, err := invokeListThroughDeviceWrapper(
		t, h, grantSubject("actor-1"),
		map[string]string{"X-Device-ID": "device-1"},
		&model.ListToolGrantsRequest{ActiveOnly: true},
	)
	if err != nil {
		t.Fatalf("list through wrapper: %v", err)
	}
	if len(resp.GetGrants()) != 1 {
		t.Fatalf("expected one grant, got %d", len(resp.GetGrants()))
	}

	// Actor is taken from the subject, never from a request field: even a
	// body device_id that names another device must not widen access.
	_, err = invokeListThroughDeviceWrapper(
		t, h, grantSubject("actor-1"),
		map[string]string{"X-Device-ID": "device-2"},
		&model.ListToolGrantsRequest{DeviceId: "device-1", ActiveOnly: true},
	)
	var handlerErr *server.HandlerError
	if !errors.As(err, &handlerErr) || handlerErr.Code != 400 {
		t.Fatalf("device mismatch must be 400, got %v", err)
	}

	// Without subject, unauthenticated.
	_, err = invokeListThroughDeviceWrapper(
		t, h, context.Background(),
		map[string]string{"X-Device-ID": "device-1"},
		&model.ListToolGrantsRequest{},
	)
	if !errors.As(err, &handlerErr) || handlerErr.Code != 401 {
		t.Fatalf("missing subject must be 401, got %v", err)
	}

	// Without any device identity: 400.
	_, err = invokeListThroughDeviceWrapper(
		t, h, grantSubject("actor-1"),
		map[string]string{},
		&model.ListToolGrantsRequest{},
	)
	if !errors.As(err, &handlerErr) || handlerErr.Code != 400 {
		t.Fatalf("missing device must be 400, got %v", err)
	}
}

func TestToolGrantHandlerRevokeActorScoped(t *testing.T) {
	h, db := newGrantHandlerFixture(t)
	grant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file",
		Capability: "filesystem.write", ResourceRef: "handler-ref-0002", DeviceID: "device-1",
	}
	row, err := persistence.NewToolGrantStore(db).Put(
		"actor-1", "device-1", "decision-2", "batch", "", "", grant, nil,
	)
	if err != nil {
		t.Fatal(err)
	}

	resp, err := h.HandleRevokeToolGrant(
		grantSubject("actor-1"), &model.RevokeToolGrantRequest{GrantId: row.ID},
	)
	if err != nil || !resp.GetRevoked() {
		t.Fatalf("revoke: resp=%+v err=%v", resp, err)
	}

	// Cross-actor revoke surfaces as 404 through the error mapper.
	_, err = h.HandleRevokeToolGrant(
		grantSubject("actor-2"), &model.RevokeToolGrantRequest{GrantId: row.ID},
	)
	var handlerErr *server.HandlerError
	if !errors.As(err, &handlerErr) || handlerErr.Code != 404 {
		t.Fatalf("cross-actor revoke must be 404, got %v", err)
	}

	// Missing subject: 401.
	_, err = h.HandleRevokeToolGrant(
		context.Background(), &model.RevokeToolGrantRequest{GrantId: row.ID},
	)
	if !errors.As(err, &handlerErr) || handlerErr.Code != 401 {
		t.Fatalf("missing subject must be 401, got %v", err)
	}
}
