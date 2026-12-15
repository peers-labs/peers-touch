package gateway

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// FileRevocationStore is a durable, single-Station revocation backend for the
// D15 gateway. It persists the three revocation granularities (jti /
// installation / plugin-version) to a JSON file with an atomic rename so a
// crash never leaves a half-written revocation set.
//
// It is the reference deployment backing store (no database migration); larger
// or clustered deployments supply their own RevocationStore. The in-process
// MemoryRevocationStore remains the default for tests and ephemeral runs.
//
// Security posture: a present-but-unparseable revocation file makes
// construction fail so the caller cannot silently start with an empty
// revocation set. A missing file starts empty.
type FileRevocationStore struct {
	mu       sync.RWMutex
	path     string
	jtis     map[string]struct{}
	installs map[string]struct{}
	versions map[string]struct{}
}

type fileRevocationData struct {
	JTIs           []string `json:"jtis"`
	Installations  []string `json:"installations"`
	PluginVersions []string `json:"pluginVersions"`
}

// NewFileRevocationStore loads (or creates) the durable store at path.
func NewFileRevocationStore(path string) (*FileRevocationStore, error) {
	if path == "" {
		return nil, errors.New("gateway: revocation file path is required")
	}
	store := &FileRevocationStore{
		path:     path,
		jtis:     make(map[string]struct{}),
		installs: make(map[string]struct{}),
		versions: make(map[string]struct{}),
	}
	content, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return store, nil
		}
		return nil, fmt.Errorf("gateway: read revocation store: %w", err)
	}
	var data fileRevocationData
	if err := json.Unmarshal(content, &data); err != nil {
		return nil, fmt.Errorf("gateway: revocation store is corrupt (%s): %w", path, err)
	}
	for _, value := range data.JTIs {
		if value != "" {
			store.jtis[value] = struct{}{}
		}
	}
	for _, value := range data.Installations {
		if value != "" {
			store.installs[value] = struct{}{}
		}
	}
	for _, value := range data.PluginVersions {
		if value != "" {
			store.versions[pluginVersionKeyFromStored(value)] = struct{}{}
		}
	}
	return store, nil
}

// pluginVersionKeyFromStored keeps persisted keys stable. The on-disk format
// stores the composite "pluginID\x00version" key; older/hand-edited records may
// instead use "pluginID@version". Both normalise to the internal NUL key.
func pluginVersionKeyFromStored(stored string) string {
	if i := indexNUL(stored); i >= 0 {
		return stored
	}
	if i := indexAt(stored); i > 0 {
		return stored[:i] + "\x00" + stored[i+1:]
	}
	return stored
}

func indexNUL(s string) int {
	for i := 0; i < len(s); i++ {
		if s[i] == 0 {
			return i
		}
	}
	return -1
}

func indexAt(s string) int {
	for i := 0; i < len(s); i++ {
		if s[i] == '@' {
			return i
		}
	}
	return -1
}

func (s *FileRevocationStore) RevokeJTI(jti string) {
	if jti == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.jtis[jti] = struct{}{}
	_ = s.persistLocked()
}

func (s *FileRevocationStore) RevokeInstallation(installationID string) {
	if installationID == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.installs[installationID] = struct{}{}
	_ = s.persistLocked()
}

func (s *FileRevocationStore) RevokePluginVersion(pluginID, version string) {
	if pluginID == "" || version == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.versions[pluginVersionKey(pluginID, version)] = struct{}{}
	_ = s.persistLocked()
}

// IsRevoked implements RevocationStore.
func (s *FileRevocationStore) IsRevoked(claims *Claims) bool {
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
		if _, ok := s.versions[pluginVersionKey(claims.PluginID, claims.PluginVersion)]; ok {
			return true
		}
	}
	return false
}

// RevocationCount implements RevocationCounter.
func (s *FileRevocationStore) RevocationCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.jtis) + len(s.installs) + len(s.versions)
}

// persistLocked writes the full set atomically. Caller holds the write lock.
// Persistence errors are returned to the mutating callers; the in-memory set
// still updates so the running process stays correct even if disk write fails,
// but the caller can log the failure. To keep the interface simple the Revoke*
// methods currently best-effort persist; Persist returns the error for tests.
func (s *FileRevocationStore) persistLocked() error {
	data := fileRevocationData{
		JTIs:           sortedKeys(s.jtis),
		Installations:  sortedKeys(s.installs),
		PluginVersions: sortedKeys(s.versions),
	}
	content, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".revocations-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(append(content, '\n')); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, s.path)
}

// Flush persists current state and surfaces any I/O error (used by wiring/tests).
func (s *FileRevocationStore) Flush() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.persistLocked()
}

func sortedKeys(set map[string]struct{}) []string {
	out := make([]string, 0, len(set))
	for key := range set {
		out = append(out, key)
	}
	// Deterministic output for diffs/tests without pulling sort into a hot path.
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j-1] > out[j]; j-- {
			out[j-1], out[j] = out[j], out[j-1]
		}
	}
	return out
}
