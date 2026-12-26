package service

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

func (r *ToolRegistryService) RegisterMemoryManagementTools(svc *MemoryService) {
	for _, name := range []string{"memory_list", "memory_get", "memory_create", "memory_update",
		"memory_delete", "memory_review", "memory_freeze"} {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("Memory owner is unavailable")
				}
				return svc.executeMemoryManagementTool(ctx, meta, name, raw)
			},
		})
	}
}

type memoryManagementInput struct {
	AgentID       string  `json:"agent_id"`
	MemoryID      string  `json:"memory_id"`
	ExpectedState string  `json:"expected_state_hash"`
	Target        string  `json:"target"`
	Layer         string  `json:"layer"`
	Status        string  `json:"status"`
	Content       *string `json:"content"`
	Frozen        *bool   `json:"frozen"`
	Page          int     `json:"page"`
	PageSize      int     `json:"page_size"`
}

// resolveMemoryReadAgentID honors the model-supplied agent id. In a delegated
// sub-agent context the model can hallucinate the product name ("peer") instead
// of the owned agent PTID. When the supplied id does not resolve to an agent
// and the invocation metadata carries a verified owned AgentID, retarget the
// read to that id. Any ownership/security failure is returned unchanged; the
// fallback never bypasses the cross-actor isolation contract.
func resolveMemoryReadAgentID(
	ctx context.Context,
	tx *gorm.DB,
	meta *domain.ToolCallMeta,
	requested string,
) (string, error) {
	requested = strings.TrimSpace(requested)
	_, err := getOwnedAgentWithDB(ctx, tx, meta.ActorID, requested)
	if err == nil {
		return requested, nil
	}
	var bizErr *errcode.BizError
	if !errors.As(err, &bizErr) || bizErr.Code != errcode.AgentNotFound {
		return "", err
	}
	fallback := strings.TrimSpace(meta.AgentID)
	if !boundedCapabilityIdentity(fallback) {
		return "", err
	}
	if _, fallbackErr := getOwnedAgentWithDB(ctx, tx, meta.ActorID, fallback); fallbackErr != nil {
		return "", err
	}
	return fallback, nil
}

func (s *MemoryService) executeMemoryManagementTool(
	ctx context.Context, meta *domain.ToolCallMeta, name string, raw json.RawMessage,
) (*domain.ToolResult, error) {
	var input memoryManagementInput
	if err := decodeAgentTool(meta, raw, &input); err != nil {
		return nil, err
	}
	if !boundedCapabilityIdentity(input.AgentID) {
		return nil, capabilityInvalid("original owned Agent identity is required for Memory management")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	if name == "memory_list" || name == "memory_get" {
		var result *domain.ToolResult
		err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			effectiveAgentID, resolveErr := resolveMemoryReadAgentID(ctx, tx, meta, input.AgentID)
			if resolveErr != nil {
				return resolveErr
			}
			input.AgentID = effectiveAgentID
			if input.ExpectedState != "" || input.Content != nil || input.Frozen != nil {
				return capabilityInvalid("Memory inventory and read do not accept mutation fields")
			}
			if name == "memory_get" {
				if !boundedCapabilityIdentity(input.MemoryID) || input.Target != "" || input.Layer != "" ||
					input.Status != "" || input.Page != 0 || input.PageSize != 0 {
					return capabilityInvalid("Memory read requires its original Agent and Memory identities")
				}
				var row *domain.MemoryItem
				row, err = getMemoryWithDB(tx, input.AgentID, input.MemoryID)
				if err == nil {
					result, err = memoryManagementResult(row, false)
				}
				return err
			}
			if input.MemoryID != "" || !validMemoryManagementLayer(input.Layer) ||
				!validMemoryManagementStatus(input.Status, true) {
				return capabilityInvalid("invalid original Memory inventory filter")
			}
			page, size, err := managementToolPage(input.Page, input.PageSize)
			if err != nil {
				return err
			}
			items, total, err := listMemoriesWithDB(tx, domain.MemoryListOptions{
				AgentID: input.AgentID, Target: input.Target, Layer: domain.MemoryLayer(input.Layer),
				Status: domain.MemoryStatus(input.Status), Page: page, PageSize: size,
			})
			if err != nil {
				return err
			}
			response := &model.ListMemoriesResponse{Total: int32(total)}
			for i := range items {
				response.Items = append(response.Items, MemoryItemModel(&items[i]))
			}
			result, err = managementToolPageResult(response, page, page*size < total)
			return err
		})
		return result, err
	}
	if input.Page != 0 || input.PageSize != 0 {
		return nil, capabilityInvalid("Memory mutations do not accept inventory page arguments")
	}
	if input.Content != nil && (strings.TrimSpace(*input.Content) == "" || !utf8.ValidString(*input.Content) ||
		utf8.RuneCountInString(*input.Content) > domain.MemoryCharLimitMemory) {
		return nil, capabilityInvalid("Memory content must contain 1–2200 UTF-8 characters within its target budget")
	}
	mutation := &memoryToolMutation{
		meta: meta, name: name, raw: raw, agentID: input.AgentID, expectedState: input.ExpectedState,
	}
	if name == "memory_create" {
		if input.MemoryID != "" || input.ExpectedState != "" || input.Frozen != nil || input.Status != "" ||
			input.Content == nil || !validMemoryManagementLayer(input.Layer) || input.Target == "" {
			return nil, capabilityInvalid("new Memory requires its explicit target and content without lifecycle overrides")
		}
		_, err = s.addMemory(ctx, domain.MemoryItem{
			AgentID: input.AgentID, Target: input.Target, Layer: domain.MemoryLayer(input.Layer),
			Content: *input.Content, Source: domain.MemorySourceManual, SourceTurnID: meta.TurnID,
		}, mutation)
	} else {
		hash, hashErr := hex.DecodeString(input.ExpectedState)
		if !boundedCapabilityIdentity(input.MemoryID) || hashErr != nil || len(hash) != 32 ||
			input.ExpectedState != strings.ToLower(input.ExpectedState) || input.Target != "" || input.Layer != "" {
			return nil, capabilityInvalid("Memory mutation requires its original identity and observed state hash")
		}
		switch name {
		case "memory_update":
			if input.Content == nil || input.Status != "" || input.Frozen != nil {
				return nil, capabilityInvalid("Memory update accepts only the observed item and new content")
			}
			_, err = s.updateMemoryByID(ctx, input.MemoryID, *input.Content, mutation)
		case "memory_delete":
			if input.Content != nil || input.Status != "" || input.Frozen != nil {
				return nil, capabilityInvalid("Memory delete accepts only the observed original item")
			}
			err = s.deleteMemoryByID(ctx, input.AgentID, input.MemoryID, mutation)
		case "memory_review":
			if input.Content != nil || input.Frozen != nil || !validMemoryManagementStatus(input.Status, false) {
				return nil, capabilityInvalid("Memory review requires confirmed or rejected")
			}
			_, err = s.reviewMemory(ctx, input.AgentID, input.MemoryID, domain.MemoryStatus(input.Status), mutation)
		case "memory_freeze":
			if input.Content != nil || input.Status != "" || input.Frozen == nil {
				return nil, capabilityInvalid("Memory freeze requires an explicit frozen state")
			}
			err = s.freezeMemory(ctx, input.AgentID, input.MemoryID, *input.Frozen, mutation)
		default:
			return nil, capabilityInvalid("unknown Memory management operation")
		}
	}
	if err != nil {
		return nil, err
	}
	if mutation.result == nil {
		return nil, invalidToolState("original Memory mutation did not commit a readback receipt")
	}
	return mutation.result, nil
}

func validMemoryManagementLayer(layer string) bool {
	if layer == "" {
		return true
	}
	for _, known := range domain.MemoryLayers {
		if layer == string(known) {
			return true
		}
	}
	return false
}

func validMemoryManagementStatus(status string, filter bool) bool {
	return status == string(domain.MemoryStatusConfirmed) || status == string(domain.MemoryStatusRejected) ||
		(filter && (status == "" || status == string(domain.MemoryStatusCandidate)))
}

func memoryManagementResult(item *domain.MemoryItem, deleted bool) (*domain.ToolResult, error) {
	state, err := memoryObservedState(item)
	if err != nil {
		return nil, err
	}
	original, err := agentToolResult(&model.GetMemoryResponse{Item: MemoryItemModel(item)})
	if err != nil {
		return nil, err
	}
	var response map[string]json.RawMessage
	if err := json.Unmarshal([]byte(original.Content), &response); err != nil {
		return nil, err
	}
	response["observedStateHash"], _ = json.Marshal(state)
	if deleted {
		response["deleted"] = json.RawMessage("true")
	}
	payload, err := json.Marshal(response)
	if err != nil {
		return nil, err
	}
	if len(payload) > maxManagementToolResultBytes || !utf8.Valid(payload) {
		return nil, capabilityInvalid("Memory result exceeds the original management output bound")
	}
	return &domain.ToolResult{Content: string(payload)}, nil
}
