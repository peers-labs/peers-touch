package service

import (
	"context"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	actorpb "github.com/peers-labs/peers-touch/station/frame/touch/model"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
)

type PersonalProfileOwner interface {
	GetProfile(context.Context, string) (*actorpb.ActorProfile, error)
	UpdateProfile(context.Context, string, string, *actorpb.UpdateProfileRequest) (*actorpb.UpdateProfileResponse, error)
}

func (r *ToolRegistryService) RegisterPersonalProfileTools(db *gorm.DB, owner PersonalProfileOwner) {
	r.Register(&domain.ToolDefinition{
		Name: "personal_profile_get", Description: builtinDescription("personal_profile_get"),
		JSONSchema: builtinSchema("personal_profile_get"),
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			if err := decodeAgentTool(meta, raw, &struct{}{}); err != nil {
				return nil, err
			}
			if owner == nil {
				return nil, invalidToolState("original personal profile capability is unavailable")
			}
			ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			profile, err := owner.GetProfile(ctx, meta.ActorID)
			if err != nil {
				return nil, err
			}
			if !validPersonalProfile(profile, meta.ActorID) {
				return nil, invalidToolState("original personal profile readback is invalid")
			}
			return agentToolResult(profile)
		},
	})
	r.Register(&domain.ToolDefinition{
		Name: "personal_profile_update", Description: builtinDescription("personal_profile_update"),
		JSONSchema: builtinSchema("personal_profile_update"),
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			request, err := decodePersonalProfileTool(meta, raw)
			if err != nil {
				return nil, err
			}
			if owner == nil {
				return nil, invalidToolState("original personal profile capability is unavailable")
			}
			return executeOriginalPlatformTool(ctx, db, meta, "personal_profile_update", raw,
				func(ctx context.Context, key string) (*domain.ToolResult, error) {
					result, err := owner.UpdateProfile(ctx, meta.ActorID, key, request)
					if err != nil {
						return nil, err
					}
					if result == nil || !validPersonalProfile(result.Profile, meta.ActorID) ||
						result.Outcome < actorpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_APPLIED ||
						result.Outcome > actorpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_CONFLICT {
						return nil, invalidToolState("original personal profile mutation readback is invalid")
					}
					return agentToolResult(result)
				})
		},
	})
}

func validPersonalProfile(profile *actorpb.ActorProfile, actorPTID string) bool {
	return profile != nil && profile.Ref.GetPtid() == actorPTID && profile.ProfileRevision > 0 &&
		profile.Ref.GetKind() == actorpb.ActorKind_ACTOR_KIND_PERSON
}

func decodePersonalProfileTool(meta *domain.ToolCallMeta, raw json.RawMessage) (*actorpb.UpdateProfileRequest, error) {
	var input struct {
		ObservedRevision uint64  `json:"observed_revision"`
		DisplayName      *string `json:"display_name"`
		Note             *string `json:"note"`
		Region           *string `json:"region"`
		Timezone         *string `json:"timezone"`
	}
	if len(raw) > 8192 {
		return nil, invalidAgentTool("personal profile input exceeds the bound")
	}
	if err := decodeAgentTool(meta, raw, &input); err != nil {
		return nil, err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, err
	}
	for _, value := range fields {
		if strings.TrimSpace(string(value)) == "null" {
			return nil, invalidAgentTool("provided personal profile fields cannot be null")
		}
	}
	if input.ObservedRevision == 0 || input.ObservedRevision > 9007199254740991 ||
		(input.DisplayName == nil && input.Note == nil && input.Region == nil && input.Timezone == nil) {
		return nil, invalidAgentTool("original profile revision and at least one profile field are required")
	}
	for _, field := range []struct {
		value *string
		bound int
	}{
		{input.DisplayName, 100}, {input.Note, 4096}, {input.Region, 100}, {input.Timezone, 50},
	} {
		if field.value != nil && (!utf8.ValidString(*field.value) || utf8.RuneCountInString(*field.value) > field.bound ||
			strings.IndexByte(*field.value, 0) >= 0) {
			return nil, invalidAgentTool("personal profile field is invalid or exceeds its bound")
		}
	}
	if input.DisplayName != nil && strings.TrimSpace(*input.DisplayName) == "" {
		return nil, invalidAgentTool("personal profile display name cannot be empty")
	}
	if input.Timezone != nil && *input.Timezone != "" {
		if *input.Timezone == "Local" {
			return nil, invalidAgentTool("personal profile timezone must not depend on the Station host")
		}
		if _, err := time.LoadLocation(*input.Timezone); err != nil {
			return nil, invalidAgentTool("personal profile timezone must be a known IANA timezone")
		}
	}
	request := &actorpb.UpdateProfileRequest{}
	if err := protojson.Unmarshal(raw, request); err != nil {
		return nil, err
	}
	return request, nil
}
