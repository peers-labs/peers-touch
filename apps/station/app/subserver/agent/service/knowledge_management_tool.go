package service

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Conversation management uses the original descriptor/content/version owner.
// Device-owned bytes must still be resolved by their original client executor.
func (r *ToolRegistryService) RegisterKnowledgeManagementTools(svc *KnowledgeResourceService) {
	register := func(name string, handler domain.ToolHandler) {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("knowledge resource owner is unavailable")
				}
				return handler(ctx, meta, raw)
			},
		})
	}
	register("knowledge_list", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			Cursor            string `json:"cursor"`
			PageSize          uint32 `json:"page_size"`
			IncludeTombstoned bool   `json:"include_tombstoned"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if len(input.Cursor) > 512 || input.PageSize > knowledgeDescriptorMaxPageSize {
			return nil, capabilityInvalid("knowledge inventory page exceeds bounds")
		}
		result, next, err := svc.List(ctx, meta.ActorID, &model.ListKnowledgeResourceDescriptorsRequest{
			Cursor: input.Cursor, PageSize: input.PageSize, IncludeTombstoned: input.IncludeTombstoned,
		})
		if err != nil {
			return nil, err
		}
		return managementToolPageResult(&model.ListKnowledgeResourceDescriptorsResponse{Descriptors: result, NextCursor: next}, 0, false)
	})
	register("knowledge_read", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			ResourceID string `json:"resource_id"`
			Revision   uint64 `json:"revision"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.ResourceID) || !boundedObservedRevision(input.Revision) {
			return nil, capabilityInvalid("original knowledge identity and exact revision are required")
		}
		result, err := svc.ReadContent(ctx, meta.ActorID, &model.ReadKnowledgeResourceContentRequest{
			ResourceId: input.ResourceID, Revision: input.Revision,
		})
		if err != nil {
			return nil, err
		}
		// Original bytes are validated by ReadContent. Text is useful to the
		// model without treating a descriptor, path or hash as content.
		if !utf8.Valid(result.Content) {
			return nil, capabilityInvalid("knowledge content is not UTF-8 text; use the original resource viewer")
		}
		descriptor, err := agentToolResult(&model.ReadKnowledgeResourceContentResponse{Descriptor_: result.Descriptor_})
		if err != nil {
			return nil, err
		}
		payload := struct {
			Resource json.RawMessage `json:"resource"`
			Content  string          `json:"content"`
		}{Resource: json.RawMessage(descriptor.Content), Content: string(result.Content)}
		bytes, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		if len(bytes) > maxManagementToolResultBytes {
			return nil, capabilityInvalid("knowledge text output exceeds 256 KiB; use the original resource viewer")
		}
		return &domain.ToolResult{Content: string(bytes)}, nil
	})
	for _, name := range []string{"knowledge_create", "knowledge_update"} {
		register(name, func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var input struct {
				ResourceID       string `json:"resource_id"`
				ExpectedRevision uint64 `json:"expected_revision"`
				Title            string `json:"title"`
				ResourceKind     string `json:"resource_kind"`
				Content          string `json:"content"`
			}
			if err := decodeAgentTool(meta, raw, &input); err != nil {
				return nil, err
			}
			kind, ok := model.KnowledgeResourceKind_value[input.ResourceKind]
			if !ok || kind == 0 || strings.TrimSpace(input.Title) == "" ||
				len([]rune(input.Title)) > 200 || len(input.Content) == 0 ||
				len(input.Content) > maxKnowledgeStationContentBytes || !utf8.ValidString(input.Content) {
				return nil, capabilityInvalid("bounded title, knowledge kind and exact UTF-8 content are required")
			}
			guard := approvedAgentToolGuard(meta, name, raw)
			if name == "knowledge_create" {
				if input.ResourceID != "" || input.ExpectedRevision != 0 {
					return nil, capabilityInvalid("new knowledge must not replace an existing resource")
				}
				descriptor, manifest, err := svc.createWithGuard(ctx, meta.ActorID, &model.CreateKnowledgeResourceDescriptorRequest{
					Title: input.Title, ResourceKind: model.KnowledgeResourceKind(kind),
					Source:         &model.CreateKnowledgeResourceDescriptorRequest_StationContent{StationContent: []byte(input.Content)},
					IdempotencyKey: "tool:" + meta.ToolCallID,
				}, guard)
				if err != nil {
					return nil, err
				}
				return agentToolResult(&model.CreateKnowledgeResourceDescriptorResponse{Descriptor_: descriptor, Manifest: manifest})
			}
			if !boundedCapabilityIdentity(input.ResourceID) || !boundedObservedRevision(input.ExpectedRevision) {
				return nil, capabilityInvalid("knowledge update requires its original identity and observed revision")
			}
			descriptor, manifest, err := svc.updateWithGuard(ctx, meta.ActorID, &model.UpdateKnowledgeResourceDescriptorRequest{
				ResourceId: input.ResourceID, ExpectedRevision: input.ExpectedRevision,
				Title: input.Title, ResourceKind: model.KnowledgeResourceKind(kind),
				Source:         &model.UpdateKnowledgeResourceDescriptorRequest_StationContent{StationContent: []byte(input.Content)},
				IdempotencyKey: "tool:" + meta.ToolCallID,
			}, guard)
			if err != nil {
				return nil, err
			}
			return agentToolResult(&model.UpdateKnowledgeResourceDescriptorResponse{Descriptor_: descriptor, Manifest: manifest})
		})
	}
	register("knowledge_delete", func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
		var input struct {
			ResourceID       string `json:"resource_id"`
			ExpectedRevision uint64 `json:"expected_revision"`
			Reason           string `json:"reason"`
		}
		if err := decodeAgentTool(meta, raw, &input); err != nil {
			return nil, err
		}
		if !boundedCapabilityIdentity(input.ResourceID) || !boundedObservedRevision(input.ExpectedRevision) ||
			strings.TrimSpace(input.Reason) == "" || len([]rune(input.Reason)) > 1000 {
			return nil, capabilityInvalid("original knowledge identity, observed revision and deletion reason are required")
		}
		descriptor, manifest, err := svc.tombstoneWithGuard(ctx, meta.ActorID, &model.TombstoneKnowledgeResourceDescriptorRequest{
			ResourceId: input.ResourceID, ExpectedRevision: input.ExpectedRevision,
			Reason: input.Reason, IdempotencyKey: "tool:" + meta.ToolCallID,
		}, approvedAgentToolGuard(meta, "knowledge_delete", raw))
		if err != nil {
			return nil, err
		}
		return agentToolResult(&model.TombstoneKnowledgeResourceDescriptorResponse{Descriptor_: descriptor, Manifest: manifest})
	})
}

func boundedObservedRevision(revision uint64) bool {
	return revision > 0 && revision <= 9007199254740991
}
