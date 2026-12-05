package provisioning

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"
)

func TestSavedAccountSurvivesManagerRestartWithoutQR(t *testing.T) {
	fake := &fakeFeishu{}
	manager, server := newTestManager(t, fake)
	var saved []byte
	start, err := manager.Start(context.Background(), "", "", "", StartOptions{
		OnAccount: func(raw []byte, region string) error { saved = raw; return nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	waitForAccount(t, manager, start.SessionID)
	manager.Cancel(start.SessionID)
	if len(saved) == 0 {
		t.Fatal("login was not handed to the durable credential owner")
	}
	restarted := NewManager(Config{WWWBase: server.URL, OpenBase: server.URL})
	resumed, err := restarted.Start(context.Background(), "", "", "", StartOptions{LoginSession: saved})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { restarted.Cancel(resumed.SessionID) })
	if resumed.QRPayload != "" {
		t.Fatal("a valid saved account required another QR login")
	}
	account := waitForAccount(t, restarted, resumed.SessionID)
	if account.Account.UserID != "dev-1" || len(account.Applications) != 1 {
		t.Fatalf("saved account did not revalidate: %+v", account)
	}
	if fake.has("/developers/v1/app/create") {
		t.Fatal("restoring an account created an application")
	}
}

func TestSavedCookiesPreserveExpiryAndRejectRevokedRemoteLogin(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "login expired", http.StatusUnauthorized)
	}))
	defer server.Close()
	origin, _ := url.Parse(server.URL)
	jar := newSessionJar()
	jar.SetCookies(origin, []*http.Cookie{
		{Name: "session", Value: "expired", Path: "/", Expires: time.Now().Add(-time.Minute)},
		{Name: "other", Value: "retained", Path: "/", Expires: time.Now().Add(time.Hour)},
	})
	raw, err := jar.snapshot(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	client, _, err := restoreLoginSession(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, cookie := range client.Jar.Cookies(origin) {
		if cookie.Name == "session" {
			t.Fatal("an expired cookie was revived")
		}
	}
	manager := NewManager(Config{WWWBase: server.URL, OpenBase: server.URL})
	start, err := manager.Start(context.Background(), "", "", "", StartOptions{LoginSession: raw})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		result := manager.Poll(context.Background(), start.SessionID)
		if result.Status == StatusError {
			return
		}
		if result.Status == StatusAccountReady {
			t.Fatal("revoked login was reported authenticated")
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("remote login was not revalidated")
}

func TestSavedLoginMaximumLifetime(t *testing.T) {
	raw, _ := json.Marshal(loginSession{
		Console: "https://open.feishu.cn", SavedAt: time.Now().Add(-31 * 24 * time.Hour),
		Cookies: []savedCookie{{Origin: "https://open.feishu.cn", Cookie: http.Cookie{Name: "session", Value: "old"}}},
	})
	if _, _, err := restoreLoginSession(raw); err == nil {
		t.Fatal("a login older than the retention limit was accepted")
	}
}
