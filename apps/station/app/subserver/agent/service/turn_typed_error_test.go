package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestProviderRetryExhaustionPreservesRecoveryAndCause(t *testing.T) {
	for _, test := range []struct {
		name      string
		cause     error
		retryable bool
		calls     int
	}{
		{"disconnect", fmt.Errorf("upstream response: %w", io.EOF), true, 2},
		{"format", &ProviderHTTPError{StatusCode: http.StatusUnprocessableEntity, Body: "invalid request format"}, false, 1},
		{"rotation_exhausted", &ProviderHTTPError{StatusCode: http.StatusUnauthorized, Body: "invalid API key"}, true, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			service, config, db := setupPinnedProviderExecution(t, "retry_recovery_"+test.name)
			if err := db.AutoMigrate(&persistence.Credential{}); err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC()
			if err := db.Create(&persistence.Credential{
				ID: "credential-recovery", ActorPTID: config.ActorID, Provider: config.Provider,
				AuthType: "api_key", Source: "test", Status: string(domain.CredentialStatusActive),
				Version: 1, CreatedAt: now, UpdatedAt: now,
			}).Error; err != nil {
				t.Fatal(err)
			}
			config.MaxRetries = 1
			service.credentialPool = NewCredentialPoolService()
			service.errorClassifier = NewErrorClassifierService()
			service.compression = NewCompressionService()
			calls := 0
			service.providerCall = func(context.Context, *ProviderCallRequest) (*ProviderCallResponse, error) {
				calls++
				return nil, test.cause
			}
			trace := &domain.TurnTrace{}
			_, _, records, _, err := service.providerCallWithRetry(context.Background(), config, config.TurnID, trace, "", nil)
			var actual *errcode.BizError
			if !errors.As(err, &actual) || actual.Code != errcode.AgentProviderFailed ||
				actual.Payload == nil || !errors.Is(err, test.cause) {
				t.Fatalf("Provider terminal failure lost its payload or cause: %T %v", err, err)
			}
			if calls != test.calls || len(records) != calls {
				t.Fatalf("calls = %d, records = %d, want %d", calls, len(records), test.calls)
			}
			var event TurnEvent
			applyTypedTurnError(&event, err)
			if event.Retryable == nil || *event.Retryable != test.retryable ||
				event.Terminal == nil || !*event.Terminal ||
				event.LocaleKey != "agent.errors.providerFailed" {
				t.Fatalf("terminal event recovery = %+v", event)
			}
			raw, marshalErr := typedTurnErrorJSON(err)
			if marshalErr != nil {
				t.Fatal(marshalErr)
			}
			var persisted model.ErrorPayload
			if err := json.Unmarshal(raw, &persisted); err != nil {
				t.Fatal(err)
			}
			if persisted.GetRetryable() != test.retryable || !persisted.GetTerminal() ||
				len(persisted.GetDetails()) != 3 ||
				persisted.GetDetails()["reason_code"] != trace.ErrorClassified[len(trace.ErrorClassified)-1].Reason.String() {
				t.Fatalf("persisted recovery payload = %s", raw)
			}
		})
	}
}

// Errors produced via the generic errcode.New carry no localized ErrorPayload,
// but their typed code and message must still reach terminal turn persistence
// instead of collapsing to the outer stage string.
func TestApplyTypedTurnErrorFallsBackToGenericBizError(t *testing.T) {
	cause := errcode.New(
		errcode.AgentVersionConflict,
		http.StatusConflict,
		"conversation runtime binding conflicts with the admitted runtime tuple",
		nil,
	)

	var event TurnEvent
	applyTypedTurnError(&event, cause)
	if event.ErrorType != string(errcode.AgentVersionConflict) {
		t.Fatalf("error type = %q, want %q", event.ErrorType, errcode.AgentVersionConflict)
	}
	if event.Error != "conversation runtime binding conflicts with the admitted runtime tuple" {
		t.Fatalf("error message = %q", event.Error)
	}
	if event.Terminal == nil || !*event.Terminal || event.Retryable == nil || *event.Retryable {
		t.Fatalf("generic terminal error lost explicit terminal/no-retry semantics: %+v", event)
	}

	raw, err := typedTurnErrorJSON(cause)
	if err != nil {
		t.Fatalf("typed error json: %v", err)
	}
	var payload struct {
		Error     string `json:"error"`
		ErrorType string `json:"error_type"`
		Terminal  bool   `json:"terminal"`
		Retryable bool   `json:"retryable"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if payload.ErrorType != string(errcode.AgentVersionConflict) {
		t.Fatalf("payload error_type = %q", payload.ErrorType)
	}
	if !payload.Terminal || payload.Retryable {
		t.Fatalf("persisted generic terminal flags = %+v", payload)
	}

	// A non-BizError stays untyped, matching prior behavior.
	plain := TurnEvent{}
	applyTypedTurnError(&plain, errors.New("db unavailable"))
	if plain.ErrorType != "" || plain.Error != "" {
		t.Fatalf("plain error produced typed fields: %+v", plain)
	}
	if raw, err := typedTurnErrorJSON(errors.New("db unavailable")); err != nil || raw != nil {
		t.Fatalf("plain error payload = %s, err = %v", raw, err)
	}
}

func TestProviderRetryRetainsAdmissionRejection(t *testing.T) {
	for _, code := range []errcode.Code{errcode.AgentInvalidSourceState, errcode.AgentVersionConflict} {
		t.Run(string(code), func(t *testing.T) {
			service, config, db := setupPinnedProviderExecution(t, "typed_admission_"+string(code))
			if err := db.AutoMigrate(&persistence.Credential{}); err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC()
			if err := db.Create(&persistence.Credential{
				ID: "credential-admission", ActorPTID: config.ActorID, Provider: config.Provider,
				AuthType: "api_key", Source: "test", Status: string(domain.CredentialStatusActive),
				Version: 1, CreatedAt: now, UpdatedAt: now,
			}).Error; err != nil {
				t.Fatal(err)
			}
			service.credentialPool = NewCredentialPoolService()
			service.errorClassifier = NewErrorClassifierService()
			service.compression = NewCompressionService()
			cause := errcode.New(code, http.StatusConflict, "READY capability binding is stale or unavailable", nil)
			guardCalls := 0
			service.providerCall = func(context.Context, *ProviderCallRequest) (*ProviderCallResponse, error) {
				guardCalls++
				return nil, cause
			}
			trace := &domain.TurnTrace{}
			_, _, records, _, err := service.providerCallWithRetry(
				context.Background(), config, config.TurnID, trace, "", nil,
			)
			var actual *errcode.BizError
			if !errors.As(err, &actual) || actual != cause {
				t.Fatalf("admission rejection replaced: %T %v", err, err)
			}
			if guardCalls != 1 || len(records) != 1 || len(trace.ErrorClassified) != 0 {
				t.Fatalf("admission rejection entered provider recovery: calls=%d records=%d classified=%+v",
					guardCalls, len(records), trace.ErrorClassified)
			}
			var turn persistence.AgentTurn
			if err := db.First(&turn, "id = ?", config.TurnID).Error; err != nil {
				t.Fatal(err)
			}
			if turn.ProviderAttemptCount != 0 {
				t.Fatalf("rejected guard reserved %d actual dispatches", turn.ProviderAttemptCount)
			}
		})
	}
}
