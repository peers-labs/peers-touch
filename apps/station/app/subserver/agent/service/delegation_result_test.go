package service

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestDelegationRegistryPublishesSchemaWithoutAnExecutionBypass(t *testing.T) {
	registry := NewToolRegistryService(nil, nil)
	definitions := registry.Definitions([]string{"delegate_task"})
	if !registry.Has("delegate_task") || len(definitions) != 1 {
		t.Fatal("the model cannot discover the original delegation tool")
	}
	definition := definitions[0]
	var schema struct {
		Properties           map[string]json.RawMessage
		Required             []string
		AdditionalProperties bool
	}
	if err := json.Unmarshal(definition.JSONSchema, &schema); err != nil {
		t.Fatal(err)
	}
	if len(schema.Properties) != 3 || schema.AdditionalProperties ||
		len(schema.Required) != 2 || schema.Required[0] != "Description" || schema.Required[1] != "RequestedTools" {
		t.Fatalf("unexpected delegation input contract: %s", definition.JSONSchema)
	}
	var task domain.DelegationTask
	if err := json.Unmarshal([]byte(`{"TaskID":"label","Description":"Read the source","RequestedTools":["local_file_read"]}`), &task); err != nil {
		t.Fatal(err)
	}
	if task.TaskID != "label" || task.Description != "Read the source" ||
		len(task.RequestedTools) != 1 || task.RequestedTools[0] != "local_file_read" ||
		task.ParentTurnID != "" || task.Depth != 0 {
		t.Fatalf("schema does not match the original task decoder: %+v", task)
	}
	manifest := capabilityToolManifestSeed(definition).manifest
	if manifest.GetCapabilityId() != "tool:delegate_task" ||
		manifest.GetExecutionOwner() != model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION ||
		manifest.GetSourceKind() != model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_BUILTIN_TOOL {
		t.Fatalf("delegation escaped the original Station capability owner: %+v", manifest)
	}
	result := registry.Dispatch(context.Background(), &domain.ToolCallMeta{}, "delegate_task", `{}`)
	if !result.IsError {
		t.Fatalf("generic registry bypassed the committed Station execution: %+v", result)
	}
}

func TestDelegationRetainsOriginalChildOnEveryOutcome(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		status domain.DelegationStatus
		err    error
	}{
		{"completed", domain.DelegationStatusCompleted, nil},
		{"running", domain.DelegationStatusRunning, nil},
		{"failed", domain.DelegationStatusFailed, errors.New("provider refused")},
		{"timeout", domain.DelegationStatusTimeout, context.DeadlineExceeded},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			ctx := context.Background()
			if scenario.name == "timeout" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithDeadline(ctx, time.Time{})
				defer cancel()
			}
			result := NewDelegationService().executeChild(ctx,
				&domain.DelegationTask{TaskID: "label", ParentTurnID: "parent", Description: "Read the source"},
				[]string{"local_file_read"},
				func(context.Context, *domain.DelegationTask, []string) (*domain.DelegationResult, error) {
					return &domain.DelegationResult{ChildConversationID: "original-child", ChildTurnID: "original-turn",
						Status: scenario.status, ResultSummary: "original output", ToolIterations: 2}, scenario.err
				})
			if result.ChildConversationID != "original-child" || result.ChildTurnID != "original-turn" ||
				result.TaskID != "label" || result.ParentTurnID != "parent" || result.ToolIterations != 2 ||
				result.Status != scenario.status {
				t.Fatalf("lost original identity or outcome: %+v", result)
			}
			if scenario.status == domain.DelegationStatusRunning && result.EndedAt != nil {
				t.Fatalf("running child falsely ended: %+v", result)
			}
		})
	}
}
