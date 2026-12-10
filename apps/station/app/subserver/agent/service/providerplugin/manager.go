package providerplugin

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// drainGrace is the bounded window in which an old generation keeps serving
// in-flight calls after its projections are removed during a hot swap.
const drainGrace = 5 * time.Second

// Manager is the single owner of installed Provider plugin lifecycles:
// package installation, the ledger, in-memory handles, hot switching, crash
// supervision, reconciliation and uninstall. It is safe for concurrent use
// and serializes mutations per plugin_id.
type Manager struct {
	repo      *persistence.ProviderPluginInstallationRepository
	store     *PackageStore
	jobs      *JobRegistry
	activator Activator
	gate      TopologyGate
	tokens    *TokenService

	// logger is an optional host-injected diagnostic sink.
	Logger func(format string, args ...any)

	globalMu       sync.Mutex
	locks          map[string]*sync.Mutex
	handles        map[string]Handle
	timers         map[string]*time.Timer
	budgets        map[string]*restartBudget
	restartAttempt map[string]int

	closed   bool
	shutdown chan struct{}
	// rootCtx is the Manager-owned lifetime for background installation and
	// exit supervision. It is canceled once Close begins; request contexts are
	// never used for these detached loops so an HTTP response cannot stop a
	// background job or crash restart.
	rootCtx     context.Context
	cancelRoot  context.CancelFunc
	operations  sync.WaitGroup
	watchers    sync.WaitGroup
	retirements sync.WaitGroup
	closeOnce   sync.Once
	closeErr    error
}

// NewManager constructs the lifecycle manager.
func NewManager(
	repo *persistence.ProviderPluginInstallationRepository,
	store *PackageStore,
	jobs *JobRegistry,
	activator Activator,
	gate TopologyGate,
) *Manager {
	rootCtx, cancelRoot := context.WithCancel(context.Background())
	return &Manager{
		repo:           repo,
		store:          store,
		jobs:           jobs,
		activator:      activator,
		gate:           gate,
		locks:          make(map[string]*sync.Mutex),
		handles:        make(map[string]Handle),
		timers:         make(map[string]*time.Timer),
		budgets:        make(map[string]*restartBudget),
		restartAttempt: make(map[string]int),
		shutdown:       make(chan struct{}),
		rootCtx:        rootCtx,
		cancelRoot:     cancelRoot,
	}
}

var errManagerClosed = errors.New("provider plugin manager is closed")

// beginMutation admits a mutation unless shutdown has started. The global
// mutex serializes admission with Close's closed flag transition.
func (m *Manager) beginMutation() error {
	m.globalMu.Lock()
	defer m.globalMu.Unlock()
	if m.closed {
		return errManagerClosed
	}
	m.operations.Add(1)
	return nil
}

func (m *Manager) resetRestartBudget(id string) {
	m.globalMu.Lock()
	m.budgets[id] = newRestartBudget()
	m.restartAttempt[id] = 0
	m.globalMu.Unlock()
}

func (m *Manager) logf(format string, args ...any) {
	if m.Logger != nil {
		m.Logger(format, args...)
	}
}

// SetTokenService injects the enrollment token service after construction
// (composition root wires repos/cipher first).
func (m *Manager) SetTokenService(tokens *TokenService) { m.tokens = tokens }

func (m *Manager) lockFor(id string) *sync.Mutex {
	m.globalMu.Lock()
	defer m.globalMu.Unlock()
	mu, ok := m.locks[id]
	if !ok {
		mu = &sync.Mutex{}
		m.locks[id] = mu
	}
	return mu
}

func (m *Manager) setHandle(id string, h Handle) {
	m.globalMu.Lock()
	m.handles[id] = h
	m.globalMu.Unlock()
}

func (m *Manager) getHandle(id string) Handle {
	m.globalMu.Lock()
	defer m.globalMu.Unlock()
	return m.handles[id]
}

func (m *Manager) deleteHandle(id string, h Handle) {
	m.globalMu.Lock()
	if cur, ok := m.handles[id]; ok && (h == nil || cur == h) {
		delete(m.handles, id)
	}
	m.globalMu.Unlock()
}

func (m *Manager) setTimer(id string, t *time.Timer) {
	m.globalMu.Lock()
	if old, ok := m.timers[id]; ok {
		old.Stop()
	}
	m.timers[id] = t
	m.globalMu.Unlock()
}

func (m *Manager) clearTimer(id string) {
	m.globalMu.Lock()
	if t, ok := m.timers[id]; ok {
		t.Stop()
		delete(m.timers, id)
	}
	m.globalMu.Unlock()
}

func (m *Manager) budgetFor(id string) *restartBudget {
	m.globalMu.Lock()
	defer m.globalMu.Unlock()
	b, ok := m.budgets[id]
	if !ok {
		b = newRestartBudget()
		m.budgets[id] = b
	}
	return b
}

// ---------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------

// StartInstallJob accepts an uploaded archive and runs installation in a
// background job. It returns the job id immediately (ControlPort endpoint).
func (m *Manager) StartInstallJob(
	ctx context.Context, _ string, content []byte, activate bool, expectedSHA256 string,
) (string, error) {
	if err := m.gate.AllowMutation(); err != nil {
		return "", err
	}
	if len(content) == 0 {
		return "", &ArchiveError{Code: "archive_invalid", Reason: "empty archive"}
	}
	if err := m.beginMutation(); err != nil {
		return "", err
	}
	jobID := uuid.NewString()
	m.jobs.Create(jobID)
	// The install outlives the admin HTTP request. Detach only cancellation
	// and deadline while retaining values; Manager.Close drains this job via
	// operations before retiring handles.
	go m.runInstallJob(context.WithoutCancel(ctx), jobID, content, activate, expectedSHA256)
	return jobID, nil
}

func (m *Manager) runInstallJob(ctx context.Context, jobID string, content []byte, activate bool, expectedSHA string) {
	defer m.operations.Done()
	m.jobs.Update(jobID, "validating", 8, "", "", model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_NONE, "")
	id, version, err := m.installArchive(ctx, content, activate, expectedSHA)
	if err != nil {
		cat := toProtoErrorCategory(categoryFromError(err))
		msg := truncateJobMessage(err.Error())
		m.jobs.Update(jobID, "failed", 0, id, version, cat, msg)
		m.logf("provider plugin install job %s failed: %s", jobID, categoryFromError(err))
		return
	}
	phase := "done"
	progress := int32(100)
	if !activate {
		phase = "staged"
	}
	m.jobs.Update(jobID, phase, progress, id, version, model.ProviderPluginErrorCategory_PROVIDER_PLUGIN_ERROR_NONE, "")
}

// InstallArchive is the synchronous installation core used by tests and by the
// background job. It validates, extracts, promotes, records the ledger and
// optionally activates.
func (m *Manager) installArchive(
	ctx context.Context, content []byte, activate bool, expectedSHA256 string,
) (string, string, error) {
	if err := m.gate.AllowMutation(); err != nil {
		return "", "", err
	}
	if int64(len(content)) > MaxArchiveBytes {
		return "", "", &ArchiveError{Code: "archive_too_large", Reason: fmt.Sprintf("archive exceeds %d bytes", MaxArchiveBytes)}
	}
	sum := sha256.Sum256(content)
	sha := hex.EncodeToString(sum[:])
	if strings.TrimSpace(expectedSHA256) != "" && !strings.EqualFold(strings.TrimSpace(expectedSHA256), sha) {
		return "", "", fmt.Errorf("expected_sha256 does not match archive digest")
	}

	jobID := uuid.NewString()
	extracted := m.store.ExtractedDir(jobID)
	if err := SafeExtractZip(bytes.NewReader(content), int64(len(content)), extracted); err != nil {
		m.store.CleanupStaging(jobID)
		return "", "", err
	}
	manifestBytes, err := os.ReadFile(filepath.Join(extracted, ManifestFileName))
	if err != nil {
		m.store.CleanupStaging(jobID)
		return "", "", &ValidationError{Kind: "manifest_invalid", Problems: []string{"package root missing " + ManifestFileName}}
	}
	manifest, entry, err := ParseManifest(manifestBytes)
	if err != nil {
		m.store.CleanupStaging(jobID)
		return "", "", err
	}
	if err := EnsureEntryExecutable(extracted, entry.Path); err != nil {
		m.store.CleanupStaging(jobID)
		return "", "", err
	}

	// Immutable (id,version): same hash is an idempotent replay; different hash
	// for the same version is rejected (versions are content-immutable).
	if existing, getErr := m.repo.Get(ctx, manifest.ID, manifest.Version); getErr == nil {
		m.store.CleanupStaging(jobID)
		if existing.ArchiveSHA256 == sha {
			return manifest.ID, manifest.Version, nil
		}
		return manifest.ID, manifest.Version, fmt.Errorf("plugin %s@%s already installed with a different archive digest", manifest.ID, manifest.Version)
	} else if !errors.Is(getErr, persistence.ErrProviderPluginInstallationNotFound) {
		m.store.CleanupStaging(jobID)
		return "", "", getErr
	}

	versionDir, err := m.store.Promote(jobID, manifest.ID, manifest.Version)
	if err != nil {
		m.store.CleanupStaging(jobID)
		return manifest.ID, manifest.Version, &ArchiveError{Code: "archive_invalid", Reason: "promote version dir: " + err.Error()}
	}
	m.store.CleanupStaging(jobID)

	capsJSON, _ := json.Marshal(manifest.Capabilities)
	protoSet := map[string]struct{}{}
	var protos []string
	for _, modelDecl := range manifest.Models {
		for _, p := range modelDecl.Protocols {
			if _, ok := protoSet[p]; !ok {
				protoSet[p] = struct{}{}
				protos = append(protos, p)
			}
		}
	}
	protosJSON, _ := json.Marshal(protos)

	row := &persistence.ProviderPluginInstallation{
		ID:                 uuid.NewString(),
		PluginID:           manifest.ID,
		Version:            manifest.Version,
		Kind:               manifest.Kind,
		Name:               manifest.Name,
		ManifestJSON:       manifestBytes,
		ArchiveSHA256:      sha,
		PackagePath:        versionDir,
		EntryPath:          entry.Path,
		Capabilities:       capsJSON,
		Protocols:          protosJSON,
		Status:             persistence.ProviderPluginStatusStaged,
		LastError:          persistence.ProviderPluginErrorNone,
		EnrollmentRequired: manifest.EnrollmentRequired(),
	}
	if err := m.repo.Create(ctx, row); err != nil {
		return manifest.ID, manifest.Version, err
	}
	// PPL-D11: required generations get an active token in the same install
	// action. Mint failure removes the just-created ledger row (compensating
	// rollback; the token row is never created before successful sealing).
	if row.EnrollmentRequired && m.tokens != nil {
		if _, err := m.tokens.Mint(ctx, row, "system:install"); err != nil {
			_ = m.repo.Delete(ctx, manifest.ID, manifest.Version)
			return manifest.ID, manifest.Version, err
		}
	}
	if !activate {
		return manifest.ID, manifest.Version, nil
	}
	if _, err := m.repo.UpdateStatusCAS(ctx, manifest.ID, manifest.Version,
		[]string{persistence.ProviderPluginStatusStaged},
		map[string]any{"status": persistence.ProviderPluginStatusProbing}); err != nil {
		return manifest.ID, manifest.Version, err
	}
	if _, err := m.Activate(ctx, &model.ActivateProviderPluginRequest{
		PluginId: manifest.ID, Version: manifest.Version,
	}); err != nil {
		return manifest.ID, manifest.Version, err
	}
	return manifest.ID, manifest.Version, nil
}

// GetInstallJob implements ControlPort.
func (m *Manager) GetInstallJob(_ context.Context, jobID string) (*model.ProviderPluginInstallJob, error) {
	job, ok := m.jobs.Get(jobID)
	if !ok {
		return nil, fmt.Errorf("install job %q not found", jobID)
	}
	return job, nil
}

// ListPlugins implements ControlPort.
func (m *Manager) ListPlugins(ctx context.Context) (*model.ListProviderPluginsResponse, error) {
	rows, err := m.repo.ListAll(ctx)
	if err != nil {
		return nil, err
	}
	groups := groupRows(rows)
	// Enrich enrollment_state with the actual active token so a revoked
	// generation is shown REVOKED even though its last_enrollment_id remains.
	if m.tokens != nil {
		for i := range rows {
			row := &rows[i]
			hasActive := false
			activeID := ""
			if tok, err := m.tokens.tokens.ActiveByInstallation(ctx, row.ID); err == nil && tok != nil {
				hasActive = true
				activeID = tok.TokenID
			}
			state := EnrollmentStateForRow(row, hasActive, activeID)
			for _, g := range groups {
				if g.PluginId != row.PluginID {
					continue
				}
				for _, v := range g.Versions {
					if v.Version == row.Version {
						v.EnrollmentState = state
					}
				}
			}
		}
	}
	return &model.ListProviderPluginsResponse{Plugins: groups}, nil
}

// ---------------------------------------------------------------------------
// Activation / hot swap
// ---------------------------------------------------------------------------

// Activate implements ControlPort (also used internally by installation).
func (m *Manager) Activate(ctx context.Context, req *model.ActivateProviderPluginRequest) (*model.ActivateProviderPluginResponse, error) {
	if err := m.gate.AllowMutation(); err != nil {
		return nil, err
	}
	if err := m.beginMutation(); err != nil {
		return nil, err
	}
	defer m.operations.Done()
	id := strings.TrimSpace(req.GetPluginId())
	version := strings.TrimSpace(req.GetVersion())
	if id == "" {
		return nil, fmt.Errorf("plugin_id is required")
	}
	mu := m.lockFor(id)
	mu.Lock()
	defer mu.Unlock()

	if version == "" {
		rows, err := m.repo.ListByPlugin(ctx, id)
		if err != nil {
			return nil, err
		}
		for i := range rows {
			if rows[i].Status == persistence.ProviderPluginStatusActive ||
				rows[i].Status == persistence.ProviderPluginStatusDegraded {
				version = rows[i].Version
				break
			}
		}
		if version == "" && len(rows) > 0 {
			version = rows[len(rows)-1].Version
		}
	}
	if version == "" {
		return nil, fmt.Errorf("plugin %q has no installed version to activate", id)
	}
	if err := m.activateLocked(ctx, id, version); err != nil {
		return nil, err
	}
	// Only an explicit successful activation resets supervised crash history.
	m.resetRestartBudget(id)
	row, err := m.repo.Get(ctx, id, version)
	if err != nil {
		return nil, err
	}
	return &model.ActivateProviderPluginResponse{Installation: toVersionInfo(row)}, nil
}

// activateLocked performs start → registry swap → ledger switch → supervision.
// The caller must hold the per-id lock.
func (m *Manager) activateLocked(ctx context.Context, id, version string) error {
	row, err := m.repo.Get(ctx, id, version)
	if err != nil {
		return err
	}
	if row.Status == persistence.ProviderPluginStatusActive {
		if cur := m.getHandle(id); cur != nil && cur.PluginVersion() == version {
			return nil
		}
	}
	// A retry/re-activate starts from a non-live state. Move such a generation
	// to probing before spawning so the enrollment verifier accepts it (it only
	// admits probing/active/degraded). Active/degraded rows keep their state.
	if row.Status == persistence.ProviderPluginStatusFailed ||
		row.Status == persistence.ProviderPluginStatusDisabled ||
		row.Status == persistence.ProviderPluginStatusStaged {
		if _, err := m.repo.UpdateStatusCAS(ctx, id, version,
			[]string{row.Status},
			map[string]any{"status": persistence.ProviderPluginStatusProbing, "last_error": persistence.ProviderPluginErrorNone}); err != nil {
			return err
		}
		row.Status = persistence.ProviderPluginStatusProbing
	}

	spec := ActivationSpec{
		Kind:     row.Kind,
		PluginID: id,
		Version:  version,
		ExecPath: filepath.Join(row.PackagePath, row.EntryPath),
	}
	if row.EnrollmentRequired {
		spec.EnrollmentRequired = true
		if m.tokens == nil {
			return &EnrollmentError{Kind: EnrollmentUnavailable, Reason: "token service not configured"}
		}
		tokenRow, err := m.tokens.tokens.ActiveByInstallation(ctx, row.ID)
		if err != nil {
			return &EnrollmentError{Kind: EnrollmentUnavailable, Reason: fmt.Sprintf("active enrollment token missing: %v", err)}
		}
		plaintext, err := m.tokens.OpenInjection(ctx, tokenRow)
		if err != nil {
			return err
		}
		spec.Token = plaintext
	}

	oldHandle := m.getHandle(id)

	cand, startErr := m.activator.Start(ctx, spec)
	if startErr != nil {
		_ = m.repo.MarkFailed(ctx, id, version, categoryFromError(startErr))
		return startErr
	}

	// Preserve the healthy registration until durable activation commits. A
	// candidate must never accept calls that a later ledger/publication failure
	// can revoke.
	now := time.Now().UTC()
	if txErr := m.repo.ActivateVersion(ctx, id, version, now); txErr != nil {
		_ = cand.Close(ctx)
		_ = m.repo.MarkFailed(ctx, id, version, persistence.ProviderPluginErrorRegistrationFailed)
		return txErr
	}

	if oldHandle != nil {
		oldHandle.DetachProjections()
	}
	if attachErr := cand.AttachProjections(); attachErr != nil {
		_ = cand.Close(ctx)

		// Cancellation of the admin request must not abandon rollback of the
		// durable generation.
		restoreCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), drainGrace)
		defer cancel()

		var restoreErr error
		if oldHandle != nil {
			restoreErr = m.repo.ActivateVersion(restoreCtx, id, oldHandle.PluginVersion(), now)
			if restoreErr == nil {
				restoreErr = oldHandle.AttachProjections()
			}
			if restoreErr != nil {
				oldHandle.DetachProjections()
				m.deleteHandle(id, oldHandle)
				m.clearTimer(id)
				restoreErr = errors.Join(
					restoreErr,
					m.repo.MarkFailed(restoreCtx, id, oldHandle.PluginVersion(), persistence.ProviderPluginErrorRegistrationFailed),
					oldHandle.Close(restoreCtx),
				)
			}
		}

		return errors.Join(
			attachErr,
			restoreErr,
			m.repo.MarkFailed(restoreCtx, id, version, persistence.ProviderPluginErrorRegistrationFailed),
		)
	}

	m.setHandle(id, cand)
	m.clearTimer(id)
	m.watchers.Add(1)
	// Supervision survives the activating request; detach its cancellation
	// while retaining values. Close joins watchers after retiring handles.
	go m.watchExit(context.WithoutCancel(ctx), id, cand)

	// Retire the previous generation after a bounded in-flight drain.
	if oldHandle != nil {
		m.retirements.Add(1)
		go func(h Handle) {
			defer m.retirements.Done()
			timer := time.NewTimer(drainGrace)
			defer timer.Stop()
			select {
			case <-timer.C:
			case <-m.shutdown:
			}
			_ = h.Close(m.rootCtx)
		}(oldHandle)
	}
	return nil
}

// watchExit is the sole Exited subscriber for a current handle.
func (m *Manager) watchExit(ctx context.Context, id string, h Handle) {
	defer m.watchers.Done()
	<-h.Exited()
	m.handleExited(ctx, id, h)
}

func (m *Manager) handleExited(ctx context.Context, id string, h Handle) {
	if err := m.beginMutation(); err != nil {
		return
	}
	defer m.operations.Done()
	// Serialize exit supervision with the per-plugin mutation critical
	// section. An explicit Restart/Deactivate/Uninstall closes the current
	// handle while holding this lock and removes or replaces it before
	// releasing; the exit callback then acquires the lock and the identity
	// check below suppresses the exit as planned. Without this ordering the
	// watcher could run concurrently inside Handle.Close (which waits for
	// process reaping), classify a planned close as a crash, CAS the ledger
	// back to DEGRADED and schedule a competing restart that overwrites the
	// admin's DISABLED intent (observed on Profile two during the real
	// browser Journey: Restart then Deactivate left the row DEGRADED).
	mu := m.lockFor(id)
	mu.Lock()
	defer mu.Unlock()

	if m.getHandle(id) != h {
		return // retired old generation or explicitly removed handle
	}
	version := h.PluginVersion()
	_, _ = m.repo.UpdateStatusCAS(ctx, id, version,
		[]string{persistence.ProviderPluginStatusActive},
		map[string]any{"status": persistence.ProviderPluginStatusDegraded})

	budget := m.budgetFor(id)
	now := time.Now().UTC()
	if !budget.allow(now) {
		_ = m.repo.MarkFailed(ctx, id, version, persistence.ProviderPluginErrorCrashBudgetExhausted)
		h.DetachProjections()
		m.deleteHandle(id, h)
		m.clearTimer(id)
		m.logf("provider plugin %s@%s crash restart budget exhausted", id, version)
		return
	}

	m.globalMu.Lock()
	attempt := m.restartAttempt[id]
	m.restartAttempt[id] = attempt + 1
	m.globalMu.Unlock()
	delay := budget.backoffFor(attempt)
	m.logf("provider plugin %s@%s exited; restart attempt %d in %s", id, version, attempt+1, delay)
	timer := time.AfterFunc(delay, func() { m.restartCurrent(ctx, id) })
	m.setTimer(id, timer)
}

func (m *Manager) restartCurrent(ctx context.Context, id string) {
	if err := m.beginMutation(); err != nil {
		return
	}
	defer m.operations.Done()
	mu := m.lockFor(id)
	mu.Lock()
	defer mu.Unlock()

	h := m.getHandle(id)
	if h == nil {
		return
	}
	version := h.PluginVersion()
	h.DetachProjections()
	_ = h.Close(ctx)
	m.deleteHandle(id, h)
	_ = m.repo.IncrementRestartCount(ctx, id, version)
	if err := m.activateLocked(ctx, id, version); err != nil {
		m.logf("provider plugin %s@%s restart failed: %v", id, version, err)
	}
}

// Deactivate implements ControlPort.
func (m *Manager) Deactivate(ctx context.Context, req *model.DeactivateProviderPluginRequest) (*model.DeactivateProviderPluginResponse, error) {
	if err := m.gate.AllowMutation(); err != nil {
		return nil, err
	}
	id := strings.TrimSpace(req.GetPluginId())
	if id == "" {
		return nil, fmt.Errorf("plugin_id is required")
	}
	mu := m.lockFor(id)
	mu.Lock()
	defer mu.Unlock()

	m.clearTimer(id)
	if h := m.getHandle(id); h != nil {
		h.DetachProjections()
		_ = h.Close(ctx)
		m.deleteHandle(id, h)
	}
	if err := m.markPluginDisabled(ctx, id); err != nil {
		return nil, err
	}
	resp := &model.DeactivateProviderPluginResponse{}
	if list, err := m.ListPlugins(ctx); err == nil {
		for _, g := range list.Plugins {
			if g.PluginId == id {
				resp.Group = g
				break
			}
		}
	}
	return resp, nil
}

// markPluginDisabled moves any live generation to disabled.
func (m *Manager) markPluginDisabled(ctx context.Context, id string) error {
	rows, err := m.repo.ListByPlugin(ctx, id)
	if err != nil {
		return err
	}
	for i := range rows {
		row := rows[i]
		if row.Status == persistence.ProviderPluginStatusActive ||
			row.Status == persistence.ProviderPluginStatusDegraded ||
			row.Status == persistence.ProviderPluginStatusProbing {
			if _, err := m.repo.UpdateStatusCAS(ctx, id, row.Version,
				[]string{row.Status}, map[string]any{"status": persistence.ProviderPluginStatusDisabled}); err != nil {
				return err
			}
		}
	}
	return nil
}

// Restart implements ControlPort.
func (m *Manager) Restart(ctx context.Context, req *model.RestartProviderPluginRequest) (*model.RestartProviderPluginResponse, error) {
	if err := m.gate.AllowMutation(); err != nil {
		return nil, err
	}
	id := strings.TrimSpace(req.GetPluginId())
	if id == "" {
		return nil, fmt.Errorf("plugin_id is required")
	}
	version := strings.TrimSpace(req.GetVersion())
	mu := m.lockFor(id)
	mu.Lock()
	defer mu.Unlock()

	if version == "" {
		if h := m.getHandle(id); h != nil {
			version = h.PluginVersion()
		} else {
			rows, err := m.repo.ListByPlugin(ctx, id)
			if err != nil {
				return nil, err
			}
			for i := range rows {
				if rows[i].Status == persistence.ProviderPluginStatusActive || rows[i].Status == persistence.ProviderPluginStatusFailed {
					version = rows[i].Version
					break
				}
			}
		}
	}
	if version == "" {
		return nil, fmt.Errorf("plugin %q has no version to restart; name the failed version", id)
	}
	m.clearTimer(id)
	m.globalMu.Lock()
	m.budgets[id] = newRestartBudget()
	m.restartAttempt[id] = 0
	m.globalMu.Unlock()
	if h := m.getHandle(id); h != nil && h.PluginVersion() == version {
		h.DetachProjections()
		_ = h.Close(ctx)
		m.deleteHandle(id, h)
	}
	if err := m.activateLocked(ctx, id, version); err != nil {
		return nil, err
	}
	row, err := m.repo.Get(ctx, id, version)
	if err != nil {
		return nil, err
	}
	return &model.RestartProviderPluginResponse{Installation: toVersionInfo(row)}, nil
}

// Uninstall implements ControlPort. It removes the package and ledger only;
// Provider connections, credentials, grants and history are preserved.
func (m *Manager) Uninstall(ctx context.Context, req *model.UninstallProviderPluginRequest) (*model.UninstallProviderPluginResponse, error) {
	if err := m.gate.AllowMutation(); err != nil {
		return nil, err
	}
	id := strings.TrimSpace(req.GetPluginId())
	if id == "" {
		return nil, fmt.Errorf("plugin_id is required")
	}
	mu := m.lockFor(id)
	mu.Lock()
	defer mu.Unlock()

	all := req.GetAllVersions()
	version := strings.TrimSpace(req.GetVersion())
	var removed []string

	if all {
		rows, err := m.repo.ListByPlugin(ctx, id)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			removed = append(removed, row.Version)
		}
		m.stopHandleLocked(ctx, id, "")
		m.clearTimer(id)
		for _, row := range rows {
			if err := m.deleteTokensForInstallation(ctx, row.ID); err != nil {
				return nil, err
			}
		}
		if _, err := m.repo.DeleteAllVersions(ctx, id); err != nil && !errors.Is(err, persistence.ErrProviderPluginInstallationNotFound) {
			return nil, err
		}
		if err := m.store.RemovePlugin(id); err != nil {
			return nil, err
		}
	} else {
		if version == "" {
			rows, err := m.repo.ListByPlugin(ctx, id)
			if err != nil {
				return nil, err
			}
			live := 0
			for i := range rows {
				if rows[i].Status == persistence.ProviderPluginStatusActive || rows[i].Status == persistence.ProviderPluginStatusDegraded {
					version = rows[i].Version
					live++
				}
			}
			if version == "" && len(rows) == 1 {
				version = rows[0].Version
			}
			if version == "" || live > 1 {
				return nil, fmt.Errorf("ambiguous uninstall target for %q: specify version or all_versions", id)
			}
		}
		m.stopHandleLocked(ctx, id, version)
		m.clearTimer(id)
		if row, err := m.repo.Get(ctx, id, version); err == nil {
			if err := m.deleteTokensForInstallation(ctx, row.ID); err != nil {
				return nil, err
			}
		}
		if err := m.repo.Delete(ctx, id, version); err != nil && !errors.Is(err, persistence.ErrProviderPluginInstallationNotFound) {
			return nil, err
		}
		if err := m.store.RemoveVersion(id, version); err != nil {
			return nil, err
		}
		removed = []string{version}
	}
	m.globalMu.Lock()
	delete(m.budgets, id)
	delete(m.restartAttempt, id)
	m.globalMu.Unlock()
	return &model.UninstallProviderPluginResponse{RemovedVersions: removed}, nil
}

// deleteTokensForInstallation terminates every token of a generation during
// uninstall so no orphan active credential survives the ledger row.
func (m *Manager) deleteTokensForInstallation(ctx context.Context, installationID string) error {
	if m.tokens == nil || installationID == "" {
		return nil
	}
	return m.tokens.tokens.DeleteByInstallation(ctx, installationID)
}

// stopHandleLocked stops the current handle when it matches version (empty
// version stops whatever is current). Caller holds the per-id lock.
func (m *Manager) stopHandleLocked(ctx context.Context, id, version string) {
	h := m.getHandle(id)
	if h == nil {
		return
	}
	if version != "" && h.PluginVersion() != version {
		return
	}
	h.DetachProjections()
	_ = h.Close(ctx)
	m.deleteHandle(id, h)
}

// Reconcile rebuilds runtime handles from the ledger at Station startup.
// A single bad row is isolated and never blocks the Agent subsystem.
func (m *Manager) Reconcile(ctx context.Context) error {
	if err := m.gate.AllowMutation(); err != nil {
		return err
	}
	if n, err := m.repo.MarkInterruptedResiduals(ctx); err != nil {
		m.logf("mark interrupted plugin residuals: %v", err)
	} else if n > 0 {
		m.logf("marked %d interrupted plugin installation rows", n)
	}
	rows, err := m.repo.ListAll(ctx)
	if err != nil {
		return err
	}
	groups := groupRows(rows)
	for _, g := range groups {
		version := g.GetActiveVersion()
		if version == "" {
			continue
		}
		id := g.GetPluginId()
		mu := m.lockFor(id)
		mu.Lock()
		err := m.activateLocked(ctx, id, version)
		mu.Unlock()
		if err != nil {
			m.logf("reconcile plugin %s@%s failed (isolated): %v", id, version, err)
		}
	}
	return nil
}

// Close stops supervision timers and all plugin handles.
func (m *Manager) Close() error {
	m.closeOnce.Do(func() {
		m.globalMu.Lock()
		m.closed = true
		close(m.shutdown)
		for id, t := range m.timers {
			t.Stop()
			delete(m.timers, id)
		}
		m.globalMu.Unlock()

		// Already-admitted mutations must finish before their handles are
		// retired. New mutations are rejected by beginMutation. Keep the root
		// context alive while draining so background installs/restarts are not
		// canceled mid-operation.
		m.operations.Wait()
		// No admitted operation remains; release supervision context. Handle
		// Close keeps its own bounded detached shutdown budget.
		if m.cancelRoot != nil {
			m.cancelRoot()
		}

		m.globalMu.Lock()
		handles := make([]Handle, 0, len(m.handles))
		for _, h := range m.handles {
			handles = append(handles, h)
		}
		clear(m.handles)
		m.globalMu.Unlock()

		for _, h := range handles {
			h.DetachProjections()
			m.closeErr = errors.Join(m.closeErr, h.Close(m.rootCtx))
		}
		m.retirements.Wait()
		m.watchers.Wait()
	})
	return m.closeErr
}

func truncateJobMessage(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 500 {
		return s[:500]
	}
	return s
}
