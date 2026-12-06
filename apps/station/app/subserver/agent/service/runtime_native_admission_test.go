package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/proto"
)

func TestNativeCLIAdmissionKeepsRecordTargetAndGrantWithoutModel(t *testing.T) {
	db := openAdmissionTestDB(t, t.Name())
	binary := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{
		ID: "native-test", Name: "Native", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
		ShowAPIKey: &showKey, CLIArgv: []string{binary},
	}})
	defer catalog.RestoreForTesting()
	providers := NewProviderConfigService()
	record := newProviderRecord(ProviderCreateRequest{Scope: ProviderScopeStation, ProviderID: "native-test"})
	if err := db.Create(record).Error; err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := providers.SetAccess(ctx, record.Name, 0,
		[]persistence.ProviderAccessGrant{{ActorPTID: "actor", ModelID: "restricted-model"}}); err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	selection := &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: record.ID, TargetId: "default",
	}
	if _, err := resolver.ResolveSelection(ctx, "actor", selection); err == nil {
		t.Fatal("restricted model grant became an unspecified native account grant")
	}
	selection.ModelId = "restricted-model"
	admission, err := resolver.ResolveSelection(ctx, "actor", selection)
	if err != nil || admission.RuntimeKind != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
		admission.Capabilities.GetLimits().GetContextTokens() != 0 || admission.Budget.GetMaxInputTokens() != 0 ||
		!proto.Equal(admission.ExecutionSelection, selection) {
		t.Fatalf("native admission=%+v error=%v", admission, err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 1,
		[]persistence.ProviderAccessGrant{{ActorPTID: "actor", AllModels: true}}); err != nil {
		t.Fatal(err)
	}
	selection.ModelId = ""
	if _, err := resolver.ResolveSelection(ctx, "actor", selection); err != nil {
		t.Fatal("unrestricted native target still required a model", err)
	}
	wrongTarget := cloneExecutionSelection(selection)
	wrongTarget.TargetId = "other"
	if _, err := resolver.ResolveSelection(ctx, "actor", wrongTarget); err == nil {
		t.Fatal("another native target was admitted")
	}
	if err := db.Model(record).Update("backend_provider_id", "old-http-binding").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := resolver.Resolve(ctx, "actor", record.Name, ""); err == nil {
		t.Fatal("old HTTP binding remained executable as native CLI")
	}
}

func TestNativeCLIOriginalTurnAdmissionDoesNotRequireModelTokenBudget(t *testing.T) {
	for _, nativeModel := range []string{"", "native-model"} {
		t.Run("model="+nativeModel, func(t *testing.T) {
			db, turns, admissions := modelSelectionFixture(t)
			binary := filepath.Join(t.TempDir(), "codex")
			if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
				t.Fatal(err)
			}
			showKey := false
			catalog.SetForTesting([]catalog.CatalogProvider{{
				ID: "native-test", Name: "Native", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
				ShowAPIKey: &showKey, CLIArgv: []string{binary},
			}})
			record := newProviderRecord(ProviderCreateRequest{ActorPTID: selectionTestActor, ProviderID: "native-test"})
			if err := db.Create(record).Error; err != nil {
				t.Fatal(err)
			}
			selection := &model.ExecutionSelection{
				Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
				RecordId: record.ID, TargetId: "default", ModelId: nativeModel,
			}
			request := inheritedSelectionRequest("native-original-admission")
			request.ExecutionSelection = selection
			original := proto.Clone(request)
			admitted, created, err := admissions.AdmitNewConversation(context.Background(), selectionTestActor,
				request, NewConversationAdmission{ConversationID: request.ConversationId}, "")
			if err != nil || !created || admitted.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_STARTED {
				t.Fatal("original native admission required an HTTP token budget", admitted, err)
			}
			if !proto.Equal(original, request) {
				t.Fatal("native budget handling changed the original command")
			}
			var turn persistence.AgentTurn
			if err := db.First(&turn, "id = ?", admitted.GetTurnId()).Error; err != nil {
				t.Fatal(err)
			}
			pinned, err := persistence.UnmarshalExecutionSelection(turn.AdmittedExecutionSelection)
			if err != nil || !proto.Equal(pinned, selection) {
				t.Fatal("native admission lost its original record/target/model", err)
			}
			admission, err := turns.admissionResolver.ResolveSelection(context.Background(), selectionTestActor, pinned)
			if err != nil || admission.Budget.GetMaxInputTokens() != 0 ||
				admission.Budget.GetMaxAttachmentBytes() == 0 || admission.Budget.GetMaxToolCalls() == 0 ||
				admission.Budget.GetWallTimeMs() == 0 {
				t.Fatal("native admission changed the original observable budgets", admission, err)
			}
			if err := validateAdmittedInputBudget(turns.compression, turn.ID, admission.Budget, pinned,
				request.UserInput+"\noriginal amendment"); err != nil {
				t.Fatal("original admitted native input still required an HTTP token budget", err)
			}
		})
	}
}

func TestNativeCLISelectedTurnRunsOriginalRecordAndPersistsLateSession(t *testing.T) {
	db := openExternalRuntimeServiceDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}, &persistence.Credential{}); err != nil {
		t.Fatal(err)
	}
	ensureProviderAuthorityTestSchema(t, db)
	injectOrchestrationServiceTestStore(t, db)
	root := t.TempDir()
	binary := filepath.Join(root, "codex")
	script := `#!/bin/sh
cat > input
printf '%s\n' "$@" > native-arguments
for skill in "$CODEX_HOME"/skills/peers-touch/skill-*; do
  if [ -f "$skill/SKILL.md" ]; then
    cat "$skill/SKILL.md" > skill-input
    cat "$skill/references/input.md" > skill-reference
  fi
done
printf '%s\n' '{"type":"text.delta","content":"native answer"}' '{"type":"thread.started","thread_id":"native-session"}' '{"type":"turn.completed"}'
`
	if err := os.WriteFile(binary, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	showKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{
		ID: "native-test", Name: "Native", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
		ShowAPIKey: &showKey, CLIArgv: []string{binary}, Configurable: []string{"timeout"},
	}})
	defer catalog.RestoreForTesting()
	record := newProviderRecord(ProviderCreateRequest{ActorPTID: "ptid:person:owner", ProviderID: "native-test"})
	nativeConfig := DefaultProviderRuntimeConfig(providerCatalog(record))
	nativeConfig.GlobalPrompt = "original executor Profile rules\r\n"
	encodedConfig, err := EncodeProviderRuntimeConfig(providerCatalog(record), nativeConfig)
	if err != nil {
		t.Fatal(err)
	}
	record.Config = encodedConfig
	if err := db.Create(record).Error; err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
	admission, err := resolver.Resolve(context.Background(), record.ActorPTID, record.Name, "")
	if err != nil {
		t.Fatal(err)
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
	snapshotBytes, _ := persistence.MarshalRuntimeSnapshot(snapshot)
	hash, _ := runtimeSnapshotHash(snapshot)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt-1").
		Updates(map[string]any{"runtime_snapshot": snapshotBytes, "runtime_snapshot_hash": hash, "status": "running"}).Error; err != nil {
		t.Fatal(err)
	}
	service := NewExternalRuntimeService(db, nil, nil, nil)
	executor := providercli.NewExecutor()
	executor.RuntimeBaseDir = root
	service.SetCLIExecutor(executor, resolver)
	turns := &TurnService{admissionResolver: resolver, externalRuntime: service}
	config := &TurnConfig{ActorID: record.ActorPTID, AgentID: "agent-1", ConversationID: "conversation-1",
		TurnID: "turn-1", AttemptID: "attempt-1", Provider: record.Name, Model: "",
		ExecutionSelection: admission.ExecutionSelection, reviewRuntimeSnapshot: snapshot}
	if err := turns.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal("native launch authority still required an HTTP model", err)
	}
	httpConfig := *config
	httpConfig.ExecutionSelection = &model.ExecutionSelection{Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL,
		RecordId: record.ID}
	if err := turns.validatePinnedRuntimeAuthority(context.Background(), &httpConfig); err == nil {
		t.Fatal("blank HTTP model was admitted by native authority exception")
	}
	request := externalTurnRequest("conversation-1", "attempt-1", "current input")
	request.TurnID = "turn-1"
	request.Snapshot = snapshot
	bindNativeTestLocation(t, db, request)
	assembly := &PromptAssemblyResult{}
	if err := turns.prepareExternalRuntimeExecutorInstructions(context.Background(), config, assembly); err != nil {
		t.Fatal(err)
	}
	if err := turns.prepareExternalRuntimeInputs(config, assembly); err != nil {
		t.Fatal(err)
	}
	ledger, err := buildContextLedger(config, request.TurnID, assembly, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := turns.persistContextLedger(context.Background(), ledger); err != nil {
		t.Fatal(err)
	}
	request.ContextInputs = config.nativeContexts
	request.BeforeLaunch = func(ctx context.Context) error { return turns.validatePinnedRuntimeAuthority(ctx, config) }
	if len(request.ContextInputs) != 1 || request.ContextInputs[0].Content != nativeConfig.GlobalPrompt ||
		request.ContextInputs[0].SourceRefs[0] != "executor:"+record.ID+":config="+snapshot.ProviderConfigVersion+":global_prompt" {
		t.Fatal("original executor instructions did not enter the versioned Turn ledger")
	}
	result, err := service.ExecuteTurn(context.Background(), request, nil)
	if err != nil || result.Content != "native answer" {
		t.Fatalf("selected native Turn=%+v error=%v", result, err)
	}
	if binding := loadExternalRuntimeBinding(t, db, "conversation-1"); binding.GetExternalSessionId() != "native-session" ||
		!proto.Equal(binding.GetExecutionSelection(), admission.ExecutionSelection) {
		t.Fatal("late native session lost original execution identity")
	}
	nativeArguments, err := os.ReadFile(filepath.Join(root, "native-runtimes", binding.RuntimeHomeRef, "native-arguments"))
	if err != nil || !strings.Contains(string(nativeArguments), "original executor Profile rules") ||
		!strings.Contains(string(nativeArguments), "developer_instructions=") {
		t.Fatal("original executor instructions lost their native priority", err)
	}
	attempt := readConnectionTestAttempt(t, db, "attempt-1")
	request.Snapshot, err = persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(record).Update("enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	request.UserInput = "must not execute"
	if _, err := service.ExecuteTurn(context.Background(), request, nil); err == nil {
		t.Fatal("disabled original CLI continued executing")
	}
	input, err := os.ReadFile(filepath.Join(root, "native-runtimes", binding.RuntimeHomeRef, "input"))
	if err != nil || !strings.HasSuffix(string(input), "User:\ncurrent input") ||
		strings.Contains(string(input), "System") || strings.Contains(string(input), "original executor Profile rules") {
		t.Fatal("denied native dispatch changed original process input", string(input), err)
	}
	if err := db.Model(record).Update("enabled", true).Error; err != nil {
		t.Fatal(err)
	}
	request.UserInput = "read original complete Skill"
	assertNativeSkillPackageDelivery(t, db, service, request, "delivered")
	assertNativeInputDelivery(t, db, service, request, true)
}
