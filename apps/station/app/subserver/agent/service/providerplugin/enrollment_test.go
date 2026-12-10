package providerplugin

import (
	"errors"
	"strings"
	"testing"
)

func TestGenerateParseTokenRoundTrip(t *testing.T) {
	plain, tokenID, secret, err := GenerateToken()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(plain, TokenPlainPrefix) {
		t.Fatalf("plaintext prefix: %s", plain)
	}
	if !tokenIDPattern.MatchString(tokenID) {
		t.Fatalf("bad token id: %s", tokenID)
	}
	if len(secret) < 40 {
		t.Fatalf("secret too short: %d", len(secret))
	}
	gotID, gotSecret, err := ParseToken(plain)
	if err != nil {
		t.Fatalf("ParseToken: %v", err)
	}
	if gotID != tokenID || gotSecret != secret {
		t.Fatal("round trip mismatch")
	}
	if HashSecret(gotSecret) != HashSecret(secret) {
		t.Fatal("hash mismatch")
	}
}

func TestParseTokenHandlesUnderscoresInSecret(t *testing.T) {
	// base64url alphabet includes '_'; fixed-length parsing must not split.
	plain := "ppet1_t_0123456789abcdef01234567_abc_DEF-ghi_jkl"
	id, secret, err := ParseToken(plain)
	if err != nil {
		t.Fatal(err)
	}
	if id != "t_0123456789abcdef01234567" {
		t.Fatalf("id=%s", id)
	}
	if secret != "abc_DEF-ghi_jkl" {
		t.Fatalf("secret=%s", secret)
	}
}

func TestParseTokenRejectsMalformed(t *testing.T) {
	for _, bad := range []string{
		"",
		"ppet1_t_short_abcd",
		"ppet1_x_0123456789abcdef01234567_secret",
		"wrongprefix_t_0123456789abcdef01234567_secret",
	} {
		if _, _, err := ParseToken(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestEnrollmentErrorKind(t *testing.T) {
	err := enrollmentError(EnrollmentRevoked, "nope")
	var target *EnrollmentError
	if !errors.As(err, &target) || target.Kind != EnrollmentRevoked {
		t.Fatalf("typed error lost: %v", err)
	}
}
