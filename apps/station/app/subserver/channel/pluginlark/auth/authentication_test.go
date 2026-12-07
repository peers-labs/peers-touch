package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
)

func TestOfficialDomainsUseAccountsAudienceForAssertion(t *testing.T) {
	for _, platform := range []struct {
		domain, audience string
	}{
		{"https://open.feishu.cn", "accounts.feishu.cn"},
		{"https://open.larksuite.com", "accounts.larksuite.com"},
	} {
		t.Run(platform.audience, func(t *testing.T) {
			mux := http.NewServeMux()
			server := httptest.NewServer(mux)
			defer server.Close()
			mux.HandleFunc("/tsp/oauth/v3/token", func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get(larkcore.HeaderXTargetService) != platform.audience {
					t.Error("OAuth proxy received the API audience")
				}
				fmt.Fprint(w, `{"code":0,"access_token":"accounts-token","expires_in":3600}`)
			})
			mux.HandleFunc("/bot", func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer accounts-token" {
					t.Error("API request did not use the exchanged token")
				}
				fmt.Fprint(w, `{"code":0}`)
			})
			credential := Credential{
				AppID: "cli_" + platform.audience, Mode: Assertion,
				Provider: TokenProviderFunc(func(_ context.Context, audience string) (*larkcore.Token, error) {
					if audience != platform.audience {
						t.Errorf("assertion audience = %q, want %q", audience, platform.audience)
					}
					return &larkcore.Token{
						Value:      "short-lived",
						TargetInfo: &larkcore.TargetInfo{TargetService: server.URL, TargetPrefix: "/tsp"},
					}, nil
				}),
			}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			_, err := credential.Client(platform.domain).Do(ctx, &larkcore.ApiReq{
				HttpMethod: http.MethodGet, ApiPath: server.URL + "/bot",
				SupportedAccessTokenTypes: []larkcore.AccessTokenType{larkcore.AccessTokenTypeTenant},
			})
			if err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestAssertionUsesOfficialAPIAndWebSocketProxyWithoutSecret(t *testing.T) {
	mux := http.NewServeMux()
	server := httptest.NewServer(mux)
	defer server.Close()
	var mu sync.Mutex
	requests := map[string]int{}
	check := func(r *http.Request, bodyKey string) {
		t.Helper()
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if body[bodyKey] != "short-lived" {
			t.Errorf("missing assertion in %s: %v", r.URL.Path, body)
		}
		if value, ok := body["app_secret"]; ok && value != "" {
			t.Error("Secret sent in Assertion mode")
		}
		if value, ok := body["AppSecret"]; ok && value != "" {
			t.Error("Secret sent in WS Assertion mode")
		}
		if r.Header.Get(larkcore.HeaderXTargetService) != strings.TrimPrefix(server.URL, "http://") {
			t.Error("official regional proxy target header was lost")
		}
		mu.Lock()
		requests[r.URL.Path]++
		mu.Unlock()
	}
	mux.HandleFunc("/tsp/oauth/v3/token", func(w http.ResponseWriter, r *http.Request) {
		check(r, "client_assertion")
		fmt.Fprint(w, `{"code":0,"access_token":"api-token","expires_in":1,"token_type":"Bearer"}`)
	})
	mux.HandleFunc("/open-apis/bot/v3/info", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer api-token" {
			t.Error("API did not use assertion-derived token")
		}
		fmt.Fprint(w, `{"code":0,"bot":{"open_id":"ou_bot"}}`)
	})
	mux.HandleFunc("/tsp/callback/ws/endpoint", func(w http.ResponseWriter, r *http.Request) {
		check(r, "ClientAssertion")
		fmt.Fprintf(w, `{"code":0,"data":{"URL":%q}}`, "ws"+strings.TrimPrefix(server.URL, "http")+"/ws?service_id=7")
	})
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		socket, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer socket.Close()
		for {
			if _, _, err := socket.ReadMessage(); err != nil {
				return
			}
		}
	})
	credential := Credential{
		AppID: "cli_assertion_proxy", Mode: Assertion,
		Provider: TokenProviderFunc(func(_ context.Context, aud string) (*larkcore.Token, error) {
			if aud != strings.TrimPrefix(server.URL, "http://") {
				t.Errorf("wrong audience: %q", aud)
			}
			return &larkcore.Token{Value: "short-lived", TargetInfo: &larkcore.TargetInfo{TargetService: server.URL, TargetPrefix: "/tsp"}}, nil
		}),
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	client := credential.Client(server.URL)
	for range 2 {
		if _, err := client.Do(ctx, &larkcore.ApiReq{
			HttpMethod: http.MethodGet, ApiPath: "/open-apis/bot/v3/info",
			SupportedAccessTokenTypes: []larkcore.AccessTokenType{larkcore.AccessTokenTypeTenant},
		}); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		cleanup, err := EstablishWS(ctx, credential, server.URL)
		if err != nil {
			t.Fatal(err)
		}
		cleanup()
	}
	mu.Lock()
	defer mu.Unlock()
	if requests["/tsp/oauth/v3/token"] != 2 || requests["/tsp/callback/ws/endpoint"] != 2 {
		t.Fatalf("API and fresh WS authentication requests: %+v", requests)
	}
}
