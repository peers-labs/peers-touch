package hertzadapter

import (
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"
)

func ownerJSONRequest(engine *server.Hertz, method, path, token, body string) (int, string) {
	headers := []ut.Header{
		{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	}
	req := &ut.Body{Body: strings.NewReader(body), Len: len(body)}
	w := ut.PerformRequest(engine.Engine, method, path, req, headers...)
	return w.Result().StatusCode(), string(w.Result().Body())
}

func ownerGet(engine *server.Hertz, path, token string) (int, string) {
	w := ut.PerformRequest(engine.Engine, "GET", path, nil, relayAuthHeader(token))
	return w.Result().StatusCode(), string(w.Result().Body())
}

func TestDashboardOwnersLifecycleAndLastOwnerGuard(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	manage := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.security.manage"]`)
	read := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	status, body := ownerGet(engine, PathDashboardOwners, read)
	if status != http.StatusOK || !strings.Contains(body, `"items":[]`) {
		t.Fatalf("empty owners: status=%d body=%s", status, body)
	}

	if status, _ := ownerJSONRequest(engine, "POST", PathDashboardOwnerAdd, read, `{"ptid":"ptid:a"}`); status != http.StatusForbidden {
		t.Fatalf("read token add should 403, got %d", status)
	}

	for _, ptid := range []string{"ptid:a", "ptid:b"} {
		status, body := ownerJSONRequest(engine, "POST", PathDashboardOwnerAdd, manage, `{"ptid":"`+ptid+`"}`)
		if status != http.StatusOK {
			t.Fatalf("add %s: status=%d body=%s", ptid, status, body)
		}
	}
	if _, body := ownerGet(engine, PathDashboardOwners, read); !strings.Contains(body, "ptid:a") || !strings.Contains(body, "ptid:b") {
		t.Fatalf("owners list missing entries: %s", body)
	}

	if status, body := ownerJSONRequest(engine, "POST", PathDashboardOwnerRemove, manage, `{"ptid":"ptid:b"}`); status != http.StatusOK {
		t.Fatalf("remove b: %d %s", status, body)
	}

	if status, body := ownerJSONRequest(engine, "POST", PathDashboardOwnerRemove, manage, `{"ptid":"ptid:a"}`); status != http.StatusConflict || !strings.Contains(body, "last_owner_protected") {
		t.Fatalf("last owner must be protected: %d %s", status, body)
	}

	if status, _ := ownerJSONRequest(engine, "POST", PathDashboardOwnerAdd, manage, `{"ptid":"  "}`); status != http.StatusBadRequest {
		t.Fatalf("empty ptid should 400, got %d", status)
	}
}
