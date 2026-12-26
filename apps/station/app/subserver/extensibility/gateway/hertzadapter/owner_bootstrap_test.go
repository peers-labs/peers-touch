package hertzadapter

import (
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"
)

func TestOwnerBootstrapFirstCallClaims(t *testing.T) {
	_, engine, _ := setupAdmin(t)

	first := ut.PerformRequest(engine.Engine, "POST", PathOwnerBootstrap, nil,
		ut.Header{Key: "X-Test-Subject", Value: "ptid:installer"},
	)
	if first.Result().StatusCode() != http.StatusOK {
		t.Fatalf("first bootstrap status=%d body=%s", first.Result().StatusCode(), first.Result().Body())
	}
	if body := string(first.Result().Body()); !strings.Contains(body, `"claimed":true`) {
		t.Fatalf("expected claimed:true, got %s", body)
	}

	second := ut.PerformRequest(engine.Engine, "POST", PathOwnerBootstrap, nil,
		ut.Header{Key: "X-Test-Subject", Value: "ptid:intruder"},
	)
	if second.Result().StatusCode() != http.StatusOK {
		t.Fatalf("second bootstrap status=%d body=%s", second.Result().StatusCode(), second.Result().Body())
	}
	if body := string(second.Result().Body()); !strings.Contains(body, `"claimed":false`) {
		t.Fatalf("expected claimed:false, got %s", body)
	}
}

func TestOwnerBootstrapRequiresSubject(t *testing.T) {
	_, engine, _ := setupAdmin(t)
	w := ut.PerformRequest(engine.Engine, "POST", PathOwnerBootstrap, nil)
	if w.Result().StatusCode() != http.StatusUnauthorized {
		t.Fatalf("expected 401 without subject, got %d", w.Result().StatusCode())
	}
}
