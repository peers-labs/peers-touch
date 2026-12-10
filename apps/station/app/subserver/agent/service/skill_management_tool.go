package service

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Library management is separate from loading the Turn's already-pinned Skill.
func (r *ToolRegistryService) RegisterSkillManagementTools(svc *SkillService) {
	for _, name := range []string{"skill_library_list", "skill_library_get", "skill_create", "skill_update", "skill_delete"} {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("Skill library owner is unavailable")
				}
				return svc.executeLibraryTool(ctx, meta, name, raw)
			},
		})
	}
}

type skillLibraryToolInput struct {
	LibraryScope    string  `json:"library_scope"`
	AgentID         string  `json:"agent_id"`
	SkillID         string  `json:"skill_id"`
	ExpectedVersion int     `json:"expected_version"`
	Page            int     `json:"page"`
	PageSize        int     `json:"page_size"`
	Name            *string `json:"name"`
	Description     *string `json:"description"`
	Content         *string `json:"content"`
}

func (s *SkillService) executeLibraryTool(
	ctx context.Context, meta *domain.ToolCallMeta, name string, raw json.RawMessage,
) (*domain.ToolResult, error) {
	var input skillLibraryToolInput
	if err := decodeAgentTool(meta, raw, &input); err != nil {
		return nil, err
	}
	scope, known := model.SkillLibraryScope_value[input.LibraryScope]
	if !known || scope == 0 || (scope == int32(model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL) && input.AgentID != "") {
		return nil, capabilityInvalid("explicit personal or Agent-private Skill library is required")
	}
	var source string
	var err error
	ctx, source, err = s.ResolveSkillLibrary(ctx, meta.ActorID, input.AgentID, model.SkillLibraryScope(scope))
	if err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	switch name {
	case "skill_library_list":
		if input.SkillID != "" || input.ExpectedVersion != 0 || input.Name != nil || input.Description != nil || input.Content != nil {
			return nil, capabilityInvalid("Skill inventory accepts only library and page arguments")
		}
		page, size, err := managementToolPage(input.Page, input.PageSize)
		if err != nil {
			return nil, err
		}
		items, err := s.listSkillsPage(ctx, source, size+1, (page-1)*size)
		if err != nil {
			return nil, err
		}
		more := len(items) > size
		if more {
			items = items[:size]
		}
		result := &model.ListSkillsResponse{}
		for i := range items {
			result.Skills = append(result.Skills, SkillManifestModel(&items[i]))
		}
		return managementToolPageResult(result, page, more)
	case "skill_library_get":
		if !boundedCapabilityIdentity(input.SkillID) || input.ExpectedVersion != 0 || input.Page != 0 ||
			input.PageSize != 0 || input.Name != nil || input.Description != nil || input.Content != nil {
			return nil, capabilityInvalid("Skill read requires its original library and identity")
		}
		manifest, err := s.GetSkillByID(ctx, source, input.SkillID)
		if err != nil {
			return nil, err
		}
		return skillManagementResult(ctx, db, s, manifest, nil, false)
	}
	if input.Page != 0 || input.PageSize != 0 || input.ExpectedVersion < 0 || input.ExpectedVersion > 2147483647 {
		return nil, capabilityInvalid("Skill mutation version or page arguments are invalid")
	}
	for _, field := range []*string{input.Name, input.Description, input.Content} {
		if field != nil && !utf8.ValidString(*field) {
			return nil, capabilityInvalid("Skill metadata and content must be UTF-8")
		}
	}
	if input.Name != nil && (strings.TrimSpace(*input.Name) == "" || len([]rune(*input.Name)) > 128) {
		return nil, capabilityInvalid("Skill name must contain 1–128 characters")
	}
	mutation := &skillToolMutation{meta: meta, name: name, raw: raw, expectedVersion: input.ExpectedVersion}
	switch name {
	case "skill_create":
		if input.SkillID != "" || input.ExpectedVersion != 0 || input.Name == nil ||
			input.Description == nil || input.Content == nil || *input.Content == "" {
			return nil, capabilityInvalid("new Skill requires its name, description and content")
		}
		_, _, err = s.createSkill(ctx, source, strings.TrimSpace(*input.Name), *input.Description,
			*input.Content, domain.TrustLevelCommunity, mutation)
	case "skill_update":
		if !boundedCapabilityIdentity(input.SkillID) || input.ExpectedVersion <= 0 || input.ExpectedVersion >= 2147483647 ||
			(input.Name == nil && input.Description == nil && input.Content == nil) ||
			(input.Content != nil && *input.Content == "") {
			return nil, capabilityInvalid("Skill update requires its observed version and changed fields")
		}
		_, _, err = s.updateSkill(ctx, source, input.SkillID, input.Name, input.Description, input.Content, nil, 0, mutation)
	case "skill_delete":
		if !boundedCapabilityIdentity(input.SkillID) || input.ExpectedVersion <= 0 ||
			input.Name != nil || input.Description != nil || input.Content != nil {
			return nil, capabilityInvalid("Skill deletion requires its original identity and observed version")
		}
		err = s.deleteSkillByID(ctx, source, input.SkillID, mutation)
	default:
		return nil, capabilityInvalid("unknown Skill library operation")
	}
	if err != nil {
		return nil, err
	}
	if mutation.result == nil {
		return nil, invalidToolState("original Skill mutation did not commit a readback receipt")
	}
	return mutation.result, nil
}
