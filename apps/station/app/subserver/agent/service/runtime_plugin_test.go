package service

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
)

func TestRuntimePluginOriginalTurnSessionResumeAndAuthority(t *testing.T) {
	defer setupTestCatalog()()
	db := openExternalRuntimeServiceDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}, &persistence.Credential{}); err != nil {
		t.Fatal(err)
	}
	ensureProviderAuthorityTestSchema(t, db)
	injectOrchestrationServiceTestStore(t, db)
	ctx := context.Background()
	plugin, err := LoadProviderPlugin(ctx, ProviderPluginConfig{
		Kind: "runtime", PluginID: "native-review-test", Version: "1", ExecPath: buildNativeReviewProvider(t),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer plugin.Close(context.Background())
	if _, ok := providerAdapters.resolve(plugin.protocol); ok {
		t.Fatal("complete native runtime was registered as a model adapter")
	}
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{
		ActorPTID: "ptid:person:owner", ProviderID: plugin.id,
	})
	if err != nil {
		t.Fatal(err)
	}
	credentials := NewCredentialConfigService()
	account := &model.NativeAccount{RecordId: record.ID, AdapterId: plugin.id, TargetId: "default",
		Files: []*model.NativeAccountFile{{Path: "config/native-review-test/auth.json", Content: []byte("imported-plugin-account")}}}
	if _, err := credentials.Set(ctx, CredentialSetRequest{
		ActorPTID: record.ActorPTID, ProviderID: record.Name, NativeAccount: account,
	}); err != nil {
		t.Fatal(err)
	}
	record, err = providers.GetOwned(ctx, providerOwner(record), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	foreign := proto.Clone(account).(*model.NativeAccount)
	foreign.Files[0].Path = "config/foreign/auth.json"
	if _, err := credentials.Set(ctx, CredentialSetRequest{
		ActorPTID: record.ActorPTID, ProviderID: record.Name, NativeAccount: foreign,
	}); err == nil {
		t.Fatal("plugin import admitted a path absent from its descriptor")
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	cache := NewRuntimeModelCatalog()
	resolver.SetRuntimeModelCatalog(cache)
	admission, err := resolver.Resolve(ctx, record.ActorPTID, record.Name, "")
	if err != nil || admission.ModelID != "" || admission.Budget.GetMaxInputTokens() != 0 {
		t.Fatalf("native runtime required a fabricated model: %+v %v", admission, err)
	}
	snapshot := newRuntimeSnapshot(admission, "1", "disabled")
	binding, err := newConversationRuntimeBinding(snapshot, record.ActorPTID, "conversation-1", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := persistence.MarshalConversationRuntimeBinding(binding)
	seedExternalRuntimeConversation(t, db, "conversation-1", "", 1, 1)
	if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-1").
		Update("runtime_binding", encoded).Error; err != nil {
		t.Fatal(err)
	}
	seedExternalRuntimeAttempt(t, db, "conversation-1", "turn-1", "attempt-1", "", 1)
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", "turn-1").Update("status", "running").Error; err != nil {
		t.Fatal(err)
	}
	encodedSnapshot, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	hash, _ := runtimeSnapshotHash(snapshot)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt-1").
		Updates(map[string]any{"runtime_snapshot": encodedSnapshot, "runtime_snapshot_hash": hash, "status": "running"}).Error; err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	native := NewExternalRuntimeService(db, nil, nil, nil)
	executor := providercli.NewExecutor()
	executor.RuntimeBaseDir = root
	native.SetCLIExecutor(executor, resolver)
	discovery := NewProviderModelDiscoveryService(cache)
	discovery.SetNativeRuntime(native)
	options, _, err := discovery.Discover(ctx, record.ActorPTID, providerCatalog(record), record)
	if err != nil || len(options) != 1 || options[0].ID != "native-model" || options[0].ContextWindow != 0 {
		t.Fatalf("independent native directory=%+v %v", options, err)
	}
	refreshed, err := providers.GetOwned(ctx, providerOwner(record), record.Name)
	if err != nil {
		t.Fatal(err)
	}
	savedAccount, err := providerNativeAccount(refreshed)
	if err != nil || len(savedAccount.GetFiles()) != 1 ||
		string(savedAccount.Files[0].Content) != "refreshed-plugin-account" ||
		refreshed.Version != record.Version || strings.Contains(refreshed.KeyVaults, "refreshed-plugin-account") {
		t.Fatal("independent plugin account refresh did not persist to the original encrypted owner", err)
	}
	management := NewProviderManagementService(providers, NewModelConfigService(), credentials, cache, discovery, nil)
	info, err := management.Get(ctx, providerOwner(record), record.Name)
	if err != nil || len(info.GetProvider().GetNativeAccountPaths()) != 1 ||
		info.Provider.NativeAccountPaths[0] != account.Files[0].Path {
		t.Fatal("management did not expose the plugin's exact declared import path", err)
	}
	choices, err := resolver.ListAvailableModels(ctx, record.ActorPTID)
	if err != nil || len(choices) != 2 || choices[0].ID != "" ||
		choices[0].ExecutionSelection.RecordId != record.ID || choices[1].ID != "native-model" {
		t.Fatalf("independent native choices=%+v %v", choices, err)
	}
	req := externalTurnRequest("conversation-1", "attempt-1", "first input")
	req.Snapshot, req.TurnID = snapshot, "turn-1"
	sessionObservations := 0
	req.SessionStarted = func(_ context.Context, sessionID string) error {
		bound := loadExternalRuntimeBinding(t, db, req.ConversationID)
		attempt := readConnectionTestAttempt(t, db, req.AttemptID)
		original, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
		if err != nil || sessionID != "original-native-session" ||
			bound.ExternalSessionId != sessionID || original.GetExternalSessionId() != sessionID {
			return errors.New("session callback overtook original binding persistence")
		}
		sessionObservations++
		return nil
	}
	bindNativeTestLocation(t, db, req)
	var text, activity strings.Builder
	sink := func(_ context.Context, delta externalruntime.Delta) error {
		if delta.Type == "text" {
			text.WriteString(delta.Content)
		} else if delta.Type == "external_activity" {
			if delta.Activity == nil || delta.Activity.NativeItem == nil {
				t.Error("native SDK activity lost its structured source")
			} else {
				activity.WriteString(delta.Activity.Title)
			}
		} else {
			t.Errorf("unexpected native event type %q", delta.Type)
		}
		return nil
	}
	out, err := native.ExecuteTurn(ctx, req, sink)
	if err != nil || out.Content != "native:first input" ||
		text.String() != out.Content || activity.String() != "native tool completed" || sessionObservations != 1 {
		t.Fatalf("native foreground: %+v %v text=%q activity=%q", out, err, text.String(), activity.String())
	}
	current := loadExternalRuntimeBinding(t, db, "conversation-1")
	if current.ExternalSessionId != "original-native-session" || !proto.Equal(current.ExecutionSelection, admission.ExecutionSelection) {
		t.Fatal("late session lost original native identity")
	}
	if current.RuntimeHomeRef == plugin.dir || !strings.HasPrefix(
		filepath.Join(root, "native-runtimes", current.RuntimeHomeRef), root) {
		t.Fatal("installation HOME substituted for native task HOME")
	}
	attempt := readConnectionTestAttempt(t, db, "attempt-1")
	req.Snapshot, err = persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	req.UserInput = "second input"
	out, err = native.ExecuteTurn(ctx, req, nil)
	if err != nil || out.Content != "native:second input" || out.SessionID != current.ExternalSessionId ||
		sessionObservations != 2 {
		t.Fatalf("exact native resume: %+v %v", out, err)
	}
	refusedSession := req
	refusedSession.SessionStarted = func(context.Context, string) error {
		return errors.New("original session callback refused")
	}
	if _, err := native.ExecuteTurn(ctx, refusedSession, nil); err == nil {
		t.Fatal("plugin ignored original resumed session callback refusal")
	}
	assertNativeSkillPackageDelivery(t, db, native, req)
	req = assertNativeInputDelivery(t, db, native, req, false)
	refused := errors.New("event sink refused")
	if _, err := native.ExecuteTurn(ctx, req, func(context.Context, externalruntime.Delta) error { return refused }); err == nil {
		t.Fatal("callback failure became native success")
	}
	req.UserInput = "wait"
	deadline, cancel := context.WithTimeout(ctx, 80*time.Millisecond)
	if _, err := native.ExecuteTurn(deadline, req, nil); err == nil {
		t.Fatal("native cancellation became success")
	}
	cancel()
	req.UserInput = "resume-failed"
	if _, err := native.ExecuteTurn(ctx, req, nil); err == nil {
		t.Fatal("native resume failure became success")
	}
	if current := loadExternalRuntimeBinding(t, db, "conversation-1"); current.State.String() !=
		"EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE" {
		t.Fatal("resume failure did not mark the original native binding")
	}
	if err := db.Model(record).Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := resolver.ResolveSelection(ctx, record.ActorPTID, admission.ExecutionSelection); err == nil {
		t.Fatal("disabled original runtime remained admitted")
	}
	_ = plugin.Close(context.Background())
	if _, ok := runtimeAdapters.resolve(plugin.protocol); ok {
		t.Fatal("shutdown retained a callable runtime installation")
	}
}

func TestRuntimePluginRequiredAccountCannotUseAccessCredentialAsNativeLogin(t *testing.T) {
	defer setupTestCatalog()()
	db := openExternalRuntimeServiceDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}, &persistence.Credential{}); err != nil {
		t.Fatal(err)
	}
	ensureProviderAuthorityTestSchema(t, db)
	injectOrchestrationServiceTestStore(t, db)
	ctx := context.Background()
	plugin, err := LoadProviderPlugin(ctx, ProviderPluginConfig{
		Kind: "runtime", PluginID: "native-review-test", Version: "1",
		ExecPath: buildNativeReviewProvider(t), Args: []string{"required-account"},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer plugin.Close(context.Background())
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{ActorPTID: "owner", ProviderID: plugin.id})
	if err != nil {
		t.Fatal(err)
	}
	credentials := NewCredentialConfigService()
	if _, err := credentials.Set(ctx, CredentialSetRequest{ActorPTID: record.ActorPTID, ProviderID: record.Name,
		Credential: &providerv1.Credential{Kind: "bytecloud_jwt", Value: "access-only"}}); err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	if _, err := resolver.Resolve(ctx, record.ActorPTID, record.Name, ""); err == nil {
		t.Fatal("access credential satisfied the required imported native account")
	}
	if _, err := credentials.Set(ctx, CredentialSetRequest{ActorPTID: record.ActorPTID, ProviderID: record.Name,
		NativeAccount: &model.NativeAccount{RecordId: record.ID, AdapterId: plugin.id, TargetId: "default",
			Files: []*model.NativeAccountFile{{Path: "config/native-review-test/auth.json", Content: []byte("imported-plugin-account")}}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := resolver.Resolve(ctx, record.ActorPTID, record.Name, ""); err != nil {
		t.Fatal("exact declared native account was not admitted", err)
	}
}
