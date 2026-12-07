package service

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
)

func TestNativeProfileManagementUsesInstalledAccountPaths(t *testing.T) {
	catalog.RestoreForTesting()
	openAdmissionTestDB(t, t.Name())
	providers := NewProviderConfigService()
	management := NewProviderManagementService(providers, NewModelConfigService(),
		NewCredentialConfigService(), nil, nil, nil)
	ctx, owner := context.Background(), StationProviderOwner()
	for _, adapterID := range []string{"codex-cli", "cursor-cli", "claude-cli", "trae-cli", "opencode-cli"} {
		for _, suffix := range []string{"-profile-a", "-profile-b"} {
			id := adapterID + suffix
			created, err := management.Create(ctx, owner, &model.CreateProviderRequest{
				ProviderId: id, CliAdapterId: adapterID,
			})
			if err != nil {
				t.Fatal(err)
			}
			provider := created.GetProvider()
			if provider.GetId() != id || provider.GetRecordId() == "" ||
				provider.GetCliAdapterId() != adapterID ||
				!slices.Equal(provider.GetNativeAccountPaths(), providercli.NativeAccountPaths(adapterID)) {
				t.Fatalf("created native profile lost its installed account paths: %v", provider)
			}
			read, err := management.Get(ctx, owner, id)
			if err != nil || !proto.Equal(provider, read.GetProvider()) {
				t.Fatal("native profile readback changed the creation projection", err)
			}
		}
	}
	listed, err := management.List(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, provider := range listed.GetProviders() {
		if provider.GetRecordId() != "" &&
			!slices.Equal(provider.GetNativeAccountPaths(), providercli.NativeAccountPaths(provider.GetCliAdapterId())) {
			t.Fatalf("listed native profile lost its installed account paths: %v", provider)
		}
	}
}

func TestNativeAccountUsesOriginalVaultTargetAndCurrentAuthority(t *testing.T) {
	db := openAdmissionTestDB(t, t.Name())
	base := t.TempDir()
	binary := filepath.Join(base, "traecli")
	script := "#!/bin/sh\nif [ \"$1\" = \"app-server\" ]; then exit 0; fi\ncat \"$TRAECLI_HOME/auth.json\" > observed-account\nprintf '%s' original-owner-refreshed > \"$TRAECLI_HOME/auth.json\"\ncat > /dev/null\nprintf '%s\\n' '{\"type\":\"text.delta\",\"content\":\"account answer\"}' '{\"type\":\"turn.completed\"}'\n"
	if err := os.WriteFile(binary, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	noKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{
		ID: "trae-cli", Name: "TRAE", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
		ShowAPIKey: &noKey, CLIArgv: []string{binary},
		Configurable: []string{"default-model", "startup-args", "environment", "timeout"},
	}})
	defer catalog.RestoreForTesting()
	ctx := context.Background()
	configs := NewProviderConfigService()
	record, err := configs.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation, ProviderID: "original", CLIAdapterID: "trae-cli"})
	if err != nil {
		t.Fatal(err)
	}
	originalID := record.ID
	if _, err := configs.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{{ActorPTID: "actor", AllModels: true}}); err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(configs, NewModelConfigService())
	selection := &model.ExecutionSelection{Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: originalID, TargetId: "default"}
	if _, err := resolver.ResolveSelection(ctx, "actor", selection); err == nil {
		t.Fatal("installed CLI without a native login was admitted")
	}
	account := &model.NativeAccount{RecordId: originalID, AdapterId: "trae-cli", TargetId: "default",
		Files: []*model.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte("original-owner-auth")}}}
	credentials := NewCredentialConfigService()
	status, err := credentials.Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation, ProviderID: record.Name, NativeAccount: account})
	if err != nil || status.Kind != "native_account" {
		t.Fatalf("native credential registration failed: %v", err)
	}
	record, err = configs.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil || record.ID != originalID || record.Version != 2 ||
		strings.Contains(record.KeyVaults, "original-owner-auth") {
		t.Fatal("native account escaped or replaced original vault identity")
	}
	if err := credentials.MigrateSecrets(ctx); err != nil {
		t.Fatal("sealed native account entered legacy model migration", err)
	}
	admission, err := resolver.ResolveSelection(ctx, "actor", selection)
	if err != nil || admission.ProviderRecordID != originalID {
		t.Fatal("original native account was not admitted", err)
	}
	service := NewExternalRuntimeService(db, nil, nil, nil)
	executor := providercli.NewExecutor()
	executor.RuntimeBaseDir = base
	service.SetCLIExecutor(executor, resolver)
	native, err := service.nativeTaskForSnapshot(ctx, "actor", newRuntimeSnapshot(admission, "1", "disabled"))
	if err != nil {
		t.Fatal(err)
	}
	native.AgentID, native.ConversationID = "agent", "conversation"
	manager := externalruntime.NewNativeManager(executor)
	snapshot := newRuntimeSnapshot(admission, "1", "disabled")
	binding, err := newConversationRuntimeBinding(snapshot, "actor", "conversation", time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&persistence.Conversation{}, &persistence.AgentTurn{},
		&persistence.TurnAttempt{}, &persistence.TurnEvent{},
		&persistence.ExternalRuntimeResetCommand{}); err != nil {
		t.Fatal(err)
	}
	bindingBody, err := persistence.MarshalConversationRuntimeBinding(binding)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Conversation{ID: "conversation", AgentID: "agent", ActorPTID: "actor",
		Status: "active", Version: 1, RuntimeBinding: bindingBody}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.AgentTurn{ID: "original-turn", AgentID: "agent",
		ConversationID: "conversation", Status: "running", StartedAt: time.Now().UTC()}).Error; err != nil {
		t.Fatal(err)
	}
	snapshotBody, err := persistence.MarshalRuntimeSnapshot(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	snapshotHash, err := runtimeSnapshotHash(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TurnAttempt{ID: "original-attempt", TurnID: "original-turn",
		AttemptIndex: 1, Status: "running", RuntimeSnapshot: snapshotBody, RuntimeSnapshotHash: snapshotHash}).Error; err != nil {
		t.Fatal(err)
	}
	bindNativeTestLocation(t, db, ExternalRuntimeTurnRequest{ActorPTID: "actor", AgentID: "agent",
		ConversationID: "conversation", TurnID: "original-turn", AttemptID: "original-attempt", Snapshot: snapshot})
	ref := binding.RuntimeHomeRef
	result, err := manager.Execute(ctx, externalruntime.ExecuteRequest{
		ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
		RuntimeProfileID: modernChatAgentProfileID, RuntimeHomeRef: ref, SessionEpoch: 1, Prompt: "input", Native: native,
	}, nil, nil, nil)
	if err != nil || result.Content != "account answer" {
		t.Fatal("selected native runtime did not consume account", err)
	}
	body, err := os.ReadFile(filepath.Join(base, "native-runtimes", ref, "observed-account"))
	if err != nil || string(body) != "original-owner-auth" {
		t.Fatal("native runtime consumed another owner's account")
	}
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", "original-turn").
		Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "original-attempt").
		Updates(map[string]any{"status": "completed", "ended_at": time.Now().UTC()}).Error; err != nil {
		t.Fatal(err)
	}
	// A later task re-resolves the unchanged configuration and reads the
	// refreshed encrypted owner instead of projecting the imported seed again.
	next, err := service.nativeTaskForSnapshot(ctx, "actor", newRuntimeSnapshot(admission, "1", "disabled"))
	if err != nil || len(next.AccountFiles) != 1 || string(next.AccountFiles[0].Content) != "original-owner-refreshed" {
		t.Fatal("next task lost the native account refresh", err)
	}
	for _, failure := range []externalruntime.FailureKind{externalruntime.FailureCleanup, externalruntime.FailureExit} {
		t.Run(string(failure), func(t *testing.T) {
			manager := &externalRuntimeManagerStub{available: true, execute: func(
				context.Context, externalruntime.ExecuteRequest, externalruntime.DeltaSink,
				externalruntime.SessionSink, externalruntime.ActivitySink,
			) (*externalruntime.ExecuteResult, error) {
				return nil, &externalruntime.ExecutionError{Kind: failure}
			}}
			manager.cleanup = func(_ context.Context, request externalruntime.CleanupRequest) error {
				if request.ActorPTID != "actor" || request.AgentID != "agent" ||
					request.ConversationID != "conversation" || request.SourceAttemptID != "original-attempt" ||
					len(request.Recoveries) != 1 || request.Recoveries[0].AttemptID != "original-attempt" ||
					request.Recoveries[0].ShutdownConfirmed || !request.Ephemeral {
					t.Error("failed Review cleanup lost its original recovery authority")
				}
				if failure == externalruntime.FailureCleanup {
					return &externalruntime.ExecutionError{Kind: externalruntime.FailureCleanup}
				}
				return nil
			}
			service.manager = manager
			err := service.ExecuteReview(ctx, ExternalRuntimeReviewRequest{
				ActorPTID: "actor", AgentID: "agent", ConversationID: "conversation",
				TurnID: "original-turn", ReviewID: "original-review",
				Snapshot: newRuntimeSnapshot(admission, "1", "disabled"), MaxToolCalls: 8,
				Definitions: []*domain.ToolDefinition{{Name: "memory", JSONSchema: json.RawMessage(`{"type":"object"}`),
					Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
						return &domain.ToolResult{Content: "unused"}, nil
					}}},
			})
			if err == nil || len(manager.executions) != 1 {
				t.Fatal("failed Review did not reach its original execution owner")
			}
			if len(manager.cleanupCalls) != 1 {
				t.Fatal("failed Review did not use original recovery cleanup")
			}
		})
	}
	for _, mutate := range []func(*persistence.AgentProvider){
		func(row *persistence.AgentProvider) { row.ID = "replacement" },
		func(row *persistence.AgentProvider) { row.Scope = ProviderScopeActor; row.ActorPTID = "shadow" },
		func(row *persistence.AgentProvider) { row.Name = "same-named-shadow" },
		func(row *persistence.AgentProvider) { row.Config = []byte(`{"target_id":"other"}`) },
	} {
		foreign := *record
		mutate(&foreign)
		if _, err := providerNativeAccount(&foreign); err == nil {
			t.Fatal("native account crossed original record, owner or target")
		}
	}
	expired := proto.Clone(account).(*model.NativeAccount)
	expired.ExpiresAt = time.Now().Add(-time.Minute).Unix()
	if _, err := credentials.Set(ctx, CredentialSetRequest{Scope: ProviderScopeStation, ProviderID: record.Name, NativeAccount: expired}); err == nil {
		t.Fatal("expired native account became ready")
	}
	if _, err := configs.SetAccess(ctx, record.Name, 1, nil); err != nil {
		t.Fatal(err)
	}
	if err := native.BeforeLaunch(ctx); err == nil {
		t.Fatal("native account bypassed current actor grant")
	}
	if err := credentials.Delete(ctx, CredentialDeleteRequest{Scope: ProviderScopeStation, ProviderID: record.Name, Version: status.Version}); err != nil {
		t.Fatal(err)
	}
	record, err = configs.GetOwned(ctx, StationProviderOwner(), record.Name)
	if err != nil || ProviderCredentialConfigured(record) || nativeAccountReadiness(record, providerCatalog(record)) != "native_login_required" {
		t.Fatal("native account deletion retained execution authority")
	}
}
