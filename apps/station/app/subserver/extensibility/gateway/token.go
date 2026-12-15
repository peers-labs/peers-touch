// Package gateway is the D15 Plugin Gateway security kernel for Station.
//
// It owns the fail-closed decision chain for delegated plugin access:
// short-lived capability tokens bound to (plugin, version, installation,
// subject, device), revocation, the ordered authorisation policy, method/path
// allowlists and audit. It is a plain library package — it does NOT register a
// Station subserver (D17) and performs no network or database I/O; the HTTP
// transport and persistent revocation store are wired by the hosting layer.
//
// The full ordering and semantics are locked in
// docs/architecture/shared/extensibility/decisions.md (D15) and the UEA plan
// C4.
package gateway

import (
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// TokenPurpose distinguishes delegated capability tokens from user/session JWTs.
const TokenPurpose = "peers.plugin.delegated"

// Audience is the fixed audience every delegated token targets.
const Audience = "plugin-gateway"

// DefaultTTL is the D15 minute-level lifetime. Callers may shorten it but never
// exceed MaxTTL.
const DefaultTTL = 5 * time.Minute

// MaxTTL is the hard ceiling for a delegated token.
const MaxTTL = 15 * time.Minute

// Claims are the D15 binding set. A token is only usable for the exact
// (plugin, installation, device) it was minted for.
type Claims struct {
	PluginID      string   `json:"pid"`
	PluginVersion string   `json:"ver"`
	Installation  string   `json:"iid"`
	SubjectPTID   string   `json:"ptid"`
	DeviceID      string   `json:"did"`
	Scopes        []string `json:"scp"`
	// Role is the server-resolved underlying Station role bound at mint time.
	// It is signed, so the plugin/backend cannot self-assert a role. A durable
	// RoleResolver may still override it at adjudication for immediate demotion.
	Role    Role   `json:"rol,omitempty"`
	Purpose string `json:"pur"`
	jwt.RegisteredClaims
}

// TokenError classifies token verification failures.
type TokenError struct {
	Code    string
	Message string
}

func (e *TokenError) Error() string { return "gateway token " + e.Code + ": " + e.Message }

var (
	ErrTokenMalformed   = &TokenError{Code: "malformed", Message: "token is not a valid signed JWT"}
	ErrTokenSignature   = &TokenError{Code: "bad_signature", Message: "signature does not match the gateway key"}
	ErrTokenExpired     = &TokenError{Code: "expired", Message: "delegated token is past its expiry"}
	ErrTokenNotYetValid = &TokenError{Code: "not_yet_valid", Message: "delegated token is not yet valid"}
	ErrTokenClaims      = &TokenError{Code: "claims", Message: "token claims fail validation"}
	ErrTokenPurpose     = &TokenError{Code: "wrong_purpose", Message: "token purpose is not the delegated plugin purpose"}
	ErrTokenAudience    = &TokenError{Code: "wrong_audience", Message: "token audience is not the plugin gateway"}
)

// Issuer mints and verifies delegated tokens with an injected HMAC key and
// clock. The key must be the Station gateway signing secret (env-injected,
// never hardcoded).
type Issuer struct {
	key    []byte
	issuer string
	now    func() time.Time
}

// NewIssuer creates an issuer. A nil/empty key is rejected so a misconfigured
// deployment can never run with an unsigned/guessable token.
func NewIssuer(key []byte, issuer string) (*Issuer, error) {
	if len(key) < 32 {
		return nil, errors.New("gateway issuer requires at least 32 bytes of signing key")
	}
	if issuer == "" {
		issuer = "peers-station-plugin-gateway"
	}
	return &Issuer{key: append([]byte(nil), key...), issuer: issuer, now: time.Now}, nil
}

// WithClock overrides the clock (tests).
func (i *Issuer) WithClock(now func() time.Time) *Issuer {
	i.now = now
	return i
}

// MintInput is the binding context for a new delegated token.
type MintInput struct {
	PluginID      string
	PluginVersion string
	Installation  string
	SubjectPTID   string
	DeviceID      string
	Scopes        []string
	// Role is the trusted role resolved by the hosting layer at issue time.
	Role Role
	TTL  time.Duration
	JTI  string
}

// Mint signs a short-lived token. TTL is clamped to [1s, MaxTTL]; an explicit
// TTL longer than MaxTTL is rejected rather than silently extended.
func (i *Issuer) Mint(in MintInput) (string, *Claims, error) {
	if in.PluginID == "" || in.Installation == "" || in.SubjectPTID == "" {
		return "", nil, ErrTokenClaims
	}
	ttl := in.TTL
	if ttl == 0 {
		ttl = DefaultTTL
	}
	if ttl < time.Second {
		return "", nil, &TokenError{Code: "ttl_too_short", Message: "ttl must be at least 1s"}
	}
	if ttl > MaxTTL {
		return "", nil, &TokenError{Code: "ttl_exceeds_max", Message: "ttl exceeds the 15m delegated-token ceiling"}
	}
	now := i.now()
	jti := in.JTI
	if jti == "" {
		jti = newJTI(now, in.PluginID, in.Installation)
	}
	claims := &Claims{
		PluginID:      in.PluginID,
		PluginVersion: in.PluginVersion,
		Installation:  in.Installation,
		SubjectPTID:   in.SubjectPTID,
		DeviceID:      in.DeviceID,
		Scopes:        append([]string(nil), in.Scopes...),
		Role:          in.Role,
		Purpose:       TokenPurpose,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    i.issuer,
			Subject:   in.SubjectPTID,
			Audience:  jwt.ClaimStrings{Audience},
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now.Add(-time.Second)),
			ID:        jti,
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(i.key)
	if err != nil {
		return "", nil, err
	}
	return signed, claims, nil
}

// Verify parses and validates signature, expiry, audience and purpose. It does
// NOT check revocation or policy; callers run those after Verify.
func (i *Issuer) Verify(tokenString string) (*Claims, error) {
	claims := &Claims{}
	parsed, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (any, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, ErrTokenSignature
		}
		return i.key, nil
	}, jwt.WithIssuer(i.issuer), jwt.WithAudience(Audience), jwt.WithTimeFunc(i.now))
	if err != nil {
		return nil, mapJWTError(err)
	}
	if !parsed.Valid {
		return nil, ErrTokenMalformed
	}
	if claims.Purpose != TokenPurpose {
		return nil, ErrTokenPurpose
	}
	if claims.PluginID == "" || claims.Installation == "" || claims.SubjectPTID == "" {
		return nil, ErrTokenClaims
	}
	return claims, nil
}

func mapJWTError(err error) error {
	switch {
	case errors.Is(err, jwt.ErrTokenSignatureInvalid):
		return ErrTokenSignature
	case errors.Is(err, jwt.ErrTokenExpired):
		return ErrTokenExpired
	case errors.Is(err, jwt.ErrTokenNotValidYet):
		return ErrTokenNotYetValid
	case errors.Is(err, jwt.ErrTokenInvalidClaims), errors.Is(err, jwt.ErrTokenInvalidIssuer), errors.Is(err, jwt.ErrTokenInvalidAudience):
		return ErrTokenClaims
	default:
		return ErrTokenMalformed
	}
}
