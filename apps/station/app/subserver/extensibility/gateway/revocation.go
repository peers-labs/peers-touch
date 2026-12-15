package gateway

import "sync"

// RevocationStore answers whether a delegated token has been revoked.
//
// Revocation can target three granularities (D15):
//   - a single token id (jti) — e.g. leak/refresh rotation;
//   - an installation — uninstall or user revoke;
//   - a plugin version — emergency kill of one release.
//
// The in-memory implementation is hermetic and correct for a single Station
// process. The hosting layer may back the same interface with the durable
// revocation table; the authorizer only depends on this interface.
type RevocationStore interface {
	RevokeJTI(jti string)
	RevokeInstallation(installationID string)
	RevokePluginVersion(pluginID, version string)
	IsRevoked(claims *Claims) bool
}

// MemoryRevocationStore is a concurrency-safe in-process revocation set.
type MemoryRevocationStore struct {
	mu         sync.RWMutex
	jtis       map[string]struct{}
	installs   map[string]struct{}
	pluginVers map[string]struct{} // key pluginID + "\x00" + version
}

// NewMemoryRevocationStore creates an empty store.
func NewMemoryRevocationStore() *MemoryRevocationStore {
	return &MemoryRevocationStore{
		jtis:       make(map[string]struct{}),
		installs:   make(map[string]struct{}),
		pluginVers: make(map[string]struct{}),
	}
}

func pluginVersionKey(pluginID, version string) string { return pluginID + "\x00" + version }

func (s *MemoryRevocationStore) RevokeJTI(jti string) {
	if jti == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.jtis[jti] = struct{}{}
}

func (s *MemoryRevocationStore) RevokeInstallation(installationID string) {
	if installationID == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.installs[installationID] = struct{}{}
}

func (s *MemoryRevocationStore) RevokePluginVersion(pluginID, version string) {
	if pluginID == "" || version == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pluginVers[pluginVersionKey(pluginID, version)] = struct{}{}
}

// IsRevoked checks all three granularities. A token bound to a revoked
// installation or killed plugin version is rejected even if its own jti is
// fresh.
func (s *MemoryRevocationStore) IsRevoked(claims *Claims) bool {
	if claims == nil {
		return true
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if claims.ID != "" {
		if _, ok := s.jtis[claims.ID]; ok {
			return true
		}
	}
	if claims.Installation != "" {
		if _, ok := s.installs[claims.Installation]; ok {
			return true
		}
	}
	if claims.PluginID != "" && claims.PluginVersion != "" {
		if _, ok := s.pluginVers[pluginVersionKey(claims.PluginID, claims.PluginVersion)]; ok {
			return true
		}
	}
	return false
}

// NoRevocation is a store that never revokes — intended only for unit tests of
// the non-revocation path or explicitly unsafe local tooling.
type NoRevocation struct{}

func (NoRevocation) RevokeJTI(string)                   {}
func (NoRevocation) RevokeInstallation(string)          {}
func (NoRevocation) RevokePluginVersion(string, string) {}
func (NoRevocation) IsRevoked(*Claims) bool             { return false }

// RevocationCounter is an optional admin-read capability for stores that can
// report the total number of revocation records.
type RevocationCounter interface {
	RevocationCount() int
}

// RevocationFlusher is an optional durability capability for stores that may
// buffer writes (e.g. file/DB backends). The admin revocation endpoint calls
// Flush so a persistence failure is surfaced instead of reporting a durable
// revoke that could be lost on restart.
type RevocationFlusher interface {
	Flush() error
}

// RevocationCount reports the total number of jti/install/version revocations.
func (s *MemoryRevocationStore) RevocationCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.jtis) + len(s.installs) + len(s.pluginVers)
}
