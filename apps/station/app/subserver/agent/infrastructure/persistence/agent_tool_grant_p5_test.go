package persistence

import (
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// P5 negative security contract at the persistence boundary. The store is
// intentionally thin: these tests lock that rows loaded from sqlite still go
// through the domain fail-closed matching rules and that legacy/empty scope
// rows never gain durable authority.

func newP5GrantDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:p5-grants-" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&AgentToolGrant{}); err != nil {
		t.Fatalf("migrate grant model: %v", err)
	}
	return db
}

func p5GrantsFor(t *testing.T, store *ToolGrantStore, actor, root, conversationID string, now time.Time) []intervention.Grant {
	t.Helper()
	rows, err := store.ActiveForRoot(actor, root, conversationID, now)
	if err != nil {
		t.Fatalf("load grants: %v", err)
	}
	out := make([]intervention.Grant, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.ToDomain())
	}
	return out
}

func TestP5LegacyEmptyScopePersistsOnceAndNeverCoversLaterCalls(t *testing.T) {
	db := newP5GrantDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	// Legacy clients omit scope; the store must normalize to ONCE and still
	// accept the row.
	for _, scope := range []intervention.Scope{"", "unknown", intervention.ScopeOnce} {
		req := intervention.Request{
			ID: "legacy-" + string(scope), Family: "file", Body: intervention.BodyWrite,
			Root: "/srv/ws", Path: "/srv/ws/a.ts", Risk: intervention.RiskNormal,
		}
		g := intervention.BuildGrant(req, scope)
		row, err := store.Put("actor-legacy", "dev", req.ID, "", "", "", g, nil)
		if err != nil {
			t.Fatalf("put scope %q: %v", scope, err)
		}
		if row.Scope != string(intervention.ScopeOnce) {
			t.Fatalf("scope %q stored as %q, want ONCE", scope, row.Scope)
		}
	}

	loaded := p5GrantsFor(t, store, "actor-legacy", "/srv/ws", "conv-legacy", now)
	if len(loaded) != 3 {
		t.Fatalf("want 3 rows, got %d", len(loaded))
	}
	// None of the legacy ONCE rows may authorize a later call.
	later := intervention.Request{
		ID: "later", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/srv/ws/b.ts", Risk: intervention.RiskNormal,
	}
	d := intervention.Decide(later, intervention.PolicyContext{Mode: intervention.ModeAsk, Grants: loaded})
	if d.Verdict != intervention.VerdictAsk {
		t.Fatalf("legacy ONCE rows must not cover later calls, got %+v", d)
	}
}

func TestP5StoredGrantsDoNotCoverCanonicalEscapeOrOtherRoots(t *testing.T) {
	db := newP5GrantDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	req := intervention.Request{
		ID: "f1", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/srv/ws/src/a.ts", Risk: intervention.RiskNormal,
	}
	if _, err := store.Put("actor-1", "dev", req.ID, "b1", "", "",
		intervention.BuildGrant(req, intervention.ScopeWorkspace), nil); err != nil {
		t.Fatal(err)
	}
	grants := p5GrantsFor(t, store, "actor-1", "/srv/ws", "conv-1", now)

	// Host canonicalized a symlink/../ escape and injected RiskOutOfRoot.
	escaped := intervention.Request{
		ID: "f2", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/etc/shadow", Risk: intervention.RiskOutOfRoot,
	}
	if d := intervention.Decide(escaped, intervention.PolicyContext{
		Mode: intervention.ModeTrustedWorkspace, Grants: grants,
	}); d.Verdict != intervention.VerdictDeny {
		t.Fatalf("canonical escape must deny, got %+v", d)
	}

	// A different root loads its own grant set; actor+root scoping is strict.
	other := intervention.Request{
		ID: "f3", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/other", Path: "/srv/other/x.ts", Risk: intervention.RiskNormal,
	}
	if d := intervention.Decide(other, intervention.PolicyContext{
		Mode: intervention.ModeTrustedWorkspace, Grants: grants,
	}); d.Verdict != intervention.VerdictAllow || d.ReasonCode != "permission_mode_trusted_workspace" {
		t.Fatalf("cross-root request must not use the stored grant, got %+v", d)
	}
}

func TestP5StoredShellGrantFingerprintIsExact(t *testing.T) {
	db := newP5GrantDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	cmd := "pnpm vitest run foo"
	src := intervention.Request{
		ID: "s1", Family: "shell", Body: intervention.BodyShell,
		Root: "/srv/ws", Command: cmd,
	}
	if _, err := store.Put("actor-shell", "dev", src.ID, "b", "", "conv-shell",
		intervention.BuildGrant(src, intervention.ScopeSession), nil); err != nil {
		t.Fatal(err)
	}
	grants := p5GrantsFor(t, store, "actor-shell", "/srv/ws", "conv-shell", now)

	same := intervention.Request{
		ID: "s2", Family: "shell", Body: intervention.BodyShell,
		Root: "/srv/ws", Command: "CI=true " + cmd,
	}
	if d := intervention.Decide(same, intervention.PolicyContext{
		Mode: intervention.ModeAsk, Grants: grants,
	}); d.Verdict != intervention.VerdictAllow || d.ReasonCode != "grant_match" {
		t.Fatalf("exact argv should match stored fingerprint, got %+v", d)
	}

	for _, changed := range []string{
		"pnpm vitest run bar",
		"pnpm vitest run foo --watch",
		"pnpm vitest run foo | tee out.log",
		"pnpm vitest run foo > out.txt",
	} {
		attempt := intervention.Request{
			ID: "s3", Family: "shell", Body: intervention.BodyShell,
			Root: "/srv/ws", Command: changed,
		}
		if d := intervention.Decide(attempt, intervention.PolicyContext{
			Mode: intervention.ModeTrustedWorkspace, Grants: grants,
		}); d.Verdict == intervention.VerdictAllow {
			t.Fatalf("changed argv %q must not match stored grant: %+v", changed, d)
		}
	}
}

func TestP5StoredBlacklistCallNeverCovered(t *testing.T) {
	db := newP5GrantDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	// Even if a row exists with a broad fingerprint/prefix, the domain
	// matcher refuses blacklist calls.
	row := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "shell", Root: "/srv/ws",
		Fingerprint: intervention.CommandFingerprint("rm -rf /"),
	}
	if _, err := store.Put("actor-bl", "dev", "rm1", "", "", "", row, nil); err != nil {
		t.Fatal(err)
	}
	grants := p5GrantsFor(t, store, "actor-bl", "/srv/ws", "conv-bl", now)
	bad := intervention.Request{
		ID: "rm2", Family: "shell", Body: intervention.BodyShell,
		Root: "/srv/ws", Command: "rm -rf /",
	}
	d := intervention.Decide(bad, intervention.PolicyContext{
		Mode: intervention.ModeTrustedWorkspace, Grants: grants,
	})
	if d.Verdict != intervention.VerdictDeny || d.ReasonCode != "security_blacklist" {
		t.Fatalf("blacklist must deny despite stored grant: %+v", d)
	}
}

func TestP5GrantStoreActorIsolationAndRevoke(t *testing.T) {
	db := newP5GrantDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	req := intervention.Request{
		ID: "a1", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/srv/ws/a.ts", Risk: intervention.RiskNormal,
	}
	row, err := store.Put("actor-a", "dev", req.ID, "", "", "",
		intervention.BuildGrant(req, intervention.ScopeWorkspace), nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := p5GrantsFor(t, store, "actor-b", "/srv/ws", "conv-1", now); len(got) != 0 {
		t.Fatalf("actor-b must not see actor-a grants, got %d", len(got))
	}
	// Revoke is actor-scoped: a foreign actor gets not-found and cannot
	// revoke the row (cross-actor ids are indistinguishable from missing).
	if _, err := store.Revoke(row.ID, "actor-b", now); !errors.Is(err, ErrToolGrantNotFound) {
		t.Fatalf("foreign revoke must return ErrToolGrantNotFound, got %v", err)
	}
	if got := p5GrantsFor(t, store, "actor-a", "/srv/ws", "conv-1", now); len(got) != 1 {
		t.Fatalf("foreign revoke must not remove the grant, got %d", len(got))
	}
	if updated, err := store.Revoke(row.ID, "actor-a", now); err != nil || !updated {
		t.Fatalf("owner revoke: updated=%v err=%v", updated, err)
	}
	if got := p5GrantsFor(t, store, "actor-a", "/srv/ws", "conv-1", now); len(got) != 0 {
		t.Fatalf("revoked grant must be inactive, got %d", len(got))
	}
}
