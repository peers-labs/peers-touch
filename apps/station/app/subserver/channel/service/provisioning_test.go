package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/provisioning"
)

type failedAccountManager struct{ provisioningManager }

func (failedAccountManager) Poll(context.Context, string) *provisioning.PollResult {
	return &provisioning.PollResult{Status: provisioning.StatusError, Error: "read enterprise authentication policy: code=9499"}
}

func (failedAccountManager) SnapshotCredential(string) (provisioning.Credential, *provisioning.BotSummary, bool) {
	return provisioning.Credential{}, nil, false
}

func TestAccountLoadFailureDoesNotCompleteApplicationSteps(t *testing.T) {
	db := automationTestDB(t)
	now := time.Now()
	job := persistence.ChannelProvisioningJob{
		ID: "failed-account", ActorPTID: "actor", SessionID: "session",
		Status: "account_loading", Step: "account", ExpiresAt: now.Add(time.Hour),
	}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	coordinator := NewProvisioningCoordinator(db, failedAccountManager{}, nil, nil, nil)
	for i := 0; i < 2; i++ {
		view, err := coordinator.Poll(context.Background(), job.ActorPTID, job.ID, job.SessionID)
		if err != nil {
			t.Fatal(err)
		}
		for _, step := range view.Steps {
			want := "pending"
			if step.ID == "scan" || step.ID == "confirm_identity" {
				want = "complete"
			} else if step.ID == "account" {
				want = "failed"
			}
			if step.Status != want {
				t.Fatalf("poll %d: step %s = %s, want %s", i, step.ID, step.Status, want)
			}
		}
		if view.Bot != nil {
			t.Fatal("account read failure invented an application identity")
		}
	}
}

func TestUnknownProvisioningStepDoesNotClaimCompletion(t *testing.T) {
	for _, step := range provisioningSteps("expired", "expired") {
		if step.Status != "pending" {
			t.Fatalf("unknown progress claimed %s: %s", step.ID, step.Status)
		}
	}
}
