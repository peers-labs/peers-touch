package persistence

import (
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// TestAgentToolGrantResourceColumnAndMigration ensures the additive 023
// column exists under sqlite AutoMigrate and maps to the domain object.
func TestAgentToolGrantResourceColumnAndMigration(t *testing.T) {
	db := newGrantTestDB(t)
	if !db.Migrator().HasColumn(&AgentToolGrant{}, "resource_ref") {
		t.Fatal("sqlite AutoMigrate must create agent_tool_grants.resource_ref")
	}
	if !db.Migrator().HasIndex(&AgentToolGrant{}, "idx_agent_tool_grants_actor_resource") {
		t.Fatal("resource lookup index must be created")
	}
}

// TestAgentToolGrantWorkspaceRefColumnAndMigration ensures the additive 026
// column/index exist under sqlite AutoMigrate and that the startup migration
// adds them to a legacy table and stays idempotent on re-run.
func TestAgentToolGrantWorkspaceRefColumnAndMigration(t *testing.T) {
	db := newGrantTestDB(t)
	if !db.Migrator().HasColumn(&AgentToolGrant{}, "workspace_ref") {
		t.Fatal("sqlite AutoMigrate must create agent_tool_grants.workspace_ref")
	}
	if !db.Migrator().HasIndex(&AgentToolGrant{}, "idx_agent_tool_grants_actor_workspace") {
		t.Fatal("workspace lookup index must be created")
	}
	if err := MigrateToolGrantWorkspaceRefColumns(db); err != nil {
		t.Fatalf("startup migration must be idempotent on migrated schema: %v", err)
	}

	// A separate database whose agent_tool_grants table predates migration 026.
	legacyDB, err := gorm.Open(sqlite.Open("file:agent-tool-grants-legacy-ws?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open legacy sqlite: %v", err)
	}
	if err := legacyDB.Exec("CREATE TABLE agent_tool_grants (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL DEFAULT '')").Error; err != nil {
		t.Fatalf("create legacy table: %v", err)
	}
	if err := MigrateToolGrantWorkspaceRefColumns(legacyDB); err != nil {
		t.Fatalf("startup migration must add workspace_ref to legacy table: %v", err)
	}
	if !legacyDB.Migrator().HasColumn(&AgentToolGrant{}, "workspace_ref") {
		t.Fatal("legacy table must gain workspace_ref")
	}
	if !legacyDB.Migrator().HasIndex(&AgentToolGrant{}, "idx_agent_tool_grants_actor_workspace") {
		t.Fatal("legacy table must gain the workspace index")
	}
	if err := MigrateToolGrantWorkspaceRefColumns(legacyDB); err != nil {
		t.Fatalf("startup migration must be idempotent on legacy schema: %v", err)
	}
}

// TestActiveForWorkspaceAcrossCapabilitiesAndIsolation verifies folder-level
// grants load by shared permission_grant_id even when resource_ref differs
// per capability, while ActiveForResource keeps the exact resource domain.
func TestActiveForWorkspaceAcrossCapabilitiesAndIsolation(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	newFolderGrant := func(resourceRef, workspaceRef string) intervention.Grant {
		return intervention.Grant{
			Scope: intervention.ScopeWorkspace, Family: "file",
			Capability: "local_file_read", ResourceRef: resourceRef,
			DeviceID: "device-1", WorkspaceRef: workspaceRef,
		}
	}
	if _, err := store.Put("actor-1", "device-1", "dec-read", "batch-1", "",
		"", newFolderGrant("wks-read", "pgrant-wks-1"), nil); err != nil {
		t.Fatalf("put read folder grant: %v", err)
	}
	writeGrant := newFolderGrant("wks-write", "pgrant-wks-1")
	writeGrant.Capability = "local_file_write"
	if _, err := store.Put("actor-1", "device-1", "dec-write", "batch-1", "",
		"", writeGrant, nil); err != nil {
		t.Fatalf("put write folder grant: %v", err)
	}
	if _, err := store.Put("actor-1", "device-1", "dec-other", "batch-2", "",
		"", newFolderGrant("wks-other", "pgrant-wks-2"), nil); err != nil {
		t.Fatalf("put other folder grant: %v", err)
	}
	if _, err := store.Put("actor-1", "device-2", "dec-dev", "batch-3", "",
		"", newFolderGrant("wks-read", "pgrant-wks-1"), nil); err != nil {
		t.Fatalf("put other device grant: %v", err)
	}
	// A SESSION row shares the workspace folder identity field semantics but
	// leaves workspace_ref empty; it must stay out of folder lookups.
	sessionGrant := intervention.Grant{
		Scope: intervention.ScopeSession, Family: "file",
		Capability: "local_file_read", ResourceRef: "wks-read",
		DeviceID: "device-1", Fingerprint: "filefp-target",
	}
	if _, err := store.Put("actor-1", "device-1", "dec-session", "batch-1", "",
		"conversation-A", sessionGrant, nil); err != nil {
		t.Fatalf("put session grant: %v", err)
	}

	// Folder lookup spans both capability resource_refs and conversations.
	rows, err := store.ActiveForWorkspace("actor-1", "device-1", "pgrant-wks-1", "conversation-A", now)
	if err != nil {
		t.Fatalf("ActiveForWorkspace: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("want 2 cross-capability folder rows, got %d", len(rows))
	}
	for _, row := range rows {
		if row.WorkspaceRef != "pgrant-wks-1" || row.DeviceID != "device-1" {
			t.Fatalf("folder row must carry shared identity/device: %+v", row)
		}
	}
	rows, err = store.ActiveForWorkspace("actor-1", "device-1", "pgrant-wks-1", "conversation-Z", now)
	if err != nil || len(rows) != 2 {
		t.Fatalf("folder WORKSPACE must cross conversations: rows=%d err=%v", len(rows), err)
	}
	// Empty conversation still loads unbound WORKSPACE rows.
	rows, err = store.ActiveForWorkspace("actor-1", "device-1", "pgrant-wks-1", "", now)
	if err != nil || len(rows) != 2 {
		t.Fatalf("empty conversation wants 2 folder rows: rows=%d err=%v", len(rows), err)
	}
	// Identity/device isolation.
	if rows, err := store.ActiveForWorkspace("actor-1", "device-1", "pgrant-wks-2", "conv", now); err != nil || len(rows) != 1 {
		t.Fatalf("other folder wants 1 row: rows=%d err=%v", len(rows), err)
	}
	if rows, err := store.ActiveForWorkspace("actor-1", "device-2", "pgrant-wks-1", "conv", now); err != nil || len(rows) != 1 {
		t.Fatalf("other device wants its own row: rows=%d err=%v", len(rows), err)
	}
	if rows, err := store.ActiveForWorkspace("actor-1", "", "pgrant-wks-1", "conv", now); err != nil || len(rows) != 0 {
		t.Fatalf("empty device must fail closed: rows=%d err=%v", len(rows), err)
	}
	if rows, err := store.ActiveForWorkspace("actor-1", "device-1", "", "conv", now); err != nil || len(rows) != 0 {
		t.Fatalf("empty workspace ref must fail closed: rows=%d err=%v", len(rows), err)
	}

	// The exact-resource query must not be widened by folder identity: the
	// write capability's ref returns only its own row (no cross-capability
	// folder rows, no SESSION row unless conversation-bound).
	exact, err := store.ActiveForResource("actor-1", "device-1", "wks-write", "conversation-A", now)
	if err != nil || len(exact) != 1 || exact[0].ResourceRef != "wks-write" {
		t.Fatalf("ActiveForResource must stay exact, rows=%d err=%v", len(exact), err)
	}
	readExact, err := store.ActiveForResource("actor-1", "device-1", "wks-read", "conversation-A", now)
	if err != nil || len(readExact) != 2 {
		t.Fatalf("read ref wants folder + SESSION rows, got %d err=%v", len(readExact), err)
	}

	// ToDomain carries the folder identity.
	domain := rows[0].ToDomain()
	if domain.WorkspaceRef != "pgrant-wks-1" || domain.DeviceID != "device-1" {
		t.Fatalf("ToDomain lost workspace identity: %+v", domain)
	}
}

func TestActiveForResourceConversationBindingAndIsolation(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()

	newOpaqueGrant := func(resourceRef, scope, conversation string) intervention.Grant {
		return intervention.Grant{
			Scope:       intervention.Scope(scope),
			Family:      "file",
			Capability:  "local_file_write",
			ResourceRef: resourceRef,
			DeviceID:    "device-1",
			Fingerprint: "filefp-target",
		}
	}
	if _, err := store.Put("actor-1", "device-1", "dec-s", "batch-1", "",
		"conversation-A", newOpaqueGrant("wks-1", "SESSION", "conversation-A"), nil); err != nil {
		t.Fatalf("put session: %v", err)
	}
	if _, err := store.Put("actor-1", "device-1", "dec-w", "batch-1", "",
		"", newOpaqueGrant("wks-1", "WORKSPACE", ""), nil); err != nil {
		t.Fatalf("put workspace: %v", err)
	}
	if _, err := store.Put("actor-1", "device-1", "dec-other-res", "batch-2", "",
		"", newOpaqueGrant("wks-2", "WORKSPACE", ""), nil); err != nil {
		t.Fatalf("put other resource: %v", err)
	}
	if _, err := store.Put("actor-1", "device-2", "dec-other-dev", "batch-3", "",
		"", newOpaqueGrant("wks-1", "WORKSPACE", ""), nil); err != nil {
		t.Fatalf("put other device: %v", err)
	}

	ids := func(device, resource, conversation string) []string {
		t.Helper()
		rows, err := store.ActiveForResource("actor-1", device, resource, conversation, now)
		if err != nil {
			t.Fatalf("ActiveForResource: %v", err)
		}
		out := make([]string, 0, len(rows))
		for _, row := range rows {
			if row.ResourceRef != resource || row.DeviceID != device || row.Root != "" {
				t.Fatalf("row leaked identity/root: %+v", row)
			}
			out = append(out, row.ID)
		}
		return out
	}

	// Same conversation: SESSION + WORKSPACE for wks-1/device-1.
	if got := ids("device-1", "wks-1", "conversation-A"); len(got) != 2 {
		t.Fatalf("same conversation wants 2 rows, got %d", len(got))
	}
	// Other conversation: only WORKSPACE, and still the same resource identity.
	if got := ids("device-1", "wks-1", "conversation-B"); len(got) != 1 {
		t.Fatalf("other conversation wants 1 workspace row, got %d", len(got))
	}
	// Empty conversation excludes SESSION fail-closed.
	if got := ids("device-1", "wks-1", ""); len(got) != 1 {
		t.Fatalf("empty conversation wants 1 workspace row, got %d", len(got))
	}
	// Resource and device isolation.
	if got := ids("device-1", "wks-2", "conversation-A"); len(got) != 1 {
		t.Fatalf("other resource must return only its own row, got %d", len(got))
	}
	if got := ids("device-2", "wks-1", "conversation-A"); len(got) != 1 {
		t.Fatalf("other device must return only its own row, got %d", len(got))
	}
	// Empty identifiers fail closed.
	if rows, err := store.ActiveForResource("actor-1", "", "wks-1", "conversation-A", now); err != nil || len(rows) != 0 {
		t.Fatalf("empty device must return no rows, rows=%d err=%v", len(rows), err)
	}
	if rows, err := store.ActiveForResource("actor-1", "device-1", "", "conversation-A", now); err != nil || len(rows) != 0 {
		t.Fatalf("empty resource must return no rows, rows=%d err=%v", len(rows), err)
	}

	// Domain mapping carries the opaque identity and device.
	rows, err := store.ActiveForResource("actor-1", "device-1", "wks-1", "conversation-A", now)
	if err != nil || len(rows) != 2 {
		t.Fatalf("reload: %d %v", len(rows), err)
	}
	for _, row := range rows {
		d := row.ToDomain()
		if d.ResourceRef != "wks-1" || d.DeviceID != "device-1" || d.Root != "" {
			t.Fatalf("ToDomain lost opaque identity: %+v", d)
		}
	}
}

// TestActiveForResourceExcludesExpiredAndRevoked ensures expiry/revocation
// keep applying to opaque rows.
func TestActiveForResourceExcludesExpiredAndRevoked(t *testing.T) {
	db := newGrantTestDB(t)
	store := NewToolGrantStore(db)
	now := time.Now().UTC()
	g := intervention.Grant{
		Scope: intervention.ScopeSession, Family: "file", Capability: "local_file_write",
		ResourceRef: "wks-1", DeviceID: "device-1", Fingerprint: "filefp-1",
	}
	expired := now.Add(-time.Hour)
	if _, err := store.Put("actor-1", "device-1", "dec-exp", "batch", "",
		"conv-1", g, &expired); err != nil {
		t.Fatal(err)
	}
	active, err := store.Put("actor-1", "device-1", "dec-act", "batch", "",
		"conv-1", g, nil)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := store.ActiveForResource("actor-1", "device-1", "wks-1", "conv-1", now)
	if err != nil || len(rows) != 1 || rows[0].ID != active.ID {
		t.Fatalf("only the active row should load, rows=%d err=%v", len(rows), err)
	}
	if updated, err := store.Revoke(active.ID, "actor-1", now); err != nil || !updated {
		t.Fatalf("revoke: updated=%v err=%v", updated, err)
	}
	rows, err = store.ActiveForResource("actor-1", "device-1", "wks-1", "conv-1", now)
	if err != nil || len(rows) != 0 {
		t.Fatalf("revoked row must not load, rows=%d err=%v", len(rows), err)
	}
}
