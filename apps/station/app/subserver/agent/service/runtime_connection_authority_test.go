package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func persistConnectionTestAdmission(t *testing.T, service *TurnService, config *TurnConfig, admission *AdmissionSnapshot) {
	t.Helper()
	if err := service.persistRuntimeAuthority(context.Background(), config, admission,
		runtimeAuthorityReadiness(config, admission), 11); err != nil {
		t.Fatal(err)
	}
}

func readConnectionTestAttempt(t *testing.T, db *gorm.DB, id string) persistence.TurnAttempt {
	t.Helper()
	var attempt persistence.TurnAttempt
	if err := db.First(&attempt, "id = ?", id).Error; err != nil {
		t.Fatal(err)
	}
	return attempt
}

func readConnectionTestBinding(t *testing.T, db *gorm.DB) []byte {
	t.Helper()
	var conversation persistence.Conversation
	if err := db.First(&conversation, "id = ?", "conversation-1").Error; err != nil {
		t.Fatal(err)
	}
	return conversation.RuntimeBinding
}

func TestRuntimeBindingMatchesReboundSnapshotAcrossTwoAdmissions(t *testing.T) {
	db := openRuntimeAuthorityDB(t, "connection-rebound-admissions")
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	service := &TurnService{}
	first := runtimeAuthorityAdmission("provider-1", "model-1", 1)
	config := runtimeAuthorityConfig("turn-1", "attempt-1")
	persistConnectionTestAdmission(t, service, config, first)
	original := readConnectionTestAttempt(t, db, "attempt-1")
	if _, err := NewConversationService().RebindConversationRuntime(
		context.Background(), config.ActorID, config.ConversationID, 1,
	); err != nil {
		t.Fatal(err)
	}
	for index := 2; index <= 3; index++ {
		turnID, attemptID := fmt.Sprintf("turn-%d", index), fmt.Sprintf("attempt-%d", index)
		seedRuntimeAuthorityAttempt(t, db, turnID, attemptID)
		next := runtimeAuthorityAdmission("provider-2", "model-2", index)
		persistConnectionTestAdmission(t, service, runtimeAuthorityConfig(turnID, attemptID), next)
	}
	after := readConnectionTestAttempt(t, db, original.ID)
	if !bytes.Equal(after.RuntimeSnapshot, original.RuntimeSnapshot) ||
		after.RuntimeSnapshotHash != original.RuntimeSnapshotHash {
		t.Fatal("rebind modified original history")
	}
}

func TestRuntimeCredentialRepairAdmissionSafety(t *testing.T) {
	scenarios := []string{
		"safe", "new-turn", "connection-change", "capability-change", "agent-change",
		"missing-anchor", "tool-in-old-attempt", "running-source", "thinking-change",
		"budget-change", "corrupt-source", "missing-new-attempt", "other-turn-refreshed-safe",
		"other-turn-refreshed-tool",
	}
	for _, scenario := range scenarios {
		t.Run(scenario, func(t *testing.T) {
			db := openRuntimeAuthorityDB(t, "connection-repair-"+scenario)
			if err := db.AutoMigrate(&persistence.ToolCall{}); err != nil {
				t.Fatal(err)
			}
			seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
			service := &TurnService{}
			first := runtimeAuthorityAdmission("provider-1", "model-1", 1)
			first.ProviderConnectionFingerprint = "owner-connection-model"
			if scenario == "missing-anchor" {
				first.ProviderConnectionFingerprint = ""
			}
			config := runtimeAuthorityConfig("turn-1", "attempt-1")
			persistConnectionTestAdmission(t, service, config, first)
			if scenario != "running-source" {
				if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
					Update("status", "failed").Error; err != nil {
					t.Fatal(err)
				}
			}
			original := readConnectionTestAttempt(t, db, config.AttemptID)
			next := runtimeAuthorityAdmission("provider-1", "model-1", 2)
			next.ProviderConfigVersion = "8"
			next.ProviderConnectionFingerprint = "owner-connection-model"
			next.Capabilities.Provenance.SourceVersion = "cap-src-credential-repair"
			if scenario == "other-turn-refreshed-safe" || scenario == "other-turn-refreshed-tool" {
				// A different turn legitimately reset and established the new
				// binding. Retry safety must still inspect turn-1's old source.
				if _, err := NewConversationService().RebindConversationRuntime(
					context.Background(), config.ActorID, config.ConversationID, 1,
				); err != nil {
					t.Fatal(err)
				}
				seedRuntimeAuthorityAttempt(t, db, "turn-other", "attempt-other")
				persistConnectionTestAdmission(t, service,
					runtimeAuthorityConfig("turn-other", "attempt-other"), next)
			}
			nextConfig := runtimeAuthorityConfig("turn-1", "attempt-2")
			nextConfig.ExistingTurnID = "turn-1"
			switch scenario {
			case "new-turn":
				seedRuntimeAuthorityAttempt(t, db, "turn-2", "attempt-2")
				nextConfig = runtimeAuthorityConfig("turn-2", "attempt-2")
			case "missing-new-attempt":
			default:
				if err := db.Create(&persistence.TurnAttempt{
					ID: "attempt-2", TurnID: "turn-1", AttemptIndex: 2,
					Status: "running", StartedAt: time.Now().UTC(),
				}).Error; err != nil {
					t.Fatal(err)
				}
			}
			switch scenario {
			case "connection-change":
				next.ProviderConnectionFingerprint = "another-owner-or-endpoint"
			case "capability-change":
				next.Capabilities.Input.Image = true
			case "agent-change":
				if err := db.Model(&persistence.Agent{}).Where("id = ?", "agent-1").
					Update("version", 12).Error; err != nil {
					t.Fatal(err)
				}
			case "thinking-change":
				nextConfig.ThinkingMode = domain.ThinkingModeAuto
			case "budget-change":
				next.Budget.MaxOutputTokens++
			case "corrupt-source":
				if err := db.Model(&original).Update("runtime_snapshot_hash", "corrupt").Error; err != nil {
					t.Fatal(err)
				}
				original = readConnectionTestAttempt(t, db, original.ID)
			}
			if scenario == "tool-in-old-attempt" || scenario == "other-turn-refreshed-tool" {
				if err := db.Create(&persistence.ToolCall{
					ID: "old-tool", TurnID: "turn-1", AttemptID: "attempt-1", Status: "success",
					BoundedArguments: []byte(`{}`), ResourceRefs: []byte(`[]`),
				}).Error; err != nil {
					t.Fatal(err)
				}
			}
			oldBinding := readConnectionTestBinding(t, db)
			err := service.persistRuntimeAuthority(context.Background(), nextConfig, next,
				runtimeAuthorityReadiness(nextConfig, next), 11)
			allowed := scenario == "safe" || scenario == "other-turn-refreshed-safe"
			if allowed && err != nil {
				t.Fatal(err)
			}
			if !allowed && err == nil {
				t.Fatal("unsafe admission succeeded")
			}
			if !allowed && !bytes.Equal(oldBinding, readConnectionTestBinding(t, db)) {
				t.Fatal("failed admission changed the binding")
			}
			preserved := readConnectionTestAttempt(t, db, original.ID)
			if !bytes.Equal(preserved.RuntimeSnapshot, original.RuntimeSnapshot) ||
				preserved.RuntimeSnapshotHash != original.RuntimeSnapshotHash ||
				preserved.ProviderConnectionFingerprint != original.ProviderConnectionFingerprint {
				t.Fatal("credential repair changed original history")
			}
			if allowed {
				attempt := readConnectionTestAttempt(t, db, "attempt-2")
				snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
				if err != nil || snapshot.GetProviderConfigVersion() != "8" ||
					snapshot.GetCapabilities().GetProvenance().GetSourceVersion() != "cap-src-credential-repair" {
					t.Fatal("new attempt lost current authority", err)
				}
				for index := 3; index <= 4; index++ {
					turnID, attemptID := fmt.Sprintf("turn-%d", index), fmt.Sprintf("attempt-%d", index)
					seedRuntimeAuthorityAttempt(t, db, turnID, attemptID)
					persistConnectionTestAdmission(t, service, runtimeAuthorityConfig(turnID, attemptID), next)
				}
			}
		})
	}
}

func TestRuntimeConnectionFingerprintUsesActualResolver(t *testing.T) {
	defer setupTestCatalog()()
	db := openAdmissionTestDB(t, "connection-real-resolver")
	actor := "ptid:person:connection-owner"
	seedTestProvider(t, db, actor, "test-provider", true, `{"api_key":"before"}`)
	seedTestModel(t, db, actor, "test-provider", "test-model", true, 128000, `["chat","streaming","tools"]`)
	resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
	resolve := func() *AdmissionSnapshot {
		t.Helper()
		result, err := resolver.Resolve(context.Background(), actor, "test-provider", "test-model")
		if err != nil {
			t.Fatal(err)
		}
		if len(result.ProviderConnectionFingerprint) != 64 {
			t.Fatal("no effective connection anchor")
		}
		return result
	}
	first := resolve()
	var provider persistence.AgentProvider
	if err := db.First(&provider, "name = ?", "test-provider").Error; err != nil {
		t.Fatal(err)
	}
	// Same original management operation used by Dashboard.
	management := NewProviderManagementService(NewProviderConfigService(), NewModelConfigService(),
		NewCredentialConfigService(), nil, nil, nil)
	if _, err := management.SetCredential(context.Background(), providerOwner(&provider),
		&model.SetCredentialRequest{ProviderId: provider.Name, ApiKey: "after"}); err != nil {
		t.Fatal(err)
	}
	repaired := resolve()
	if first.ProviderConnectionFingerprint != repaired.ProviderConnectionFingerprint ||
		first.ProviderConfigVersion == repaired.ProviderConfigVersion ||
		first.SnapshotID == repaired.SnapshotID {
		t.Fatal("credential repair must preserve behavior and refresh provenance")
	}
	if err := db.Model(&provider).Updates(map[string]interface{}{
		"config": json.RawMessage(`{"base_url":"same.invalid:80","api_key":"secret-one"}`),
	}).Error; err != nil {
		t.Fatal(err)
	}
	effective := resolve().ProviderConnectionFingerprint
	if err := db.Model(&provider).Updates(map[string]interface{}{
		"base_url": "shadowed.invalid",
		"config":   json.RawMessage(`{"base_url":"http://same.invalid:80","api_key":"secret-two"}`),
	}).Error; err != nil {
		t.Fatal(err)
	}
	if resolve().ProviderConnectionFingerprint != effective {
		t.Fatal("shadowed endpoint, scheme normalization or raw secret changed effective behavior")
	}
	// Return to a BaseURL-backed endpoint before checking actual changes.
	if err := db.Model(&provider).Update("config", json.RawMessage(`{}`)).Error; err != nil {
		t.Fatal(err)
	}
	previous := resolve().ProviderConnectionFingerprint
	for _, change := range []map[string]interface{}{
		{"base_url": "localhost:8989"},
		{"config": json.RawMessage(`{"base_url":"https://another.invalid","api_key":"never-fingerprint"}`)},
		{"protocol": "anthropic"},
	} {
		if err := db.Model(&provider).Updates(change).Error; err != nil {
			t.Fatal(err)
		}
		current := resolve().ProviderConnectionFingerprint
		if current == previous {
			t.Fatal("effective connection change retained original fingerprint")
		}
		previous = current
	}
	if err := db.Model(&persistence.AgentModel{}).Where("provider_id = ?", provider.Name).
		Update("version", 2).Error; err != nil {
		t.Fatal(err)
	}
	if resolve().ProviderConnectionFingerprint == previous {
		t.Fatal("model source change retained connection fingerprint")
	}
}

func TestCredentialRepairAfterRejectedRuntimeAdmission(t *testing.T) {
	db := openRuntimeAuthorityDB(t, "connection-repair-after-rejected-admission")
	if err := db.AutoMigrate(&persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	service := &TurnService{}
	first := runtimeAuthorityAdmission("provider-1", "model-1", 1)
	first.ProviderConnectionFingerprint = "same-owned-connection"
	persistConnectionTestAdmission(t, service, runtimeAuthorityConfig("turn-1", "attempt-1"), first)
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt-1").
		Update("status", "failed").Error; err != nil {
		t.Fatal(err)
	}
	original := readConnectionTestAttempt(t, db, "attempt-1")
	for index, status := range []string{"failed", "running"} {
		if err := db.Create(&persistence.TurnAttempt{
			ID: fmt.Sprintf("attempt-%d", index+2), TurnID: "turn-1",
			AttemptIndex: uint32(index + 2), Status: status, StartedAt: time.Now().UTC(),
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	next := runtimeAuthorityAdmission("provider-1", "model-1", 3)
	next.ProviderConfigVersion = "8"
	next.ProviderConnectionFingerprint = first.ProviderConnectionFingerprint
	config := runtimeAuthorityConfig("turn-1", "attempt-3")
	config.ExistingTurnID = "turn-1"
	persistConnectionTestAdmission(t, service, config, next)
	preserved := readConnectionTestAttempt(t, db, "attempt-1")
	if !bytes.Equal(preserved.RuntimeSnapshot, original.RuntimeSnapshot) ||
		preserved.RuntimeSnapshotHash != original.RuntimeSnapshotHash ||
		len(readConnectionTestAttempt(t, db, "attempt-2").RuntimeSnapshot) != 0 {
		t.Fatal("retry rewrote the original or invented authority for the rejected attempt")
	}
}

func TestBoundRuntimeTupleUsesEffectiveSharedOwnerAndGrant(t *testing.T) {
	defer setupTestCatalog()()
	db := openAdmissionTestDB(t, "connection-shared-owner")
	actor := "ptid:person:consumer"
	seedTestProvider(t, db, actor, "test-provider", true, `{"api_key":"personal"}`)
	shared := persistence.AgentProvider{
		ID: "shared-provider", Scope: ProviderScopeStation, Name: "test-provider",
		Enabled: true, RuntimeKind: "http", Protocol: "openai-compatible",
	}
	sealed, err := sealProviderCredential(&shared, "shared")
	if err != nil {
		t.Fatal(err)
	}
	shared.KeyVaults = sealed
	if err := db.Create(&shared).Error; err != nil {
		t.Fatal(err)
	}
	grant := persistence.ProviderAccessGrant{
		ID: "shared-grant", ProviderRecordID: shared.ID, ActorPTID: actor, ModelID: "test-model",
	}
	if err := db.Create(&grant).Error; err != nil {
		t.Fatal(err)
	}
	service := &TurnService{admissionResolver: NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())}
	binding := &model.ConversationRuntimeBinding{ProviderId: "test-provider", ModelId: "test-model"}
	exists, err := service.boundRuntimeTupleExists(context.Background(), actor, binding)
	if err != nil || !exists {
		t.Fatal("authorized catalog-only shared model appeared retired", err)
	}
	effective, err := service.admissionResolver.providers.ResolveForActor(context.Background(), actor, binding.ProviderId, binding.ModelId)
	if err != nil || effective.ID != shared.ID {
		t.Fatal("personal collision replaced the shared owner", err)
	}
	if err := db.Delete(&grant).Error; err != nil {
		t.Fatal(err)
	}
	exists, err = service.boundRuntimeTupleExists(context.Background(), actor, binding)
	if err != nil || exists {
		t.Fatal("revoked shared grant fell back to personal provider", err)
	}
}

func TestRuntimeTupleResolutionPreservesInternalFailure(t *testing.T) {
	internal := errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "database failed", nil)
	if exists, err := runtimeTupleResolutionExists(internal); exists || err != internal {
		t.Fatal("internal failure was interpreted as retirement")
	}
}

func TestCredentialRepairNewAttemptPassesStrictDispatchAuthority(t *testing.T) {
	defer setupTestCatalog()()
	db := openRuntimeAuthorityDB(t, "connection-repaired-pinned-dispatch")
	if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{},
		&persistence.Credential{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	actor := runtimeAuthorityConfig("turn-1", "attempt-1").ActorID
	seedTestProvider(t, db, actor, "test-provider", true, `{"api_key":"before"}`)
	seedTestModel(t, db, actor, "test-provider", "test-model", true, 128000, `["chat","streaming","tools"]`)
	resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
	service := &TurnService{admissionResolver: resolver}
	config := runtimeAuthorityConfig("turn-1", "attempt-1")
	config.Provider, config.Model = "test-provider", "test-model"
	first, err := resolver.Resolve(context.Background(), actor, config.Provider, config.Model)
	if err != nil {
		t.Fatal(err)
	}
	config.RuntimeBudget = cloneRuntimeBudget(first.Budget)
	persistConnectionTestAdmission(t, service, config, first)
	if err := service.validatePinnedRuntimeAuthority(context.Background(), config); err != nil {
		t.Fatal("initial dispatch authority", err)
	}
	if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt-1").
		Update("status", "failed").Error; err != nil {
		t.Fatal(err)
	}
	management := NewProviderManagementService(NewProviderConfigService(), NewModelConfigService(),
		NewCredentialConfigService(), nil, nil, nil)
	if _, err := management.SetCredential(context.Background(), ActorProviderOwner(actor),
		&model.SetCredentialRequest{ProviderId: config.Provider, ApiKey: "after"}); err != nil {
		t.Fatal(err)
	}
	if err := service.validatePinnedRuntimeAuthority(context.Background(), config); err == nil {
		t.Fatal("old pinned attempt passed changed credential authority")
	}
	if err := db.Create(&persistence.TurnAttempt{
		ID: "attempt-2", TurnID: "turn-1", AttemptIndex: 2, Status: "running", StartedAt: time.Now().UTC(),
	}).Error; err != nil {
		t.Fatal(err)
	}
	nextConfig := *config
	nextConfig.AttemptID, nextConfig.ExistingTurnID = "attempt-2", "turn-1"
	next, err := resolver.Resolve(context.Background(), actor, config.Provider, config.Model)
	if err != nil {
		t.Fatal(err)
	}
	persistConnectionTestAdmission(t, service, &nextConfig, next)
	if err := service.validatePinnedRuntimeAuthority(context.Background(), &nextConfig); err != nil {
		t.Fatal("repaired new attempt failed strict dispatch authority", err)
	}
}

func TestLegacyHTTPRetryQualifiesOriginalRecordWithoutRewritingHistory(t *testing.T) {
	for _, scenario := range []string{"unchanged", "selection-only", "credential-repair", "recreated-record", "endpoint-change", "missing-fingerprint", "partial-metadata", "adapter-change", "cli-kind", "capability-change", "selection-record", "selection-model", "selection-kind", "selection-target"} {
		t.Run(scenario, func(t *testing.T) {
			defer setupTestCatalog()()
			db := openRuntimeAuthorityDB(t, "legacy-http-retry-"+scenario)
			if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{},
				&persistence.Credential{}, &persistence.ToolCall{}); err != nil {
				t.Fatal(err)
			}
			seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
			config := runtimeAuthorityConfig("turn-1", "attempt-1")
			config.Provider, config.Model = "test-provider", "test-model"
			seedTestProvider(t, db, config.ActorID, config.Provider, true, `{"api_key":"before"}`)
			seedTestModel(t, db, config.ActorID, config.Provider, config.Model, true, 128000, `["chat","streaming","tools"]`)
			resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
			service := &TurnService{admissionResolver: resolver}
			first, err := resolver.Resolve(context.Background(), config.ActorID, config.Provider, config.Model)
			if err != nil {
				t.Fatal(err)
			}
			first.ExecutionSelection = nil
			if scenario != "selection-only" {
				first.ProviderRecordID, first.ProviderAdapterVersion, first.ProviderRuntimeKind = "", "", ""
			}
			if scenario == "missing-fingerprint" {
				first.ProviderConnectionFingerprint = ""
			}
			if scenario == "partial-metadata" {
				first.ProviderRuntimeKind = "http"
			}
			config.RuntimeBudget = cloneRuntimeBudget(first.Budget)
			persistConnectionTestAdmission(t, service, config, first)
			if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt-1").
				Update("status", "failed").Error; err != nil {
				t.Fatal(err)
			}
			original := readConnectionTestAttempt(t, db, "attempt-1")
			switch scenario {
			case "credential-repair":
				management := NewProviderManagementService(NewProviderConfigService(), NewModelConfigService(),
					NewCredentialConfigService(), nil, nil, nil)
				if _, err := management.SetCredential(context.Background(), ActorProviderOwner(config.ActorID),
					&model.SetCredentialRequest{ProviderId: config.Provider, ApiKey: "after"}); err != nil {
					t.Fatal(err)
				}
			case "recreated-record":
				var provider persistence.AgentProvider
				if err := db.First(&provider, "name = ?", config.Provider).Error; err != nil {
					t.Fatal(err)
				}
				oldID := provider.ID
				provider.ID = "recreated-record"
				sealed, err := sealProviderCredential(&provider, "before")
				if err != nil {
					t.Fatal(err)
				}
				if err := db.Model(&persistence.AgentProvider{}).Where("id = ?", oldID).
					Updates(map[string]any{"id": provider.ID, "key_vaults": sealed}).Error; err != nil {
					t.Fatal(err)
				}
			case "endpoint-change":
				if err := db.Model(&persistence.AgentProvider{}).Where("name = ?", config.Provider).
					Update("base_url", "https://changed.invalid").Error; err != nil {
					t.Fatal(err)
				}
			}
			if err := db.Create(&persistence.TurnAttempt{
				ID: "attempt-2", TurnID: "turn-1", AttemptIndex: 2,
				Status: "running", StartedAt: time.Now().UTC(),
			}).Error; err != nil {
				t.Fatal(err)
			}
			nextConfig := *config
			nextConfig.AttemptID, nextConfig.ExistingTurnID = "attempt-2", "turn-1"
			next, err := resolver.Resolve(context.Background(), config.ActorID, config.Provider, config.Model)
			if err != nil {
				t.Fatal(err)
			}
			switch scenario {
			case "adapter-change":
				next.ProviderAdapterVersion = "future-adapter-revision"
			case "cli-kind":
				next.ProviderRuntimeKind = "cli"
			case "capability-change":
				next.Capabilities.Input.Image = !next.Capabilities.Input.Image
			case "selection-record":
				next.ExecutionSelection.RecordId = "different-record"
			case "selection-model":
				next.ExecutionSelection.ModelId = "different-model"
			case "selection-kind":
				next.ExecutionSelection.Kind = model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI
			case "selection-target":
				next.ExecutionSelection.TargetId = "unexpected-target"
			}
			bindingBefore := readConnectionTestBinding(t, db)
			err = service.persistRuntimeAuthority(context.Background(), &nextConfig, next,
				runtimeAuthorityReadiness(&nextConfig, next), 11)
			allowed := scenario == "unchanged" || scenario == "selection-only" || scenario == "credential-repair"
			if allowed {
				if err != nil {
					t.Fatal("unchanged original HTTP identity cannot retry", err)
				}
				if err := service.validatePinnedRuntimeAuthority(context.Background(), &nextConfig); err != nil {
					t.Fatal("new attempt failed current dispatch authority", err)
				}
				attempt := readConnectionTestAttempt(t, db, "attempt-2")
				snapshot, err := checkedAttemptRuntimeSnapshot(&attempt)
				if err != nil || snapshot.GetProviderRecordId() != next.ProviderRecordID ||
					snapshot.GetProviderAdapterVersion() != next.ProviderAdapterVersion ||
					snapshot.GetProviderRuntimeKind() != "http" ||
					!proto.Equal(snapshot.GetExecutionSelection(), next.ExecutionSelection) ||
					!proto.Equal(nextConfig.ExecutionSelection, next.ExecutionSelection) {
					t.Fatal("new attempt lost qualified Review identity", err)
				}
			} else if err == nil || !bytes.Equal(bindingBefore, readConnectionTestBinding(t, db)) {
				t.Fatal("unqualified identity was admitted or changed the binding", err)
			}
			preserved := readConnectionTestAttempt(t, db, original.ID)
			if !bytes.Equal(preserved.RuntimeSnapshot, original.RuntimeSnapshot) ||
				preserved.RuntimeSnapshotHash != original.RuntimeSnapshotHash ||
				preserved.ProviderConnectionFingerprint != original.ProviderConnectionFingerprint {
				t.Fatal("legacy qualification rewrote original history")
			}
		})
	}
}

func TestLegacyHTTPPinnedDispatchKeepsHistoricalIdentity(t *testing.T) {
	for _, mode := range []providerRuntimeAuthorityMode{
		providerRuntimeAuthorityCurrent, providerRuntimeAuthorityCommittedToolContinuation,
	} {
		for _, scenario := range []string{"selection-only", "pre-metadata", "missing-fingerprint", "recreated-record"} {
			t.Run(string(mode)+"/"+scenario, func(t *testing.T) {
				t.Cleanup(setupTestCatalog())
				db := openRuntimeAuthorityDB(t, t.Name())
				if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}); err != nil {
					t.Fatal(err)
				}
				seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
				config := runtimeAuthorityConfig("turn-1", "attempt-1")
				config.Provider, config.Model = "test-provider", "test-model"
				seedTestProvider(t, db, config.ActorID, config.Provider, true, `{"api_key":"before"}`)
				resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
				turns := &TurnService{admissionResolver: resolver}
				first, err := resolver.Resolve(context.Background(), config.ActorID, config.Provider, config.Model)
				if err != nil {
					t.Fatal(err)
				}
				first.ExecutionSelection = nil
				if scenario == "pre-metadata" {
					first.ProviderRecordID, first.ProviderRuntimeKind = "", ""
				}
				if scenario == "missing-fingerprint" {
					first.ProviderConnectionFingerprint = ""
				}
				config.RuntimeBudget = cloneRuntimeBudget(first.Budget)
				persistConnectionTestAdmission(t, turns, config, first)
				original := readConnectionTestAttempt(t, db, config.AttemptID)
				beforeBinding := readConnectionTestBinding(t, db)
				if scenario == "recreated-record" {
					var provider persistence.AgentProvider
					if err := db.Where("name = ?", config.Provider).First(&provider).Error; err != nil {
						t.Fatal(err)
					}
					if err := db.Delete(&provider).Error; err != nil {
						t.Fatal(err)
					}
					seedTestProvider(t, db, config.ActorID, config.Provider, true, `{"api_key":"before"}`)
				}
				for i := 0; i < 2; i++ {
					err := turns.validatePinnedRuntimeAuthorityWithMode(context.Background(), config, mode)
					allowed := scenario == "selection-only" || scenario == "pre-metadata"
					if (err == nil) != allowed {
						t.Fatalf("historical identity dispatch: allowed=%v error=%v", allowed, err)
					}
					if config.ExecutionSelection != nil {
						t.Fatal("historical dispatch hydrated a different active config")
					}
				}
				after := readConnectionTestAttempt(t, db, original.ID)
				if !bytes.Equal(original.RuntimeSnapshot, after.RuntimeSnapshot) ||
					original.RuntimeSnapshotHash != after.RuntimeSnapshotHash ||
					!bytes.Equal(beforeBinding, readConnectionTestBinding(t, db)) {
					t.Fatal("historical dispatch rewrote attempt or binding evidence")
				}
			})
		}
	}
}

func TestLegacyHTTPBindingFreezesOnlyNewAttempt(t *testing.T) {
	t.Cleanup(setupTestCatalog())
	db := openRuntimeAuthorityDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.AgentProvider{}, &persistence.AgentModel{}); err != nil {
		t.Fatal(err)
	}
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	config := runtimeAuthorityConfig("turn-1", "attempt-1")
	config.Provider, config.Model = "test-provider", "test-model"
	seedTestProvider(t, db, config.ActorID, config.Provider, true, `{"api_key":"before"}`)
	resolver := NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())
	turns := &TurnService{admissionResolver: resolver}
	first, err := resolver.Resolve(context.Background(), config.ActorID, config.Provider, config.Model)
	if err != nil {
		t.Fatal(err)
	}
	first.ExecutionSelection = nil
	config.RuntimeBudget = cloneRuntimeBudget(first.Budget)
	persistConnectionTestAdmission(t, turns, config, first)
	original := readConnectionTestAttempt(t, db, config.AttemptID)
	for index := 2; index <= 3; index++ {
		turnID, attemptID := fmt.Sprintf("turn-%d", index), fmt.Sprintf("attempt-%d", index)
		seedRuntimeAuthorityAttempt(t, db, turnID, attemptID)
		nextConfig := runtimeAuthorityConfig(turnID, attemptID)
		nextConfig.Provider, nextConfig.Model = config.Provider, config.Model
		next, err := resolver.Resolve(context.Background(), config.ActorID, config.Provider, config.Model)
		if err != nil {
			t.Fatal(err)
		}
		nextConfig.RuntimeBudget = cloneRuntimeBudget(next.Budget)
		persistConnectionTestAdmission(t, turns, nextConfig, next)
		if err := turns.validatePinnedRuntimeAuthority(context.Background(), nextConfig); err != nil {
			t.Fatal("new attempt could not dispatch through its frozen record", err)
		}
		binding, err := persistence.UnmarshalConversationRuntimeBinding(readConnectionTestBinding(t, db))
		if err != nil || !proto.Equal(binding.GetExecutionSelection(), next.ExecutionSelection) {
			t.Fatal("current binding did not retain the actual record", err)
		}
	}
	after := readConnectionTestAttempt(t, db, original.ID)
	if !bytes.Equal(original.RuntimeSnapshot, after.RuntimeSnapshot) || original.RuntimeSnapshotHash != after.RuntimeSnapshotHash {
		t.Fatal("new admission rewrote historical bytes or hash")
	}
}

func TestBoundRuntimeSourceRejectsUncommittedExternalEpoch(t *testing.T) {
	db := openRuntimeAuthorityDB(t, "connection-uncommitted-external-epoch")
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	service := &TurnService{}
	admission := runtimeAuthorityAdmission("provider-1", "model-1", 1)
	admission.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT
	config := runtimeAuthorityConfig("turn-1", "attempt-1")
	persistConnectionTestAdmission(t, service, config, admission)
	binding, err := persistence.UnmarshalConversationRuntimeBinding(readConnectionTestBinding(t, db))
	if err != nil {
		t.Fatal(err)
	}
	binding.ExternalSessionEpoch++
	if _, _, err := loadBoundRuntimeSnapshotTx(db, config.ConversationID, binding); err == nil {
		t.Fatal("uncommitted external epoch accepted a historical source")
	}
	if err := db.AutoMigrate(&persistence.ExternalRuntimeResetCommand{}); err != nil {
		t.Fatal(err)
	}
	for epoch := uint64(1); epoch <= 2; epoch++ {
		home, err := externalruntime.RuntimeHomeRef(config.ActorID, config.ConversationID, epoch)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&persistence.ExternalRuntimeResetCommand{
			ID: fmt.Sprintf("reset-%d", epoch), Ptid: config.ActorID, ConversationID: config.ConversationID,
			IdempotencyKey: fmt.Sprintf("reset-key-%d", epoch), ResetFence: fmt.Sprintf("reset-fence-%d", epoch),
			OldSessionEpoch: epoch, OldRuntimeHomeRef: home, State: persistence.ExternalRuntimeResetCommitted,
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	binding.ExternalSessionEpoch = 3
	binding.RuntimeHomeRef, err = externalruntime.RuntimeHomeRef(config.ActorID, config.ConversationID, 3)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := loadBoundRuntimeSnapshotTx(db, config.ConversationID, binding); err != nil {
		t.Fatal("two committed resets could not resolve original authority", err)
	}
	if err := db.Model(&persistence.ExternalRuntimeResetCommand{}).Where("old_session_epoch = ?", 1).
		Update("state", persistence.ExternalRuntimeResetPrepared).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := loadBoundRuntimeSnapshotTx(db, config.ConversationID, binding); err == nil {
		t.Fatal("missing reset fence admitted an unverified epoch chain")
	}
}
