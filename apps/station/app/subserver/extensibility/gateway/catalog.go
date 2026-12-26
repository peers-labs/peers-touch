package gateway

import (
	"context"
	"sort"
	"strings"
	"sync"
)

// Catalog is the host/Station-owned projection of verified plugins, their
// grants, installation/consent state and the subject's authorised Agent roster.
// The security kernel depends on this narrow interface so the durable
// registry/catalog implementation can back it without coupling.
type Catalog interface {
	// PolicyFor returns the verified grant and install projection for a token
	// binding. It must fail closed (ok=false) for unknown/disabled records.
	PolicyFor(pluginID, version, installationID string) (ManifestGrant, InstallState, bool)
	// ResolveAgent maps a D14 agentRef to a concrete agent id the subject is
	// authorised to use. "default" resolves to the subject's default agent.
	ResolveAgent(agentRef, subjectPTID string) (agentID string, ok bool)
}

// CatalogEntry is one verified catalog record.
type CatalogEntry struct {
	Grant   ManifestGrant
	Install InstallState
}

// CatalogPolicy is a readable projection of one catalog record for the admin
// overview/plugins surfaces. It deliberately omits any secret material.
type CatalogPolicy struct {
	PluginID      string       `json:"pluginId"`
	PluginVersion string       `json:"pluginVersion"`
	Installation  string       `json:"installationId"`
	Trust         TrustTier    `json:"trust"`
	Capabilities  []string     `json:"capabilities"`
	Install       InstallState `json:"install"`
}

// PolicyLister is an optional Catalog capability for admin read surfaces.
// Production catalogs implement it with a durable query.
type PolicyLister interface {
	ListPolicies() []CatalogPolicy
}

// PolicyWriter is an optional Catalog capability for the trusted admin
// registration/uninstall surface (UEA-C1/C6). Only an owner/admin-authenticated
// operator or the verified Host registration flow may call it; the gateway
// never exposes it to plugin-supplied requests.
type PolicyWriter interface {
	RegisterPolicy(pluginID, version, installationID string, entry CatalogEntry) error
	RemovePolicy(pluginID, version, installationID string) error
	// RemovePluginPolicies deletes every installation of a plugin (optionally
	// narrowed to one version) and returns the number removed.
	RemovePluginPolicies(pluginID, version string) (int, error)
}

// MemoryCatalog is a concurrency-safe in-process catalog for tests and the
// single-process reference wiring.
type MemoryCatalog struct {
	mu       sync.RWMutex
	entries  map[string]CatalogEntry // key pluginID\x00version\x00installationID
	agents   map[string]string       // subject\x00ref -> agentID
	defaults map[string]string       // subject -> default agentID
	owners   map[string]struct{}      // durable Station owners (RoleOwner)
}

// NewMemoryCatalog creates an empty catalog.
func NewMemoryCatalog() *MemoryCatalog {
	return &MemoryCatalog{
		entries:  make(map[string]CatalogEntry),
		agents:   make(map[string]string),
		defaults: make(map[string]string),
		owners:   make(map[string]struct{}),
	}
}

// OwnerDirectory is the authoritative owner roster. The first authenticated
// installer claims ownership through BootstrapFirstOwner; afterwards only an
// existing owner may add owners.
type OwnerDirectory interface {
	ListOwners() []string
	IsOwner(subjectPTID string) bool
	AddOwner(subjectPTID string) error
	RemoveOwner(subjectPTID string) error
	// BootstrapFirstOwner makes subject the sole owner only when no owner exists.
	// It returns claimed=true when this call performed the bootstrap. It never
	// grants ownership when an owner is already present (fail closed).
	BootstrapFirstOwner(subjectPTID string) (claimed bool, err error)
}

// ListOwners returns a stable-ordered owner list.
func (c *MemoryCatalog) ListOwners() []string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	out := make([]string, 0, len(c.owners))
	for ptid := range c.owners {
		out = append(out, ptid)
	}
	sort.Strings(out)
	return out
}

// IsOwner reports whether the subject is a Station owner.
func (c *MemoryCatalog) IsOwner(subjectPTID string) bool {
	if subjectPTID == "" {
		return false
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	_, ok := c.owners[subjectPTID]
	return ok
}

// AddOwner records an owner. Callers must authorize the change; the catalog
// itself is a store, not the authorization decision point.
func (c *MemoryCatalog) AddOwner(subjectPTID string) error {
	if subjectPTID == "" {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.owners[subjectPTID] = struct{}{}
	return nil
}

// RemoveOwner deletes an owner. The caller is responsible for the last-owner
// guard and authorization.
func (c *MemoryCatalog) RemoveOwner(subjectPTID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.owners, subjectPTID)
	return nil
}

// BootstrapFirstOwner implements OwnerDirectory.
func (c *MemoryCatalog) BootstrapFirstOwner(subjectPTID string) (bool, error) {
	if subjectPTID == "" {
		return false, nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.owners) > 0 {
		return false, nil
	}
	c.owners[subjectPTID] = struct{}{}
	return true, nil
}

// ResolveRole makes the catalog an authoritative RoleResolver for owners.
// Non-owners return ok=false so the service falls back to the verified token
// role rather than downgrading or inventing a role.
func (c *MemoryCatalog) ResolveRole(_ context.Context, subjectPTID string) (Role, bool) {
	if c.IsOwner(subjectPTID) {
		return RoleOwner, true
	}
	return RoleAnonymous, false
}

func catalogKey(pluginID, version, installation string) string {
	return pluginID + "\x00" + version + "\x00" + installation
}

// PutPolicy registers a verified grant+install record.
func (c *MemoryCatalog) PutPolicy(pluginID, version, installation string, entry CatalogEntry) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry.Grant.PluginID = pluginID
	if entry.Install.InstallationID == "" {
		entry.Install.InstallationID = installation
	}
	c.entries[catalogKey(pluginID, version, installation)] = entry
}

// RegisterPolicy implements PolicyWriter for the in-memory catalog.
func (c *MemoryCatalog) RegisterPolicy(pluginID, version, installation string, entry CatalogEntry) error {
	c.PutPolicy(pluginID, version, installation, entry)
	return nil
}

// RemovePolicy implements PolicyWriter for the in-memory catalog.
func (c *MemoryCatalog) RemovePolicy(pluginID, version, installation string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.entries, catalogKey(pluginID, version, installation))
	return nil
}

// RemovePluginPolicies implements PolicyWriter for the in-memory catalog.
func (c *MemoryCatalog) RemovePluginPolicies(pluginID, version string) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	removed := 0
	for key := range c.entries {
		pid, ver, _ := splitCatalogKey(key)
		if pid != pluginID {
			continue
		}
		if version != "" && ver != version {
			continue
		}
		delete(c.entries, key)
		removed++
	}
	return removed, nil
}

// PutAgent authorises an agent ref for a subject.
func (c *MemoryCatalog) PutAgent(subjectPTID, ref, agentID string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.agents[subjectPTID+"\x00"+ref] = agentID
}

// SetDefaultAgent sets the subject's default agent.
func (c *MemoryCatalog) SetDefaultAgent(subjectPTID, agentID string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.defaults[subjectPTID] = agentID
}

// PolicyFor implements Catalog.
func (c *MemoryCatalog) PolicyFor(pluginID, version, installationID string) (ManifestGrant, InstallState, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	entry, ok := c.entries[catalogKey(pluginID, version, installationID)]
	if !ok {
		return ManifestGrant{}, InstallState{}, false
	}
	return entry.Grant, entry.Install, true
}

// ResolveAgent implements Catalog.
func (c *MemoryCatalog) ResolveAgent(agentRef, subjectPTID string) (string, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if agentRef == "default" {
		id, ok := c.defaults[subjectPTID]
		return id, ok && id != ""
	}
	id, ok := c.agents[subjectPTID+"\x00"+agentRef]
	return id, ok && id != ""
}

// ListPolicies implements PolicyLister, returning a stable-ordered snapshot.
func (c *MemoryCatalog) ListPolicies() []CatalogPolicy {
	c.mu.RLock()
	defer c.mu.RUnlock()
	out := make([]CatalogPolicy, 0, len(c.entries))
	for key, entry := range c.entries {
		parts := strings.Split(key, "\x00")
		pluginID, version, installation := "", "", ""
		if len(parts) == 3 {
			pluginID, version, installation = parts[0], parts[1], parts[2]
		}
		caps := make([]string, 0, len(entry.Grant.DeclaredCapabilities))
		for capID := range entry.Grant.DeclaredCapabilities {
			caps = append(caps, capID)
		}
		sort.Strings(caps)
		out = append(out, CatalogPolicy{
			PluginID:      pluginID,
			PluginVersion: version,
			Installation:  installation,
			Trust:         entry.Grant.Trust,
			Capabilities:  caps,
			Install:       entry.Install,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].PluginID != out[j].PluginID {
			return out[i].PluginID < out[j].PluginID
		}
		return out[i].Installation < out[j].Installation
	})
	return out
}

// catalogSnapshot is the complete serializable state of a MemoryCatalog. It is
// the single source used by durable catalog backends so persistence never
// duplicates the in-memory identity/key rules.
type catalogSnapshot struct {
	Entries  []catalogEntryRecord
	Agents   []catalogAgentRecord
	Defaults []catalogDefaultRecord
	Owners   []string
}

type catalogEntryRecord struct {
	PluginID      string
	PluginVersion string
	Installation  string
	Entry         CatalogEntry
}

type catalogAgentRecord struct {
	Subject string
	Ref     string
	AgentID string
}

type catalogDefaultRecord struct {
	Subject string
	AgentID string
}

// snapshot returns a consistent read-only copy of every catalog record.
func (c *MemoryCatalog) snapshot() catalogSnapshot {
	c.mu.RLock()
	defer c.mu.RUnlock()
	snap := catalogSnapshot{
		Entries:  make([]catalogEntryRecord, 0, len(c.entries)),
		Agents:   make([]catalogAgentRecord, 0, len(c.agents)),
		Defaults: make([]catalogDefaultRecord, 0, len(c.defaults)),
		Owners:   make([]string, 0, len(c.owners)),
	}
	for owner := range c.owners {
		snap.Owners = append(snap.Owners, owner)
	}
	sort.Strings(snap.Owners)
	for key, entry := range c.entries {
		pluginID, version, installation := splitCatalogKey(key)
		snap.Entries = append(snap.Entries, catalogEntryRecord{
			PluginID: pluginID, PluginVersion: version, Installation: installation, Entry: entry,
		})
	}
	for key, agentID := range c.agents {
		subject, ref := splitAgentKey(key)
		snap.Agents = append(snap.Agents, catalogAgentRecord{Subject: subject, Ref: ref, AgentID: agentID})
	}
	for subject, agentID := range c.defaults {
		snap.Defaults = append(snap.Defaults, catalogDefaultRecord{Subject: subject, AgentID: agentID})
	}
	return snap
}

// restore replaces the catalog state from a snapshot (used when loading a
// durable backend).
func (c *MemoryCatalog) restore(snap catalogSnapshot) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = make(map[string]CatalogEntry, len(snap.Entries))
	c.agents = make(map[string]string, len(snap.Agents))
	c.defaults = make(map[string]string, len(snap.Defaults))
	c.owners = make(map[string]struct{}, len(snap.Owners))
	for _, owner := range snap.Owners {
		if owner != "" {
			c.owners[owner] = struct{}{}
		}
	}
	for _, record := range snap.Entries {
		entry := record.Entry
		entry.Grant.PluginID = record.PluginID
		if entry.Install.InstallationID == "" {
			entry.Install.InstallationID = record.Installation
		}
		c.entries[catalogKey(record.PluginID, record.PluginVersion, record.Installation)] = entry
	}
	for _, record := range snap.Agents {
		c.agents[record.Subject+"\x00"+record.Ref] = record.AgentID
	}
	for _, record := range snap.Defaults {
		c.defaults[record.Subject] = record.AgentID
	}
}

func splitCatalogKey(key string) (pluginID, version, installation string) {
	parts := strings.SplitN(key, "\x00", 3)
	if len(parts) == 3 {
		return parts[0], parts[1], parts[2]
	}
	return "", "", ""
}

func splitAgentKey(key string) (subject, ref string) {
	parts := strings.SplitN(key, "\x00", 2)
	if len(parts) == 2 {
		return parts[0], parts[1]
	}
	return key, ""
}
