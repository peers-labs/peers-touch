package dashboard

import (
	"errors"
	"net/http"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	agentservice "github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

func handlerErrorCode(t *testing.T, err error) *server.HandlerError {
	t.Helper()
	var handlerErr *server.HandlerError
	if !errors.As(err, &handlerErr) {
		t.Fatalf("expected *server.HandlerError, got %T: %v", err, err)
	}
	return handlerErr
}

func TestDashboardAIErrorCredentialExpired(t *testing.T) {
	err := dashboardAIError(errors.Join(
		errors.New("wrapped: "),
		agentservice.ErrProviderCredentialExpired,
	))
	handlerErr := handlerErrorCode(t, err)
	if handlerErr.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", handlerErr.Code)
	}
	if handlerErr.Message != "error.providerCredentialExpired" {
		t.Fatalf("message = %q, want locale key", handlerErr.Message)
	}
}

func TestDashboardAIErrorProviderHTTPKinds(t *testing.T) {
	cases := []struct {
		name       string
		provider   string
		status     int
		body       string
		wantStatus int
		wantKey    string
	}{
		{"plugin unauthorized", "plugin", http.StatusUnauthorized, "unauthorized", http.StatusUnauthorized, "error.providerCredentialRejected"},
		{"plugin rate limit", "plugin", http.StatusTooManyRequests, "rate_limit", http.StatusTooManyRequests, "error.providerRateLimited"},
		{"plugin unavailable", "plugin", http.StatusServiceUnavailable, "unavailable", http.StatusServiceUnavailable, "error.providerUnavailable"},
		{"plugin invalid request", "plugin", http.StatusBadRequest, "invalid_request", http.StatusBadRequest, "error.providerInvalidRequest"},
		{"builtin vendor body must not leak", "openai", http.StatusUnauthorized, `{"error":{"message":"vendor secret detail"}}`, http.StatusUnauthorized, "error.providerCredentialRejected"},
		{"builtin server error", "anthropic", http.StatusInternalServerError, "<html>vendor</html>", http.StatusInternalServerError, "error.providerUnavailable"},
		{"invalid status normalized", "ollama", 999, "raw", http.StatusBadGateway, "error.providerUnavailable"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := dashboardAIError(&agentservice.ProviderHTTPError{
				Provider:   tc.provider,
				StatusCode: tc.status,
				Body:       tc.body,
			})
			handlerErr := handlerErrorCode(t, err)
			if handlerErr.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d", handlerErr.Code, tc.wantStatus)
			}
			if handlerErr.Message != tc.wantKey {
				t.Fatalf("message = %q, want %q", handlerErr.Message, tc.wantKey)
			}
			if handlerErr.Message == tc.body {
				t.Fatalf("vendor body leaked into client message: %q", handlerErr.Message)
			}
		})
	}
}

func TestDashboardAIErrorBizErrorPassthrough(t *testing.T) {
	biz := &errcode.BizError{HTTPStatus: http.StatusConflict, Message: "agent.errors.nameConflict"}
	handlerErr := handlerErrorCode(t, dashboardAIError(biz))
	if handlerErr.Code != http.StatusConflict || handlerErr.Message != "agent.errors.nameConflict" {
		t.Fatalf("biz error not preserved: %+v", handlerErr)
	}
}

func TestDashboardAIErrorUnknownRemainsInternal(t *testing.T) {
	handlerErr := handlerErrorCode(t, dashboardAIError(errors.New("unexpected")))
	if handlerErr.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", handlerErr.Code)
	}
	if handlerErr.Message != "Agent control plane request failed" {
		t.Fatalf("message = %q", handlerErr.Message)
	}
}
