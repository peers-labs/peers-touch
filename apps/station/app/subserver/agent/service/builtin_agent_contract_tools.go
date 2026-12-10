package service

import (
	"context"
	"encoding/json"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// builtinAgentContractToolNames are Station-owned tools whose canonical
// contract lives in packages/agent-tool-contracts/catalog.json. The registry
// constructor registers exact contract projections (schema/description) so
// the authored directory parity test and a bare registry see them. Production
// wiring in agent.go replaces these placeholders with service-backed handlers.
var builtinAgentContractToolNames = []string{
	"web_fetch",
	"web_search",
	"artifact_create",
	"mcp_list_resources",
	"mcp_read_resource",
	"run_tool_plan",
}

func (r *ToolRegistryService) registerBuiltinAgentContractTools() {
	for _, name := range builtinAgentContractToolNames {
		name := name
		r.Register(&domain.ToolDefinition{
			Name:        name,
			Description: builtinDescription(name),
			JSONSchema:  append(json.RawMessage(nil), builtinSchema(name)...),
			Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
				return nil, invalidToolState(name + " requires runtime service wiring")
			},
		})
	}
}
