package persistence

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newGrantTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	// A unique in-memory DSN per test avoids row leakage between tests that
	// share the same actor/root/resource identities.
	dsn := "file:agent-tool-grants-" + strings.ReplaceAll(t.Name(), "/", "_") + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&AgentToolGrant{}); err != nil {
		t.Fatalf("migrate grant model: %v", err)
	}
	return db
}

func TestAgentToolGrantStoreRoundTripAndDecision(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	req := intervention.Request{
		ID: "call-1", Family: "file", Body: intervention.BodyWrite,
		Root: "~/code/peers-agent", Path: "~/code/peers-agent/src/permission/a.ts",
		Risk: intervention.RiskNormal, Rememberable: true,
	}
	grant := intervention.BuildGrant(req, intervention.ScopeSession)
	row, err := store.Put("actor-1", "device-1", req.ID, "batch-1", "user approved",
		"conversation-1", grant, nil)
	if err != nil {
		t.Fatalf("put grant: %v", err)
	}
	if row.ID == "" || row.Status != ToolGrantStatusActive {
		t.Fatalf("unexpected row: %+v", row)
	}
	if row.ConversationID == nil || *row.ConversationID != "conversation-1" {
		t.Fatalf("SESSION grant must bind conversation, got %+v", row.ConversationID)
	}

	rows, err := store.ActiveForRoot("actor-1", req.Root, "conversation-1", now)
	if err != nil || len(rows) != 1 {
		t.Fatalf("active grants: rows=%d err=%v", len(rows), err)
	}
	domainGrants := []intervention.Grant{rows[0].ToDomain()}

	sibling := intervention.Request{
		ID: "call-2", Family: "file", Body: intervention.BodyWrite,
		Root: req.Root, Path: "~/code/peers-agent/src/permission/b.ts", Risk: intervention.RiskNormal,
	}
	d := intervention.Decide(sibling, intervention.PolicyContext{Mode: intervention.ModeAsk, Grants: domainGrants})
	if d.Verdict != intervention.VerdictAllow || d.ReasonCode != "grant_match" {
		t.Fatalf("sibling should be allowed by session grant, got %+v", d)
	}

	// A different root must not match.
	other := intervention.Request{
		ID: "call-3", Family: "file", Body: intervention.BodyWrite,
		Root: "~/code/other", Path: "~/code/other/x.ts", Risk: intervention.RiskNormal,
	}
	if d := intervention.Decide(other, intervention.PolicyContext{Mode: intervention.ModeAsk, Grants: domainGrants}); d.Verdict != intervention.VerdictAsk {
		t.Fatalf("cross-root must remain ask, got %s", d.Verdict)
	}

	if updated, err := store.Revoke(row.ID, "actor-1", now); err != nil || !updated {
		t.Fatalf("revoke: updated=%v err=%v", updated, err)
	}
	rows, _ = store.ActiveForRoot("actor-1", req.Root, "conversation-1", now)
	if len(rows) != 0 {
		t.Fatalf("revoked grant must not be active, got %d", len(rows))
	}
}

func TestAgentToolGrantExpiryExcluded(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()
	expired := now.Add(-time.Hour)
	g := intervention.Grant{Scope: intervention.ScopeSession, Family: "file", Root: "r", Prefix: "r/src"}
	if _, err := store.Put("a", "d", "c1", "", "", "conv-1", g, &expired); err != nil {
		t.Fatal(err)
	}
	future := now.Add(time.Hour)
	g2 := intervention.Grant{Scope: intervention.ScopeWorkspace, Family: "file", Root: "r", Prefix: "r"}
	if _, err := store.Put("a", "d", "c2", "", "", "", g2, &future); err != nil {
		t.Fatal(err)
	}
	rows, err := store.ActiveForRoot("a", "r", "conv-1", now)
	if err != nil || len(rows) != 1 {
		t.Fatalf("only unexpired grant should load, rows=%d err=%v", len(rows), err)
	}
}

// TestAgentToolGrantConversationBinding locks design §3.5 at the persistence
// boundary with a real sqlite database:
//   - SESSION matches only its bound conversation;
//   - WORKSPACE matches every conversation (and an empty conversation query);
//   - an empty conversationID never matches a SESSION row (fail-closed).
func TestAgentToolGrantConversationBinding(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	sessionReq := intervention.Request{
		ID: "session-1", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/srv/ws/src/a.ts", Risk: intervention.RiskNormal,
	}
	if _, err := store.Put("actor-1", "dev", "decision-s1", "batch-1", "",
		"conversation-A", intervention.BuildGrant(sessionReq, intervention.ScopeSession), nil); err != nil {
		t.Fatalf("put session grant: %v", err)
	}
	workspaceReq := intervention.Request{
		ID: "workspace-1", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/srv/ws/src/b.ts", Risk: intervention.RiskNormal,
	}
	if _, err := store.Put("actor-1", "dev", "decision-w1", "batch-1", "",
		"", intervention.BuildGrant(workspaceReq, intervention.ScopeWorkspace), nil); err != nil {
		t.Fatalf("put workspace grant: %v", err)
	}
	// A malformed SESSION row without a conversation binding must be inert for
	// every query, including a non-empty conversation (defense in depth).
	if _, err := store.Put("actor-1", "dev", "decision-s0", "batch-1", "",
		"", intervention.BuildGrant(sessionReq, intervention.ScopeSession), nil); err != nil {
		t.Fatalf("put unbound session grant: %v", err)
	}

	idsFor := func(conversationID string) []string {
		t.Helper()
		rows, err := store.ActiveForRoot("actor-1", "/srv/ws", conversationID, now)
		if err != nil {
			t.Fatalf("ActiveForRoot(%q): %v", conversationID, err)
		}
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			ids = append(ids, row.ID)
		}
		return ids
	}
	containsScope := func(ids []string, scope string) bool {
		t.Helper()
		var rows []AgentToolGrant
		if err := db.Where("id IN ?", ids).Find(&rows).Error; err != nil {
			t.Fatalf("reload ids: %v", err)
		}
		for _, row := range rows {
			if row.Scope == scope {
				return true
			}
		}
		return false
	}

	// Same conversation: SESSION + WORKSPACE both hit.
	if ids := idsFor("conversation-A"); len(ids) != 2 ||
		!containsScope(ids, "SESSION") || !containsScope(ids, "WORKSPACE") {
		t.Fatalf("same conversation should load both grants, got %v", ids)
	}

	// Different conversation: only WORKSPACE hits.
	if ids := idsFor("conversation-B"); len(ids) != 1 || !containsScope(ids, "WORKSPACE") {
		t.Fatalf("other conversation must only load workspace grant, got %v", ids)
	}

	// Empty conversation: SESSION is excluded fail-closed; WORKSPACE hits.
	if ids := idsFor(""); len(ids) != 1 || !containsScope(ids, "WORKSPACE") {
		t.Fatalf("empty conversation must exclude SESSION grant, got %v", ids)
	}

	// The loaded SESSION grant for its own conversation must still adjudicate
	// through the pure kernel; the foreign conversation set must not contain it.
	rowsA, err := store.ActiveForRoot("actor-1", "/srv/ws", "conversation-A", now)
	if err != nil {
		t.Fatal(err)
	}
	var sessionGrants []intervention.Grant
	for _, row := range rowsA {
		if row.Scope == string(intervention.ScopeSession) {
			sessionGrants = append(sessionGrants, row.ToDomain())
		}
	}
	sibling := intervention.Request{
		ID: "session-2", Family: "file", Body: intervention.BodyWrite,
		Root: "/srv/ws", Path: "/srv/ws/src/c.ts", Risk: intervention.RiskNormal,
	}
	if d := intervention.Decide(sibling, intervention.PolicyContext{
		Mode: intervention.ModeAsk, Grants: sessionGrants,
	}); d.Verdict != intervention.VerdictAllow || d.ReasonCode != "grant_match" {
		t.Fatalf("same-conversation SESSION grant should match sibling, got %+v", d)
	}
}

func TestAgentToolGrantConversationColumnAndBatchRootMigrateOnSQLite(t *testing.T) {
	db := newGrantTestDB(t)
	if err := db.AutoMigrate(&ToolBatch{}); err != nil {
		t.Fatalf("migrate tool batch model: %v", err)
	}
	if !db.Migrator().HasColumn(&AgentToolGrant{}, "conversation_id") {
		t.Fatal("sqlite AutoMigrate must create agent_tool_grants.conversation_id")
	}
	if !db.Migrator().HasColumn(&ToolBatch{}, "workspace_root") {
		t.Fatal("sqlite AutoMigrate must create agent_tool_batches.workspace_root")
	}
}

// TestToolGrantStoreListIsolationAndFilters locks the management listing
// contract: actor+device isolation, active/expiry filtering, optional
// conversation binding and newest-first ordering.
func TestToolGrantStoreListIsolationAndFilters(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	workspaceGrant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file", Capability: "filesystem.write",
		ResourceRef: "res-ws", DeviceID: "device-1",
	}
	sessionGrant := intervention.Grant{
		Scope: intervention.ScopeSession, Family: "file", Capability: "local_file_edit",
		ResourceRef: "res-session", DeviceID: "device-1",
	}
	expiredGrant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "shell", Capability: "local_shell_exec",
		ResourceRef: "res-expired", DeviceID: "device-1",
	}
	otherDeviceGrant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file", Capability: "filesystem.read",
		ResourceRef: "res-other-device", DeviceID: "device-2",
	}
	otherActorGrant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file", Capability: "filesystem.read",
		ResourceRef: "res-other-actor", DeviceID: "device-1",
	}

	wsRow, err := store.Put("actor-a", "device-1", "dec-ws", "batch", "", "", workspaceGrant, nil)
	if err != nil {
		t.Fatal(err)
	}
	sessionRow, err := store.Put("actor-a", "device-1", "dec-session", "batch", "",
		"conversation-A", sessionGrant, nil)
	if err != nil {
		t.Fatal(err)
	}
	expiredAt := now.Add(-time.Hour)
	if _, err := store.Put("actor-a", "device-1", "dec-expired", "batch", "", "", expiredGrant, &expiredAt); err != nil {
		t.Fatal(err)
	}
	revokedRow, err := store.Put("actor-a", "device-1", "dec-revoked", "batch", "", "", workspaceGrant, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Revoke(revokedRow.ID, "actor-a", now); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Put("actor-a", "device-2", "dec-dev2", "batch", "", "", otherDeviceGrant, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Put("actor-b", "device-1", "dec-actorb", "batch", "", "", otherActorGrant, nil); err != nil {
		t.Fatal(err)
	}

	ids := func(filter ToolGrantListFilter) []string {
		t.Helper()
		rows, err := store.List(filter)
		if err != nil {
			t.Fatalf("List: %v", err)
		}
		out := make([]string, 0, len(rows))
		for _, row := range rows {
			out = append(out, row.ID)
		}
		return out
	}

	// Active-only across all conversations excludes expired and revoked rows
	// and stays inside actor+device.
	activeAll := ids(ToolGrantListFilter{ActorID: "actor-a", DeviceID: "device-1", ActiveOnly: true, Now: now})
	if len(activeAll) != 2 {
		t.Fatalf("active list must hold 2 rows, got %v", activeAll)
	}
	if activeAll[0] != sessionRow.ID || activeAll[1] != wsRow.ID {
		t.Fatalf("active list must be newest-first [session, workspace], got %v", activeAll)
	}

	// Conversation filter applies the admission binding rule: the bound
	// SESSION row appears only for its conversation; WORKSPACE rows always do.
	bound := ids(ToolGrantListFilter{
		ActorID: "actor-a", DeviceID: "device-1", ConversationID: "conversation-A",
		ActiveOnly: true, Now: now,
	})
	if len(bound) != 2 {
		t.Fatalf("conversation-A must see session+workspace, got %v", bound)
	}
	otherConv := ids(ToolGrantListFilter{
		ActorID: "actor-a", DeviceID: "device-1", ConversationID: "conversation-B",
		ActiveOnly: true, Now: now,
	})
	if len(otherConv) != 1 || otherConv[0] != wsRow.ID {
		t.Fatalf("conversation-B must see only workspace row, got %v", otherConv)
	}

	// Without active_only the management view includes revoked/expired rows.
	allRows := ids(ToolGrantListFilter{ActorID: "actor-a", DeviceID: "device-1", Now: now})
	if len(allRows) != 4 {
		t.Fatalf("unfiltered list must include 4 rows, got %v", allRows)
	}

	// Device and actor isolation.
	if got := ids(ToolGrantListFilter{ActorID: "actor-a", DeviceID: "device-2", ActiveOnly: true, Now: now}); len(got) != 1 {
		t.Fatalf("device-2 list must hold its own grant, got %v", got)
	}
	if got := ids(ToolGrantListFilter{ActorID: "actor-b", DeviceID: "device-1", ActiveOnly: true, Now: now}); len(got) != 1 {
		t.Fatalf("actor-b must only see its own grant, got %v", got)
	}

	// Empty identity fails closed.
	if rows, err := store.List(ToolGrantListFilter{ActorID: "", DeviceID: "device-1", Now: now}); err != nil || rows != nil {
		t.Fatalf("empty actor must return nil rows, rows=%v err=%v", rows, err)
	}
}

func TestToolGrantStoreRevokeOwnerAndIdempotency(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	grant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file", Capability: "filesystem.write",
		ResourceRef: "res-1", DeviceID: "device-1",
	}
	row, err := store.Put("actor-a", "device-1", "dec-1", "batch", "", "", grant, nil)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := store.Revoke("", "actor-a", now); !errors.Is(err, ErrToolGrantNotFound) {
		t.Fatalf("empty id must be not found, got %v", err)
	}
	if _, err := store.Revoke("missing-id", "actor-a", now); !errors.Is(err, ErrToolGrantNotFound) {
		t.Fatalf("unknown id must be not found, got %v", err)
	}
	if _, err := store.Revoke(row.ID, "actor-b", now); !errors.Is(err, ErrToolGrantNotFound) {
		t.Fatalf("cross-actor revoke must be not found, got %v", err)
	}

	updated, err := store.Revoke(row.ID, "actor-a", now)
	if err != nil || !updated {
		t.Fatalf("owner revoke: updated=%v err=%v", updated, err)
	}
	// Idempotent replay: no transition, no error, row stays revoked.
	updated, err = store.Revoke(row.ID, "actor-a", now.Add(time.Second))
	if err != nil || updated {
		t.Fatalf("idempotent replay: updated=%v err=%v", updated, err)
	}
	var stored AgentToolGrant
	if err := db.First(&stored, "id = ?", row.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != ToolGrantStatusRevoked || stored.RevokedAt == nil {
		t.Fatalf("row must stay revoked with revoked_at, got %+v", stored)
	}
}

func TestAllModelsRegistersAgentToolGrant(t *testing.T) {
	db := newGrantTestDB(t)
	// AllModels must AutoMigrate cleanly on sqlite (registration contract).
	if err := db.AutoMigrate(AllModels()...); err != nil {
		t.Fatalf("AllModels migrate: %v", err)
	}
	if !db.Migrator().HasTable(&AgentToolGrant{}) {
		t.Fatal("AgentToolGrant missing from AllModels")
	}
}
