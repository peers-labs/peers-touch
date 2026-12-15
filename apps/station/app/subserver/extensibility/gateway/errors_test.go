package gateway

import (
	"testing"

	extpb "github.com/peers-labs/peers-touch/station/frame/touch/model/extensibility"
)

func TestProtoCodeMapping(t *testing.T) {
	cases := map[string]extpb.ExtensibilityErrorCode{
		CodeAllow:                extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CODE_UNSPECIFIED,
		CodeTokenInvalid:         extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_SIGNATURE_INVALID,
		CodeTokenRevoked:         extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_REVOKED,
		CodeBindingMismatch:      extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_BINDING_UNAVAILABLE,
		CodeInstallUnavailable:   extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_NOT_INSTALLED,
		CodeConsentMissing:       extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CONSENT_REQUIRED,
		CodeCapabilityUndeclared: extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CAPABILITY_DENIED,
		CodeScopeDenied:          extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CAPABILITY_DENIED,
		CodePathDenied:           extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CAPABILITY_DENIED,
		CodeRoleForbidden:        extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CAPABILITY_DENIED,
		CodeTrustDenied:          extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_TRUST_INVALID,
		CodeQuotaExceeded:        extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_RATE_LIMITED,
	}
	for code, want := range cases {
		if got := ProtoCode(code); got != want {
			t.Errorf("ProtoCode(%s)=%v want %v", code, got, want)
		}
	}
	if ProtoCode("unknown-future-code") != extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_RUNTIME_FAILED {
		t.Fatal("unknown code must map to runtime_failed fail-closed")
	}
}
