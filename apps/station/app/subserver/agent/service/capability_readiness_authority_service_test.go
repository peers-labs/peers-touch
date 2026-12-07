package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func TestCapabilityReadinessUsesOriginalExecutionRecord(t *testing.T) {
	selection, turns, admissions := fixtureExecutionSelection(t, "provider-a")
	db := admissions.db
	if err := db.AutoMigrate(&persistence.AgentCapabilityBinding{},
		&persistence.CapabilityReadinessSnapshot{}); err != nil {
		t.Fatal(err)
	}
	readiness := NewCapabilityAuthorityReadinessService(
		NewCapabilityAuthorityService(db), NewAgentService(), turns.admissionResolver,
	)
	ctx := context.Background()
	request := &model.GetCapabilityReadinessRequest{
		AgentId: "agent-1", ExecutionSelection: selection,
	}
	original := proto.Clone(request)
	snapshot, err := readiness.Get(ctx, selectionTestActor, request)
	if err != nil || snapshot.GetRuntimeSnapshotId() == "" {
		t.Fatalf("typed readiness used the absent legacy Agent model: snapshot=%v error=%v", snapshot, err)
	}
	admission, err := turns.admissionResolver.ResolveSelection(ctx, selectionTestActor, selection)
	if err != nil || snapshot.GetRuntimeSnapshotId() != admission.SnapshotID || !proto.Equal(original, request) {
		t.Fatalf("readiness lost the original admission identity: error=%v", err)
	}
	for name, mutate := range map[string]func(*model.GetCapabilityReadinessRequest){
		"contradictory provider": func(req *model.GetCapabilityReadinessRequest) { req.ProviderId = "provider-b" },
		"contradictory model":    func(req *model.GetCapabilityReadinessRequest) { req.ModelId = "other-model" },
		"wrong kind": func(req *model.GetCapabilityReadinessRequest) {
			req.ExecutionSelection.Kind = model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI
			req.ExecutionSelection.TargetId = "default"
		},
		"stale runtime": func(req *model.GetCapabilityReadinessRequest) { req.RuntimeSnapshotId = "retired-snapshot" },
	} {
		t.Run(name, func(t *testing.T) {
			req := proto.Clone(request).(*model.GetCapabilityReadinessRequest)
			mutate(req)
			if _, err := readiness.Get(ctx, selectionTestActor, req); err == nil {
				t.Fatal("invalid readiness identity was accepted")
			}
		})
	}
	if _, err := readiness.Get(ctx, "ptid:person:foreign", request); err == nil {
		t.Fatal("foreign actor reused readiness")
	}
	if err := db.Where("id = ?", selection.RecordId).Delete(&persistence.AgentProvider{}).Error; err != nil {
		t.Fatal(err)
	}
	seedTestProvider(t, db, selectionTestActor, "provider-a", true, `{"api_key":"test-only"}`)
	if _, err := readiness.Get(ctx, selectionTestActor, request); err == nil {
		t.Fatal("same-named recreated record replaced the selected readiness source")
	}
}

func TestCapabilityReadinessModelSelectionUsesRequestedTopicModel(t *testing.T) {
	providerID, modelID, err := capabilityReadinessModelSelection(
		&domain.Agent{
			ProviderID: "legacy-provider",
			ModelName:  "legacy-model",
		},
		&model.GetCapabilityReadinessRequest{
			ProviderId: "topic-provider",
			ModelId:    "topic-model",
		},
	)
	if err != nil {
		t.Fatalf("resolve Topic model selection: %v", err)
	}
	if providerID != "topic-provider" || modelID != "topic-model" {
		t.Fatalf("unexpected Topic model selection: %s/%s", providerID, modelID)
	}
}

func TestCapabilityReadinessModelSelectionKeepsLegacyFallback(t *testing.T) {
	providerID, modelID, err := capabilityReadinessModelSelection(
		&domain.Agent{
			ProviderID: "legacy-provider",
			ModelName:  "legacy-model",
		},
		&model.GetCapabilityReadinessRequest{},
	)
	if err != nil {
		t.Fatalf("resolve legacy Agent model selection: %v", err)
	}
	if providerID != "legacy-provider" || modelID != "legacy-model" {
		t.Fatalf("unexpected legacy model selection: %s/%s", providerID, modelID)
	}
}

func TestCapabilityReadinessModelSelectionRejectsIncompleteSelection(t *testing.T) {
	for name, req := range map[string]*model.GetCapabilityReadinessRequest{
		"provider only": {ProviderId: "topic-provider"},
		"model only":    {ModelId: "topic-model"},
		"no selection":  {},
	} {
		t.Run(name, func(t *testing.T) {
			_, _, err := capabilityReadinessModelSelection(
				&domain.Agent{},
				req,
			)
			if err == nil {
				t.Fatal("incomplete runtime selection must fail closed")
			}
		})
	}
}
