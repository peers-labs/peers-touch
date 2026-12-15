package gateway

import (
	extpb "github.com/peers-labs/peers-touch/station/frame/touch/model/extensibility"
)

// ProtoCode maps a stable gateway decision code onto the canonical
// ExtensibilityErrorCode (11xxx) defined in model/domain/extensibility. The
// gateway keeps its own readable string codes for logs/audit while the wire
// error uses the proto enum as the single numeric authority.
func ProtoCode(code string) extpb.ExtensibilityErrorCode {
	switch code {
	case CodeAllow:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CODE_UNSPECIFIED
	case CodeTokenInvalid:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_SIGNATURE_INVALID
	case CodeTokenRevoked:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_REVOKED
	case CodeBindingMismatch:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_BINDING_UNAVAILABLE
	case CodeInstallUnavailable:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_NOT_INSTALLED
	case CodeConsentMissing:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CONSENT_REQUIRED
	case CodeCapabilityUndeclared, CodeScopeDenied, CodePathDenied, CodeRoleForbidden:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_CAPABILITY_DENIED
	case CodeTrustDenied:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_TRUST_INVALID
	case CodeQuotaExceeded:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_RATE_LIMITED
	default:
		return extpb.ExtensibilityErrorCode_EXTENSIBILITY_ERROR_RUNTIME_FAILED
	}
}
