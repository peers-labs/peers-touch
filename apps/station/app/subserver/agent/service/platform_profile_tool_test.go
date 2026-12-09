package service

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/touch/actor"
	actorpb "github.com/peers-labs/peers-touch/station/frame/touch/model"
	actordb "github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

const profileToolInput = `{"observed_revision":1,"display_name":"My new name","note":"","timezone":"Asia/Shanghai"}`

func profileToolFixture(t *testing.T) (*gorm.DB, *gorm.DB, *ToolRegistryService, *actor.ProfileOwner) {
	t.Helper()
	authority, registry := capabilityToolFixture(t)
	rds, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:profile-%s?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := rds.AutoMigrate(&actordb.Actor{}, &actordb.ActorTouchMeta{}, &actordb.ActorProfileMutationReceipt{}); err != nil {
		t.Fatal(err)
	}
	record := actordb.Actor{PTID: "ptid:person:owner", Namespace: "peers", PreferredUsername: "owner",
		Name: "Original name", Summary: "Original bio", Origin: actor.OriginLocal, Kind: "p",
		FederatedHandle: "owner@station.test", Url: "https://station.test/users/owner"}
	if err := rds.Create(&record).Error; err != nil {
		t.Fatal(err)
	}
	if err := rds.Create(&actordb.ActorTouchMeta{ActorID: record.ID, ProfileRevision: 1}).Error; err != nil {
		t.Fatal(err)
	}
	owner := actor.NewProfileOwner(rds)
	registry.RegisterPersonalProfileTools(authority.db, owner)
	if rds.Migrator().HasTable(&persistence.ToolCall{}) || authority.db.Migrator().HasTable(&actordb.Actor{}) {
		t.Fatal("profile and Agent resource truth crossed databases")
	}
	return authority.db, rds, registry, owner
}

func approvedProfileTool(t *testing.T, db *gorm.DB, key, raw string) *domain.ToolCallMeta {
	t.Helper()
	meta := approvedSkillTool(t, db, "personal_profile_update", key, raw)
	if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", key).Updates(map[string]interface{}{
		"replay_policy":            model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY,
		"external_idempotency_key": stationResourceCommandKey(meta.ActorID, key),
	}).Error; err != nil {
		t.Fatal(err)
	}
	return meta
}

func profileToolResult(t *testing.T, result *domain.ToolResult) *actorpb.UpdateProfileResponse {
	t.Helper()
	if result == nil || result.IsError {
		t.Fatalf("profile tool failed: %+v", result)
	}
	response := &actorpb.UpdateProfileResponse{}
	if err := protojson.Unmarshal([]byte(result.Content), response); err != nil {
		t.Fatal(err)
	}
	return response
}

func TestPersonalProfileToolOriginalOwnerAndLostAgentReceipt(t *testing.T) {
	db, resourceDB, registry, owner := profileToolFixture(t)
	meta := approvedProfileTool(t, db, "profile", profileToolInput)
	if err := db.Exec(`CREATE TRIGGER fail_profile_tool_receipt BEFORE UPDATE ON agent_tool_calls
		WHEN NEW.station_receipt_status <> '' BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	lost := registry.Dispatch(context.Background(), meta, "personal_profile_update", profileToolInput)
	if !lost.IsError {
		t.Fatal("Agent receipt failure was hidden")
	}
	current, err := owner.GetProfile(context.Background(), meta.ActorID)
	if err != nil || current.ProfileRevision != 2 || current.DisplayName != "My new name" || current.Note != "" {
		t.Fatal("original profile did not commit the exact effect", current, err)
	}
	if err := db.Exec("DROP TRIGGER fail_profile_tool_receipt").Error; err != nil {
		t.Fatal(err)
	}
	recovered := profileToolResult(t, registry.Dispatch(context.Background(), meta, "personal_profile_update", profileToolInput))
	if recovered.Outcome != actorpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_APPLIED || !proto.Equal(current, recovered.Profile) {
		t.Fatal("recovery rewrote the original effect")
	}
	laterName := "Later name"
	later, err := owner.UpdateProfile(context.Background(), meta.ActorID, "later",
		&actorpb.UpdateProfileRequest{ObservedRevision: 2, DisplayName: &laterName})
	if err != nil || later.Profile.ProfileRevision != 3 {
		t.Fatal(err)
	}
	replay := profileToolResult(t, registry.Dispatch(context.Background(), meta, "personal_profile_update", profileToolInput))
	if !proto.Equal(recovered, replay) {
		t.Fatal("later changes altered the immutable tool receipt")
	}
	read := registry.Dispatch(context.Background(), meta, "personal_profile_get", `{}`)
	profile := &actorpb.ActorProfile{}
	if read.IsError || protojson.Unmarshal([]byte(read.Content), profile) != nil || !proto.Equal(profile, later.Profile) {
		t.Fatal("read returned an old receipt instead of the current original profile")
	}
	var count int64
	resourceDB.Model(&actordb.ActorProfileMutationReceipt{}).Count(&count)
	if count != 2 {
		t.Fatal("recovery created an extra profile command", count)
	}
	var call persistence.ToolCall
	if err := db.First(&call, "tool_call_id = ?", meta.ToolCallID).Error; err != nil ||
		call.ResultPersisted || call.Status != persistence.ToolCallStatusPrepared {
		t.Fatal("resource adapter settled the original ToolCall", err)
	}
}

func TestPersonalProfileToolRefusesUnapprovedAndInvalidInput(t *testing.T) {
	for _, change := range []string{"approval", "owner", "arguments", "key", "claim", "deadline", "policy"} {
		t.Run(change, func(t *testing.T) {
			db, _, registry, owner := profileToolFixture(t)
			meta := approvedProfileTool(t, db, "deny", profileToolInput)
			updates := map[string]interface{}{}
			switch change {
			case "approval":
				updates["approved"] = false
			case "owner":
				meta.ActorID = "ptid:other"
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
			}
			if len(updates) != 0 {
				if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", "deny").Updates(updates).Error; err != nil {
					t.Fatal(err)
				}
			}
			if result := registry.Dispatch(context.Background(), meta, "personal_profile_update", profileToolInput); !result.IsError {
				t.Fatal("invalid authority modified a personal profile")
			}
			current, err := owner.GetProfile(context.Background(), "ptid:person:owner")
			if err != nil || current.ProfileRevision != 1 {
				t.Fatal("denial changed the original profile", err)
			}
		})
	}
	for index, raw := range []string{`null`, `{}`, `{"observed_revision":1}`, `{"observed_revision":1,"note":null}`,
		`{"observed_revision":1,"display_name":" "}`, `{"observed_revision":1,"timezone":"../../etc/passwd"}`,
		`{"observed_revision":1,"timezone":"Local"}`,
		`{"observed_revision":1,"note":"","actor_ptid":"other"}`, `{"observed_revision":1,"note":"","idempotency_key":"model-key"}`,
		`{"observed_revision":1,"avatar":"https://example.test/avatar"}`, `{"observed_revision":1,"note":"` + strings.Repeat("a", 4097) + `"}`,
	} {
		t.Run(fmt.Sprintf("invalid-%d", index), func(t *testing.T) {
			db, _, registry, owner := profileToolFixture(t)
			meta := approvedProfileTool(t, db, "invalid", raw)
			if result := registry.Dispatch(context.Background(), meta, "personal_profile_update", raw); !result.IsError {
				t.Fatal("invalid profile input executed")
			}
			current, err := owner.GetProfile(context.Background(), meta.ActorID)
			if err != nil || current.ProfileRevision != 1 {
				t.Fatal("invalid input modified the original profile", err)
			}
		})
	}
}
