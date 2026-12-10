package service

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Configuration and discovery stay with the existing MCP owner. Secrets and
// client discovery declarations cannot be supplied by model arguments.
func (r *ToolRegistryService) RegisterMcpManagementTools(svc *McpServerService) {
	register := func(name string, handler domain.ToolHandler) {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("MCP server owner is unavailable")
				}
				return handler(ctx, meta, raw)
			},
		})
	}
	register("mcp_list", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			Page            int  `json:"page"`
			PageSize        int  `json:"page_size"`
			IncludeDisabled bool `json:"include_disabled"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		page, size, err := managementToolPage(input.Page, input.PageSize)
		if err != nil {
			return nil, err
		}
		servers, err := svc.listPage(ctx, meta.ActorID,
			&model.ListMcpServersRequest{IncludeDisabled: input.IncludeDisabled}, size+1, (page-1)*size)
		if err != nil {
			return nil, err
		}
		more := len(servers) > size
		if more {
			servers = servers[:size]
		}
		return managementToolPageResult(&model.ListMcpServersResponse{Servers: servers}, page, more)
	})
	register("mcp_get", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			ServerID string `json:"server_id"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.ServerID) {
			return nil, capabilityInvalid("original MCP server identity is required")
		}
		server, err := svc.Get(ctx, meta.ActorID, &model.GetMcpServerRequest{ServerId: input.ServerID})
		if err != nil {
			return nil, err
		}
		return managementToolPageResult(&model.GetMcpServerResponse{Server: server}, 0, false)
	})
	for _, name := range []string{"mcp_create", "mcp_update"} {
		register(name, func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var input mcpManagementConfiguration
			if err := decodeAgentTool(meta, raw, &input); err != nil {
				return nil, err
			}
			server, err := input.server()
			if err != nil {
				return nil, err
			}
			if name == "mcp_create" {
				if input.ServerID != "" || input.ExpectedRevision != 0 {
					return nil, capabilityInvalid("new MCP configuration must not replace an existing server")
				}
			} else {
				if !boundedCapabilityIdentity(input.ServerID) || !boundedObservedRevision(input.ExpectedRevision) {
					return nil, capabilityInvalid("MCP update requires its original identity and observed revision")
				}
			}
			result, err := svc.upsertWithGuard(ctx, meta.ActorID, &model.UpsertMcpServerRequest{
				Server: server, ExpectedRevision: input.ExpectedRevision, IdempotencyKey: "tool:" + meta.ToolCallID,
			}, approvedAgentToolGuard(meta, name, raw))
			if err != nil {
				return nil, err
			}
			return managementToolPageResult(result, 0, false)
		})
	}
	for _, name := range []string{"mcp_refresh", "mcp_delete"} {
		register(name, func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var input struct {
				ServerID         string `json:"server_id"`
				ExpectedRevision uint64 `json:"expected_revision"`
			}
			if err := decodeAgentTool(meta, raw, &input); err != nil {
				return nil, err
			}
			if !boundedCapabilityIdentity(input.ServerID) || !boundedObservedRevision(input.ExpectedRevision) {
				return nil, capabilityInvalid("original MCP identity and observed revision are required")
			}
			guard := approvedAgentToolGuard(meta, name, raw)
			if name == "mcp_refresh" {
				result, err := svc.refreshWithGuard(ctx, meta.ActorID, &model.RefreshMcpServerRequest{
					ServerId: input.ServerID, ExpectedRevision: input.ExpectedRevision, IdempotencyKey: "tool:" + meta.ToolCallID,
				}, guard)
				if err != nil {
					return nil, err
				}
				return managementToolPageResult(result, 0, false)
			}
			result, err := svc.deleteWithGuard(ctx, meta.ActorID, &model.DeleteMcpServerRequest{
				ServerId: input.ServerID, ExpectedRevision: input.ExpectedRevision, IdempotencyKey: "tool:" + meta.ToolCallID,
			}, guard)
			if err != nil {
				return nil, err
			}
			return managementToolPageResult(result, 0, false)
		})
	}
}

type mcpManagementConfiguration struct {
	ServerID         string   `json:"server_id"`
	ExpectedRevision uint64   `json:"expected_revision"`
	Name             string   `json:"name"`
	Title            string   `json:"title"`
	Description      string   `json:"description"`
	Transport        string   `json:"transport"`
	ExecutionOwner   string   `json:"execution_owner"`
	Command          string   `json:"command"`
	Args             []string `json:"args"`
	URL              string   `json:"url"`
	Enabled          *bool    `json:"enabled"`
}

func (input mcpManagementConfiguration) server() (*model.McpServer, error) {
	transport, known := model.McpTransport_value[input.Transport]
	owner, knownOwner := model.ToolExecutionOwner_value[input.ExecutionOwner]
	if !known || transport == 0 || !knownOwner ||
		(owner != int32(model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION) &&
			owner != int32(model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)) ||
		strings.TrimSpace(input.Name) == "" || len([]rune(input.Name)) > 120 ||
		len([]rune(input.Title)) > 200 || len([]rune(input.Description)) > 2000 ||
		len(input.Command) > 1024 || len(input.URL) > 4096 || len(input.Args) > 64 || input.Enabled == nil {
		return nil, capabilityInvalid("bounded complete MCP configuration, execution owner and enabled state are required")
	}
	for _, arg := range input.Args {
		if len(arg) > 4096 {
			return nil, capabilityInvalid("MCP command argument exceeds 4096 bytes")
		}
	}
	return &model.McpServer{
		ServerId: input.ServerID, Name: input.Name, Title: input.Title, Description: input.Description,
		Transport: model.McpTransport(transport), ExecutionOwner: model.ToolExecutionOwner(owner),
		Command: input.Command, Args: input.Args, Url: input.URL, Enabled: *input.Enabled,
	}, nil
}
