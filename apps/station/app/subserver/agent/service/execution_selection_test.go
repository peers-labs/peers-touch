package service

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestExecutionSelectionConversationWritesRejectRevokedNativeAccount(t *testing.T) {
	_, _, admissions := fixtureExecutionSelection(t, "provider-a")
	db := admissions.db
	if err := db.AutoMigrate(&persistence.AgentMessage{}); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(t.TempDir(), "traecli")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nexit 0\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	noKey := false
	catalog.SetForTesting([]catalog.CatalogProvider{{
		ID: "trae-cli", Enabled: true, RuntimeKind: "cli", Protocol: "cli",
		ShowAPIKey: &noKey, CLIArgv: []string{binary},
	}})
	ctx := context.Background()
	configs := NewProviderConfigService()
	record, err := configs.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeActor, ActorPTID: selectionTestActor,
		ProviderID: "original-native", CLIAdapterID: "trae-cli",
	})
	if err != nil {
		t.Fatal(err)
	}
	credentials := NewCredentialConfigService()
	status, err := credentials.Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeActor, ActorPTID: selectionTestActor, ProviderID: record.Name,
		NativeAccount: &model.NativeAccount{
			RecordId: record.ID, AdapterId: "trae-cli", TargetId: "default",
			Files: []*model.NativeAccountFile{{Path: "trae/cli/auth.json", Content: []byte("test-account")}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	selection := &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: record.ID, TargetId: "default",
	}
	conversations := NewConversationService()
	topic, err := conversations.CreateConversation(ctx, "agent-1", selectionTestActor,
		"Original native Topic", "", "", "", selection)
	if err != nil {
		t.Fatal("ready native selection could not create a conversation", err)
	}
	topic, err = conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		topic.Version, "", "", nil, nil, nil, nil, selection)
	if err != nil {
		t.Fatal("ready native selection could not update a conversation", err)
	}
	content := "original completed reply"
	if err := db.Create(&persistence.AgentMessage{
		ID: "original-native-reply", ConversationID: topic.ConversationID,
		Role: "assistant", Status: "completed", Content: &content, Seq: 1,
	}).Error; err != nil {
		t.Fatal(err)
	}
	before, _, _, err := conversations.ListMessages(ctx, selectionTestActor, topic.ConversationID, 0, 0, 50)
	if err != nil || len(before) != 1 {
		t.Fatal("original history was not readable", err)
	}
	if err := credentials.Delete(ctx, CredentialDeleteRequest{
		Scope: ProviderScopeActor, ActorPTID: selectionTestActor,
		ProviderID: record.Name, Version: status.Version,
	}); err != nil {
		t.Fatal(err)
	}
	assertRevoked := func(operation string, err error) {
		t.Helper()
		var business *errcode.BizError
		if !errors.As(err, &business) || business.Code != errcode.AgentRuntimeUnavailable ||
			business.HTTPStatus != http.StatusServiceUnavailable ||
			business.Payload.GetDetails()["reason_code"] != "native_login_required" {
			t.Errorf("%s accepted revoked selection or lost typed rejection: %v", operation, err)
		}
	}
	_, err = NewRuntimeAdmissionResolver(configs, NewModelConfigService()).ResolveSelection(ctx, selectionTestActor, selection)
	assertRevoked("runtime admission", err)
	_, err = conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		topic.Version, "", "", nil, nil, nil, nil, selection)
	assertRevoked("conversation update", err)
	_, err = conversations.CreateConversation(ctx, "agent-1", selectionTestActor,
		"Rejected native Topic", "", "", "", selection)
	assertRevoked("conversation create", err)
	_, err = conversations.CreateConversationWithID(ctx, "rejected-native-topic", "agent-1", selectionTestActor,
		"Rejected native Topic", "", "", "", selection)
	assertRevoked("conversation create with ID", err)
	after, err := conversations.GetConversation(ctx, selectionTestActor, topic.ConversationID)
	if err != nil || after.Version != topic.Version || !proto.Equal(after.ExecutionSelection, selection) {
		t.Error("rejected write changed the original conversation", err)
	}
	renamed, err := conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		topic.Version, "Renamed after revocation", "", nil, nil, nil, nil, nil)
	if err != nil || renamed.Version != topic.Version+1 || !proto.Equal(renamed.ExecutionSelection, selection) {
		t.Fatal("revocation blocked unrelated title edit or changed original reference", err)
	}
	history, _, _, err := conversations.ListMessages(ctx, selectionTestActor, topic.ConversationID, 0, 0, 50)
	if err != nil || !reflect.DeepEqual(before, history) {
		t.Fatal("revocation or rejected writes changed completed history", err)
	}
	var count int64
	if err := db.Model(&persistence.Conversation{}).Where("title = ?", "Rejected native Topic").Count(&count).Error; err != nil || count != 0 {
		t.Fatal("rejected creation persisted a conversation", count, err)
	}
}

func TestExecutionSelectionConversationCRUDKeepsOriginalReference(t *testing.T) {
	selection, _, admissions := fixtureExecutionSelection(t, "provider-a")
	ctx := context.Background()
	conversations := NewConversationService()
	topic, err := conversations.CreateConversation(ctx, "agent-1", selectionTestActor,
		"Original Topic", "", "", "", selection)
	if err != nil || !proto.Equal(topic.ExecutionSelection, selection) ||
		topic.ProviderID != "provider-a" || topic.ModelName != selection.ModelId {
		t.Fatalf("create lost selected resource: topic=%+v error=%v", topic, err)
	}
	renamed, err := conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		topic.Version, "Renamed Topic", "", nil, nil, nil, nil, nil)
	if err != nil || renamed.Version != topic.Version+1 || !proto.Equal(renamed.ExecutionSelection, selection) {
		t.Fatalf("unrelated CAS mutation lost selection: topic=%+v error=%v", renamed, err)
	}
	if _, err := conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		topic.Version, "", "", nil, nil, nil, nil, selection); err == nil {
		t.Fatal("stale selection CAS succeeded")
	}
	foreign := cloneExecutionSelection(selection)
	foreign.RecordId = "unavailable-record"
	if _, err := conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		renamed.Version, "", "", nil, nil, nil, nil, foreign); err == nil {
		t.Fatal("unavailable record was persisted")
	}
	after, err := conversations.GetConversation(ctx, selectionTestActor, topic.ConversationID)
	if err != nil || after.Version != renamed.Version || !proto.Equal(after.ExecutionSelection, selection) {
		t.Fatal("failed selection write changed the Topic", err)
	}
	if _, err := conversations.CreateConversation(ctx, "agent-1", "ptid:person:foreign",
		"Foreign", "", "", "", selection); err == nil {
		t.Fatal("foreign actor copied an execution reference")
	}
	if err := admissions.db.Where("id = ?", selection.RecordId).Delete(&persistence.AgentProvider{}).Error; err != nil {
		t.Fatal(err)
	}
	seedTestProvider(t, admissions.db, selectionTestActor, "provider-a", true, `{"api_key":"test-only"}`)
	if _, err := conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		renamed.Version, "", "", nil, nil, nil, nil, selection); err == nil {
		t.Fatal("same-named recreation replaced the original reference")
	}
	after, err = conversations.GetConversation(ctx, selectionTestActor, topic.ConversationID)
	if err != nil || !proto.Equal(after.ExecutionSelection, selection) {
		t.Fatal("read projection lost unavailable original identity", err)
	}
	empty := ""
	cleared, err := conversations.UpdateConversation(ctx, selectionTestActor, topic.ConversationID,
		renamed.Version, "", "", &empty, &empty, nil, nil, nil)
	if err != nil || cleared.ExecutionSelection != nil || cleared.ProviderID != "" || cleared.ModelName != "" {
		t.Fatal("explicit default inheritance did not clear the complete override", err)
	}
}

func TestExecutionSelectionConstrainedGrantRejectsUnspecifiedNativeModel(t *testing.T) {
	t.Cleanup(setupTestCatalog())
	openAdmissionTestDB(t, t.Name())
	ctx := context.Background()
	providers := NewProviderConfigService()
	record, err := providers.Create(ctx, ProviderCreateRequest{
		Scope: ProviderScopeStation, ProviderID: "test-provider",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewCredentialConfigService().Set(ctx, CredentialSetRequest{
		Scope: ProviderScopeStation, ProviderID: record.Name, APIKey: "grant-test-key",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 0,
		[]persistence.ProviderAccessGrant{{ActorPTID: "actor-a", ModelID: "test-model"}}); err != nil {
		t.Fatal(err)
	}
	resolver := NewRuntimeAdmissionResolver(providers, NewModelConfigService())
	items, err := resolver.ListAvailableModels(ctx, "actor-a")
	if err != nil || len(items) != 1 || items[0].ID != "test-model" ||
		items[0].ExecutionSelection.GetRecordId() != record.ID {
		t.Fatalf("constrained catalog entry disappeared: items=%+v error=%v", items, err)
	}
	record.RuntimeKind = providerRuntimeCLI
	if err := providers.Authorize(ctx, "actor-a", record, ""); err == nil {
		t.Fatal("unspecified native model bypassed a constrained grant")
	}
	if err := providers.Authorize(ctx, "actor-a", record, "test-model"); err != nil {
		t.Fatal("explicitly granted native model was rejected", err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 1,
		[]persistence.ProviderAccessGrant{{ActorPTID: "actor-a", AllModels: true}}); err != nil {
		t.Fatal(err)
	}
	if err := providers.Authorize(ctx, "actor-a", record, ""); err != nil {
		t.Fatal("all-model grant did not authorize an unspecified native model", err)
	}
	if _, err := providers.SetAccess(ctx, record.Name, 2, nil); err != nil {
		t.Fatal(err)
	}
	if err := providers.Authorize(ctx, "actor-a", record, ""); err == nil {
		t.Fatal("revoked all-model grant remained usable")
	}
}

func TestExecutionSelectionHomeCreationPersistsExplicitOverride(t *testing.T) {
	selection, _, admissions := fixtureExecutionSelection(t, "provider-a")
	ctx := context.Background()
	input := inheritedSelectionRequest("typed-home-explicit")
	input.ExecutionSelection = selection
	raw := proto.Clone(input).(*model.ExecuteTurnRequest)
	if _, _, err := admissions.AdmitNewConversation(ctx, selectionTestActor, input,
		NewConversationAdmission{ConversationID: input.ConversationId}, ""); err != nil {
		t.Fatal(err)
	}
	var topic persistence.Conversation
	if err := admissions.db.First(&topic, "id = ?", input.ConversationId).Error; err != nil {
		t.Fatal(err)
	}
	stored, err := persistence.UnmarshalExecutionSelection(topic.ExecutionSelection)
	if err != nil || !proto.Equal(stored, selection) || topic.ProviderID != "provider-a" ||
		topic.ModelName == nil || *topic.ModelName != selection.ModelId {
		t.Fatal("Home admission dropped its explicit Topic override", err)
	}
	if !proto.Equal(input, raw) {
		t.Fatal("Home admission replaced the raw command with its display projection")
	}
}

func fixtureExecutionSelection(t *testing.T, name string) (*model.ExecutionSelection, *TurnService, *TurnAdmissionService) {
	t.Helper()
	db, turns, admissions := modelSelectionFixture(t)
	var provider persistence.AgentProvider
	if err := db.Where("name = ?", name).First(&provider).Error; err != nil {
		t.Fatal(err)
	}
	return &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL,
		RecordId: provider.ID, ModelId: "shared-model",
	}, turns, admissions
}

func TestExecutionSelectionRejectsRecreatedAndForeignRecord(t *testing.T) {
	selection, turns, admissions := fixtureExecutionSelection(t, "provider-a")
	ctx := context.Background()
	if _, err := turns.admissionResolver.ResolveSelection(ctx, selectionTestActor, selection); err != nil {
		t.Fatal("original record was not available", err)
	}
	if _, err := turns.admissionResolver.ResolveSelection(ctx, "ptid:person:foreign", selection); err == nil {
		t.Fatal("foreign Actor consumed the record")
	}
	byName := cloneExecutionSelection(selection)
	byName.RecordId = "provider-a"
	if _, err := turns.admissionResolver.ResolveSelection(ctx, selectionTestActor, byName); err == nil {
		t.Fatal("display identity replaced immutable record identity")
	}
	if err := admissions.db.Where("id = ?", selection.RecordId).Delete(&persistence.AgentProvider{}).Error; err != nil {
		t.Fatal(err)
	}
	seedTestProvider(t, admissions.db, selectionTestActor, "provider-a", true, `{"api_key":"test-only"}`)
	if _, err := turns.admissionResolver.ResolveSelection(ctx, selectionTestActor, selection); err == nil {
		t.Fatal("same-named replacement consumed the original selection")
	}
}

func TestExecutionSelectionDefaultQueueRetainsOriginalIdentity(t *testing.T) {
	selection, turns, admissions := fixtureExecutionSelection(t, "provider-a")
	ctx := context.Background()
	defaults := NewRuntimeDefaultService()
	if _, err := defaults.SetExecutionDefault(ctx, selectionTestActor, selection, 1); err != nil {
		t.Fatal(err)
	}
	input := inheritedSelectionRequest("typed-home")
	first, _, err := admissions.AdmitNewConversation(ctx, selectionTestActor, input,
		NewConversationAdmission{ConversationID: input.ConversationId}, "")
	if err != nil {
		t.Fatal(err)
	}
	input = inheritedSelectionRequest("typed-queue")
	input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	queued, err := admissions.Admit(ctx, selectionTestActor, input)
	if err != nil {
		t.Fatal(err)
	}
	var queuedTurn persistence.AgentTurn
	if err := admissions.db.First(&queuedTurn, "id = ?", queued.GetTurnId()).Error; err != nil {
		t.Fatal(err)
	}
	stored, err := persistence.UnmarshalExecutionSelection(queuedTurn.AdmittedExecutionSelection)
	if err != nil || !proto.Equal(stored, selection) {
		t.Fatal("queued Turn lost original typed selection", err)
	}
	if _, err := defaults.SetRuntimeDefault(ctx, selectionTestActor, "provider-b", "shared-model", 2); err != nil {
		t.Fatal(err)
	}
	if err := admissions.db.Model(&persistence.AgentTurn{}).Where("id = ?", first.GetTurnId()).
		Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	promoted, err := admissions.AdmitNext(ctx, selectionTestActor, "conversation-1")
	if err != nil || promoted == nil || !proto.Equal(promoted.Request.GetExecutionSelection(), selection) {
		t.Fatal("queue selected a changed default", err)
	}
	config, err := turns.queuedTurnConfig(selectionTestActor, promoted.Request, queued.GetTurnId())
	if err != nil {
		t.Fatal(err)
	}
	if err := turns.resolveAgentDefaults(ctx, config); err != nil ||
		!proto.Equal(config.ExecutionSelection, selection) || config.Provider != "provider-a" {
		t.Fatal("promoted Turn lost its original execution identity", err)
	}
}

func TestExecutionSelectionRetryRestoresOriginalAttempt(t *testing.T) {
	db := openRuntimeAuthorityDB(t, t.Name())
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	turns := &TurnService{}
	selection := &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL,
		RecordId: "11111111-1111-4111-8111-111111111111", ModelId: "shared-model",
	}
	admission := runtimeAuthorityAdmission("provider-1", "shared-model", 1)
	admission.ExecutionSelection = selection
	persistConnectionTestAdmission(t, turns, runtimeAuthorityConfig("turn-1", "attempt-1"), admission)
	original := readConnectionTestAttempt(t, db, "attempt-1")
	if err := db.Create(&persistence.TurnAttempt{ID: "attempt-2", TurnID: "turn-1", AttemptIndex: 2,
		Status: "running"}).Error; err != nil {
		t.Fatal(err)
	}
	config := runtimeAuthorityConfig("turn-1", "attempt-2")
	config.ExistingTurnID, config.Provider, config.Model = "turn-1", "", ""
	if err := turns.resolveTurnModelSelection(context.Background(), db, config); err != nil ||
		!proto.Equal(config.ExecutionSelection, selection) || config.Provider != "provider-1" {
		t.Fatal("retry lost the original immutable selection", err)
	}
	config.ExecutionSelection = cloneExecutionSelection(selection)
	config.ExecutionSelection.RecordId = "22222222-2222-4222-8222-222222222222"
	if err := turns.resolveTurnModelSelection(context.Background(), db, config); err == nil {
		t.Fatal("retry accepted another same-model execution record")
	}
	after := readConnectionTestAttempt(t, db, "attempt-1")
	if !bytes.Equal(original.RuntimeSnapshot, after.RuntimeSnapshot) || original.RuntimeSnapshotHash != after.RuntimeSnapshotHash {
		t.Fatal("retry changed original attempt evidence")
	}
}

func TestExecutionSelectionCLIDefaultPreservesSingleModelDefault(t *testing.T) {
	_, _, admissions := fixtureExecutionSelection(t, "provider-a")
	ctx := context.Background()
	cli := &persistence.AgentProvider{
		ID: "11111111-1111-4111-8111-111111111111", Name: "selected-cli",
		Scope: ProviderScopeActor, ActorPTID: selectionTestActor, Enabled: true,
		RuntimeKind: providerRuntimeCLI, Protocol: "cli", CLIAdapterID: "trae-cli",
		Config: []byte(`{"default_model":"native-model","target_id":"default","timeout_seconds":120}`),
	}
	if err := admissions.db.Create(cli).Error; err != nil {
		t.Fatal(err)
	}
	selection := &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: cli.ID, TargetId: defaultCLIExecutionTarget, ModelId: "native-model",
	}
	defaults := NewRuntimeDefaultService()
	row, err := defaults.SetExecutionDefault(ctx, selectionTestActor, selection, 1)
	if err != nil || row.DefaultProviderID != "provider-a" || row.DefaultModelID != "shared-model" || row.Revision != 2 {
		t.Fatal("CLI selection replaced the independent model default", err)
	}
	if _, err := defaults.SetExecutionDefault(ctx, selectionTestActor, selection, 1); err == nil {
		t.Fatal("stale default CAS was accepted")
	}
	stored, err := persistence.UnmarshalExecutionSelection(row.ExecutionSelection)
	if err != nil || !proto.Equal(stored, selection) {
		t.Fatal("CLI default lost original record/target identity", err)
	}
	if _, err := defaults.SetExecutionDefault(ctx, "ptid:person:foreign", selection, 0); err == nil {
		t.Fatal("CLI default crossed Actor ownership")
	}
}

func TestExecutionSelectionSnapshotIntegrityAndLegacyHash(t *testing.T) {
	snapshot := newRuntimeSnapshot(runtimeAuthorityAdmission("provider-1", "model-1", 1), "11", "disabled")
	legacyHash, err := runtimeSnapshotHash(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	legacyBytes, err := persistence.MarshalRuntimeSnapshot(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	snapshot.ExecutionSelection = &model.ExecutionSelection{
		Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
		RecordId: "11111111-1111-4111-8111-111111111111", ModelId: "native", TargetId: "default",
	}
	hash, err := runtimeSnapshotHash(snapshot)
	if err != nil || hash == legacyHash {
		t.Fatal("execution identity was omitted from snapshot integrity", err)
	}
	for _, mutate := range []func(*model.ExecutionSelection){
		func(s *model.ExecutionSelection) {
			s.Kind = model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL
		},
		func(s *model.ExecutionSelection) { s.RecordId = "other-record" },
		func(s *model.ExecutionSelection) { s.TargetId = "other-target" },
		func(s *model.ExecutionSelection) { s.ModelId = "other-model" },
	} {
		changed := proto.Clone(snapshot).(*model.RuntimeSnapshot)
		mutate(changed.ExecutionSelection)
		encoded, err := persistence.MarshalRuntimeSnapshot(changed)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := checkedAttemptRuntimeSnapshot(&persistence.TurnAttempt{
			RuntimeSnapshot: encoded, RuntimeSnapshotHash: hash,
		}); err == nil {
			t.Fatal("changed execution identity retained dispatch authority")
		}
	}
	snapshot.ExecutionSelection = nil
	after, err := persistence.MarshalRuntimeSnapshot(snapshot)
	afterHash, hashErr := runtimeSnapshotHash(snapshot)
	if err != nil || hashErr != nil || !bytes.Equal(after, legacyBytes) || afterHash != legacyHash {
		t.Fatal("absent execution identity changed the historical snapshot representation", err, hashErr)
	}
}
