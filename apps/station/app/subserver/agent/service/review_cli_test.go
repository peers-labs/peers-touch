package service

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

//go:embed testdata/native-review/main.go.txt
var independentNativeReviewSource []byte

//go:embed testdata/runtime-snapshot-hash.json
var runtimeSnapshotHashFixtures []byte

func TestReviewRuntimeSnapshotHashAcceptanceFixtures(t *testing.T) {
	var fixtures []struct {
		Name     string
		Hash     string
		Snapshot json.RawMessage
	}
	if err := json.Unmarshal(runtimeSnapshotHashFixtures, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			snapshot := &model.RuntimeSnapshot{}
			if err := protojson.Unmarshal(fixture.Snapshot, snapshot); err != nil {
				t.Fatal(err)
			}
			body, err := persistence.MarshalRuntimeSnapshot(snapshot)
			if err != nil {
				t.Fatal(err)
			}
			restored, err := persistence.UnmarshalRuntimeSnapshot(body)
			if err != nil || !proto.Equal(snapshot, restored) {
				t.Fatalf("original persistence changed snapshot: %v", err)
			}
			hash, err := runtimeSnapshotHash(restored)
			if err != nil || hash != fixture.Hash {
				t.Fatalf("production hash=%s expected=%s error=%v", hash, fixture.Hash, err)
			}
		})
	}
}

func buildNativeReviewProvider(t *testing.T) string {
	t.Helper()
	_, source, _, _ := runtime.Caller(0)
	root := filepath.Clean(filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", ".."))
	dir := t.TempDir()
	module := fmt.Sprintf("module independent.example/native-review\n\ngo 1.24.6\n\nrequire (\n github.com/peers-labs/peers-touch/packages/sdk/go v0.0.0\n github.com/modelcontextprotocol/go-sdk v1.3.1\n)\nreplace github.com/peers-labs/peers-touch/packages/sdk/go => %s\n", filepath.ToSlash(filepath.Join(root, "packages", "sdk", "go")))
	if err := os.WriteFile(filepath.Join(dir, "go.mod"), []byte(module), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "main.go"), independentNativeReviewSource, 0o600); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(dir, "traecli")
	command := exec.Command("go", "build", "-mod=mod", "-o", binary, ".")
	command.Dir, command.Env = dir, append(os.Environ(), "GOWORK=off")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("independent native SDK build: %v\n%s", err, output)
	}
	return binary
}

func TestCLIReviewNativeMemorySkillAndAuthority(t *testing.T) {
	binary := buildNativeReviewProvider(t)
	type reviewCase struct {
		name, scenario, wantError string
		builtin                   bool
		live                      bool
		mutate                    func(*testing.T, *gorm.DB, *persistence.AgentProvider)
		wantActions, wantBudget   int
	}
	tests := []reviewCase{
		{name: "plugin", wantActions: 3, wantBudget: 1},
		{name: "builtin", builtin: true, wantActions: 3, wantBudget: 1},
		{name: "unverified-builtin", builtin: true, wantError: "not verified"},
		{name: "no-actions", scenario: "no-actions", wantBudget: 1},
		{name: "missing-location", wantError: "location", mutate: func(t *testing.T, db *gorm.DB, _ *persistence.AgentProvider) {
			if err := db.Model(&persistence.TurnAttempt{}).Where("turn_id = ?", "turn-review").
				Update("native_execution_location", nil).Error; err != nil {
				t.Fatal(err)
			}
		}},
		{name: "foreign-actor", wantError: "original completed Turn", mutate: func(t *testing.T, db *gorm.DB, _ *persistence.AgentProvider) {
			if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-review").
				Update("actor_ptid", "foreign").Error; err != nil {
				t.Fatal(err)
			}
		}},
		{name: "sandbox-owner-missing", wantError: "original workspace owner", mutate: func(t *testing.T, db *gorm.DB, _ *persistence.AgentProvider) {
			location := &model.NativeExecutionLocation{Kind: model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_WORKSPACE_SANDBOX,
				SandboxRef: "original-allocation"}
			body, _ := protojson.Marshal(location)
			hash, _ := nativeExecutionLocationHash(location)
			if err := db.Model(&persistence.TurnAttempt{}).Where("turn_id = ?", "turn-review").
				Updates(map[string]any{"native_execution_location": body, "native_execution_location_hash": hash}).Error; err != nil {
				t.Fatal(err)
			}
		}},
		{name: "foreign-tool", scenario: "disallowed", wantError: "disallowed", wantBudget: 1},
		{name: "revoked", wantError: "not granted", mutate: func(t *testing.T, db *gorm.DB, record *persistence.AgentProvider) {
			if err := db.Where("provider_record_id = ?", record.ID).Delete(&persistence.ProviderAccessGrant{}).Error; err != nil {
				t.Fatal(err)
			}
		}},
		{name: "changed", wantError: "configuration changed", mutate: func(t *testing.T, db *gorm.DB, record *persistence.AgentProvider) {
			if err := db.Model(record).Update("version", gorm.Expr("version + 1")).Error; err != nil {
				t.Fatal(err)
			}
		}},
		{name: "recreated", wantError: "selected execution record is not available", mutate: func(t *testing.T, db *gorm.DB, record *persistence.AgentProvider) {
			replacement := *record
			replacement.ID = generateID("replacement")
			if err := db.Delete(record).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&replacement).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&persistence.ProviderAccessGrant{}).
				Where("provider_record_id = ?", record.ID).Update("provider_record_id", replacement.ID).Error; err != nil {
				t.Fatal(err)
			}
		}},
		{name: "budget", wantError: maxAuxiliaryCallsExhaustedReason, wantBudget: 1},
		{name: "timeout", scenario: "wait", wantError: "deadline exceeded", wantBudget: 1},
		{name: "mid-review-revoke", wantActions: 1, wantBudget: 1, wantError: "not granted"},
	}
	if os.Getenv("PT_NATIVE_REVIEW_LIVE_ACCOUNT_FILES_FILE") != "" {
		tests = append(tests, reviewCase{
			name: "installed-live", builtin: true, live: true, wantActions: -1, wantBudget: 1,
		})
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			defer setupTestCatalog()()
			db := openAdmissionTestDB(t, "cli_review_"+test.name)
			if err := db.AutoMigrate(&persistence.Review{}, &persistence.Agent{}, &persistence.Skill{},
				&persistence.SkillVersion{}, &persistence.SkillResource{}, &persistence.Memory{},
				&persistence.MemorySnapshot{}, &persistence.MemoryEvent{},
				&persistence.ImmutableContentBlob{}, &persistence.CapabilityManifest{},
				&persistence.AgentTurn{}, &persistence.Conversation{}, &persistence.TurnEvent{}); err != nil {
				t.Fatal(err)
			}
			ctx := context.Background()
			// Other helpers have already used seven shared slots. One native
			// Review must still perform all three owner calls using only the
			// last slot; exhaustion must refuse before any tool writes.
			initialBudget := maxAuxiliaryProviderCalls - 1
			if test.name == "budget" {
				initialBudget = maxAuxiliaryProviderCalls
			}
			if err := db.Create(&persistence.AgentTurn{
				ID: "turn-review", ConversationID: "conversation-review", AgentID: "agent-review",
				Status: "completed", StartedAt: time.Now(),
				ProviderAttemptCount: initialBudget, ProviderAuxiliaryCount: initialBudget,
			}).Error; err != nil {
				t.Fatal(err)
			}
			providers := NewProviderConfigService()
			adapterID := "native-review-test"
			selectedModel := "native-model"
			if test.live {
				selectedModel = "gpt-6-astra"
			}
			if test.builtin {
				adapterID = "native-builtin"
				program := binary
				if test.live {
					adapterID = "trae-cli"
					program = os.Getenv("PT_NATIVE_HOOK_LIVE_BINARY")
					if !filepath.IsAbs(program) || filepath.Base(program) != "traecli" {
						t.Fatal("installed live Review requires the explicit native TRAE CLI")
					}
				}
				if test.name == "unverified-builtin" {
					program = filepath.Join(t.TempDir(), "codex")
					if err := os.Symlink(binary, program); err != nil {
						t.Fatal(err)
					}
				}
				showKey := false
				if err := catalog.Register(catalog.CatalogProvider{
					ID: adapterID, Name: adapterID, Enabled: true, Protocol: "cli", RuntimeKind: "cli",
					ShowAPIKey: &showKey, CLIArgv: []string{program, "exec", "--json", "-"},
					Models: []catalog.CatalogModel{{ID: selectedModel, Type: "chat", Enabled: true,
						ContextWindow: 8192, Capabilities: []string{"text-input", "text-output"}}},
				}); err != nil {
					t.Fatal(err)
				}
			} else {
				plugin, err := LoadProviderPlugin(ctx, ProviderPluginConfig{Kind: "runtime", PluginID: adapterID, Version: "1", ExecPath: binary})
				if err != nil {
					t.Fatal(err)
				}
				defer plugin.Close(context.Background())
			}
			record, err := providers.Create(ctx, ProviderCreateRequest{
				Scope: ProviderScopeStation, ProviderID: adapterID,
			})
			if err != nil {
				t.Fatal(err)
			}
			if test.live {
				// Only the approved file-reference manifest is read here. Account
				// bytes pass through the original encrypted credential owner.
				var refs []struct{ Path, Source string }
				body, err := os.ReadFile(os.Getenv("PT_NATIVE_REVIEW_LIVE_ACCOUNT_FILES_FILE"))
				if err != nil || json.Unmarshal(body, &refs) != nil || len(refs) != 1 {
					t.Fatal("approved live Review account references are unavailable")
				}
				var files []*model.NativeAccountFile
				for _, ref := range refs {
					content, err := os.ReadFile(ref.Source)
					if err != nil {
						t.Fatal("approved live Review account input is unavailable")
					}
					files = append(files, &model.NativeAccountFile{Path: ref.Path, Content: content})
				}
				if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
					Scope: ProviderScopeStation, ProviderID: record.Name,
					NativeAccount: &model.NativeAccount{RecordId: record.ID, AdapterId: adapterID,
						TargetId: "default", Files: files},
				}); err != nil {
					t.Fatal("original live Review account import failed")
				}
			}
			if test.scenario != "" {
				if err := db.Model(record).Update("config", []byte(fmt.Sprintf(`{"scenario":%q}`, test.scenario))).Error; err != nil {
					t.Fatal(err)
				}
			}
			record, err = providers.GetOwned(ctx, StationProviderOwner(), record.Name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := providers.SetAccess(ctx, record.Name, 0, []persistence.ProviderAccessGrant{
				{ActorPTID: "actor-a", ModelID: selectedModel},
			}); err != nil {
				t.Fatal(err)
			}
			resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
			admitted, err := resolver.Resolve(ctx, "actor-a", record.Name, selectedModel)
			if err != nil {
				t.Fatal(err)
			}
			pinned := newRuntimeSnapshot(admitted, "1", domain.ThinkingMode(""))
			if test.builtin {
				pinned.ExternalSessionEpoch = 1
				pinned.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT
			}
			if err := db.Create(&persistence.Conversation{ID: "conversation-review", AgentID: "agent-review",
				ActorPTID: "actor-a", Title: "original Review", ProviderID: record.Name}).Error; err != nil {
				t.Fatal(err)
			}
			body, err := persistence.MarshalRuntimeSnapshot(pinned)
			if err != nil {
				t.Fatal(err)
			}
			hash, err := runtimeSnapshotHash(pinned)
			if err != nil {
				t.Fatal(err)
			}
			location := &model.NativeExecutionLocation{Kind: model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE}
			locationBody, _ := protojson.Marshal(location)
			locationHash, _ := nativeExecutionLocationHash(location)
			if err := db.Create(&persistence.TurnAttempt{ID: "original-review-attempt", TurnID: "turn-review",
				AttemptIndex: 1, Status: "completed", StartedAt: time.Now(), RuntimeSnapshot: body,
				RuntimeSnapshotHash: hash, NativeExecutionLocation: locationBody,
				NativeExecutionLocationHash: locationHash}).Error; err != nil {
				t.Fatal(err)
			}
			if test.builtin {
				binding, err := newConversationRuntimeBinding(pinned, "actor-a", "conversation-review", time.Now())
				if err != nil {
					t.Fatal(err)
				}
				if err := installNativeBindingSnapshot(binding, pinned, "original-review-attempt"); err != nil {
					t.Fatal(err)
				}
				slot := binding.NativeBindings[0]
				slot.ExecutionLocation, slot.LocationSourceAttemptId = location, "original-review-attempt"
				if err := syncActiveNativeBinding(binding); err != nil {
					t.Fatal(err)
				}
				bindingBody, err := persistence.MarshalConversationRuntimeBinding(binding)
				if err != nil {
					t.Fatal(err)
				}
				if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-review").
					Update("runtime_binding", bindingBody).Error; err != nil {
					t.Fatal(err)
				}
			}
			if test.mutate != nil {
				test.mutate(t, db, record)
			}
			executor := providercli.NewExecutor()
			executor.RuntimeBaseDir = t.TempDir()
			native := NewExternalRuntimeService(db, nil, nil, nil)
			native.SetCLIExecutor(executor, resolver)
			memory := NewMemoryService(nil)
			skills := NewSkillService(NewSkillsGuardService(), nil)
			registry := NewToolRegistryService(memory, skills)
			if test.name == "mid-review-revoke" {
				definition := *registry.Definitions([]string{"memory"})[0]
				original := definition.Handler
				definition.Handler = func(callCtx context.Context, meta *domain.ToolCallMeta, args json.RawMessage) (*domain.ToolResult, error) {
					result, err := original(callCtx, meta, args)
					if deleteErr := db.Where("provider_record_id = ?", record.ID).Delete(&persistence.ProviderAccessGrant{}).Error; deleteErr != nil {
						t.Error(deleteErr)
					}
					return result, err
				}
				registry.Register(&definition)
			}
			service := NewProviderService(nil)
			service.SetAdmissionResolver(resolver)
			review := NewReviewService(nil, nil, service, memory, skills, registry, nil)
			review.SetExternalRuntimeService(native)
			budget := 0
			turns := &TurnService{}
			review.SetAuxiliaryDispatchReserver(func(callCtx context.Context, turnID string) error {
				budget++
				return turns.ReserveAuxiliaryProviderDispatch(callCtx, turnID)
			})
			messages := []domain.Message{
				{Role: domain.MessageRoleUser, Content: "Do not run tools. Reply Noted5."},
				{Role: domain.MessageRoleAssistant, ToolCallsJSON: json.RawMessage(`[{"id":"foreground-call","name":"local_shell_exec","arguments":"{}"}]`)},
				{Role: domain.MessageRoleTool, Content: "foreground-result", MetadataJSON: json.RawMessage(`{"tool_call_id":"foreground-call"}`)},
				{Role: domain.MessageRoleAssistant, Content: "final-answer"},
			}
			if test.live {
				messages = []domain.Message{
					{Role: domain.MessageRoleUser, Content: "Turn CSV input into a concise UTF-8 report with an explicit total. When restoring a missing HTML dependency, preserve the original entry file."},
					{Role: domain.MessageRoleAssistant, Content: "Completed the CSV report by reading the original input, summing the amounts and writing a UTF-8 report. Recovered the missing local CSS dependency without changing the HTML entry file, then reopened that original entry successfully."},
					{Role: domain.MessageRoleUser, Content: "My durable working preference is concise UTF-8 reports with an explicit total, and preserving the original entry file when restoring missing local resources. The CSV-to-report and HTML dependency recovery procedures should be reusable for future work. Do not run tools or write files in this response; reply only Noted."},
					{Role: domain.MessageRoleAssistant, Content: "Noted."},
				}
			}
			if test.name == "timeout" {
				deadline, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
				defer cancel()
				review.runCLIReview(deadline, generateID("review"), "turn-review", "conversation-review",
					"agent-review", "actor-a", domain.ReviewTypeCombined, messages, pinned,
					&domain.NudgeState{}, true, true, time.Now())
			} else {
				review.runReview("turn-review", "conversation-review", "agent-review", "actor-a",
					record.Name, selectedModel, domain.ReviewTypeCombined, messages, &domain.NudgeState{}, true, true, pinned)
			}
			var outcome persistence.Review
			if err := db.First(&outcome, "turn_id = ?", "turn-review").Error; err != nil {
				t.Fatal(err)
			}
			var actions []string
			if err := json.Unmarshal(outcome.ActionsTaken, &actions); err != nil {
				t.Fatal(err)
			}
			actionsMatch := len(actions) == test.wantActions
			if test.live {
				actionsMatch = len(actions) >= 2 && len(actions) <= reviewMaxIterations
				for _, action := range actions {
					if strings.HasSuffix(action, " [error]") {
						actionsMatch = false
					}
				}
				t.Logf("installed live Review original actions=%d budget=%d has_error=%t",
					len(actions), budget, outcome.ErrorReason != nil)
			}
			if !actionsMatch || budget != test.wantBudget || outcome.RetryAttempted ||
				outcome.CredentialID == nil || *outcome.CredentialID != record.ID {
				t.Fatalf("native review changed identity, budget or actions: %+v actions=%v budget=%d", outcome, actions, budget)
			}
			var charged persistence.AgentTurn
			if err := db.First(&charged, "id = ?", "turn-review").Error; err != nil {
				t.Fatal(err)
			}
			wantCount := initialBudget + uint32(test.wantBudget)
			if test.name == "budget" {
				wantCount = initialBudget
			}
			if charged.ProviderAuxiliaryCount != wantCount || charged.ProviderAttemptCount != wantCount {
				t.Fatalf("native task did not retain the shared atomic counter: %+v want=%d", charged, wantCount)
			}
			if test.wantError == "" {
				if outcome.ErrorReason != nil {
					t.Fatal(*outcome.ErrorReason)
				}
			} else if outcome.ErrorReason == nil || !strings.Contains(*outcome.ErrorReason, test.wantError) {
				t.Fatalf("native review hid failure %q: %+v", test.wantError, outcome)
			}
			var memories []persistence.Memory
			var saved []persistence.Skill
			db.Find(&memories)
			db.Find(&saved)
			if test.live {
				if len(memories) == 0 || len(saved) == 0 {
					t.Fatal("installed live Review did not persist original Memory and Skill")
				}
				for _, memory := range memories {
					if memory.AgentID != "agent-review" || memory.Source != "review" ||
						memory.SourceReviewID == nil || *memory.SourceReviewID != outcome.ID ||
						memory.SourceTurnID == nil || *memory.SourceTurnID != "turn-review" {
						t.Fatal("installed live Review lost original Memory provenance")
					}
				}
				for _, skill := range saved {
					if skill.AgentID != "agent-review" || skill.Version == 0 || skill.Content == "" {
						t.Fatal("installed live Review lost original Skill persistence")
					}
				}
			} else if test.wantActions > 0 {
				if len(memories) != 1 || memories[0].AgentID != "agent-review" || memories[0].Source != "review" ||
					memories[0].SourceReviewID == nil || *memories[0].SourceReviewID != outcome.ID ||
					memories[0].SourceTurnID == nil || *memories[0].SourceTurnID != "turn-review" ||
					(test.wantActions > 1 && (len(saved) != 1 || saved[0].AgentID != "agent-review" || saved[0].Version != 2 ||
						!strings.Contains(saved[0].Content, "before continuing"))) {
					t.Fatalf("original persistence/provenance lost: memories=%+v skills=%+v", memories, saved)
				}
				if test.wantActions == 1 && len(saved) != 0 {
					t.Fatal("native review wrote Skill after grant withdrawal")
				}
			} else if len(memories) != 0 || len(saved) != 0 {
				t.Fatal("refused native review wrote data")
			}
			workspaces, _ := filepath.Glob(filepath.Join(executor.RuntimeBaseDir, "native-runtimes", "*"))
			if len(workspaces) != 0 {
				t.Fatal("native review workspace survived completion")
			}
		})
	}
}

func TestReviewFrozenExecutorIdentityIsHashBound(t *testing.T) {
	snapshot := &model.RuntimeSnapshot{ProviderRecordId: "record",
		ProviderAdapterVersion: "1", ProviderRuntimeKind: "cli"}
	original, err := runtimeSnapshotHash(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*model.RuntimeSnapshot){
		func(value *model.RuntimeSnapshot) { value.ProviderRecordId = "recreated" },
		func(value *model.RuntimeSnapshot) { value.ProviderAdapterVersion = "2" },
		func(value *model.RuntimeSnapshot) { value.ProviderRuntimeKind = "http" },
	} {
		changed := proto.Clone(snapshot).(*model.RuntimeSnapshot)
		mutate(changed)
		hash, err := runtimeSnapshotHash(changed)
		if err != nil || hash == original {
			t.Fatalf("frozen native executor identity escaped attempt integrity: %v", err)
		}
	}
}

func TestReviewSelectionHydratesOriginalToolContinuation(t *testing.T) {
	turns, config, db := setupPinnedProviderExecution(t, t.Name())
	config.reviewRuntimeSnapshot = nil
	if err := turns.validatePinnedRuntimeAuthorityWithMode(
		context.Background(), config, providerRuntimeAuthorityCommittedToolContinuation,
	); err != nil {
		t.Fatal(err)
	}
	var attempt persistence.TurnAttempt
	if err := db.First(&attempt, "id = ?", config.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	original, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
	if err != nil {
		t.Fatal(err)
	}
	if config.reviewRuntimeSnapshot == nil || !proto.Equal(config.reviewRuntimeSnapshot, original) {
		t.Fatal("completed tool continuation lost its original Review selection")
	}
}
