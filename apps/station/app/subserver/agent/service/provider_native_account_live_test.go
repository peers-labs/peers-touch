package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
)

// This opt-in check exercises real vendor authentication through the current
// original credential and task owners. It is not a client Journey or a formal
// Acceptance Gate. The source file is explicit and is never modified.
func TestNativeAccountLiveOriginalVaultAndTask(t *testing.T) {
	source := os.Getenv("PT_NATIVE_ACCOUNT_LIVE_FILE")
	if source == "" {
		t.Skip("PT_NATIVE_ACCOUNT_LIVE_FILE enables explicit real native account input")
	}
	binary := os.Getenv("PT_NATIVE_ACCOUNT_LIVE_BINARY")
	if binary == "" {
		t.Fatal("real native CLI executable is required")
	}
	body, err := os.ReadFile(source)
	if err != nil {
		t.Fatal("explicit native account input cannot be read")
	}
	db := openAdmissionTestDB(t, t.Name())
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{ID: "trae-cli", Enabled: true,
		RuntimeKind: "cli", Protocol: "cli", CLIArgv: []string{binary}, ShowAPIKey: &showKey}})
	defer catalog.RestoreForTesting()
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{Scope: ProviderScopeStation,
		ProviderID: "live-native-account", CLIAdapterID: "trae-cli"})
	if err != nil {
		t.Fatal("original executor configuration failed")
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name,
		NativeAccount: &model.NativeAccount{RecordId: record.ID, AdapterId: record.CLIAdapterID,
			TargetId: "default", Files: []*model.NativeAccountFile{{Path: "trae/cli/auth.json", Content: body}}},
	}); err != nil {
		t.Fatal("original encrypted native account import failed")
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0,
		[]persistence.ProviderAccessGrant{{ActorPTID: "live-actor", AllModels: true}}); err != nil {
		t.Fatal("original executor grant failed")
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	admission, err := resolver.ResolveSelection(ctx, "live-actor", &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: record.ID, TargetId: "default", ModelId: os.Getenv("PT_NATIVE_ACCOUNT_LIVE_MODEL"),
	})
	if err != nil {
		t.Fatal("real original native account admission failed")
	}
	service := NewExternalRuntimeService(db, nil, nil, nil)
	executor := providercli.NewExecutor()
	stateParent := os.Getenv("PT_NATIVE_ACCOUNT_LIVE_STATE")
	if !filepath.IsAbs(stateParent) {
		t.Fatal("explicit private live state parent is required")
	}
	stateRoot, err := os.MkdirTemp(stateParent, "native-account-live-")
	if err != nil {
		t.Fatal("real native private state cannot be allocated")
	}
	executor.RuntimeBaseDir = stateRoot
	service.SetCLIExecutor(executor, resolver)
	native, err := service.nativeTaskForSnapshot(ctx, "live-actor", newRuntimeSnapshot(admission, "1", "disabled"))
	if err != nil {
		t.Fatal("real native task preparation failed")
	}
	manager := externalruntime.NewNativeManager(executor)
	ref, _ := externalruntime.RuntimeHomeRef("live-actor", "live-native-account", 1)
	result, runErr := manager.Execute(ctx, externalruntime.ExecuteRequest{
		ActorPTID: "live-actor", AgentID: "live-agent", ConversationID: "live-conversation",
		RuntimeProfileID: modernChatAgentProfileID, RuntimeHomeRef: ref, SessionEpoch: 1,
		Prompt: "Reply exactly PEERS_NATIVE_ACCOUNT_VERIFIED. Do not call tools or read files.",
		Native: native,
	}, nil, func(context.Context, string) error { return nil }, nil)
	if !externalruntime.IsFailureKind(runErr, externalruntime.FailureCleanup) {
		if err := manager.Cleanup(context.WithoutCancel(ctx), externalruntime.CleanupRequest{
			RuntimeHomeRef: ref, Native: true, Ephemeral: true,
		}); err != nil {
			t.Fatal("real native invocation did not release its private state")
		}
		if err := os.RemoveAll(stateRoot); err != nil {
			t.Fatal("real native private state parent could not be released")
		}
	}
	if runErr != nil || result == nil || !strings.Contains(result.Content, "PEERS_NATIVE_ACCOUNT_VERIFIED") {
		var runtimeErr *externalruntime.ExecutionError
		var processErr *providercli.ExecutionError
		if errors.As(runErr, &runtimeErr) {
			t.Logf("native failure category=%s exit=%d", runtimeErr.Kind, runtimeErr.ExitCode)
		}
		if errors.As(runErr, &processErr) {
			t.Logf("process failure category=%s exit=%d", processErr.Kind, processErr.ExitCode)
		}
		t.Fatal("real native account task failed; vendor diagnostics withheld")
	}
	t.Log("real native account imported into original encrypted owner, selected CLI completed and private state released")
}
