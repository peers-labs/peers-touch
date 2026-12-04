package provisioning

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestKeylessCreationChecksStationBeforeCreating(t *testing.T) {
	fake := &fakeFeishu{assertionOnly: true}
	manager, _ := newTestManager(t, fake)
	manager.cfg.CheckServiceIdentity = func(context.Context) error { return errors.New("Station identity not configured") }
	start, err := manager.Start(context.Background(), "", "", "feishu")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	ready := waitForAccount(t, manager, start.SessionID)
	if ready.StationAssertionConfigured {
		t.Fatal("missing deployment configuration reported ready")
	}
	if err := manager.Continue(context.Background(), start.SessionID, "", "Keyless app", ""); err == nil {
		t.Fatal("creation ignored missing Station identity")
	}
	if fake.has("/developers/v1/app/create") {
		t.Fatal("created an app before checking deployment capability")
	}
}

func waitForAccount(t *testing.T, manager *Manager, sessionID string) *PollResult {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		result := manager.Poll(context.Background(), sessionID)
		if result.Status == StatusAccountReady {
			return result
		}
		if result.Status == StatusError {
			t.Fatalf("account load failed: %s", result.Error)
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("account load timed out")
	return nil
}

func TestAccountLoginDoesNotCreateOrFetchSecret(t *testing.T) {
	fake := &fakeFeishu{}
	manager, _ := newTestManager(t, fake)
	start, err := manager.Start(context.Background(), "", "", "feishu")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	ready := waitForAccount(t, manager, start.SessionID)
	if ready.Account == nil || ready.Account.UserID != "dev-1" || ready.Account.TenantName != "Enterprise" || len(ready.Applications) != 1 {
		t.Fatalf("incomplete account projection: %+v", ready)
	}
	for i := 0; i < 3; i++ {
		if manager.Poll(context.Background(), start.SessionID).Status != StatusAccountReady {
			t.Fatal("login must wait for explicit application selection")
		}
	}
	if fake.has("/developers/v1/app/create") || fake.has("/developers/v1/secret/cli_test") {
		t.Fatal("login performed app creation or credential access")
	}
	fake.mu.Lock()
	opened := fake.wsOpened
	fake.mu.Unlock()
	if opened != 0 || fake.has("/developers/v1/callback/switch/cli_test") {
		t.Fatal("account-only login established WS or changed callback mode")
	}
	if err := manager.Continue(context.Background(), start.SessionID, "cli_other_account", "", ""); err == nil {
		t.Fatal("cross-account app selection was accepted")
	}
	if fake.has("/developers/v1/app/create") {
		t.Fatal("rejected selection created an app")
	}
}

func TestAccountAssertionPolicyNeverFetchesSecret(t *testing.T) {
	fake := &fakeFeishu{assertionOnly: true}
	manager, _ := newTestManager(t, fake)
	start, err := manager.Start(context.Background(), "", "", "feishu")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	waitForAccount(t, manager, start.SessionID)
	if err := manager.Continue(context.Background(), start.SessionID, "", "Keyless app", ""); err != nil {
		t.Fatal(err)
	}
	done := waitForProvisioningResult(t, manager, start.SessionID)
	if done.Status != StatusIdentityRequired || done.Bot == nil || done.Bot.AppID != "cli_test" {
		t.Fatalf("missing runtime identity must retain the keyless app: %+v", done)
	}
	if fake.has("/developers/v1/secret/cli_test") {
		t.Fatal("exclusive keyless policy fetched a secret")
	}
}

func TestReauthorizedAccountMustManageRetainedApp(t *testing.T) {
	fake := &fakeFeishu{}
	manager, _ := newTestManager(t, fake)
	start, err := manager.Start(context.Background(), "App", "", "feishu", StartOptions{AppID: "cli_other_account"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	waitForAccount(t, manager, start.SessionID)
	if err := manager.Continue(context.Background(), start.SessionID, "", "App", ""); err == nil {
		t.Fatal("re-login allowed an app outside the current account's permissions")
	}
	if fake.has("/developers/v1/app/create") || fake.has("/developers/v1/secret/cli_other_account") {
		t.Fatal("rejected retained app performed setup")
	}
}

func TestExistingAccountAppCheckDoesNotModifyApp(t *testing.T) {
	fake := &fakeFeishu{assertionOnly: true}
	manager, _ := newTestManager(t, fake)
	start, err := manager.Start(context.Background(), "", "", "feishu")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	waitForAccount(t, manager, start.SessionID)
	if err := manager.Continue(context.Background(), start.SessionID, "cli_test", "ignored", ""); err != nil {
		t.Fatal(err)
	}
	done := waitForProvisioningResult(t, manager, start.SessionID)
	if done.Bot == nil || done.Bot.AppName != "Existing app" {
		t.Fatalf("selected app identity was not preserved: %+v", done)
	}
	for _, path := range []string{"/developers/v1/app/create", "/developers/v1/robot/switch/cli_test", "/developers/v1/scope/update/cli_test", "/developers/v1/publish/commit/cli_test/ver-1"} {
		if fake.has(path) {
			t.Fatalf("existing app check modified remote configuration: %s", path)
		}
	}
}

func TestConsoleAccountJSONPrecisionAndMissingIdentity(t *testing.T) {
	account, err := parseConsoleAccount(`window.user = {"id":9007199254740993,"name":"A","tenantId":"tenant","tenantName":"T"};`)
	if err != nil || account.UserID != "9007199254740993" {
		t.Fatalf("account ID lost precision: %+v, %v", account, err)
	}
	for _, html := range []string{"", `window.user = null;`, `window.user = {"name":"A"};`, `window.user = "bad";`} {
		if _, err := parseConsoleAccount(html); err == nil {
			t.Fatalf("accepted missing account: %q", html)
		}
	}
}

func TestAccountRoutingCorrectsSavedPlatformWithoutChangingConsole(t *testing.T) {
	for _, test := range []struct {
		name, tenantDomain, initialRegion, initialWS, wantRegion, wantWS string
	}{
		{"feishu-through-shared-console", "bytedance.feishu.cn", "lark", defaultLarkWSBase, "feishu", defaultFeishuWSBase},
		{"international-enterprise", "enterprise.larksuite.com", "feishu", defaultFeishuWSBase, "lark", defaultLarkWSBase},
	} {
		t.Run(test.name, func(t *testing.T) {
			fake := &fakeFeishu{tenantDomain: test.tenantDomain}
			manager, server := newTestManager(t, fake)
			manager.cfg.WSBase = test.initialWS
			var savedRegion string
			start, err := manager.Start(context.Background(), "", "", test.initialRegion, StartOptions{
				OnAccount: func(_ []byte, region string) error { savedRegion = region; return nil },
			})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { manager.Cancel(start.SessionID) })
			ready := waitForAccount(t, manager, start.SessionID)
			if ready.AccountSnapshot.Region != test.wantRegion || savedRegion != test.wantRegion {
				t.Fatalf("enterprise routing was not projected and persisted: %+v, saved=%s", ready.AccountSnapshot, savedRegion)
			}
			manager.mu.Lock()
			session := manager.sessions[start.SessionID]
			manager.mu.Unlock()
			session.mu.Lock()
			config := session.cfg
			session.mu.Unlock()
			if config.WSBase != test.wantWS || config.OpenBase != server.URL {
				t.Fatalf("API routing changed the authenticated console or retained the wrong platform: %+v", config)
			}
		})
	}
}

func TestAccountRoutingRejectsUnrelatedEnterpriseDomain(t *testing.T) {
	fake := &fakeFeishu{tenantDomain: "enterprise.feishu.cn.example"}
	manager, _ := newTestManager(t, fake)
	start, err := manager.Start(context.Background(), "", "", "feishu")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { manager.Cancel(start.SessionID) })
	var result *PollResult
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		result = manager.Poll(context.Background(), start.SessionID)
		if result.Status == StatusError || result.Status == StatusAccountReady {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if result.Status != StatusError || result.Account != nil {
		t.Fatalf("unrecognized enterprise domain was treated as a routable account: %+v", result)
	}
	if fake.has("/developers/v1/app/create") || fake.has("/developers/v1/secret/cli_test") {
		t.Fatal("unsupported enterprise routing continued application setup")
	}
}
