package service

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification"
	ntfapp "github.com/peers-labs/peers-touch/station/app/subserver/notification/application"
	ntfinfra "github.com/peers-labs/peers-touch/station/app/subserver/notification/infrastructure"
	ntf "github.com/peers-labs/peers-touch/station/frame/touch/model/notification"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

const notificationToolInput = `{"observed_revision":1,"updates":[{"category":"NOTIFICATION_CATEGORY_CHAT","enabled":true,"push_enabled":false,"sound_enabled":false}]}`

func notificationToolFixture(t *testing.T) (*gorm.DB, *gorm.DB, *ToolRegistryService, *notification.Bridge) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:notification-%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	repo := ntfinfra.NewGormRepo(db)
	if err := repo.AutoMigrate(); err != nil {
		t.Fatal(err)
	}
	notification.RegisterService(ntfapp.NewService(repo, nil))
	t.Cleanup(func() { notification.RegisterService(nil) })
	bridge := notification.NewBridge()
	registry.RegisterNotificationPreferencesTools(authority.db, bridge)
	if db.Migrator().HasTable(&persistence.ToolCall{}) ||
		authority.db.Migrator().HasTable(&ntfinfra.PreferenceModel{}) {
		t.Fatal("preference and Agent truth crossed databases")
	}
	return authority.db, db, registry, bridge
}

func approvedNotificationTool(t *testing.T, db *gorm.DB, key, raw string) *domain.ToolCallMeta {
	t.Helper()
	meta := approvedSkillTool(t, db, "notification_preferences_update", key, raw)
	if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", key).Updates(map[string]interface{}{
		"replay_policy":            model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY,
		"external_idempotency_key": stationResourceCommandKey(meta.ActorID, key),
	}).Error; err != nil {
		t.Fatal(err)
	}
	return meta
}

func notificationToolResult(t *testing.T, result *domain.ToolResult) *ntf.UpdateNotificationPreferencesResponse {
	t.Helper()
	response := &ntf.UpdateNotificationPreferencesResponse{}
	if result == nil || result.IsError {
		t.Fatalf("settings tool failed: %+v", result)
	}
	if err := protojson.Unmarshal([]byte(result.Content), response); err != nil {
		t.Fatal(err)
	}
	return response
}

func TestNotificationPreferencesToolOriginalOwnerAndReplay(t *testing.T) {
	db, _, registry, bridge := notificationToolFixture(t)
	meta := approvedNotificationTool(t, db, "settings", notificationToolInput)
	result := registry.Dispatch(context.Background(), meta, "notification_preferences_update", notificationToolInput)
	receipt := notificationToolResult(t, result)
	if receipt.Outcome != ntf.NotificationPreferencesUpdateOutcome_NOTIFICATION_PREFERENCES_UPDATE_OUTCOME_APPLIED ||
		receipt.Snapshot.NotificationPreferencesRevision != 2 {
		t.Fatal("settings did not commit original revision")
	}
	current, err := bridge.GetPreferences(context.Background(), meta.ActorID)
	if err != nil || !proto.Equal(current.Snapshot, receipt.Snapshot) {
		t.Fatal("receipt does not match original settings", err)
	}
	later, err := bridge.UpdatePreferences(context.Background(), meta.ActorID, &ntf.UpdateNotificationPreferencesRequest{
		ObservedRevision: 2, Updates: []*ntf.NotificationPreferencePatch{{
			Category: ntf.NotificationCategory_NOTIFICATION_CATEGORY_CHAT, Enabled: false,
		}},
	})
	if err != nil || later.Snapshot.NotificationPreferencesRevision != 3 {
		t.Fatal(err)
	}
	replayed := registry.Dispatch(context.Background(), meta, "notification_preferences_update", notificationToolInput)
	if replayed.IsError || replayed.Content != result.Content {
		t.Fatal("later settings changed the original invocation receipt")
	}
	current, err = bridge.GetPreferences(context.Background(), meta.ActorID)
	if err != nil || !proto.Equal(current.Snapshot, later.Snapshot) {
		t.Fatal("replay rewrote current settings", err)
	}
	other, err := bridge.GetPreferences(context.Background(), "ptid:person:other")
	if err != nil || other.Snapshot.NotificationPreferencesRevision != 1 || !other.Snapshot.Preferences[1].PushEnabled {
		t.Fatal("settings leaked into another account", err)
	}
	read := registry.Dispatch(context.Background(), meta, "notification_preferences_get", `{}`)
	if read.IsError || !strings.Contains(read.Content, `"notificationPreferencesRevision":"3"`) {
		t.Fatal("read returned an old mutation instead of current original settings")
	}
}

func TestNotificationPreferencesToolRecoversEffectBeforeAgentReceipt(t *testing.T) {
	db, resourceDB, registry, bridge := notificationToolFixture(t)
	meta := approvedNotificationTool(t, db, "lost-receipt", notificationToolInput)
	// Reject the Agent effect receipt after the other database commits. This
	// recreates the real cross-database gap without mocking the resource write.
	if err := db.Exec(`CREATE TRIGGER fail_settings_receipt BEFORE UPDATE ON agent_tool_calls
		WHEN NEW.station_receipt_status <> '' BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	lost := registry.Dispatch(context.Background(), meta, "notification_preferences_update", notificationToolInput)
	if !lost.IsError {
		t.Fatal("receipt failure was hidden")
	}
	read, err := bridge.GetPreferences(context.Background(), meta.ActorID)
	if err != nil || read.Snapshot.NotificationPreferencesRevision != 2 {
		t.Fatal("original resource effect did not occur", err)
	}
	if err := db.Exec("DROP TRIGGER fail_settings_receipt").Error; err != nil {
		t.Fatal(err)
	}
	recovered := notificationToolResult(t, registry.Dispatch(context.Background(), meta,
		"notification_preferences_update", notificationToolInput))
	if !proto.Equal(read.Snapshot, recovered.Snapshot) {
		t.Fatal("recovery changed the original effect")
	}
	var count int64
	if err := resourceDB.Model(&ntfinfra.PreferenceMutationReceiptModel{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("recovery created another resource command", err)
	}
	var call persistence.ToolCall
	if err := db.First(&call, "tool_call_id = ?", meta.ToolCallID).Error; err != nil {
		t.Fatal(err)
	}
	if call.Status != persistence.ToolCallStatusPrepared || call.ResultPersisted ||
		call.StationReceiptStatus != persistence.ToolReceiptStatusApplied {
		t.Fatal("resource adapter settled the original Turn")
	}
}

func TestNotificationPreferencesToolRefusesInvalidAndUnapprovedRequests(t *testing.T) {
	for _, change := range []string{"approval", "actor", "agent", "arguments", "key", "claim", "policy", "deadline"} {
		t.Run(change, func(t *testing.T) {
			db, _, registry, bridge := notificationToolFixture(t)
			meta := approvedNotificationTool(t, db, "deny", notificationToolInput)
			updates := map[string]interface{}{}
			switch change {
			case "approval":
				updates["approved"] = false
			case "actor":
				meta.ActorID = "ptid:person:other"
			case "agent":
				meta.AgentID = "missing"
			case "arguments":
				updates["bounded_arguments"] = []byte(`{}`)
			case "key":
				updates["external_idempotency_key"] = "foreign-key"
			case "claim":
				updates["execution_claim_id"] = ""
			case "policy":
				updates["approval_policy"] = "auto"
			case "deadline":
				updates["execution_deadline"] = nil
			}
			if len(updates) > 0 {
				if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", "deny").Updates(updates).Error; err != nil {
					t.Fatal(err)
				}
			}
			if result := registry.Dispatch(context.Background(), meta, "notification_preferences_update", notificationToolInput); !result.IsError {
				t.Fatal("invalid authority executed a settings write")
			}
			read, err := bridge.GetPreferences(context.Background(), "ptid:person:owner")
			if err != nil || read.Snapshot.NotificationPreferencesRevision != 1 {
				t.Fatal("denial modified original settings", err)
			}
		})
	}
	for index, raw := range []string{
		`null`, `{}`, `{"observed_revision":0,"updates":[]}`,
		strings.Replace(notificationToolInput, `"push_enabled":false,`, "", 1),
		strings.Replace(notificationToolInput, `"push_enabled":false`, `"push_enabled":null`, 1),
		strings.Replace(notificationToolInput, `"observed_revision":1`, `"observed_revision":1,"idempotency_key":"model-key"`, 1),
		strings.Replace(notificationToolInput, `"sound_enabled":false`, `"sound_enabled":false,"actor_ptid":"other"`, 1),
		strings.Replace(notificationToolInput, `NOTIFICATION_CATEGORY_CHAT`, `NOTIFICATION_CATEGORY_UNSPECIFIED`, 1),
	} {
		t.Run(fmt.Sprintf("invalid-%d", index), func(t *testing.T) {
			db, _, registry, bridge := notificationToolFixture(t)
			meta := approvedNotificationTool(t, db, "invalid", raw)
			if result := registry.Dispatch(context.Background(), meta, "notification_preferences_update", raw); !result.IsError {
				t.Fatal("invalid patch executed:", raw)
			}
			read, err := bridge.GetPreferences(context.Background(), meta.ActorID)
			if err != nil || read.Snapshot.NotificationPreferencesRevision != 1 {
				t.Fatal("invalid input modified settings", err)
			}
		})
	}
}
