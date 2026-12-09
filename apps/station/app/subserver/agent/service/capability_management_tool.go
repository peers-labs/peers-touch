package service

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

const maxManagementToolResultBytes = 256 * 1024

// These adapters expose the existing authority. Static catalog registration
// grants no binding, runtime readiness or execution placement.
func (r *ToolRegistryService) RegisterCapabilityManagementTools(svc *CapabilityAuthorityService) {
	register := func(name string, handler domain.ToolHandler) {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("capability authority is unavailable")
				}
				return handler(ctx, meta, raw)
			},
		})
	}
	register("capability_inventory", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			SourceKinds []string `json:"source_kinds"`
			Page        int      `json:"page"`
			PageSize    int      `json:"page_size"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if len(input.SourceKinds) > 8 {
			return nil, capabilityInvalid("capability source filter exceeds bounds")
		}
		page, size, err := managementToolPage(input.Page, input.PageSize)
		if err != nil {
			return nil, err
		}
		kinds := make([]model.CapabilitySourceKind, 0, len(input.SourceKinds))
		for _, value := range input.SourceKinds {
			kind, ok := model.CapabilitySourceKind_value[value]
			if !ok || kind == 0 {
				return nil, capabilityInvalid("unknown capability source kind")
			}
			kinds = append(kinds, model.CapabilitySourceKind(kind))
		}
		offset := (page - 1) * size
		manifests, err := svc.listManifestsPage(ctx, meta.ActorID, kinds, size+1, offset)
		if err != nil {
			return nil, err
		}
		more := len(manifests) > size
		if more {
			manifests = manifests[:size]
		}
		// Catalog diagnostics share the original owner. Clone only this page,
		// rather than loading every issue before applying an output limit.
		svc.catalogIssuesMu.RLock()
		stored := svc.catalogIssues[meta.ActorID]
		issues := make([]*model.CapabilityCatalogIssue, 0, size)
		for index := offset; index < len(stored) && index < offset+size; index++ {
			issues = append(issues, proto.Clone(stored[index]).(*model.CapabilityCatalogIssue))
		}
		more = more || len(stored) > offset+size
		svc.catalogIssuesMu.RUnlock()
		return managementToolPageResult(&model.ListCapabilityManifestsResponse{Manifests: manifests, Issues: issues}, page, more)
	})
	register("capability_bindings", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			AgentID  string `json:"agent_id"`
			Page     int    `json:"page"`
			PageSize int    `json:"page_size"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.AgentID) {
			return nil, capabilityInvalid("original Agent identity is required")
		}
		page, size, err := managementToolPage(input.Page, input.PageSize)
		if err != nil {
			return nil, err
		}
		bindings, err := svc.listBindingsPage(ctx, meta.ActorID, input.AgentID, size+1, (page-1)*size)
		if err != nil {
			return nil, err
		}
		more := len(bindings) > size
		if more {
			bindings = bindings[:size]
		}
		return managementToolPageResult(&model.ListAgentCapabilityBindingsResponse{Bindings: bindings}, page, more)
	})
	register("capability_bind", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			AgentID                 string  `json:"agent_id"`
			BindingID               string  `json:"binding_id"`
			CapabilityID            string  `json:"capability_id"`
			CapabilityVersion       string  `json:"capability_version"`
			ExpectedAgentVersion    uint64  `json:"expected_agent_version"`
			ExpectedBindingRevision *uint64 `json:"expected_binding_revision"`
			Enabled                 *bool   `json:"enabled"`
			ApprovalPolicy          string  `json:"approval_policy"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		policy, policyOK := model.CapabilityApprovalPolicy_value[input.ApprovalPolicy]
		if !boundedCapabilityIdentity(input.AgentID) || !boundedCapabilityIdentity(input.CapabilityID) ||
			!boundedCapabilityIdentity(input.CapabilityVersion) ||
			(input.BindingID != "" && !boundedCapabilityIdentity(input.BindingID)) ||
			input.ExpectedAgentVersion == 0 || input.ExpectedAgentVersion > 9007199254740991 ||
			input.ExpectedBindingRevision == nil || *input.ExpectedBindingRevision > 9007199254740991 ||
			input.Enabled == nil || !policyOK || policy == 0 {
			return nil, capabilityInvalid("exact bounded binding identity, versions, enabled state and policy are required")
		}
		if (input.BindingID == "") != (*input.ExpectedBindingRevision == 0) {
			return nil, capabilityInvalid("new bindings use revision zero; existing bindings require their observed revision")
		}
		result, err := svc.upsertBindingWithGuard(ctx, meta.ActorID, &model.UpsertAgentCapabilityBindingRequest{
			Binding: &model.AgentCapabilityBinding{
				AgentId: input.AgentID, BindingId: input.BindingID, CapabilityId: input.CapabilityID,
				CapabilityVersion: input.CapabilityVersion, ExpectedAgentVersion: input.ExpectedAgentVersion,
				Enabled: *input.Enabled, ApprovalPolicy: model.CapabilityApprovalPolicy(policy),
			},
			ExpectedBindingRevision: *input.ExpectedBindingRevision, IdempotencyKey: "tool:" + meta.ToolCallID,
		}, approvedAgentToolGuard(meta, "capability_bind", raw))
		if err != nil {
			return nil, err
		}
		return agentToolResult(&model.UpsertAgentCapabilityBindingResponse{Binding: result})
	})
	register("capability_unbind", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			BindingID               string `json:"binding_id"`
			ExpectedBindingRevision uint64 `json:"expected_binding_revision"`
			Reason                  string `json:"reason"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.BindingID) || input.ExpectedBindingRevision == 0 ||
			input.ExpectedBindingRevision > 9007199254740991 || len([]rune(input.Reason)) > 1000 {
			return nil, capabilityInvalid("original binding and observed revision are required")
		}
		result, err := svc.deleteBindingWithGuard(ctx, meta.ActorID, &model.DeleteAgentCapabilityBindingRequest{
			BindingId: input.BindingID, ExpectedBindingRevision: input.ExpectedBindingRevision,
			Reason: input.Reason, IdempotencyKey: "tool:" + meta.ToolCallID,
		}, approvedAgentToolGuard(meta, "capability_unbind", raw))
		if err != nil {
			return nil, err
		}
		return agentToolResult(&model.DeleteAgentCapabilityBindingResponse{Binding: result})
	})
}

func boundedCapabilityIdentity(value string) bool {
	return strings.TrimSpace(value) != "" && value == strings.TrimSpace(value) && len(value) <= 160
}

func managementToolPage(page, size int) (int, int, error) {
	if page < 0 || page > 100000 || size < 0 || size > 100 {
		return 0, 0, capabilityInvalid("management inventory page is out of bounds")
	}
	if page == 0 {
		page = 1
	}
	if size == 0 {
		size = 20
	}
	return page, size, nil
}

// Pagination metadata belongs to the tool result, not a second resource
// protocol. The original resource fields and exact versions stay unchanged.
func managementToolPageResult(message proto.Message, page int, more bool) (*domain.ToolResult, error) {
	result, err := agentToolResult(message)
	if err != nil {
		return nil, err
	}
	if more {
		var payload map[string]json.RawMessage
		if err := json.Unmarshal([]byte(result.Content), &payload); err != nil {
			return nil, err
		}
		payload["nextPage"], err = json.Marshal(page + 1)
		if err != nil {
			return nil, err
		}
		bytes, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		result.Content = string(bytes)
	}
	if len(result.Content) > maxManagementToolResultBytes {
		return nil, capabilityInvalid("management inventory output exceeds 256 KiB; request a smaller page")
	}
	return result, nil
}
