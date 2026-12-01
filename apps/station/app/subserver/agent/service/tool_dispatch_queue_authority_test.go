package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func seedQueueWorkspaceGrant(t *testing.T, f toolDispatchFixture, sessionID string) {
	t.Helper()
	if err := f.db.Create(&persistence.ClientCapabilityResourceGrant{
		SessionID: sessionID, ActorID: f.actorID, DeviceID: f.deviceID,
		CapabilityID: "filesystem.read", ResourceRef: "original-workspace",
		PermissionGrantID: "original-grant", IntegrityHash: "original-integrity",
		ExpiresAt: f.now.Add(time.Hour), CreatedAt: f.now, UpdatedAt: f.now,
	}).Error; err != nil {
		t.Fatal(err)
	}
}

func registerQueueReplacement(t *testing.T, f *toolDispatchFixture) string {
	t.Helper()
	f.setNow(f.now.Add(time.Second))
	seedLiveActorSession(t, f.db, "queue-new-auth", f.now)
	request := &model.RegisterClientCapabilityLeaseRequest{
		Advertisement: &model.ClientCapabilityAdvertisement{
			AdvertisementId: "queue-new-advertisement", DeviceId: f.deviceID,
			DeviceSigningKeyId: proofTestSigningKeyID,
			Platform:           model.ClientPlatform_CLIENT_PLATFORM_DESKTOP, ConnectionId: "queue-new-connection",
			Capabilities: proto.Clone(f.session).(*model.ClientCapabilityLease).GetCapabilities(),
		},
	}
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REGISTER_LEASE,
		"queue-new-register", 2)
	response, err := f.service.RegisterCapabilityLease(context.Background(), f.actorID,
		"queue-new-auth", f.deviceID, request)
	if err != nil {
		t.Fatal(err)
	}
	sessionID := response.GetLease().GetCapabilitySessionId()
	seedQueueWorkspaceGrant(t, *f, sessionID)
	return sessionID
}

func TestQueuedCapabilityAuthorityRetainsExactScope(t *testing.T) {
	for _, scenario := range []string{
		"same-session", "worker-reopen", "changed-original-workspace", "changed-new-workspace",
		"other-actor", "other-device", "other-key", "other-capabilities", "new-parent-revoked",
		"expired-new-lease", "admin-revoked", "key-revoked", "logout", "station-switch", "historical-queue",
	} {
		t.Run(scenario, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			oldID := f.session.GetCapabilitySessionId()
			seedQueueWorkspaceGrant(t, f, oldID)
			snapshot, err := f.service.CaptureQueuedCapabilityAuthority(f.db, f.actorID, oldID)
			if err != nil {
				t.Fatal(err)
			}
			want := oldID
			if scenario == "changed-original-workspace" {
				if err := f.db.Model(&persistence.ClientCapabilityResourceGrant{}).
					Where("session_id = ?", oldID).Update("resource_ref", "different-folder").Error; err != nil {
					t.Fatal(err)
				}
				want = ""
			} else if scenario != "same-session" {
				if err := f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", oldID).
					Updates(map[string]interface{}{"revoked_at": f.now, "revoke_reason": 3}).Error; err != nil {
					t.Fatal(err)
				}
				newID := registerQueueReplacement(t, &f)
				want = newID
				updates := map[string]interface{}{}
				switch scenario {
				case "changed-new-workspace":
					if err := f.db.Model(&persistence.ClientCapabilityResourceGrant{}).
						Where("session_id = ?", newID).Update("permission_grant_id", "another-grant").Error; err != nil {
						t.Fatal(err)
					}
				case "other-actor":
					updates["actor_id"] = "ptid:another"
				case "other-device":
					updates["device_id"] = "another-device"
				case "other-key":
					updates["device_signing_key_id"] = "another-key"
				case "other-capabilities":
					updates["capability_set_hash"] = "another-set"
				case "new-parent-revoked":
					if err := f.db.Model(&persistence.ActorSessionLiveness{}).
						Where("session_id = ?", "queue-new-auth").Update("revoked", true).Error; err != nil {
						t.Fatal(err)
					}
				case "expired-new-lease":
					updates["expires_at"] = f.now.Add(-time.Second)
				case "admin-revoked", "key-revoked", "logout", "station-switch":
					reasons := map[string]int{"admin-revoked": 5, "key-revoked": 4, "logout": 1, "station-switch": 2}
					if err := f.db.Model(&persistence.ClientCapabilityLease{}).
						Where("session_id = ?", oldID).Update("revoke_reason", reasons[scenario]).Error; err != nil {
						t.Fatal(err)
					}
				case "historical-queue":
					snapshot = nil
				}
				if len(updates) > 0 {
					if err := f.db.Model(&persistence.ClientCapabilityLease{}).
						Where("session_id = ?", newID).Updates(updates).Error; err != nil {
						t.Fatal(err)
					}
				}
				if scenario != "worker-reopen" {
					want = ""
				}
			}
			selected, err := f.service.ResolveQueuedCapabilityAuthority(f.db, f.actorID, oldID, snapshot)
			if want == "" {
				if err == nil || selected != "" {
					t.Fatalf("scope change selected %q without rejection: %v", selected, err)
				}
			} else if err != nil || selected != want {
				t.Fatalf("selected=%q want=%q err=%v", selected, want, err)
			}
			if scenario == "worker-reopen" {
				active, err := f.service.GetActiveCapabilitySession(context.Background(), f.actorID, oldID)
				if err != nil || active != nil {
					t.Fatalf("replacement revived old lease: %+v %v", active, err)
				}
			}
		})
	}
}

func TestQueuedPromotionReauthorizesWithoutReplacingAdmission(t *testing.T) {
	f := newToolDispatchFixture(t)
	db := f.db
	if err := db.AutoMigrate(&persistence.TurnQueueEntry{}, &persistence.AgentTurnAmendment{}, &persistence.RevisionCommand{}); err != nil {
		t.Fatal(err)
	}
	seedAdmissionConversation(t, db)
	if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-1").
		Update("actor_ptid", f.actorID).Error; err != nil {
		t.Fatal(err)
	}
	s := newTurnAdmissionServiceWithDB(db)
	s.SetQueueCapabilityAuthority(f.service)
	oldID := f.session.GetCapabilitySessionId()
	seedQueueWorkspaceGrant(t, f, oldID)
	first, err := s.Admit(context.Background(), f.actorID, admissionRequest("active", "active"))
	if err != nil {
		t.Fatal(err)
	}
	request := admissionRequest("queued", "original bytes")
	request.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	request.ClientCapabilitySessionId = &oldID
	request.Attachments = []*model.AgentAttachmentRef{{
		AttachmentId: "original-attachment", ObjectRef: "original-owned-object",
		Checksum: "original-checksum", Filename: "original.txt",
	}}
	queued, err := s.Admit(context.Background(), f.actorID, request)
	if err != nil {
		t.Fatal(err)
	}
	var before persistence.TurnQueueEntry
	if err := db.First(&before, "id = ?", queued.GetQueueEntry().GetQueueEntryId()).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", oldID).
		Updates(map[string]interface{}{"revoked_at": f.now, "revoke_reason": 3}).Error; err != nil {
		t.Fatal(err)
	}
	newID := registerQueueReplacement(t, &f)
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", first.GetTurnId()).
		Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	preflightSession := ""
	s.setTestRequestPreflight(func(_ context.Context, _ string, input *model.ExecuteTurnRequest) error {
		preflightSession = input.GetClientCapabilitySessionId()
		if len(input.GetAttachments()) != 1 || !proto.Equal(input.GetAttachments()[0], request.GetAttachments()[0]) {
			t.Fatal("promotion changed attachments before ordinary admission validation")
		}
		return nil
	})
	admitted, err := s.AdmitNext(context.Background(), f.actorID, "conversation-1")
	if err != nil || admitted == nil {
		t.Fatalf("promote: %+v %v", admitted, err)
	}
	if admitted.Admission.GetTurnId() != queued.GetTurnId() || preflightSession != newID ||
		admitted.Request.GetClientCapabilitySessionId() != newID || admitted.Request.GetUserInput() != request.GetUserInput() {
		t.Fatalf("fresh authority changed original work: %+v %q", admitted, preflightSession)
	}
	var after persistence.TurnQueueEntry
	if err := db.First(&after, "id = ?", before.ID).Error; err != nil {
		t.Fatal(err)
	}
	if after.QueueSequence != before.QueueSequence || after.AdmittedTurnID != before.AdmittedTurnID ||
		after.ClientCapabilitySessionID != oldID || after.ClientIdempotencyKey != before.ClientIdempotencyKey ||
		after.AdmissionPayloadHash != before.AdmissionPayloadHash || string(after.RequestPayload) != string(before.RequestPayload) {
		t.Fatal("promotion replaced original enqueue identity")
	}
	var attempts int64
	if err := db.Model(&persistence.TurnAttempt{}).Count(&attempts).Error; err != nil || attempts != 0 {
		t.Fatalf("authority selection dispatched an attempt: %d %v", attempts, err)
	}
}

var _ queuedCapabilityAuthorityResolver = (*ToolDispatchService)(nil)

func TestQueuedCapabilityAuthorityNeverFallsBackToSupersededLiveLease(t *testing.T) {
	for _, scenario := range []string{"same-workspace", "sandbox", "other-workspace", "other-key", "other-capabilities"} {
		t.Run(scenario, func(t *testing.T) {
			f := newToolDispatchFixture(t)
			oldID := f.session.GetCapabilitySessionId()
			seedQueueWorkspaceGrant(t, f, oldID)
			captured, err := f.service.CaptureQueuedCapabilityAuthority(f.db, f.actorID, oldID)
			if err != nil {
				t.Fatal(err)
			}
			// Keep the original lease live, as happens during a visible folder
			// change. A newer declaration must control queue promotion.
			newID := registerQueueReplacement(t, &f)
			switch scenario {
			case "sandbox":
				err = f.db.Where("session_id = ?", newID).
					Delete(&persistence.ClientCapabilityResourceGrant{}).Error
			case "other-workspace":
				err = f.db.Model(&persistence.ClientCapabilityResourceGrant{}).
					Where("session_id = ?", newID).Update("resource_ref", "other-folder").Error
			case "other-key":
				err = f.db.Model(&persistence.ClientCapabilityLease{}).
					Where("session_id = ?", newID).Update("device_signing_key_id", "other-key").Error
			case "other-capabilities":
				err = f.db.Model(&persistence.ClientCapabilityLease{}).
					Where("session_id = ?", newID).Update("capability_set_hash", "other-set").Error
			}
			if err != nil {
				t.Fatal(err)
			}
			selected, err := f.service.ResolveQueuedCapabilityAuthority(f.db, f.actorID, oldID, captured)
			if scenario == "same-workspace" {
				if err != nil || selected != newID {
					t.Fatalf("latest equivalent lease = %q, %v", selected, err)
				}
			} else if err == nil || selected != "" {
				t.Fatalf("withdrawn scope fell back to %q: %v", selected, err)
			}
		})
	}
}
