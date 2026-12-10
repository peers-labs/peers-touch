package service

import (
	"context"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// planNestedReadOnlyTools is the default-deny allowlist of tools a plan may
// invoke inside the single outer `run_tool_plan` admission. Every entry is a
// Station-owned, read-only retrieval primitive with no mutation and no client
// capability lease requirement. Mutating, approval-gated, or client-native
// tools are intentionally excluded: the model must call those directly so the
// normal per-call claim/approval path applies. This prevents a plan from
// becoming an approval bypass.
var planNestedReadOnlyTools = map[string]struct{}{
	"web_search":                   {},
	"web_fetch":                    {},
	"mcp_list_resources":           {},
	"mcp_read_resource":            {},
	"session_search":               {},
	"conversation_search":          {},
	"memory_list":                  {},
	"memory_get":                   {},
	"skills_list":                  {},
	"skill_view":                   {},
	"skill_library_list":           {},
	"skill_library_get":            {},
	"knowledge_list":               {},
	"knowledge_read":               {},
	"capability_inventory":         {},
	"capability_bindings":          {},
	"agent_list":                   {},
	"agent_get":                    {},
	"scheduled_job_list":           {},
	"scheduled_job_get":            {},
	"scheduled_job_runs":           {},
	"personal_profile_get":         {},
	"notification_preferences_get": {},
	"applet_note_list":             {},
	"applet_note_get":              {},
	"applet_note_search":           {},
	"platform_file_list":           {},
	"platform_file_get":            {},
	"platform_file_read":           {},
}

// PlanNestedToolAllowed reports whether toolName is safe to run inside a plan
// under the outer plan admission.
func PlanNestedToolAllowed(toolName string) bool {
	_, ok := planNestedReadOnlyTools[strings.TrimSpace(toolName)]
	return ok
}

// nestedPlanMeta derives an attributable per-step meta from the outer call.
// Actor/agent/conversation/turn are inherited; ToolCallID is suffixed with the
// step id and attempt so nested invocations are distinguishable in logs and
// traces without forging a new claim.
func nestedPlanMeta(outer *domain.ToolCallMeta, stepID string, attempt int) *domain.ToolCallMeta {
	if outer == nil {
		return nil
	}
	clone := *outer
	suffix := ":" + stepID
	if attempt > 0 {
		suffix += fmt.Sprintf(":retry%d", attempt)
	}
	clone.ToolCallID = outer.ToolCallID + suffix
	return &clone
}

// NewGuardedPlanDispatcher returns a PlanStepDispatcher that enforces the
// read-only nested-tool allowlist before reaching the registry.
func NewGuardedPlanDispatcher(registry *ToolRegistryService) PlanStepDispatcher {
	return func(ctx context.Context, meta *domain.ToolCallMeta, toolName, argsJSON string) *domain.ToolResult {
		if !PlanNestedToolAllowed(toolName) {
			return &domain.ToolResult{
				Content: fmt.Sprintf(
					"tool %q is not allowed inside an automated plan; call it directly so it goes through normal admission and approval",
					toolName,
				),
				IsError: true,
			}
		}
		return registry.Dispatch(ctx, meta, toolName, argsJSON)
	}
}

// NewGuardedToolPlanExecutor builds a plan executor whose nested steps pass
// the allowlist guard.
func NewGuardedToolPlanExecutor(registry *ToolRegistryService) *ToolPlanExecutor {
	return NewToolPlanExecutorWithDispatcher(NewGuardedPlanDispatcher(registry))
}
