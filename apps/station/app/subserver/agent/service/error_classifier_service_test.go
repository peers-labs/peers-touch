package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"syscall"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

func TestErrorClassifierUsesWrappedTransportIdentity(t *testing.T) {
	for _, test := range []struct {
		name   string
		err    error
		reason domain.FailoverReason
	}{
		{"eof-with-timeout-text", fmt.Errorf("timeout diagnostic: %w", io.EOF), domain.FailoverReasonServerError},
		{"truncated-stream", fmt.Errorf("response: %w", io.ErrUnexpectedEOF), domain.FailoverReasonServerError},
		{"reset", &url.Error{Op: "Post", URL: "https://provider.invalid", Err: syscall.ECONNRESET}, domain.FailoverReasonServerError},
		{"dns", &net.DNSError{Err: "lookup failed", Name: "provider.invalid"}, domain.FailoverReasonServerError},
		{"deadline", fmt.Errorf("provider attempt: %w", context.DeadlineExceeded), domain.FailoverReasonTimeout},
		{"plain-timeout-text", errors.New("timeout was mentioned in invalid response"), domain.FailoverReasonUnknown},
	} {
		t.Run(test.name, func(t *testing.T) {
			actual := NewErrorClassifierService().Classify(test.err, "provider", "model", 0, 0)
			if actual.Reason != test.reason {
				t.Fatalf("reason = %s, want %s", actual.Reason, test.reason)
			}
		})
	}
}

func TestErrorClassifierRecognizesOllamaMissingModel(t *testing.T) {
	classified := NewErrorClassifierService().Classify(
		&ProviderHTTPError{
			StatusCode: http.StatusNotFound,
			Body:       `{"error":"model 'pt-missing-model-sample-001' not found"}`,
			Provider:   "ollama",
		},
		"ollama",
		"pt-missing-model-sample-001",
		0,
		0,
	)

	if classified.Reason != domain.FailoverReasonModelNotFound {
		t.Fatalf("reason = %q, want model_not_found", classified.Reason)
	}
}

func TestErrorClassifierKeepsGenericNotFoundUnknown(t *testing.T) {
	classified := NewErrorClassifierService().Classify(
		&ProviderHTTPError{
			StatusCode: http.StatusNotFound,
			Body:       `{"error":"route not found"}`,
			Provider:   "ollama",
		},
		"ollama",
		"qwen3:14b",
		0,
		0,
	)

	if classified.Reason != domain.FailoverReasonUnknown {
		t.Fatalf("reason = %q, want unknown", classified.Reason)
	}
}
