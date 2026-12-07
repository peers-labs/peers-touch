package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/provisioning"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
)

type failedAccountManager struct{ provisioningManager }

func (failedAccountManager) Poll(context.Context, string) *provisioning.PollResult {
	return &provisioning.PollResult{Status: provisioning.StatusError, Error: "read enterprise authentication policy: code=9499"}
}

type accountRestoreManager struct {
	provisioningManager
	starts []provisioning.StartOptions
}

func (m *accountRestoreManager) Start(_ context.Context, _, _, _ string, options ...provisioning.StartOptions) (*provisioning.QRStart, error) {
	m.starts = append(m.starts, options[0])
	return &provisioning.QRStart{SessionID: "restored-session"}, nil
}

func TestDeveloperLoginUsesEncryptedActorVaultAcrossCoordinatorRestart(t *testing.T) {
	db := automationTestDB(t)
	vault := secret.NewService(db, bindingAuthKEK{})
	ctx := context.Background()
	raw := []byte("server-issued-cookie-value")
	id, err := vault.Put(ctx, secret.PutInput{ActorPTID: "actor-a", Purpose: secret.PurposeChannel, Name: "lark-console-login", Plaintext: raw})
	if err != nil {
		t.Fatal(err)
	}
	var row persistence.ChannelSecret
	if err := db.First(&row, "id = ?", id).Error; err != nil {
		t.Fatal(err)
	}
	if string(row.Ciphertext) == string(raw) {
		t.Fatal("login cookies were stored in plaintext")
	}
	manager := &accountRestoreManager{}
	restarted := NewProvisioningCoordinator(db, manager, secret.NewService(db, bindingAuthKEK{}), nil, nil)
	start, job, err := restarted.Start(ctx, "actor-b", "", "", "", 0, "", AccountLoginOptions{RestoreOnly: true})
	if err != nil || start.SessionID != "" || job != "" || len(manager.starts) != 0 {
		t.Fatalf("another actor restored the login: %+v %s %v", start, job, err)
	}
	start, _, err = restarted.Start(ctx, "actor-a", "", "", "", 0, "", AccountLoginOptions{RestoreOnly: true})
	if err != nil || start.SessionID == "" || string(manager.starts[0].LoginSession) != string(raw) {
		t.Fatalf("coordinator restart lost the actor's login: %+v %v", start, err)
	}
	if _, _, err := restarted.Start(ctx, "actor-a", "", "", "", 0, "", AccountLoginOptions{ForceLogin: true}); err != nil {
		t.Fatal(err)
	}
	if len(manager.starts[1].LoginSession) != 0 {
		t.Fatal("switch account reused the previous login")
	}
	if _, err := vault.Get(ctx, "actor-a", secret.PurposeChannel, id); err == nil {
		t.Fatal("switch account retained the old encrypted login")
	}
}

func TestSubmittedReleaseIdentitySurvivesCoordinatorRestart(t *testing.T) {
	db := automationTestDB(t)
	ctx := context.Background()
	now := time.Now()
	job := persistence.ChannelProvisioningJob{
		ID: "release-job", ActorPTID: "actor", Region: "feishu", AppName: "Bot",
		ProviderAppID: "cli_owned", Status: "wait_admin", Step: "publish", ExpiresAt: now.Add(time.Hour),
	}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}
	manager := &accountRestoreManager{}
	coordinator := NewProvisioningCoordinator(db, manager, nil, nil, nil)
	if _, _, err := coordinator.Start(ctx, job.ActorPTID, "", "", job.Region, 0, job.ID); err != nil {
		t.Fatal(err)
	}
	if err := manager.starts[0].OnIdentity(&provisioning.BotSummary{
		AppID: job.ProviderAppID, AppName: job.AppName, ReleaseVersionID: "submitted-release",
	}); err != nil {
		t.Fatal(err)
	}
	// A pre-release observation cannot erase the already saved version.
	if err := manager.starts[0].OnIdentity(&provisioning.BotSummary{AppID: job.ProviderAppID, AppName: job.AppName}); err != nil {
		t.Fatal(err)
	}
	restartedManager := &accountRestoreManager{}
	restarted := NewProvisioningCoordinator(db, restartedManager, nil, nil, nil)
	if _, _, err := restarted.Start(ctx, job.ActorPTID, "", "", job.Region, 0, job.ID); err != nil {
		t.Fatal(err)
	}
	option := restartedManager.starts[0]
	if option.AppID != job.ProviderAppID || option.ReleaseVersionID != "submitted-release" {
		t.Fatalf("restart lost the setup-owned release: %+v", option)
	}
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

func TestPausedProvisioningDoesNotKeepAnActiveSpinner(t *testing.T) {
	for _, status := range []string{"wait_admin", "wait_identity", "reauth_required", "expired", "cancelled"} {
		t.Run(status, func(t *testing.T) {
			for _, step := range provisioningSteps("permissions", status) {
				if step.Status == "active" {
					t.Fatalf("paused job still executes %s", step.ID)
				}
				if step.ID == "permissions" && step.Status != "waiting" {
					t.Fatalf("recovery step = %s, want waiting", step.Status)
				}
				if step.ID == "publish" && step.Status != "pending" {
					t.Fatal("unexecuted publication was marked complete")
				}
			}
		})
	}
}
