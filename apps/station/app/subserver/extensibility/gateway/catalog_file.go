package gateway

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// catalogFileVersion is the on-disk catalog snapshot format version. The
// gateway only speaks peers.plugin/v1 optional increments, so this internal
// store version is independent of the plugin schema version.
const catalogFileVersion = 1

// FileCatalog is a durable, single-Station Catalog backend. It persists the
// verified grant/install policies (the D15 capability whitelist), the D14
// subject->agent roster and default-agent map to one JSON file via atomic
// rename, so a Station restart keeps enforcing the same grants instead of
// failing closed for every plugin.
//
// It is the reference deployment backing store (no database migration); larger
// or clustered deployments supply their own Catalog. The in-process
// MemoryCatalog remains the default for tests and ephemeral runs.
//
// Security posture mirrors FileRevocationStore: a present-but-unparseable
// catalog file makes construction fail so the caller cannot silently start
// with an empty whitelist. A missing file starts empty.
type FileCatalog struct {
	*MemoryCatalog
	mu   sync.Mutex
	path string
}

type fileCatalogData struct {
	Version  int                  `json:"version"`
	Entries  []fileCatalogEntry   `json:"entries"`
	Agents   []fileCatalogAgent   `json:"agents"`
	Defaults []fileCatalogDefault `json:"defaults"`
	Owners   []string             `json:"owners,omitempty"`
}

type fileCatalogEntry struct {
	PluginID      string        `json:"pluginId"`
	PluginVersion string        `json:"pluginVersion"`
	Installation  string        `json:"installationId"`
	Grant         ManifestGrant `json:"grant"`
	Install       InstallState  `json:"install"`
}

type fileCatalogAgent struct {
	Subject string `json:"subject"`
	Ref     string `json:"ref"`
	AgentID string `json:"agentId"`
}

type fileCatalogDefault struct {
	Subject string `json:"subject"`
	AgentID string `json:"agentId"`
}

// NewFileCatalog loads (or creates) the durable catalog at path.
func NewFileCatalog(path string) (*FileCatalog, error) {
	if path == "" {
		return nil, errors.New("gateway: catalog file path is required")
	}
	c := &FileCatalog{
		MemoryCatalog: NewMemoryCatalog(),
		path:          path,
	}
	content, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return c, nil
		}
		return nil, fmt.Errorf("gateway: read catalog store: %w", err)
	}
	var data fileCatalogData
	if err := json.Unmarshal(content, &data); err != nil {
		return nil, fmt.Errorf("gateway: catalog store is corrupt (%s): %w", path, err)
	}
	snap := catalogSnapshot{
		Entries:  make([]catalogEntryRecord, 0, len(data.Entries)),
		Agents:   make([]catalogAgentRecord, 0, len(data.Agents)),
		Defaults: make([]catalogDefaultRecord, 0, len(data.Defaults)),
		Owners:   data.Owners,
	}
	for _, e := range data.Entries {
		snap.Entries = append(snap.Entries, catalogEntryRecord{
			PluginID: e.PluginID, PluginVersion: e.PluginVersion, Installation: e.Installation,
			Entry: CatalogEntry{Grant: e.Grant, Install: e.Install},
		})
	}
	for _, a := range data.Agents {
		snap.Agents = append(snap.Agents, catalogAgentRecord{Subject: a.Subject, Ref: a.Ref, AgentID: a.AgentID})
	}
	for _, d := range data.Defaults {
		snap.Defaults = append(snap.Defaults, catalogDefaultRecord{Subject: d.Subject, AgentID: d.AgentID})
	}
	c.restore(snap)
	return c, nil
}

// PutPolicy registers a verified grant+install record and durably persists it.
func (c *FileCatalog) PutPolicy(pluginID, version, installation string, entry CatalogEntry) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.MemoryCatalog.PutPolicy(pluginID, version, installation, entry)
	return c.persistLocked()
}

// PutAgent authorises an agent ref for a subject and persists it.
func (c *FileCatalog) PutAgent(subjectPTID, ref, agentID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.MemoryCatalog.PutAgent(subjectPTID, ref, agentID)
	return c.persistLocked()
}

// SetDefaultAgent sets the subject's default agent and persists it.
func (c *FileCatalog) SetDefaultAgent(subjectPTID, agentID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.MemoryCatalog.SetDefaultAgent(subjectPTID, agentID)
	return c.persistLocked()
}

// RegisterPolicy implements PolicyWriter and durably persists the upsert.
func (c *FileCatalog) RegisterPolicy(pluginID, version, installation string, entry CatalogEntry) error {
	return c.PutPolicy(pluginID, version, installation, entry)
}

// RemovePolicy implements PolicyWriter and durably persists the deletion.
func (c *FileCatalog) RemovePolicy(pluginID, version, installation string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.MemoryCatalog.RemovePolicy(pluginID, version, installation)
	return c.persistLocked()
}

// RemovePluginPolicies implements PolicyWriter and durably persists deletions.
func (c *FileCatalog) RemovePluginPolicies(pluginID, version string) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	removed, err := c.MemoryCatalog.RemovePluginPolicies(pluginID, version)
	if err != nil {
		return 0, err
	}
	if err := c.persistLocked(); err != nil {
		return removed, err
	}
	return removed, nil
}

// Flush persists the current in-memory state and surfaces any I/O error.
func (c *FileCatalog) Flush() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.persistLocked()
}

// AddOwner records an owner and durably persists the roster.
func (c *FileCatalog) AddOwner(subjectPTID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.MemoryCatalog.AddOwner(subjectPTID); err != nil {
		return err
	}
	return c.persistLocked()
}

// RemoveOwner deletes an owner and durably persists the roster.
func (c *FileCatalog) RemoveOwner(subjectPTID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.MemoryCatalog.RemoveOwner(subjectPTID); err != nil {
		return err
	}
	return c.persistLocked()
}

// BootstrapFirstOwner claims the first owner and persists only when it won.
func (c *FileCatalog) BootstrapFirstOwner(subjectPTID string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	claimed, err := c.MemoryCatalog.BootstrapFirstOwner(subjectPTID)
	if err != nil || !claimed {
		return claimed, err
	}
	if err := c.persistLocked(); err != nil {
		// Roll back the in-memory claim so a failed durable write cannot leave
		// a ghost owner that blocks the real first installer.
		_ = c.MemoryCatalog.RemoveOwner(subjectPTID)
		return false, err
	}
	return true, nil
}

// persistLocked writes the full snapshot atomically. Caller holds c.mu.
func (c *FileCatalog) persistLocked() error {
	snap := c.snapshot()
	data := fileCatalogData{
		Version:  catalogFileVersion,
		Entries:  make([]fileCatalogEntry, 0, len(snap.Entries)),
		Agents:   make([]fileCatalogAgent, 0, len(snap.Agents)),
		Defaults: make([]fileCatalogDefault, 0, len(snap.Defaults)),
		Owners:   snap.Owners,
	}
	for _, e := range snap.Entries {
		data.Entries = append(data.Entries, fileCatalogEntry{
			PluginID: e.PluginID, PluginVersion: e.PluginVersion, Installation: e.Installation,
			Grant: e.Entry.Grant, Install: e.Entry.Install,
		})
	}
	for _, a := range snap.Agents {
		data.Agents = append(data.Agents, fileCatalogAgent{Subject: a.Subject, Ref: a.Ref, AgentID: a.AgentID})
	}
	for _, d := range snap.Defaults {
		data.Defaults = append(data.Defaults, fileCatalogDefault{Subject: d.Subject, AgentID: d.AgentID})
	}
	content, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(c.path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(c.path), ".catalog-*.tmp")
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
	return os.Rename(tmpName, c.path)
}
