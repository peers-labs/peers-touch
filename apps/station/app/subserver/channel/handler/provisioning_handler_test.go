package handler_test

import (
	"context"
	"fmt"
	"github.com/gorilla/websocket"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/handler"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/provisioning"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
	channelsvc "github.com/peers-labs/peers-touch/station/app/subserver/channel/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
)

type testKEK struct{}

func (testKEK) KEK() ([]byte, string, error) {
	return []byte("0123456789abcdef0123456789abcdef"), "test-v1", nil
}

type fakeProvisioningManager struct {
	start         *provisioning.QRStart
	startErr      error
	poll          *provisioning.PollResult
	credential    *provisioning.Credential
	committed     bool
	startCalls    int
	pollCalls     int
	continueCalls int
	continueErr   error
	onPoll        func()
}

func (f *fakeProvisioningManager) Start(
	_ context.Context, _, _, _ string,
	_ ...provisioning.StartOptions,
) (*provisioning.QRStart, error) {
	f.startCalls++
	if f.startErr != nil {
		return nil, f.startErr
	}
	return f.start, nil
}

func (f *fakeProvisioningManager) Poll(_ context.Context, _ string) *provisioning.PollResult {
	f.pollCalls++
	if f.onPoll != nil {
		f.onPoll()
	}
	return f.poll
}

func (f *fakeProvisioningManager) Continue(_ context.Context, _, _, _, _ string) error {
	f.continueCalls++
	return f.continueErr
}

func TestContinuationFailureRetainsAccountAvatarAndReadableReason(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{SessionID: "account-session"},
		poll: &provisioning.PollResult{Status: provisioning.StatusAccountReady,
			AccountSnapshot: provisioning.AccountSnapshot{Account: &provisioning.Account{
				Name: "Developer", AvatarURL: "https://cdn.example/avatar.png",
			}}},
		continueErr: fmt.Errorf("Station service identity is not configured"),
	}
	h, _ := newConfirmFixture(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	poll := &model.PollChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId}
	if _, err := h.HandlePoll(actorCtx(), poll); err != nil {
		t.Fatal(err)
	}
	request := &model.ContinueChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId, AppName: "App"}
	if _, err := h.HandleContinue(actorCtx(), request); err == nil {
		t.Fatal("accepted missing service identity")
	}
	for range 2 {
		view, err := h.HandlePoll(actorCtx(), poll)
		if err != nil || view.Status != "account_ready" || view.ErrorMessage != manager.continueErr.Error() ||
			view.Account.GetAvatarUrl() != "https://cdn.example/avatar.png" {
			t.Fatalf("continuation failure was not recoverable: %+v %v", view, err)
		}
	}
	manager.continueErr = nil
	if _, err := h.HandleContinue(actorCtx(), request); err != nil {
		t.Fatal(err)
	}
	manager.poll.Status = provisioning.StatusProcessing
	view, err := h.HandlePoll(actorCtx(), poll)
	if err != nil || view.Status != "provisioning" || view.ErrorMessage != "" {
		t.Fatalf("retry did not clear the retained error: %+v %v", view, err)
	}
}

func TestProvisioningContinueRequiresActorAndCurrentSession(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{SessionID: "account-session"},
		poll: &provisioning.PollResult{Status: provisioning.StatusAccountReady,
			AccountSnapshot: provisioning.AccountSnapshot{Account: &provisioning.Account{Name: "Developer"}}},
	}
	h, _ := newConfirmFixture(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	request := &model.ContinueChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId, AppName: "App"}
	if _, err := h.HandleContinue(actorCtx(), request); err == nil {
		t.Fatal("continued before account readiness")
	}
	if _, err := h.HandlePoll(actorCtx(), &model.PollChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId}); err != nil {
		t.Fatal(err)
	}
	otherActor := coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: "ptid-other"})
	if _, err := h.HandleContinue(otherActor, request); err == nil {
		t.Fatal("another actor continued the job")
	}
	request.SessionId = "old-session"
	if _, err := h.HandleContinue(actorCtx(), request); err == nil {
		t.Fatal("old session continued the job")
	}
	request.SessionId = start.SessionId
	if _, err := h.HandleContinue(actorCtx(), request); err != nil {
		t.Fatal(err)
	}
	if _, err := h.HandleContinue(actorCtx(), request); err == nil {
		t.Fatal("accepted duplicate continue")
	}
	if manager.continueCalls != 1 {
		t.Fatalf("continuation side effect count = %d", manager.continueCalls)
	}
}

func TestProvisioningPollCannotRollbackStartedAppCheck(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{SessionID: "account-session"},
		poll:  &provisioning.PollResult{Status: provisioning.StatusAccountReady},
	}
	h, _ := newConfirmFixture(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	poll := &model.PollChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId}
	if _, err := h.HandlePoll(actorCtx(), poll); err != nil {
		t.Fatal(err)
	}
	manager.onPoll = func() {
		if _, err := h.HandleContinue(actorCtx(), &model.ContinueChannelProvisioningRequest{
			JobId: start.JobId, SessionId: start.SessionId, AppName: "App",
		}); err != nil {
			t.Fatal(err)
		}
	}
	view, err := h.HandlePoll(actorCtx(), poll)
	if err != nil || view.Status != "provisioning" {
		t.Fatalf("stale account snapshot rolled back the check: %+v, %v", view, err)
	}
}

func (f *fakeProvisioningManager) SnapshotCredential(_ string) (provisioning.Credential, *provisioning.BotSummary, bool) {
	if f.committed || f.credential == nil {
		return provisioning.Credential{}, nil, false
	}
	var bot *provisioning.BotSummary
	if f.poll != nil {
		bot = f.poll.Bot
	}
	return *f.credential, bot, true
}

func (f *fakeProvisioningManager) CommitCredential(_ string) {
	f.committed = true
}

func (f *fakeProvisioningManager) Cancel(_ string) bool {
	f.committed = true
	return true
}

func newConfirmFixture(t *testing.T, manager *fakeProvisioningManager) (*handler.ProvisioningHandlers, *channelsvc.BindingService) {
	h, bindings, _ := newConfirmFixtureDB(t, manager)
	return h, bindings
}

func newConfirmFixtureDB(t *testing.T, manager *fakeProvisioningManager) (*handler.ProvisioningHandlers, *channelsvc.BindingService, *gorm.DB) {
	t.Helper()
	dsn := fmt.Sprintf("file:prov-%s?mode=memory&cache=shared", t.Name())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(persistence.AllModels()...); err != nil {
		t.Fatal(err)
	}
	secrets := secret.NewService(db, testKEK{})
	bindings := channelsvc.NewBindingService(db, secrets)
	runtime := newAuthenticationPluginHost(t, db, bindings, secrets)
	coordinator := channelsvc.NewProvisioningCoordinator(
		db, manager, secrets, bindings, runtime,
	)
	return handler.NewProvisioningHandlers(coordinator), bindings, db
}

func TestProvisioningLosingPollPreservesWinningCredential(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{SessionID: "winning-session"},
		poll: &provisioning.PollResult{Status: provisioning.StatusSuccess,
			Bot: &provisioning.BotSummary{AppID: "cli_x"}},
		credential: &provisioning.Credential{AppID: "cli_x", AppSecret: "sec_x"},
	}
	h, _, db := newConfirmFixtureDB(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	request := &model.PollChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId}
	manager.onPoll = func() {
		manager.onPoll = nil
		if _, err := h.HandlePoll(actorCtx(), request); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := h.HandlePoll(actorCtx(), request); err != nil {
		t.Fatal(err)
	}
	var job persistence.ChannelProvisioningJob
	if err := db.First(&job, "id = ?", start.JobId).Error; err != nil {
		t.Fatal(err)
	}
	payload, err := secret.NewService(db, testKEK{}).Get(context.Background(), job.ActorPTID, secret.PurposeChannel, job.CredentialSecretID)
	if err != nil || !strings.Contains(string(payload), "sec_x") {
		t.Fatalf("winning credential lost: %s, %v", payload, err)
	}
	var count int64
	db.Model(&persistence.ChannelSecret{}).Count(&count)
	if count != 1 {
		t.Fatalf("losing allocation not cleaned: %d secrets", count)
	}
}

func TestProvisioningCancellationDuringSealingCleansOnlyAttempt(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{SessionID: "cancel-session"},
		poll: &provisioning.PollResult{Status: provisioning.StatusSuccess,
			Bot: &provisioning.BotSummary{AppID: "cli_x"}},
		credential: &provisioning.Credential{AppID: "cli_x", AppSecret: "sec_x"},
	}
	h, _, db := newConfirmFixtureDB(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	cancelled := false
	if err := db.Callback().Create().Before("gorm:create").Register("test-cancel-seal", func(tx *gorm.DB) {
		if _, ok := tx.Statement.Dest.(*persistence.ChannelSecret); !ok || cancelled {
			return
		}
		cancelled = true
		if _, err := h.HandleCancel(actorCtx(), &model.CancelChannelProvisioningRequest{
			JobId: start.JobId, SessionId: start.SessionId,
		}); err != nil {
			t.Fatal(err)
		}
	}); err != nil {
		t.Fatal(err)
	}
	view, err := h.HandlePoll(actorCtx(), &model.PollChannelProvisioningRequest{JobId: start.JobId, SessionId: start.SessionId})
	if err != nil || !cancelled || view.Status != "cancelled" {
		t.Fatalf("sealing revived cancelled job: %+v, %v", view, err)
	}
	var count int64
	db.Model(&persistence.ChannelSecret{}).Count(&count)
	if count != 0 {
		t.Fatalf("cancelled seal leaked %d secrets", count)
	}
}

func TestProvisioningCancellationAfterAttachmentCleansCurrentCredential(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{SessionID: "attach-before-cancel"},
		poll: &provisioning.PollResult{Status: provisioning.StatusSuccess,
			Bot: &provisioning.BotSummary{AppID: "cli_x"}},
		credential: &provisioning.Credential{AppID: "cli_x", AppSecret: "sec_x"},
	}
	h, _, db := newConfirmFixtureDB(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	attached := false
	if err := db.Callback().Query().After("gorm:query").Register("test-attach-before-cancel", func(tx *gorm.DB) {
		job, ok := tx.Statement.Dest.(*persistence.ChannelProvisioningJob)
		if !ok || attached || job.ID != start.JobId || job.CredentialSecretID != "" {
			return
		}
		attached = true
		if _, err := h.HandlePoll(actorCtx(), &model.PollChannelProvisioningRequest{
			JobId: start.JobId, SessionId: start.SessionId,
		}); err != nil {
			t.Fatal(err)
		}
		var count int64
		if err := db.Model(&persistence.ChannelSecret{}).Count(&count).Error; err != nil || count != 1 {
			t.Fatalf("poll did not attach exactly one credential: %d, %v", count, err)
		}
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.HandleCancel(actorCtx(), &model.CancelChannelProvisioningRequest{
		JobId: start.JobId, SessionId: start.SessionId,
	}); err != nil {
		t.Fatal(err)
	}
	var job persistence.ChannelProvisioningJob
	if err := db.First(&job, "id = ?", start.JobId).Error; err != nil {
		t.Fatal(err)
	}
	if !attached || job.Status != "cancelled" || job.CredentialSecretID != "" || !manager.committed {
		t.Fatalf("cancellation did not terminate the current attempt: %+v", job)
	}
	var count int64
	if err := db.Model(&persistence.ChannelSecret{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("cancellation leaked attached credential: %d secrets, %v", count, err)
	}
}

func actorCtx() context.Context {
	return coreauth.WithSubject(context.Background(), &coreauth.Subject{ID: "ptid-1"})
}

func TestProvisioningHandlers_StartAndPoll(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{
			SessionID: "s1",
			QRPayload: `{"qrlogin":{"token":"tok-1"}}`,
			ExpiresIn: 300 * time.Second,
		},
		poll: &provisioning.PollResult{
			Status:     provisioning.StatusSuccess,
			ConsoleURL: "https://open.feishu.cn/app/cli_x",
			Bot: &provisioning.BotSummary{
				AppID: "cli_x", AppName: "Peers Assistant",
				AvatarURL:           "https://cdn.example/bot.png",
				ConsoleURL:          "https://open.feishu.cn/app/cli_x",
				OwnerProviderUserID: "ou_owner",
				PublishedOnline:     true,
			},
		},
	}
	h, _ := newConfirmFixture(t, manager)
	ctx := actorCtx()

	start, err := h.HandleStart(ctx, &model.StartChannelProvisioningRequest{AppName: "Peers Assistant"})
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	if start.SessionId != "s1" || start.QrPayload != `{"qrlogin":{"token":"tok-1"}}` || start.ExpiresInSeconds != 300 {
		t.Fatalf("unexpected start response: %+v", start)
	}

	poll, err := h.HandlePoll(ctx, &model.PollChannelProvisioningRequest{SessionId: "s1"})
	if err != nil {
		t.Fatalf("poll: %v", err)
	}
	if poll.Status != "ready" || poll.Bot == nil ||
		poll.Bot.AppId != "cli_x" ||
		poll.Bot.OwnerProviderUserId != "ou_owner" ||
		!poll.Bot.PublishedOnline {
		t.Fatalf("unexpected poll response: %+v", poll)
	}
	if poll.Bot.AvatarUrl != "https://cdn.example/bot.png" {
		t.Fatal("poll lost Bot avatar")
	}
	manager.poll = &provisioning.PollResult{Status: provisioning.StatusNotFound}
	poll, err = h.HandlePoll(ctx, &model.PollChannelProvisioningRequest{JobId: start.JobId})
	if err != nil || poll.Bot == nil || poll.Bot.AvatarUrl != "https://cdn.example/bot.png" {
		t.Fatal("durable job lost avatar after the in-memory session ended")
	}
}

func TestProvisioningHandlers_StartError(t *testing.T) {
	manager := &fakeProvisioningManager{startErr: context.DeadlineExceeded}
	h, _ := newConfirmFixture(t, manager)
	if _, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{}); err == nil {
		t.Fatal("expected start error to propagate")
	}
}

func TestProvisioningHandlers_ConfirmSealsCredentialOnce(t *testing.T) {
	mux := http.NewServeMux()
	server := httptest.NewServer(mux)
	defer server.Close()
	mux.HandleFunc("/open-apis/auth/v3/tenant_access_token/internal", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"code":0,"tenant_access_token":"fixture-token","expire":7200}`)
	})
	mux.HandleFunc("/open-apis/bot/v3/info", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"code":0,"bot":{"app_name":"Peers Assistant","open_id":"ou_bot"}}`)
	})
	mux.HandleFunc("/callback/ws/endpoint", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, `{"code":0,"data":{"URL":%q}}`, "ws"+strings.TrimPrefix(server.URL, "http")+"/ws?service_id=7")
	})
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		socket, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer socket.Close()
		for {
			if _, _, err := socket.ReadMessage(); err != nil {
				return
			}
		}
	})
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{
			SessionID: "s1", QRPayload: "qr", ExpiresIn: time.Minute,
		},
		poll: &provisioning.PollResult{
			Status: provisioning.StatusSuccess,
			Bot: &provisioning.BotSummary{
				AppID: "cli_x", AppName: "Peers Assistant",
				OwnerProviderUserID: "ou_owner",
				PublishedOnline:     true,
			},
		},
		credential: &provisioning.Credential{AppID: "cli_x", AppSecret: "sec_x"},
	}
	h, bindings := newConfirmFixture(t, manager)
	ctx := actorCtx()

	start, err := h.HandleStart(ctx, &model.StartChannelProvisioningRequest{AppName: "Peers Assistant"})
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	if _, err := h.HandlePoll(ctx, &model.PollChannelProvisioningRequest{
		SessionId: "s1", JobId: start.JobId,
	}); err != nil {
		t.Fatalf("poll: %v", err)
	}
	var resp *model.ConfirmChannelProvisioningResponse
	manager.onPoll = func() {
		manager.onPoll = nil
		resp, err = h.HandleConfirm(ctx, &model.ConfirmChannelProvisioningRequest{
			SessionId: "s1", JobId: start.JobId,
			PluginId: "lark-plugin", AgentId: "agent-1", Enabled: false,
			Domain: server.URL,
		})
		if err != nil {
			t.Fatalf("confirm: %v", err)
		}
	}
	late, err := h.HandlePoll(ctx, &model.PollChannelProvisioningRequest{SessionId: "s1", JobId: start.JobId})
	if err != nil || late.Status != "committed" {
		t.Fatalf("late poll overwrote confirmation: %+v, %v", late, err)
	}
	b := resp.Binding
	if b.ProviderAppId != "cli_x" || b.ProviderKind != "lark" || b.PluginId != "lark-plugin" || b.AgentId != "agent-1" {
		t.Fatalf("unexpected binding: %+v", b)
	}
	if b.OwnerProviderUserId != "ou_owner" {
		t.Fatalf("binding owner = %q", b.OwnerProviderUserId)
	}
	if b.Enabled {
		t.Fatal("enabled flag must round-trip")
	}

	// The secret is sealed in the vault and retrievable only host-internally.
	payload, err := bindings.CredentialForBinding(ctx, b.BindingId)
	if err != nil {
		t.Fatalf("sealed credential unreadable: %v", err)
	}
	if payload.AppID != "cli_x" || payload.AppSecret != "sec_x" {
		t.Fatalf("sealed payload mismatch: %+v", payload)
	}

	// Repeated confirm returns the same binding without consuming a second
	// credential or creating another row.
	replayed, err := h.HandleConfirm(ctx, &model.ConfirmChannelProvisioningRequest{
		SessionId: "s1", JobId: start.JobId, PluginId: "lark-plugin",
	})
	if err != nil || !replayed.Replayed || replayed.Binding.BindingId != b.BindingId {
		t.Fatalf("confirm replay mismatch: response=%+v err=%v", replayed, err)
	}
	views, err := bindings.List(ctx, "ptid-1")
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(views) != 1 {
		t.Fatalf("expected exactly one binding, got %d", len(views))
	}
}

func TestProvisioningHandlers_ConfirmRejectsUnreadySession(t *testing.T) {
	manager := &fakeProvisioningManager{
		start: &provisioning.QRStart{
			SessionID: "s2", QRPayload: "qr", ExpiresIn: time.Minute,
		},
		poll: &provisioning.PollResult{Status: provisioning.StatusPending},
	}
	h, bindings := newConfirmFixture(t, manager)
	start, err := h.HandleStart(actorCtx(), &model.StartChannelProvisioningRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.HandleConfirm(actorCtx(), &model.ConfirmChannelProvisioningRequest{
		SessionId: "s2", JobId: start.JobId, PluginId: "lark-plugin",
	}); err == nil {
		t.Fatal("confirm must fail while the session is not online")
	}
	views, err := bindings.List(actorCtx(), "ptid-1")
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(views) != 0 {
		t.Fatalf("no binding may be created from an unready session, got %d", len(views))
	}
}
