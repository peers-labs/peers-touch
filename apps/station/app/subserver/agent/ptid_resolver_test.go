package agent

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	httpadapter "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/http"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	serverwrapper "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/server/wrapper"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestActorPTIDResolverRejectsNonNumeric(t *testing.T) {
	resolver := actorPTIDResolverAdapter{}
	_, err := resolver.ResolvePTID(context.Background(), "not-a-number")
	if err == nil {
		t.Fatal("expected error for non-numeric actor ID")
	}
}

type browserHandoffRouteRequest struct {
	path    string
	headers map[string]string
}

func (r browserHandoffRouteRequest) Context() context.Context  { return context.Background() }
func (r browserHandoffRouteRequest) Header() map[string]string { return r.headers }
func (r browserHandoffRouteRequest) Method() server.Method     { return server.POST }
func (r browserHandoffRouteRequest) Path() string              { return r.path }
func (r browserHandoffRouteRequest) Body() []byte              { return []byte("{}") }

type browserHandoffRouteResponse struct{ *httptest.ResponseRecorder }

func (r browserHandoffRouteResponse) Header() map[string]string {
	headers := make(map[string]string)
	for name := range r.ResponseRecorder.Header() {
		headers[name] = r.ResponseRecorder.Header().Get(name)
	}
	return headers
}
func (r browserHandoffRouteResponse) SetHeader(name, value string) {
	r.ResponseRecorder.Header().Set(name, value)
}
func (r browserHandoffRouteResponse) Status() int  { return r.Code }
func (r browserHandoffRouteResponse) Flush() error { r.ResponseRecorder.Flush(); return nil }

func TestBrowserHandoffRoutesPreserveAuthenticatedDeviceContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	option.GetOptions(option.WithRootCtx(ctx), server.WithAddress(""))
	provider := coreauth.NewJWTProvider("original-browser-route-test-secret", time.Minute)
	_, token, err := provider.Authenticate(context.Background(), coreauth.Credentials{SubjectID: "ptid:original-browser-actor"})
	if err != nil {
		t.Fatal(err)
	}
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "original-browser-routes.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	connection, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	subserver := &agentSubServer{opts: &Options{}, agentDB: db, jwtWrapper: server.HTTPWrapperAdapter(httpadapter.RequireJWT(provider))}
	routes := subserver.Handlers()
	for _, path := range []string{"/agent/browser-session/request-handoff", "/agent/browser-session/confirm-handoff-control"} {
		t.Run(path, func(t *testing.T) {
			var route server.Handler
			for _, candidate := range routes {
				if candidate.Path() == path {
					route = candidate
				}
			}
			if route == nil {
				t.Fatal("original browser route was not composed")
			}
			for _, device := range []string{"original-device", ""} {
				for _, bearer := range []string{"Bearer " + token.Value, "Bearer invalid"} {
					called := false
					endpoint := server.EndpointHandler(func(ctx context.Context, _ server.Request, _ server.Response) error {
						called = true
						if subject := coreauth.GetSubject(ctx); subject == nil || subject.ID != "ptid:original-browser-actor" {
							t.Fatal("route lost the authenticated original actor")
						}
						if actual := serverwrapper.GetDeviceID(ctx); actual != device {
							t.Fatalf("route lost its device assertion: %q != %q", actual, device)
						}
						return nil
					})
					for i := len(route.Wrappers()) - 1; i >= 0; i-- {
						endpoint = route.Wrappers()[i](endpoint)
					}
					response := browserHandoffRouteResponse{httptest.NewRecorder()}
					request := browserHandoffRouteRequest{path, map[string]string{"Authorization": bearer, "x-device-id": device}}
					if err := endpoint(context.Background(), request, response); err != nil {
						t.Fatal(err)
					}
					if bearer == "Bearer invalid" {
						if called || response.Status() != http.StatusUnauthorized {
							t.Fatal("invalid JWT reached the original owner")
						}
					} else if !called {
						t.Fatal("valid JWT did not reach the original owner")
					}
				}
			}
		})
	}
}

func TestActorPTIDResolverPassesThroughPTID(t *testing.T) {
	// The caller (proof service) already skips resolution for ptid: prefix,
	// so the resolver itself should only receive numeric IDs.
	// This test documents the contract: non-numeric → error.
	resolver := actorPTIDResolverAdapter{}
	_, err := resolver.ResolvePTID(context.Background(), "ptid:v1:actor:peers:p:alice:abc")
	if err == nil {
		t.Fatal("expected error for non-numeric input (PTID should be filtered by caller)")
	}
}
