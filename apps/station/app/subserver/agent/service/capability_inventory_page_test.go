package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
)

func TestCapabilityManagementInventoryPagesRetainOriginalIdentity(t *testing.T) {
	authority, registry := capabilityToolFixture(t)
	for index := 0; index < 22; index++ {
		manifest := capabilityAuthorityTestManifest()
		manifest.CapabilityId = fmt.Sprintf("tool:page-%03d", index)
		if _, err := authority.RegisterManifest(context.Background(), manifest); err != nil {
			t.Fatal(err)
		}
	}
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "read"}
	seen := map[string]bool{}
	for page := 1; page <= 3; page++ {
		result := registry.Dispatch(context.Background(), meta, "capability_inventory", fmt.Sprintf(`{"page":%d,"page_size":10}`, page))
		var payload map[string]json.RawMessage
		if result.IsError || json.Unmarshal([]byte(result.Content), &payload) != nil {
			t.Fatalf("inventory page failed: %+v", result)
		}
		var next int
		if len(payload["nextPage"]) > 0 {
			if err := json.Unmarshal(payload["nextPage"], &next); err != nil {
				t.Fatal(err)
			}
		}
		if page < 3 && next != page+1 || page == 3 && next != 0 {
			t.Fatalf("incorrect original page progression: page=%d next=%d", page, next)
		}
		delete(payload, "nextPage")
		bytes, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		inventory := &model.ListCapabilityManifestsResponse{}
		if err := protojson.Unmarshal(bytes, inventory); err != nil {
			t.Fatal(err)
		}
		if len(inventory.Manifests) > 10 {
			t.Fatal("page returned the complete inventory")
		}
		for _, manifest := range inventory.Manifests {
			key := manifest.CapabilityId + "/" + manifest.Version
			if seen[key] {
				t.Fatalf("page repeated original identity: %s", key)
			}
			seen[key] = true
		}
	}
	if len(seen) != 23 {
		t.Fatalf("bounded pages lost original resources: %d", len(seen))
	}
	complete, err := authority.ListManifests(context.Background(), meta.ActorID, nil)
	if err != nil || len(complete) != len(seen) {
		t.Fatal("tool pagination changed the original non-tool service contract")
	}
}

func TestCapabilityManagementBindingPagesKeepOwnerAndBounds(t *testing.T) {
	authority, registry := capabilityToolFixture(t)
	for index := 0; index < 4; index++ {
		manifest := capabilityAuthorityTestManifest()
		manifest.CapabilityId = fmt.Sprintf("tool:binding-page-%d", index)
		if _, err := authority.RegisterManifest(context.Background(), manifest); err != nil {
			t.Fatal(err)
		}
		if _, err := authority.UpsertBinding(context.Background(), "ptid:person:owner", &model.UpsertAgentCapabilityBindingRequest{
			Binding: &model.AgentCapabilityBinding{
				AgentId: "agent-1", CapabilityId: manifest.CapabilityId, CapabilityVersion: manifest.Version,
				ExpectedAgentVersion: 4, Enabled: true, ApprovalPolicy: model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
			},
			IdempotencyKey: fmt.Sprintf("page-bind-%d", index),
		}); err != nil {
			t.Fatal(err)
		}
	}
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "read"}
	first := registry.Dispatch(context.Background(), meta, "capability_bindings", `{"agent_id":"agent-1","page_size":2}`)
	var page struct {
		Bindings []json.RawMessage `json:"bindings"`
		NextPage int               `json:"nextPage"`
	}
	if first.IsError || json.Unmarshal([]byte(first.Content), &page) != nil || len(page.Bindings) != 2 || page.NextPage != 2 {
		t.Fatalf("binding page was not bounded: %+v", first)
	}
	next := registry.Dispatch(context.Background(), meta, "capability_bindings", `{"agent_id":"agent-1","page_size":2,"page":2}`)
	var second struct {
		Bindings []json.RawMessage `json:"bindings"`
		NextPage int               `json:"nextPage"`
	}
	if next.IsError || json.Unmarshal([]byte(next.Content), &second) != nil || len(second.Bindings) != 2 || second.NextPage != 0 {
		t.Fatalf("binding page did not finish: %+v", next)
	}
	if string(page.Bindings[0]) == string(second.Bindings[0]) {
		t.Fatal("pagination repeated original bindings")
	}
	meta.ActorID = "ptid:person:other"
	if result := registry.Dispatch(context.Background(), meta, "capability_bindings", `{"agent_id":"agent-1","page_size":2}`); !result.IsError {
		t.Fatal("paged query skipped the original Agent ownership guard")
	}
	meta.ActorID = "ptid:person:owner"
	for _, args := range []string{`{"page":-1}`, `{"page_size":101}`, `{"page":100001}`} {
		if result := registry.Dispatch(context.Background(), meta, "capability_inventory", args); !result.IsError {
			t.Fatalf("unbounded page accepted: %s", args)
		}
	}
}

func TestCapabilityManagementInventoryOutputLimitDoesNotTruncateResources(t *testing.T) {
	authority, registry := capabilityToolFixture(t)
	// The original owner still contains the complete descriptor. A tool must
	// refuse an over-budget projection rather than silently cut its identity.
	if err := authority.db.Model(&persistence.CapabilityManifest{}).Where("capability_id = ?", capabilityAuthorityTestManifest().CapabilityId).
		Update("display_metadata_json", fmt.Sprintf(`{"name":"Oversized","description":%q}`, strings.Repeat("a", maxManagementToolResultBytes))).Error; err != nil {
		t.Fatal(err)
	}
	meta := &domain.ToolCallMeta{ActorID: "ptid:person:owner", ToolCallID: "read"}
	result := registry.Dispatch(context.Background(), meta, "capability_inventory", `{"page_size":1}`)
	if !result.IsError || !strings.Contains(result.Content, "256 KiB") {
		t.Fatalf("over-budget inventory did not refuse explicitly: %+v", result)
	}
}
