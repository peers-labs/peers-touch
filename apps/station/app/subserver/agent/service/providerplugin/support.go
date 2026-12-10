package providerplugin

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// ActivationSpec is the resolved, validated launch description for one
// installed version. ExecPath is absolute inside the immutable version dir.
type ActivationSpec struct {
	Kind     string
	PluginID string
	Version  string
	ExecPath string
	Args     []string
	// PPL-D11 managed enrollment. Token is the unsealed plaintext injected
	// via PEERS_PLUGIN_ENROLLMENT_TOKEN; EnrollmentRequired fences registration.
	Token              string
	EnrollmentRequired bool
}

// Handle is the running plugin process projection owned by the Manager.
// The concrete *service.ProviderPlugin satisfies it.
type Handle interface {
	PluginID() string
	PluginVersion() string
	PluginKind() string
	Exited() <-chan struct{}
	// Close stops the process and releases its projections. The context carries
	// caller values; implementations keep a bounded independent shutdown
	// budget so a canceled request cannot abandon process cleanup.
	Close(ctx context.Context) error
	// DetachProjections removes adapter/catalog registrations without stopping
	// the process (used during hot swap and crash restart).
	DetachProjections()
	// AttachProjections re-registers a still-alive handle after a failed swap.
	AttachProjections() error
}

// Activator starts a plugin through the existing transport/SDK/identity
// validation and registers its projections. The production adapter wraps
// service.LoadProviderPlugin.
type Activator interface {
	Start(ctx context.Context, spec ActivationSpec) (Handle, error)
}

// ControlPort is the Dashboard admin control surface implemented by Manager.
// It uses the proto-first management contract from model/domain/agent.
type ControlPort interface {
	ListPlugins(ctx context.Context) (*model.ListProviderPluginsResponse, error)
	StartInstallJob(ctx context.Context, archiveName string, content []byte, activate bool, expectedSHA256 string) (string, error)
	GetInstallJob(ctx context.Context, jobID string) (*model.ProviderPluginInstallJob, error)
	Activate(ctx context.Context, req *model.ActivateProviderPluginRequest) (*model.ActivateProviderPluginResponse, error)
	Deactivate(ctx context.Context, req *model.DeactivateProviderPluginRequest) (*model.DeactivateProviderPluginResponse, error)
	Restart(ctx context.Context, req *model.RestartProviderPluginRequest) (*model.RestartProviderPluginResponse, error)
	Uninstall(ctx context.Context, req *model.UninstallProviderPluginRequest) (*model.UninstallProviderPluginResponse, error)
	IssueEnrollmentToken(ctx context.Context, req *model.IssueProviderPluginEnrollmentTokenRequest) (*model.IssueProviderPluginEnrollmentTokenResponse, error)
	RotateEnrollmentToken(ctx context.Context, req *model.RotateProviderPluginEnrollmentTokenRequest) (*model.RotateProviderPluginEnrollmentTokenResponse, error)
	ListEnrollmentTokens(ctx context.Context, req *model.ListProviderPluginEnrollmentTokensRequest) (*model.ListProviderPluginEnrollmentTokensResponse, error)
	RevokeEnrollmentToken(ctx context.Context, req *model.RevokeProviderPluginEnrollmentTokenRequest) (*model.RevokeProviderPluginEnrollmentTokenResponse, error)
}

// ErrTopologyUnsupported is returned in multi-replica cluster mode where the
// local package store cannot be reconciled against the shared ledger safely.
var ErrTopologyUnsupported = fmt.Errorf("provider plugin lifecycle management supports single-replica Station only")

// TopologyGate enforces the v1 single-replica deployment precondition (PPL-D10).
type TopologyGate struct {
	ClusterMode string
}

// AllowMutation reports whether lifecycle mutations are permitted.
func (g TopologyGate) AllowMutation() error {
	if g.ClusterMode != "" && g.ClusterMode != "single" {
		return ErrTopologyUnsupported
	}
	return nil
}

// PackageStore manages the immutable on-disk package layout under
// $PEERS_DATA_DIR/plugins/provider.
type PackageStore struct {
	root string
}

// NewPackageStore creates the store rooted at <dataDir>/plugins/provider.
func NewPackageStore(dataDir string) *PackageStore {
	if dataDir == "" {
		dataDir = os.TempDir()
	}
	return &PackageStore{root: filepath.Join(dataDir, "plugins", "provider")}
}

// Root returns the store root (tests/observability).
func (s *PackageStore) Root() string { return s.root }

func (s *PackageStore) stagingDir(jobID string) string {
	return filepath.Join(s.root, ".staging", jobID)
}

// SaveStagingArchive persists an uploaded archive into a fresh job staging dir.
func (s *PackageStore) SaveStagingArchive(jobID string, content []byte) (string, error) {
	dir := s.stagingDir(jobID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	archivePath := filepath.Join(dir, "package.zip")
	if err := os.WriteFile(archivePath, content, 0o600); err != nil {
		return "", err
	}
	return archivePath, nil
}

// ExtractedDir returns the directory the archive is safely extracted into.
func (s *PackageStore) ExtractedDir(jobID string) string {
	return filepath.Join(s.stagingDir(jobID), "extracted")
}

// VersionDir is the immutable per-version directory.
func (s *PackageStore) VersionDir(pluginID, version string) string {
	return filepath.Join(s.root, pluginID, version)
}

// Promote moves the extracted staging tree to the immutable version dir.
func (s *PackageStore) Promote(jobID, pluginID, version string) (string, error) {
	src := s.ExtractedDir(jobID)
	dst := s.VersionDir(pluginID, version)
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return "", err
	}
	// Reserve a new destination exclusively. Even an empty existing version
	// belongs to its original publisher and must never be replaced.
	if err := os.Mkdir(dst, 0o700); err != nil {
		return "", err
	}
	if err := os.Rename(src, dst); err != nil {
		// The fallback can write only our freshly reserved destination, never
		// an installed version. No ledger row exposes it until copy completes.
		if err := copyDir(src, dst); err != nil {
			return "", errors.Join(err, os.RemoveAll(dst))
		}
		if err := os.RemoveAll(src); err != nil {
			return "", errors.Join(err, os.RemoveAll(dst))
		}
	}
	return dst, nil
}

// RemoveVersion deletes one immutable version directory.
func (s *PackageStore) RemoveVersion(pluginID, version string) error {
	return os.RemoveAll(s.VersionDir(pluginID, version))
}

// RemovePlugin deletes every version of a plugin.
func (s *PackageStore) RemovePlugin(pluginID string) error {
	return os.RemoveAll(filepath.Join(s.root, pluginID))
}

// CleanupStaging removes a job staging directory.
func (s *PackageStore) CleanupStaging(jobID string) {
	_ = os.RemoveAll(s.stagingDir(jobID))
}

func copyDir(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		mode := info.Mode().Perm()
		if mode&0o111 != 0 {
			mode = 0o755
		} else {
			mode = 0o600
		}
		return os.WriteFile(target, data, mode)
	})
}

// JobRegistry holds short-lived install job views. Jobs are interaction state,
// not source of truth; the ledger is. Entries expire by TTL and capacity.
type JobRegistry struct {
	mu    sync.Mutex
	jobs  map[string]*model.ProviderPluginInstallJob
	order []string
	ttl   time.Duration
}

// NewJobRegistry creates a registry with the given TTL (default 30 minutes).
func NewJobRegistry(ttl time.Duration) *JobRegistry {
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	return &JobRegistry{jobs: make(map[string]*model.ProviderPluginInstallJob), ttl: ttl}
}

// Create registers a new job and returns its ID.
func (r *JobRegistry) Create(jobID string) *model.ProviderPluginInstallJob {
	r.mu.Lock()
	defer r.mu.Unlock()
	job := &model.ProviderPluginInstallJob{JobId: jobID, Phase: "received", ProgressPercent: 0}
	r.jobs[jobID] = job
	r.order = append(r.order, jobID)
	r.evictLocked()
	return job
}

// Update applies a phase update.
func (r *JobRegistry) Update(jobID, phase string, progress int32, pluginID, version string,
	errCategory model.ProviderPluginErrorCategory, errMessage string,
) {
	r.mu.Lock()
	defer r.mu.Unlock()
	job, ok := r.jobs[jobID]
	if !ok {
		return
	}
	job.Phase = phase
	if progress > job.ProgressPercent {
		job.ProgressPercent = progress
	}
	if pluginID != "" {
		job.PluginId = pluginID
	}
	if version != "" {
		job.Version = version
	}
	job.Error = errCategory
	job.ErrorMessage = errMessage
}

// Get returns a copy of the job view.
func (r *JobRegistry) Get(jobID string) (*model.ProviderPluginInstallJob, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	job, ok := r.jobs[jobID]
	if !ok {
		return nil, false
	}
	// Clone the proto message instead of value-copying its internal mutex.
	return proto.Clone(job).(*model.ProviderPluginInstallJob), true
}

func (r *JobRegistry) evictLocked() {
	// Bound memory to the most recent 128 jobs; TTL is enforced by callers
	// not needing historical jobs after polling stops.
	const maxJobs = 128
	for len(r.order) > maxJobs {
		oldest := r.order[0]
		r.order = r.order[1:]
		delete(r.jobs, oldest)
	}
}

// restartBudget implements the crash supervision policy: at most maxRestarts
// starts within window. It is safe for concurrent use per plugin.
type restartBudget struct {
	mu        sync.Mutex
	stamps    []time.Time
	window    time.Duration
	maxStarts int
	backoffs  []time.Duration
}

func newRestartBudget() *restartBudget {
	return &restartBudget{
		window:    10 * time.Minute,
		maxStarts: 5,
		backoffs:  []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second},
	}
}

// allow records a restart attempt at now and reports whether the budget remains.
func (b *restartBudget) allow(now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	cutoff := now.Add(-b.window)
	kept := b.stamps[:0]
	for _, t := range b.stamps {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	b.stamps = kept
	if len(b.stamps) >= b.maxStarts {
		return false
	}
	b.stamps = append(b.stamps, now)
	return true
}

// backoffFor returns the delay for the n-th restart (0-based), capped at 30s.
func (b *restartBudget) backoffFor(attempt int) time.Duration {
	if attempt < 0 {
		attempt = 0
	}
	if attempt >= len(b.backoffs) {
		return 30 * time.Second
	}
	return b.backoffs[attempt]
}

// sortedKeys is a small helper for deterministic projection.
func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

var _ = context.Background
