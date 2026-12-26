package dashboard

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

type fakeOwnerChecker struct {
	owners map[string]bool
}

func (f fakeOwnerChecker) IsOwner(_ context.Context, ptid string) bool {
	return f.owners[ptid]
}

func TestValidatePlatformActorAllowsOwnerAndRejectsOthers(t *testing.T) {
	secret := "platform-auth-test-secret"
	t.Setenv("PEERS_AUTH_SECRET", secret)
	coreauth.Init(coreauth.Config{Secret: secret, AccessTTL: time.Hour})
	provider := coreauth.NewJWTProvider(secret, time.Hour)

	_, ownerToken, err := provider.Authenticate(context.Background(), coreauth.Credentials{
		SubjectID: "ptid:v1:actor:peers:p:owner", SessionID: "sess-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	_, consumerToken, err := provider.Authenticate(context.Background(), coreauth.Credentials{
		SubjectID: "ptid:person:consumer", SessionID: "sess-2",
	})
	if err != nil {
		t.Fatal(err)
	}
	checker := fakeOwnerChecker{owners: map[string]bool{"ptid:v1:actor:peers:p:owner": true}}

	claims, err := validatePlatformActor(context.Background(), ownerToken.Value, checker)
	if err != nil || claims == nil || claims.Username != "ptid:v1:actor:peers:p:owner" || claims.Role != "super" {
		t.Fatalf("owner claims wrong: %+v err=%v", claims, err)
	}
	if _, err := validatePlatformActor(context.Background(), consumerToken.Value, checker); !errors.Is(err, errPlatformActorForbidden) {
		t.Fatalf("non-owner must be forbidden, got %v", err)
	}
	if _, err := validatePlatformActor(context.Background(), "not-a-jwt", checker); !errors.Is(err, errInvalidPlatformToken) {
		t.Fatalf("malformed token must be invalid, got %v", err)
	}

	other := coreauth.NewJWTProvider("a-different-secret", time.Hour)
	_, forged, err := other.Authenticate(context.Background(), coreauth.Credentials{SubjectID: "ptid:v1:actor:peers:p:owner"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := validatePlatformActor(context.Background(), forged.Value, checker); !errors.Is(err, errInvalidPlatformToken) {
		t.Fatalf("forged signature must be invalid, got %v", err)
	}
}

func TestAuthWrapperWritesCorrectStatusInsteadOfReturningError(t *testing.T) {
	secret := "platform-wrapper-test-secret"
	ownerPTID := "ptid:v1:actor:peers:p:wrapper-owner"
	t.Setenv("PEERS_AUTH_SECRET", secret)
	coreauth.Init(coreauth.Config{Secret: secret, AccessTTL: time.Hour})
	provider := coreauth.NewJWTProvider(secret, time.Hour)
	_, consumer, err := provider.Authenticate(context.Background(), coreauth.Credentials{SubjectID: "ptid:person:nobody"})
	if err != nil {
		t.Fatal(err)
	}

	h := &dashboardHandler{sub: &subServer{
		ownerChecker: fakeOwnerChecker{owners: map[string]bool{ownerPTID: true}},
	}}
	var nextCalled bool
	next := func(context.Context, server.Request, server.Response) error {
		nextCalled = true
		return nil
	}
	endpoint := h.authWrapper()(next)

	cases := []struct {
		name       string
		authHeader string
		wantStatus int
	}{
		{"missing", "", 401},
		{"malformed", "Bearer garbage", 401},
		{"non-owner", "Bearer " + consumer.Value, 403},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			nextCalled = false
			headers := map[string]string{}
			if tc.authHeader != "" {
				headers["Authorization"] = tc.authHeader
			}
			req := &connectionMaterialRequest{path: "/dashboard/api/x", headers: headers, body: []byte("{}")}
			resp := &connectionMaterialResponse{headers: map[string]string{}}
			if err := endpoint(context.Background(), req, resp); err != nil {
				t.Fatalf("wrapper must absorb the auth failure and write the response, got %v", err)
			}
			if nextCalled {
				t.Fatal("next handler must not run after auth failure")
			}
			if resp.status != tc.wantStatus {
				t.Fatalf("status = %d, want %d", resp.status, tc.wantStatus)
			}
			var body map[string]any
			if err := json.Unmarshal(resp.body.Bytes(), &body); err != nil || body["error"] == nil {
				t.Fatalf("expected JSON error body, got %q err=%v", resp.body.String(), err)
			}
		})
	}
}

func TestLiveFileOwnerCatalogSeesBootstrapWithoutRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "gateway-catalog.json")

	// The gateway owns the durable roster and performs first-owner bootstrap
	// through its own FileCatalog instance.
	gwCatalog, err := gateway.NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	const firstOwner = "ptid:v1:actor:peers:p:first"
	claimed, err := gwCatalog.BootstrapFirstOwner(firstOwner)
	if err != nil || !claimed {
		t.Fatalf("first bootstrap claimed=%v err=%v", claimed, err)
	}

	// The dashboard builds a separate instance from the same file.
	watch := newLiveFileOwnerCatalog(path)
	if !watch.IsOwner(firstOwner) {
		t.Fatal("dashboard must recognise the bootstrapped first owner immediately")
	}
	if watch.IsOwner("ptid:v1:actor:peers:p:later") {
		t.Fatal("non-owner must be rejected")
	}

	// A later owner add persisted by another gateway instance must become
	// visible to the dashboard watcher on the next query (mtime/size change).
	other, err := gateway.NewFileCatalog(path)
	if err != nil {
		t.Fatal(err)
	}
	const laterOwner = "ptid:v1:actor:peers:p:later"
	if err := other.AddOwner(laterOwner); err != nil {
		t.Fatal(err)
	}
	if !watch.IsOwner(laterOwner) {
		t.Fatal("dashboard must hot-reload newly persisted owners without restart")
	}
	if !watch.IsOwner(firstOwner) {
		t.Fatal("previously known owner must remain authorised after reload")
	}
}

func TestLiveFileOwnerCatalogToleratesMissingAndCorruptFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing.json")
	watch := newLiveFileOwnerCatalog(path)
	if watch.IsOwner("ptid:owner") {
		t.Fatal("missing catalog must authorise nobody")
	}

	if err := os.WriteFile(path, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	// Corrupt snapshot must not panic; it simply authorizes nobody until a
	// readable snapshot replaces it.
	watch = newLiveFileOwnerCatalog(path)
	if watch.IsOwner("ptid:owner") {
		t.Fatal("corrupt catalog must authorise nobody")
	}
}
