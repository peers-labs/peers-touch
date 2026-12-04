package oauth

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/frame/touch/accessgate"
	accessgatepb "github.com/peers-labs/peers-touch/station/frame/touch/model/accessgate"
)

func TestLoginGateAcceptsConfiguredBrokerWithoutDirectCredentials(t *testing.T) {
	previous := oauthOptions
	t.Cleanup(func() { oauthOptions = previous })
	for _, provider := range []string{"GITHUB", "GOOGLE", "LARK"} {
		t.Setenv("PEERS_OAUTH_"+provider+"_CLIENT_ID", "")
		t.Setenv("PEERS_OAUTH_"+provider+"_CLIENT_SECRET", "")
	}

	for _, test := range []struct {
		name           string
		serviceEnabled bool
		provider       providerConfig
		bridgeSecret   string
		direct         bool
		wantOAuth      bool
	}{
		{"github broker", true, providerConfig{ID: "github", Enabled: true, Status: "active"}, "broker-test-secret", false, true},
		{"google broker", true, providerConfig{ID: "google", Enabled: true, Status: "active"}, "broker-test-secret", false, true},
		{"missing credentials", true, providerConfig{ID: "github", Enabled: true, Status: "active"}, "", false, false},
		{"blank verifier", true, providerConfig{ID: "google", Enabled: true, Status: "active"}, "  ", false, false},
		{"disabled service", false, providerConfig{ID: "github", Enabled: true, Status: "active"}, "broker-test-secret", false, false},
		{"disabled provider", true, providerConfig{ID: "google", Status: "active"}, "broker-test-secret", false, false},
		{"inactive provider", true, providerConfig{ID: "github", Enabled: true, Status: "coming_soon"}, "broker-test-secret", false, false},
		{"unsupported broker provider", true, providerConfig{ID: "lark", Enabled: true, Status: "active"}, "broker-test-secret", false, false},
		{"direct credentials", true, providerConfig{ID: "github", Enabled: true, Status: "active"}, "", true, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			config := &oauthOptions.Peers.Node.Server.Subserver.OAuth
			config.Enabled = test.serviceEnabled
			config.Providers = []providerConfig{test.provider}
			t.Setenv("PEERS_OAUTH_BRIDGE_SECRET", test.bridgeSecret)
			if test.direct {
				t.Setenv("PEERS_OAUTH_GITHUB_CLIENT_ID", "direct-test-client")
				t.Setenv("PEERS_OAUTH_GITHUB_CLIENT_SECRET", "direct-test-secret")
			}
			decision := accessgate.DecisionForAttempt(context.Background(), &accessgate.Attempt{})
			advertised := false
			for _, gate := range decision.GetGates() {
				for _, action := range gate.GetAlternativeActions() {
					if action.GetActionId() == "auth.oauth" &&
						action.GetType() == accessgatepb.AccessGateType_ACCESS_GATE_TYPE_AUTH_OAUTH &&
						action.GetSubmitAction() == "start_oauth" {
						advertised = true
					}
				}
			}
			if advertised != test.wantOAuth {
				t.Fatalf("login gate OAuth advertised = %v, want %v", advertised, test.wantOAuth)
			}
		})
	}
}
