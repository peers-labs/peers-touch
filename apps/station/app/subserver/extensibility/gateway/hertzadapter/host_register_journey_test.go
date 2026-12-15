package hertzadapter

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"
)

// TestHostRegisterBootstrapsFreshPolicyAndUnlocksDelegatedMint proves the
// owner session-JWT control route creates the first catalog policy without a
// pre-existing delegated token, after which the normal D15 mint→admin chain
// works. This is the bootstrap that a clean Station otherwise cannot enter.
func TestHostRegisterBootstrapsFreshPolicyAndUnlocksDelegatedMint(t *testing.T) {
	h, engine, _ := setupAdmin(t)

	registerBody := `{
		"pluginId":"peers.hostboot","pluginVersion":"0.3.0","installationId":"peers.hostboot@rev-7",
		"trust":0,
		"capabilities":{"admin.overview.read":true},
		"capabilityRoles":{"admin.overview.read":"admin"},
		"install":{"exists":true,"enabled":true,"consent":true,"installationId":"peers.hostboot@rev-7"}
	}`

	// No verified subject -> 401.
	w := ut.PerformRequest(engine.Engine, "POST", PathHostRegister,
		&ut.Body{Body: strings.NewReader(registerBody), Len: len(registerBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
	)
	if w.Result().StatusCode() != http.StatusUnauthorized {
		t.Fatalf("anonymous host register must be 401, got %d", w.Result().StatusCode())
	}

	// Member session role -> 403 even with a subject.
	w = ut.PerformRequest(engine.Engine, "POST", PathHostRegister,
		&ut.Body{Body: strings.NewReader(registerBody), Len: len(registerBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-member"},
		ut.Header{Key: "X-Test-Role", Value: "member"},
	)
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("member host register must be 403, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var denied map[string]any
	_ = json.Unmarshal(w.Result().Body(), &denied)
	if denied["code"] != "role_forbidden" {
		t.Fatalf("expected role_forbidden, got %v", denied["code"])
	}

	// Owner session -> 200 and the policy is durably in the catalog.
	w = ut.PerformRequest(engine.Engine, "POST", PathHostRegister,
		&ut.Body{Body: strings.NewReader(registerBody), Len: len(registerBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-owner"},
		ut.Header{Key: "X-Test-Role", Value: "owner"},
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("owner host register must be 200, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if _, _, ok := h.Service.Catalog.PolicyFor("peers.hostboot", "0.3.0", "peers.hostboot@rev-7"); !ok {
		t.Fatal("host-registered policy must be present in catalog")
	}

	// The fresh policy now permits minting a delegated token (the circularity
	// is broken): owner requests admin.overview.read.
	issueBody := `{"pluginId":"peers.hostboot","pluginVersion":"0.3.0","installationId":"peers.hostboot@rev-7","scopes":["admin.overview.read"],"ttlSeconds":300}`
	iw := ut.PerformRequest(engine.Engine, "POST", PathIssue,
		&ut.Body{Body: strings.NewReader(issueBody), Len: len(issueBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-owner"},
		ut.Header{Key: "X-Test-Role", Value: "owner"},
	)
	if iw.Result().StatusCode() != http.StatusOK {
		t.Fatalf("issue after host register must be 200, got %d body=%s", iw.Result().StatusCode(), iw.Result().Body())
	}
	var issued struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(iw.Result().Body(), &issued); err != nil || issued.Token == "" {
		t.Fatalf("issue response invalid: %s %v", iw.Result().Body(), err)
	}

	// The delegated token authorizes the overview admin read.
	ow := ut.PerformRequest(engine.Engine, "GET", PathOverview, nil,
		ut.Header{Key: "Authorization", Value: "Bearer " + issued.Token},
	)
	if ow.Result().StatusCode() != http.StatusOK {
		t.Fatalf("overview with bootstrapped delegated token must be 200, got %d body=%s",
			ow.Result().StatusCode(), ow.Result().Body())
	}
}

// TestHostRegisterRejectsInvalidPolicy ensures validation is shared with the
// delegated install path (bad trust / missing identity).
func TestHostRegisterRejectsInvalidPolicy(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	body := `{"pluginId":"","pluginVersion":"1","installationId":"i"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathHostRegister,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		ut.Header{Key: "X-Test-Subject", Value: "ptid-owner"},
		ut.Header{Key: "X-Test-Role", Value: "owner"},
	)
	if w.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("invalid host policy must be 400, got %d", w.Result().StatusCode())
	}
}
