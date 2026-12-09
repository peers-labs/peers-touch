package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

type scheduledRenewalBoundary struct {
	*ToolDispatchService
	onOffline func()
}

func (b *scheduledRenewalBoundary) ResolveQueuedCapabilityAuthority(
	db *gorm.DB, actor, session string, captured []byte,
) (string, error) {
	id, err := b.ToolDispatchService.ResolveQueuedCapabilityAuthority(db, actor, session, captured)
	if errors.Is(err, errQueuedDeviceOffline) && b.onOffline != nil {
		renew := b.onOffline
		b.onOffline = nil
		// Order a real signed renewal between the two authority reads.
		renew()
	}
	return id, err
}

func TestScheduledSameSessionRenewalRetainsAndResumesOriginalOccurrence(t *testing.T) {
	f := newToolDispatchFixture(t)
	db, ctx := f.db, context.Background()
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Agent{ID: "agent-1", Name: "Device",
		OwnerActorPTID: f.actorID, Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentCapabilityBinding{BindingID: "original-binding",
		Ptid: f.actorID, AgentID: "agent-1", CapabilityID: "filesystem.read",
		CapabilityVersion: "1", Enabled: true, Revision: 1}).Error; err != nil {
		t.Fatal(err)
	}
	sessionID := f.session.GetCapabilitySessionId()
	seedQueueWorkspaceGrant(t, f, sessionID)
	admission := newTurnAdmissionServiceWithDB(db)
	admission.SetQueueCapabilityAuthority(f.service)
	admission.now = func() time.Time { return f.now }
	scheduler := NewScheduledJobServiceWithDB(admission, db)
	scheduler.SetClockForTest(func() time.Time { return f.now })
	job, _, err := scheduler.CreateScheduledJob(ctx, f.actorID, &model.CreateScheduledJobRequest{
		AgentId: "agent-1", Name: "Retain device wait", Prompt: "Read original workspace",
		ScheduleKind: model.ScheduledJobScheduleKind_SCHEDULED_JOB_SCHEDULE_KIND_INTERVAL,
		IntervalSec:  60, Enabled: true, ClientCapabilitySessionId: &sessionID,
	})
	if err != nil {
		t.Fatal(err)
	}
	run, err := scheduler.TriggerScheduledJob(ctx, f.actorID, &model.TriggerScheduledJobRequest{
		JobId: job.JobId, IdempotencyKey: "same-session-renewal",
	})
	if err != nil || run.GetTurnId() == "" {
		t.Fatal("original occurrence was not linked", run, err)
	}
	f.setNow(f.session.GetExpiresAt().AsTime().Add(time.Second))
	boundary := &scheduledRenewalBoundary{ToolDispatchService: f.service}
	boundary.onOffline = func() {
		original := f.session
		renew := &model.RenewClientCapabilityLeaseRequest{
			CapabilitySessionId: sessionID, LeaseId: original.GetLeaseId(),
			ExpectedLeaseRevision: original.GetLeaseRevision(),
			CapabilitySetHash:     original.GetCapabilitySetHash(),
			DeviceSigningKeyId:    original.GetDeviceSigningKeyId(),
		}
		f.signRequest(t, renew, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_RENEW_LEASE,
			"scheduled-signed-renewal", 21)
		response, err := f.service.RenewCapabilityLease(ctx, f.actorID, "auth-session-1", f.deviceID, renew)
		if err != nil || response.GetLease().GetCapabilitySessionId() != sessionID ||
			!response.GetLease().GetExpiresAt().AsTime().After(f.now) {
			t.Fatal("same-session signed renewal failed", response, err)
		}
	}
	admission.SetQueueCapabilityAuthority(boundary)
	if next, err := admission.AdmitNext(ctx, f.actorID, job.ConversationId); err != nil || next != nil {
		t.Fatal("renewal did not request fresh preflight", next, err)
	}
	scheduler.recoverScheduledRuns(ctx)
	var turn persistence.AgentTurn
	var storedRun persistence.ScheduledJobRun
	if err := db.First(&turn, "id = ?", run.TurnId).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.First(&storedRun, "id = ?", run.RunId).Error; err != nil {
		t.Fatal(err)
	}
	if turn.Status != string(domain.TurnStatusQueued) || storedRun.Status != scheduledRunStatusPending {
		t.Fatal("transient preflight absence consumed the original occurrence after renewal")
	}
	next, err := admission.AdmitNext(ctx, f.actorID, job.ConversationId)
	if err != nil || next == nil || next.Admission.TurnId != run.TurnId {
		t.Fatal("renewed device did not resume the original Turn", next, err)
	}
	scheduler.recoverScheduledRuns(ctx)
	if err := db.First(&storedRun, "id = ?", run.RunId).Error; err != nil ||
		storedRun.Status != scheduledRunStatusRunning || storedRun.TurnID != run.TurnId {
		t.Fatal("renewal recovery changed original scheduled identity", err)
	}
}
