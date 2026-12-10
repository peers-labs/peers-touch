package service

import (
	"encoding/json"
	"fmt"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
)

// enrollmentCipher adapts the channel/secret KEK envelope to the
// providerplugin.EnrollmentCipher port. The AAD binding is fixed for system
// managed tokens: empty actor PTID, plugin_enrollment purpose and a
// per-generation/per-token secret id. Seal/Open must use identical tuples.
type enrollmentCipher struct {
	kek secret.KEKProvider
}

// NewEnrollmentCipher constructs the production KEK-backed cipher.
func NewEnrollmentCipher() *enrollmentCipher {
	return newEnrollmentCipher()
}

func newEnrollmentCipher() *enrollmentCipher {
	return &enrollmentCipher{kek: secret.NewEnvKEKProvider()}
}

func enrollmentSecretID(installationID, tokenID string) string {
	return "enrollment-token:" + installationID + ":" + tokenID
}

func (c *enrollmentCipher) SealEnrollment(installationID, tokenID, plaintext string) (string, string, error) {
	if c == nil || c.kek == nil {
		return "", "", fmt.Errorf("enrollment cipher KEK provider is unavailable")
	}
	env, err := secret.Seal(c.kek, "", secret.PurposePluginEnrollment,
		enrollmentSecretID(installationID, tokenID), []byte(plaintext))
	if err != nil {
		return "", "", err
	}
	raw, err := json.Marshal(env)
	if err != nil {
		return "", "", err
	}
	return string(raw), env.KEKVersion, nil
}

func (c *enrollmentCipher) OpenEnrollment(installationID, tokenID, ciphertextJSON string) (string, error) {
	if c == nil || c.kek == nil {
		return "", fmt.Errorf("enrollment cipher KEK provider is unavailable")
	}
	var env secret.Envelope
	if err := json.Unmarshal([]byte(ciphertextJSON), &env); err != nil {
		return "", fmt.Errorf("decode enrollment envelope: %w", err)
	}
	plain, err := secret.Open(c.kek, "", secret.PurposePluginEnrollment,
		enrollmentSecretID(installationID, tokenID), env)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
