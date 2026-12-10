package providerplugin

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// EnvEnrollmentToken is the managed plugin environment variable.
const EnvEnrollmentToken = "PEERS_PLUGIN_ENROLLMENT_TOKEN"

// TokenPlainPrefix prefixes the plaintext token shown once to an admin and
// carried on the enroll wire.
const TokenPlainPrefix = "ppet1_"

const (
	tokenIDPrefix   = "t_"
	tokenIDHexBytes = 12 // 24 hex chars
	secretBytes     = 32
	// DefaultGrace is the rotate overlap window for standalone/overlap spawns.
	DefaultGrace = 10 * time.Minute
)

var tokenIDPattern = regexp.MustCompile(`^t_[0-9a-f]{24}$`)

// EnrollmentErrorKind is the bounded category vocabulary mapped to
// persistence categories and proto error 12.
type EnrollmentErrorKind string

const (
	EnrollmentInvalid     EnrollmentErrorKind = "invalid"
	EnrollmentRevoked     EnrollmentErrorKind = "revoked"
	EnrollmentTimeout     EnrollmentErrorKind = "timeout"
	EnrollmentUnsupported EnrollmentErrorKind = "unsupported"
	EnrollmentUnavailable EnrollmentErrorKind = "unavailable"
)

// EnrollmentError is the typed failure carried from verifier to category
// mapping and the gate. It never contains the token or secret material.
type EnrollmentError struct {
	Kind   EnrollmentErrorKind
	Reason string
}

func (e *EnrollmentError) Error() string {
	if e == nil {
		return "enrollment failed"
	}
	if e.Reason != "" {
		return "enrollment " + string(e.Kind) + ": " + e.Reason
	}
	return "enrollment " + string(e.Kind)
}

func enrollmentError(kind EnrollmentErrorKind, format string, args ...any) *EnrollmentError {
	return &EnrollmentError{Kind: kind, Reason: fmt.Sprintf(format, args...)}
}

// EnrollmentClaim is the verified identity handed to the gate.
type EnrollmentClaim struct {
	TokenID        string
	InstallationID string
	PluginID       string
	Version        string
}

// EnrollmentCipher seals/opens the plaintext token with the host KEK. The
// production adapter lives in the service package and binds the fixed AAD.
type EnrollmentCipher interface {
	SealEnrollment(installationID, tokenID, plaintext string) (ciphertextJSON, keyVersion string, err error)
	OpenEnrollment(installationID, tokenID, ciphertextJSON string) (plaintext string, err error)
}

// IssuedToken is the one-time plaintext delivery plus the persisted row.
type IssuedToken struct {
	Plaintext string
	Token     *persistence.ProviderPluginEnrollmentToken
}

// GenerateToken creates a high-entropy generation token. The secret alphabet
// is base64url (contains '_'), so parsing is fixed-length rather than split.
func GenerateToken() (plaintext, tokenID, secret string, err error) {
	idBytes := make([]byte, tokenIDHexBytes)
	if _, err := rand.Read(idBytes); err != nil {
		return "", "", "", err
	}
	tokenID = tokenIDPrefix + hex.EncodeToString(idBytes)

	secretBytesRaw := make([]byte, secretBytes)
	if _, err := rand.Read(secretBytesRaw); err != nil {
		return "", "", "", err
	}
	secret = base64.RawURLEncoding.EncodeToString(secretBytesRaw)
	plaintext = TokenPlainPrefix + tokenID + "_" + secret
	return plaintext, tokenID, secret, nil
}

// ParseToken splits the fixed-format token without ambiguity from the '_'
// inside the base64url secret alphabet.
func ParseToken(plaintext string) (tokenID, secret string, err error) {
	body := strings.TrimPrefix(strings.TrimSpace(plaintext), TokenPlainPrefix)
	// body = "t_" + 24 hex + "_" + secret
	const idLen = len(tokenIDPrefix) + tokenIDHexBytes*2 // 26
	if len(body) <= idLen+1 || body[idLen] != '_' {
		return "", "", errors.New("malformed enrollment token")
	}
	tokenID = body[:idLen]
	if !tokenIDPattern.MatchString(tokenID) {
		return "", "", errors.New("malformed enrollment token id")
	}
	secret = body[idLen+1:]
	if secret == "" {
		return "", "", errors.New("malformed enrollment token secret")
	}
	return tokenID, secret, nil
}

// HashSecret returns the stored lookup hash (sha256 of the secret segment).
func HashSecret(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

// TokenService orchestrates token rows, hashing and KEK sealing. It contains
// no process/registry logic.
type TokenService struct {
	tokens        *persistence.ProviderPluginEnrollmentTokenRepository
	installations *persistence.ProviderPluginInstallationRepository
	cipher        EnrollmentCipher
	now           func() time.Time
	grace         time.Duration
}

func NewTokenService(
	tokens *persistence.ProviderPluginEnrollmentTokenRepository,
	installations *persistence.ProviderPluginInstallationRepository,
	cipher EnrollmentCipher,
) *TokenService {
	return &TokenService{tokens: tokens, installations: installations, cipher: cipher, now: time.Now, grace: DefaultGrace}
}

// buildToken generates and seals a token row without persisting it.
func (s *TokenService) buildToken(inst *persistence.ProviderPluginInstallation, createdBy string) (*IssuedToken, error) {
	if inst == nil || inst.ID == "" {
		return nil, enrollmentError(EnrollmentInvalid, "installation identity required")
	}
	if s.cipher == nil {
		return nil, enrollmentError(EnrollmentUnavailable, "token cipher is not configured")
	}
	plaintext, tokenID, secret, err := GenerateToken()
	if err != nil {
		return nil, enrollmentError(EnrollmentUnavailable, "generate token: %v", err)
	}
	ciphertext, keyVersion, err := s.cipher.SealEnrollment(inst.ID, tokenID, plaintext)
	if err != nil {
		return nil, enrollmentError(EnrollmentUnavailable, "seal token: %v", err)
	}
	now := s.now().UTC()
	row := &persistence.ProviderPluginEnrollmentToken{
		TokenID:         tokenID,
		TokenHash:       HashSecret(secret),
		TokenCiphertext: ciphertext,
		KeyVersion:      keyVersion,
		PluginID:        inst.PluginID,
		Version:         inst.Version,
		InstallationID:  inst.ID,
		Scopes:          `["plugin.enroll"]`,
		Status:          persistence.EnrollmentTokenActive,
		CreatedBy:       createdBy,
		CreatedAt:       now,
	}
	return &IssuedToken{Plaintext: plaintext, Token: row}, nil
}

// Mint creates an active token for a generation. It is used on install where
// no prior active token exists. The returned plaintext is delivered only to
// the admin synchronous response; the row stores hash + ciphertext.
func (s *TokenService) Mint(ctx context.Context, inst *persistence.ProviderPluginInstallation, createdBy string) (*IssuedToken, error) {
	issued, err := s.buildToken(inst, createdBy)
	if err != nil {
		return nil, err
	}
	if err := s.tokens.Create(ctx, issued.Token); err != nil {
		return nil, err
	}
	return issued, nil
}

// Issue creates an active token only when the generation has none.
func (s *TokenService) Issue(ctx context.Context, installationID, createdBy string) (*IssuedToken, error) {
	inst, err := s.installations.GetByID(ctx, installationID)
	if err != nil {
		return nil, err
	}
	if _, err := s.tokens.ActiveByInstallation(ctx, installationID); err == nil {
		return nil, enrollmentError(EnrollmentInvalid, "active token already exists; rotate instead")
	} else if !errors.Is(err, persistence.ErrEnrollmentTokenNotFound) {
		return nil, err
	}
	return s.Mint(ctx, inst, createdBy)
}

// Rotate swaps the active token for a new one under a grace window. The old
// row -> rotated and the new row insert happen in ONE transaction so the
// partial unique index never sees two active rows.
func (s *TokenService) Rotate(ctx context.Context, installationID, createdBy string) (*IssuedToken, *IssuedToken, error) {
	inst, err := s.installations.GetByID(ctx, installationID)
	if err != nil {
		return nil, nil, err
	}
	old, err := s.tokens.ActiveByInstallation(ctx, installationID)
	if err != nil {
		return nil, nil, err
	}
	issued, err := s.buildToken(inst, createdBy)
	if err != nil {
		return nil, nil, err
	}
	now := s.now().UTC()
	graceUntil := now.Add(s.grace)
	if err := s.tokens.RotateGeneration(ctx, installationID, now, graceUntil, issued.Token); err != nil {
		return nil, nil, err
	}
	old.Status = persistence.EnrollmentTokenRotated
	old.RotatedAt = &now
	old.GraceUntil = &graceUntil
	return issued, &IssuedToken{Token: old}, nil
}

// Revoke revokes one token or every active/in-grace token of a generation.
func (s *TokenService) Revoke(ctx context.Context, tokenID, installationID, reason string) error {
	now := s.now().UTC()
	if tokenID != "" {
		return s.tokens.RevokeToken(ctx, tokenID, reason, now)
	}
	if installationID == "" {
		return enrollmentError(EnrollmentInvalid, "token_id or installation_id required")
	}
	return s.tokens.RevokeInstallation(ctx, installationID, reason, now)
}

// Verify validates a plaintext enroll token and returns the claim. It also
// enforces the installation generation state set.
func (s *TokenService) Verify(ctx context.Context, plaintext, claimedPlugin, claimedVersion string) (*EnrollmentClaim, error) {
	tokenID, secret, err := ParseToken(plaintext)
	if err != nil {
		return nil, enrollmentError(EnrollmentInvalid, "%v", err)
	}
	row, err := s.tokens.ByHash(ctx, HashSecret(secret))
	if err != nil {
		if errors.Is(err, persistence.ErrEnrollmentTokenNotFound) {
			return nil, enrollmentError(EnrollmentInvalid, "unknown token")
		}
		return nil, enrollmentError(EnrollmentUnavailable, "%v", err)
	}
	// Constant-time re-compare of the hash path material.
	if subtle.ConstantTimeCompare([]byte(row.TokenHash), []byte(HashSecret(secret))) != 1 {
		return nil, enrollmentError(EnrollmentInvalid, "hash mismatch")
	}
	if row.TokenID != tokenID {
		return nil, enrollmentError(EnrollmentInvalid, "token id mismatch")
	}
	now := s.now().UTC()
	switch row.Status {
	case persistence.EnrollmentTokenRevoked:
		return nil, enrollmentError(EnrollmentRevoked, "token revoked")
	case persistence.EnrollmentTokenRotated:
		if row.GraceUntil == nil || now.After(*row.GraceUntil) {
			return nil, enrollmentError(EnrollmentRevoked, "rotated token past grace")
		}
	case persistence.EnrollmentTokenActive:
	default:
		return nil, enrollmentError(EnrollmentInvalid, "token status %s", row.Status)
	}
	if row.ExpiresAt != nil && now.After(*row.ExpiresAt) {
		return nil, enrollmentError(EnrollmentRevoked, "token expired")
	}
	if claimedPlugin != "" && row.PluginID != claimedPlugin {
		return nil, enrollmentError(EnrollmentInvalid, "plugin binding mismatch")
	}
	if claimedVersion != "" && row.Version != claimedVersion {
		return nil, enrollmentError(EnrollmentInvalid, "version binding mismatch")
	}
	inst, err := s.installations.GetByID(ctx, row.InstallationID)
	if err != nil {
		return nil, enrollmentError(EnrollmentRevoked, "installation gone")
	}
	if !enrollableStatus(inst.Status) {
		return nil, enrollmentError(EnrollmentRevoked, "installation not enrollable: %s", inst.Status)
	}
	_ = s.tokens.MarkUsed(ctx, row.TokenID, now)
	if err := s.installations.MarkEnrolled(ctx, inst.ID, row.TokenID, now); err != nil {
		return nil, enrollmentError(EnrollmentUnavailable, "record enrollment: %v", err)
	}
	return &EnrollmentClaim{
		TokenID:        row.TokenID,
		InstallationID: row.InstallationID,
		PluginID:       row.PluginID,
		Version:        row.Version,
	}, nil
}

// OpenInjection recovers the plaintext for a managed spawn from the stored
// ciphertext. Used by the activator/Reconcile path.
func (s *TokenService) OpenInjection(ctx context.Context, row *persistence.ProviderPluginEnrollmentToken) (string, error) {
	if s.cipher == nil {
		return "", enrollmentError(EnrollmentUnavailable, "token cipher is not configured")
	}
	plaintext, err := s.cipher.OpenEnrollment(row.InstallationID, row.TokenID, row.TokenCiphertext)
	if err != nil {
		return "", enrollmentError(EnrollmentUnavailable, "open token: %v", err)
	}
	return plaintext, nil
}

func enrollableStatus(status string) bool {
	switch status {
	case persistence.ProviderPluginStatusProbing,
		persistence.ProviderPluginStatusActive,
		persistence.ProviderPluginStatusDegraded:
		return true
	default:
		return false
	}
}
