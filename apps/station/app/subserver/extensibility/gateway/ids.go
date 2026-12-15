package gateway

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"time"
)

// newJTI builds an unguessable token id. It is not a security secret — the
// signature protects integrity — but it must be unique for revocation indexing.
func newJTI(now time.Time, pluginID, installation string) string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		// rand failure is catastrophic for uniqueness; fall back to a
		// time-based id rather than panicking in a request path.
		return fmt.Sprintf("jti-%d-%s-%s", now.UnixNano(), pluginID, installation)
	}
	return fmt.Sprintf("jti-%d-%s", now.UnixNano(), hex.EncodeToString(b[:]))
}

// newRequestID creates an audit/correlation id.
func newRequestID() string {
	var b [10]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("req-%d", time.Now().UnixNano())
	}
	return "req-" + hex.EncodeToString(b[:])
}
