package federation

import (
	"context"
	"errors"
	"net/http"
	"sync/atomic"
)

var (
	ErrRelayNotConnected = errors.New("standard Relay route is unavailable")

	// ErrNoVerifiedStationRoute means the Relay answered but holds no valid
	// CIRCUIT route attestation for the target Station. Callers may safely
	// fall back to the reviewed direct Station origin; the profile envelope
	// is still authenticated against the signed locator key. This is distinct
	// from a transport/outage error, which must not trigger a fallback.
	ErrNoVerifiedStationRoute = errors.New(
		"standard Relay has no verified route for the target Station",
	)
)

type RelayAccess interface {
	Available() bool
	RelayOrigin() string
	RoundTrip(
		context.Context,
		string,
		*http.Request,
	) (*http.Response, error)
}

type relayAccessHolder struct {
	access RelayAccess
}

var activeRelayAccess atomic.Value

func RegisterRelayAccess(access RelayAccess) {
	activeRelayAccess.Store(relayAccessHolder{access: access})
}

func ClearRelayAccess() {
	activeRelayAccess.Store(relayAccessHolder{})
}

func RelayAccessSnapshot() RelayAccess {
	value := activeRelayAccess.Load()
	if value == nil {
		return nil
	}
	holder, ok := value.(relayAccessHolder)
	if !ok {
		return nil
	}
	return holder.access
}
