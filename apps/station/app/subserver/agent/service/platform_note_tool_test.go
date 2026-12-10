package service

import (
	"context"
	"fmt"
	"testing"

	noteapplication "github.com/peers-labs/peers-touch/apps/applets/note/service/application"
	noteinfra "github.com/peers-labs/peers-touch/apps/applets/note/service/infrastructure"
	notepb "github.com/peers-labs/peers-touch/apps/applets/note/service/model"
	notestation "github.com/peers-labs/peers-touch/apps/applets/note/service/stationadapter"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func noteToolFixture(t *testing.T) (*gorm.DB, *gorm.DB, *ToolRegistryService, *noteapplication.Service) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:note-tool-%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := notestation.NewBundle(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	registry.RegisterNoteTools(authority.db, func() NoteOwner { return bundle.Service })
	if db.Migrator().HasTable(&persistence.ToolCall{}) || authority.db.Migrator().HasTable(&noteinfra.NoteRecord{}) {
		t.Fatal("original Note and Agent stores crossed ownership")
	}
	return authority.db, db, registry, bundle.Service
}

func approvedNoteTool(t *testing.T, db *gorm.DB, name, key, raw string) *domain.ToolCallMeta {
	t.Helper()
	meta := approvedSkillTool(t, db, name, key, raw)
	if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", key).Updates(map[string]interface{}{
		"replay_policy":            model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY,
		"external_idempotency_key": stationResourceCommandKey(meta.ActorID, key),
	}).Error; err != nil {
		t.Fatal(err)
	}
	return meta
}

func decodeNoteResult(t *testing.T, result *domain.ToolResult, output proto.Message) {
	t.Helper()
	if result == nil || result.IsError {
		t.Fatalf("Note tool failed: %+v", result)
	}
	if err := protojson.Unmarshal([]byte(result.Content), output); err != nil {
		t.Fatal(err)
	}
}

func TestNoteToolOriginalOwnerLostReceiptAndFullLifecycle(t *testing.T) {
	db, resourceDB, registry, owner := noteToolFixture(t)
	ctx := context.Background()
	raw := `{"title":"Approved note","content":"body"}`
	meta := approvedNoteTool(t, db, "applet_note_create", "create-note", raw)
	if err := db.Exec(`CREATE TRIGGER fail_note_agent_receipt BEFORE UPDATE ON agent_tool_calls
		WHEN NEW.station_receipt_status <> '' BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(ctx, meta, "applet_note_create", raw); !result.IsError {
		t.Fatal("lost Agent receipt was hidden")
	}
	page, err := owner.List(ctx, meta.ActorID, &notepb.ListNotesRequest{})
	if err != nil || len(page.Items) != 1 || page.Items[0].Revision != 1 {
		t.Fatal("original Note effect did not commit", page, err)
	}
	if err := db.Exec("DROP TRIGGER fail_note_agent_receipt").Error; err != nil {
		t.Fatal(err)
	}
	created := &notepb.CreateNoteResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, meta, "applet_note_create", raw), created)
	if !proto.Equal(created.Item, page.Items[0]) {
		t.Fatal("recovery did not return exact original Note")
	}
	var notes, commands int64
	resourceDB.Model(&noteinfra.NoteRecord{}).Count(&notes)
	resourceDB.Model(&noteinfra.NoteCommandReceipt{}).Count(&commands)
	if notes != 1 || commands != 1 {
		t.Fatal("recovery duplicated original effect", notes, commands)
	}
	id := created.Item.NoteId
	updateRaw := fmt.Sprintf(`{"note_id":%q,"observed_revision":1,"content":"edited"}`, id)
	updateMeta := approvedNoteTool(t, db, "applet_note_update", "update-note", updateRaw)
	updated := &notepb.UpdateNoteResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, updateMeta, "applet_note_update", updateRaw), updated)
	if updated.Item.Revision != 2 || updated.Item.Content != "edited" {
		t.Fatal("original Note update did not read back", updated)
	}
	replay := &notepb.CreateNoteResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, meta, "applet_note_create", raw), replay)
	if !proto.Equal(created, replay) {
		t.Fatal("later update changed immutable create receipt")
	}
	read := &notepb.GetNoteResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, meta, "applet_note_get", fmt.Sprintf(`{"note_id":%q}`, id)), read)
	if !proto.Equal(read.Item, updated.Item) {
		t.Fatal("read returned receipt instead of current note")
	}
	deleteRaw := fmt.Sprintf(`{"note_id":%q,"observed_revision":2}`, id)
	deleteMeta := approvedNoteTool(t, db, "applet_note_delete", "delete-note", deleteRaw)
	deleted := &notepb.DeleteNoteResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, deleteMeta, "applet_note_delete", deleteRaw), deleted)
	if !deleted.Deleted || deleted.Item.Revision != 3 || deleted.Item.DeletedAt == nil {
		t.Fatal("original Note deletion unconfirmed", deleted)
	}
	restoreRaw := fmt.Sprintf(`{"note_id":%q,"observed_revision":3}`, id)
	restoreMeta := approvedNoteTool(t, db, "applet_note_restore", "restore-note", restoreRaw)
	restored := &notepb.RestoreNoteResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, restoreMeta, "applet_note_restore", restoreRaw), restored)
	if restored.Item.Revision != 4 || restored.Item.DeletedAt != nil {
		t.Fatal("original Note restore unconfirmed", restored)
	}
	staleMeta := approvedNoteTool(t, db, "applet_note_update", "stale-note", updateRaw)
	if result := registry.Dispatch(ctx, staleMeta, "applet_note_update", updateRaw); !result.IsError {
		t.Fatal("stale approved revision changed note")
	}
	after, err := owner.Get(ctx, meta.ActorID, &notepb.GetNoteRequest{NoteId: id})
	if err != nil || !proto.Equal(after.Item, restored.Item) {
		t.Fatal("stale operation changed current Note", err)
	}
	var call persistence.ToolCall
	if err := db.First(&call, "tool_call_id = ?", meta.ToolCallID).Error; err != nil ||
		call.ResultPersisted || call.Status != persistence.ToolCallStatusPrepared {
		t.Fatal("Note adapter settled the original ToolCall", err)
	}
}

func TestNoteToolsRefuseAuthorityAndMalformedArgumentsBeforeEffect(t *testing.T) {
	raw := `{"title":"approved"}`
	for _, change := range []string{"approval", "owner", "arguments", "key", "claim", "deadline", "policy", "resolver"} {
		t.Run(change, func(t *testing.T) {
			db, resourceDB, registry, _ := noteToolFixture(t)
			meta := approvedNoteTool(t, db, "applet_note_create", "denied", raw)
			updates := map[string]interface{}{}
			switch change {
			case "approval":
				updates["approved"] = false
			case "owner":
				meta.ActorID = "ptid:foreign"
			case "arguments":
				updates["bounded_arguments"] = []byte(`{}`)
			case "key":
				updates["external_idempotency_key"] = "foreign"
			case "claim":
				updates["execution_claim_id"] = ""
			case "deadline":
				updates["execution_deadline"] = nil
			case "policy":
				updates["approval_policy"] = "auto"
			case "resolver":
				registry.RegisterNoteTools(db, func() NoteOwner { return nil })
			}
			if len(updates) > 0 {
				if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", "denied").Updates(updates).Error; err != nil {
					t.Fatal(err)
				}
			}
			if result := registry.Dispatch(context.Background(), meta, "applet_note_create", raw); !result.IsError {
				t.Fatal("invalid authority executed Note mutation")
			}
			var count int64
			resourceDB.Model(&noteinfra.NoteRecord{}).Count(&count)
			if count != 0 {
				t.Fatal("denial created a Note", count)
			}
		})
	}
	for index, input := range []string{`null`, `[]`, `{}`, `{"title":null}`, `{"title":"x","owner_ptid":"other"}`,
		`{"title":"x","idempotency_key":"model-key"}`, `{"title":"x","query":"wrong"}`, `{"title":" "}`,
		`{"title":"x"} {}`, `{"note_id":"id","title":"x"}`} {
		t.Run(fmt.Sprintf("input-%d", index), func(t *testing.T) {
			db, resourceDB, registry, _ := noteToolFixture(t)
			meta := approvedNoteTool(t, db, "applet_note_create", "invalid", input)
			if result := registry.Dispatch(context.Background(), meta, "applet_note_create", input); !result.IsError {
				t.Fatal("invalid Note input executed")
			}
			var count int64
			resourceDB.Model(&noteinfra.NoteRecord{}).Count(&count)
			if count != 0 {
				t.Fatal("invalid arguments created a Note")
			}
		})
	}
}

func TestNoteToolsBoundedOriginalReadsAndForeignIsolation(t *testing.T) {
	db, _, registry, owner := noteToolFixture(t)
	ctx := context.Background()
	for i := 0; i < 5; i++ {
		if _, err := owner.Create(ctx, "ptid:person:owner", &notepb.CreateNoteRequest{Title: fmt.Sprintf("needle-%d", i)}); err != nil {
			t.Fatal(err)
		}
	}
	foreign, err := owner.Create(ctx, "ptid:other", &notepb.CreateNoteRequest{Title: "needle-foreign"})
	if err != nil {
		t.Fatal(err)
	}
	meta := approvedNoteTool(t, db, "applet_note_create", "reads", `{"title":"unused"}`)
	page := &notepb.ListNotesResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, meta, "applet_note_list", `{}`), page)
	if len(page.Items) != 3 || page.NextPageToken != "3" {
		t.Fatal("list did not use original bounded pagination", page)
	}
	search := &notepb.SearchNotesResponse{}
	decodeNoteResult(t, registry.Dispatch(ctx, meta, "applet_note_search", `{"query":"needle","page_token":"3"}`), search)
	if len(search.Items) != 2 || search.NextPageToken != "" {
		t.Fatal("search did not preserve original page and actor", search)
	}
	if result := registry.Dispatch(ctx, meta, "applet_note_get",
		fmt.Sprintf(`{"note_id":%q,"include_deleted":true}`, foreign.Item.NoteId)); !result.IsError {
		t.Fatal("foreign note read succeeded")
	}
	for _, raw := range []string{`{"page_size":4}`, `{"page_size":0}`, `{"page_token":"-1"}`, `{"owner_ptid":"other"}`} {
		if result := registry.Dispatch(ctx, meta, "applet_note_list", raw); !result.IsError {
			t.Fatal("invalid Note page executed", raw)
		}
	}
}
