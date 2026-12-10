package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossrepo "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/repo"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"gorm.io/gorm"
)

type PlatformFileMutator interface {
	ExecuteFileCommand(context.Context, string, ossservice.FileCommandRequest) (*ossmodel.FileMeta, error)
}

func (r *ToolRegistryService) RegisterPlatformFileMutationTools(db *gorm.DB, resolve func() PlatformFileReader) {
	for _, name := range []string{"platform_file_rename", "platform_file_visibility", "platform_file_delete", "platform_file_restore"} {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				input, err := decodePlatformFileMutation(meta, name, raw)
				if err != nil {
					return nil, err
				}
				if resolve == nil {
					return nil, invalidToolState("original OSS file mutation service is unavailable")
				}
				owner, ok := resolve().(PlatformFileMutator)
				if !ok || owner == nil {
					return nil, invalidToolState("original OSS file mutation service is unavailable")
				}
				return executeOriginalPlatformTool(ctx, db, meta, name, raw, func(ctx context.Context, key string) (*domain.ToolResult, error) {
					input.CommandID = key
					result, err := owner.ExecuteFileCommand(ctx, meta.ActorID, *input)
					if errors.Is(err, ossrepo.ErrFileRevisionConflict) {
						return nil, invalidToolState("original file metadata changed; read it again and request fresh approval")
					}
					if errors.Is(err, ossservice.ErrRestoreWindowExpired) {
						return nil, invalidToolState("original file restoration window expired")
					}
					if err != nil {
						return nil, platformFileReadError(err)
					}
					if !validPlatformFileState(result, meta.ActorID) || result.Key != input.Key ||
						result.Revision != input.ObservedRevision+1 ||
						((input.Operation == "delete") != (result.DeletedAt != nil)) ||
						(input.Operation == "rename" && result.Name != input.Filename) ||
						(input.Operation == "visibility" && result.Visibility != input.Visibility) {
						return nil, invalidToolState("original file mutation readback is inconsistent")
					}
					return platformFileToolResult(platformFileMetadata(result))
				})
			},
		})
	}
}

func decodePlatformFileMutation(meta *domain.ToolCallMeta, name string, raw json.RawMessage) (*ossservice.FileCommandRequest, error) {
	var fields map[string]json.RawMessage
	if len(raw) > 4096 || !utf8.Valid(raw) {
		return nil, invalidAgentTool("file mutation arguments exceed the bound")
	}
	if err := decodeAgentTool(meta, raw, &fields); err != nil {
		return nil, err
	}
	var schema struct {
		Properties map[string]json.RawMessage `json:"properties"`
		Required   []string                   `json:"required"`
	}
	if json.Unmarshal(builtinSchema(name), &schema) != nil || fields == nil {
		return nil, invalidAgentTool("file mutation arguments must be an object")
	}
	for field, value := range fields {
		if _, ok := schema.Properties[field]; !ok || strings.TrimSpace(string(value)) == "null" {
			return nil, invalidAgentTool("file mutation has an unsupported or null argument")
		}
	}
	for _, field := range schema.Required {
		if _, ok := fields[field]; !ok {
			return nil, invalidAgentTool("file mutation is missing " + field)
		}
	}
	var input struct {
		Key        string `json:"key"`
		Revision   uint64 `json:"observed_revision"`
		Filename   string `json:"filename"`
		Visibility string `json:"visibility"`
	}
	if json.Unmarshal(raw, &input) != nil || !validPlatformFileKey(input.Key) ||
		input.Revision == 0 || input.Revision >= 9007199254740991 {
		return nil, invalidAgentTool("file mutation needs an exact original key and metadata revision")
	}
	switch name {
	case "platform_file_rename":
		if input.Filename == "" || len(input.Filename) > 255 || strings.TrimSpace(input.Filename) != input.Filename ||
			input.Filename == "." || input.Filename == ".." || strings.ContainsAny(input.Filename, "/\\\x00\r\n") {
			return nil, invalidAgentTool("file rename needs a single bounded filename")
		}
	case "platform_file_visibility":
		if input.Visibility != "public" && input.Visibility != "private" {
			return nil, invalidAgentTool("file visibility supports public or private only")
		}
	case "platform_file_delete", "platform_file_restore":
	default:
		return nil, invalidAgentTool("unknown original file mutation")
	}
	return &ossservice.FileCommandRequest{
		Key: input.Key, ObservedRevision: input.Revision, Operation: strings.TrimPrefix(name, "platform_file_"),
		Filename: input.Filename, Visibility: input.Visibility,
	}, nil
}
