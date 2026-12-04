package provisioning

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConsoleAccountRetainsActualAvatar(t *testing.T) {
	account, err := parseConsoleAccount(`<script>window.user = {"id":"dev","displayName":"Developer","tenantId":"enterprise","tenantName":"Enterprise","avatar":"https://cdn.example/avatar.png","email":"private@example.com"};</script>`)
	if err != nil || account == nil || account.AvatarURL != "https://cdn.example/avatar.png" {
		t.Fatalf("account avatar was lost: %+v %v", account, err)
	}
	account, err = parseConsoleAccount(`<script>window.user = {"id":"dev","name":"Developer","tenantId":"enterprise","tenantName":"Enterprise"};</script>`)
	if err != nil || account.AvatarURL != "" {
		t.Fatalf("missing avatar prevented account login: %+v %v", account, err)
	}
}

func TestAccountSnapshotUsesRedirectedConsoleOriginAndCookie(t *testing.T) {
	fake := &fakeFeishu{}
	console := httptest.NewServer(fake.handler())
	defer console.Close()
	// Cookies are host scoped, not port scoped. Use another hostname so a
	// request to the original origin cannot accidentally carry this cookie.
	consoleBase := strings.Replace(console.URL, "127.0.0.1", "localhost", 1)
	wrongOriginPosts := 0
	entry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app" {
			http.Redirect(w, r, consoleBase+csrfPagePath, http.StatusFound)
			return
		}
		wrongOriginPosts++
		http.Error(w, "request used the pre-redirect origin", http.StatusBadRequest)
	}))
	defer entry.Close()
	dev := newDeveloperClient(entry.URL, newHTTPClient())
	account, err := dev.accountSnapshot(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if dev.openBase != consoleBase || account.Account == nil || len(account.Applications) != 1 {
		t.Fatalf("redirected account snapshot: base=%s account=%+v", dev.openBase, account)
	}
	if wrongOriginPosts != 0 || !fake.has("/developers/v1/tenant_app/auth_info/get") || !fake.has("/developers/v1/app/list") {
		t.Fatal("account reads did not use the cookie's actual console origin")
	}
}

func TestFetchCSRFMissingServerCookieDoesNotInventOne(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `<script>window.csrfToken="header-only";</script>`)
	}))
	defer server.Close()
	dev := newDeveloperClient(server.URL, newHTTPClient())
	if err := dev.fetchCSRF(context.Background()); err == nil || !strings.Contains(err.Error(), "CSRF cookie") {
		t.Fatalf("missing server-issued cookie was accepted: %v", err)
	}
	if dev.csrf != "" {
		t.Fatal("incomplete bootstrap retained a usable header token")
	}
}
