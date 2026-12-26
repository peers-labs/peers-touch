package dashboard

import (
	"context"
	"errors"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
)

// ownerLookup is the read-only owner roster query the dashboard needs. It is
// satisfied by both gateway.FileCatalog and the live-reloading file watcher.
type ownerLookup interface {
	IsOwner(subjectPTID string) bool
}

var (
	errInvalidPlatformToken   = errors.New("invalid or expired platform token")
	errPlatformActorForbidden = errors.New("platform actor is not an approved dashboard operator")
)

// OwnerChecker decides whether a verified Station actor may operate the
// transitional legacy dashboard JSON plane. The extensibility gateway owns the
// authoritative durable roster; this checker reads the same bootstrap seed and
// optional catalog snapshot so the two surfaces never diverge in deployment.
type OwnerChecker interface {
	IsOwner(ctx context.Context, ptid string) bool
}

// ownerAllowlistChecker is the process-wide default. It consults the durable
// gateway owner catalog file when configured, then the idempotent bootstrap
// PTID seed (PEERS_PLUGIN_GATEWAY_ADMIN_PTIDS).
type ownerAllowlistChecker struct {
	fileOwners ownerLookup
	seed       map[string]struct{}
}

func newDefaultOwnerChecker() OwnerChecker {
	checker := &ownerAllowlistChecker{seed: map[string]struct{}{}}
	for _, ptid := range gateway.ParseAdminPTIDs(os.Getenv(gateway.EnvAdminPTIDs)) {
		checker.seed[ptid] = struct{}{}
	}
	if path := strings.TrimSpace(os.Getenv(gateway.EnvCatalogFile)); path != "" {
		checker.fileOwners = newLiveFileOwnerCatalog(path)
	}
	return checker
}

func (c *ownerAllowlistChecker) IsOwner(ctx context.Context, ptid string) bool {
	if ptid == "" {
		return false
	}
	if _, ok := c.seed[ptid]; ok {
		return true
	}
	if c.fileOwners != nil {
		if ok := c.fileOwners.IsOwner(ptid); ok {
			return true
		}
	}
	return false
}

// liveFileOwnerCatalog reads the gateway owner roster from its durable JSON
// snapshot. The dashboard and the extensibility gateway build separate catalog
// instances from the same file, so a one-time load would keep the dashboard
// stale after the gateway persists BootstrapFirstOwner or an owner change. This
// reloads atomically whenever the file's size or modification time changes,
// making the first-installer claim effective without a Station restart. The
// last parseable snapshot is retained if a rewrite is momentarily unreadable.
type liveFileOwnerCatalog struct {
	path string

	mu   sync.RWMutex
	cat  *gateway.FileCatalog
	mod  time.Time
	size int64
}

func newLiveFileOwnerCatalog(path string) *liveFileOwnerCatalog {
	w := &liveFileOwnerCatalog{path: path}
	w.reloadIfChanged(true)
	return w
}

func (w *liveFileOwnerCatalog) IsOwner(ptid string) bool {
	w.reloadIfChanged(false)
	w.mu.RLock()
	cat := w.cat
	w.mu.RUnlock()
	if cat == nil {
		return false
	}
	return cat.IsOwner(ptid)
}

// reloadIfChanged stats the snapshot and rebuilds the catalog only when it has
// changed. force is used at construction to load even a zero-time cache.
func (w *liveFileOwnerCatalog) reloadIfChanged(force bool) {
	info, err := os.Stat(w.path)
	if err != nil {
		return
	}
	w.mu.RLock()
	unchanged := !force && w.mod.Equal(info.ModTime()) && w.size == info.Size()
	w.mu.RUnlock()
	if unchanged {
		return
	}
	cat, err := gateway.NewFileCatalog(w.path)
	if err != nil {
		// Keep the last good roster rather than locking operators out during an
		// atomic rename window or a transiently corrupt snapshot.
		return
	}
	w.mu.Lock()
	w.cat = cat
	w.mod = info.ModTime()
	w.size = info.Size()
	w.mu.Unlock()
}

// platformAuthProvider builds the Station actor JWT validator from the shared
// auth configuration. The legacy dashboard-local JWT secret is no longer used.
func platformAuthProvider() coreauth.Provider {
	cfg := coreauth.Get()
	ttl := cfg.AccessTTL
	if ttl == 0 {
		ttl = 30 * 24 * time.Hour
	}
	return coreauth.NewJWTProvider(cfg.Secret, ttl)
}

// validatePlatformActor verifies a Station actor Bearer token, enforces
// session revocation through the frame-wide validator, and authorises the
// subject against the owner roster. It maps the identity onto the audit claims
// consumed by downstream RecordAudit calls.
func validatePlatformActor(ctx context.Context, tokenStr string, owners OwnerChecker) (*domain.DashboardClaims, error) {
	subject, err := platformAuthProvider().Validate(ctx, tokenStr)
	if err != nil || subject == nil || strings.TrimSpace(subject.ID) == "" {
		return nil, errInvalidPlatformToken
	}
	if ok, _ := coreauth.CheckSubjectSessionValid(ctx, subject); !ok {
		return nil, errInvalidPlatformToken
	}
	if owners == nil || !owners.IsOwner(ctx, subject.ID) {
		return nil, errPlatformActorForbidden
	}
	return &domain.DashboardClaims{
		Username:  subject.ID,
		Role:      string(domain.AdminRoleSuper),
		SessionID: subject.SessionID,
	}, nil
}
