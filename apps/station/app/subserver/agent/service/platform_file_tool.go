package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
)

const platformFileInputBytes = 1 << 20

// This port is implemented by the existing OSS FileService. It neither
// grants access to workspace files nor creates another file/resource store.
type PlatformFileReader interface {
	GetOwnedFileMeta(context.Context, string, string) (*ossmodel.FileMeta, error)
	OpenOwnedFile(context.Context, string, string, uint64) (*ossmodel.FileMeta, io.ReadCloser, error)
	ListMyFiles(context.Context, string, ossservice.ListMyFilesRequest) (*ossservice.ListMyFilesResult, error)
}

type platformFileInput struct {
	IncludeDeleted bool   `json:"include_deleted"`
	Key            string `json:"key"`
	ObservedSHA256 string `json:"observed_sha256"`
	Offset         int    `json:"offset"`
	MaxBytes       int    `json:"max_bytes"`
	Page           int    `json:"page"`
	PageSize       int    `json:"page_size"`
	BucketName     string `json:"bucket_name"`
	Visibility     string `json:"visibility"`
	MimePrefix     string `json:"mime_prefix"`
}

func (r *ToolRegistryService) RegisterPlatformFileTools(resolve func() PlatformFileReader) {
	for _, name := range []string{"platform_file_list", "platform_file_get", "platform_file_read"} {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				input, err := decodePlatformFileTool(meta, name, raw)
				if err != nil {
					return nil, err
				}
				if resolve == nil {
					return nil, invalidToolState("original OSS file service is unavailable")
				}
				owner := resolve()
				if owner == nil {
					return nil, invalidToolState("original OSS file service is unavailable")
				}
				ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
				defer cancel()
				if name == "platform_file_list" {
					return listOriginalPlatformFiles(ctx, owner, meta.ActorID, input)
				}
				if name == "platform_file_get" {
					file, err := owner.GetOwnedFileMeta(ctx, meta.ActorID, input.Key)
					if err != nil {
						return nil, platformFileReadError(err)
					}
					if !validPlatformFile(file, meta.ActorID) || file.Key != input.Key {
						return nil, invalidToolState("original file metadata is invalid")
					}
					return platformFileToolResult(platformFileMetadata(file))
				}
				return readOriginalPlatformFile(ctx, owner, meta.ActorID, input)
			},
		})
	}
}

func decodePlatformFileTool(meta *domain.ToolCallMeta, name string, raw json.RawMessage) (*platformFileInput, error) {
	var fields map[string]json.RawMessage
	if len(raw) > 4096 || !utf8.Valid(raw) {
		return nil, invalidAgentTool("file arguments exceed the bound or are invalid")
	}
	if err := decodeAgentTool(meta, raw, &fields); err != nil {
		return nil, err
	}
	var schema struct {
		Properties map[string]json.RawMessage `json:"properties"`
		Required   []string                   `json:"required"`
	}
	if json.Unmarshal(builtinSchema(name), &schema) != nil || fields == nil {
		return nil, invalidAgentTool("file arguments must be an object")
	}
	for field, value := range fields {
		if _, ok := schema.Properties[field]; !ok || strings.TrimSpace(string(value)) == "null" {
			return nil, invalidAgentTool("file arguments contain an unsupported or null field")
		}
	}
	for _, field := range schema.Required {
		if _, ok := fields[field]; !ok {
			return nil, invalidAgentTool("file arguments are missing " + field)
		}
	}
	input := &platformFileInput{Page: 1, PageSize: 8, MaxBytes: 16 << 10}
	if json.Unmarshal(raw, input) != nil {
		return nil, invalidAgentTool("file arguments have invalid types")
	}
	if name == "platform_file_list" {
		if input.Page < 1 || input.Page > 1000000 || input.PageSize < 1 || input.PageSize > 8 ||
			len(input.BucketName) > 64 || strings.TrimSpace(input.BucketName) != input.BucketName ||
			len(input.MimePrefix) > 100 || strings.ContainsAny(input.MimePrefix, "%_\x00\r\n") ||
			(input.Visibility != "" && !ossmodel.IsKnownVisibility(input.Visibility)) {
			return nil, invalidAgentTool("file list filters or page bounds are invalid")
		}
	} else {
		if !validPlatformFileKey(input.Key) {
			return nil, invalidAgentTool("use an exact original OSS key, not a path or URL")
		}
		if name == "platform_file_read" && (!validPlatformFileDigest(input.ObservedSHA256) ||
			input.Offset < 0 || input.Offset > platformFileInputBytes ||
			input.MaxBytes < 4 || input.MaxBytes > 16<<10) {
			return nil, invalidAgentTool("file read needs its exact SHA-256 and bounded byte offsets")
		}
	}
	return input, nil
}

func validPlatformFileKey(key string) bool {
	if key == "" || len(key) > 255 || strings.TrimSpace(key) != key ||
		strings.HasPrefix(key, "/") || strings.ContainsAny(key, ":\\\x00\r\n") {
		return false
	}
	for _, part := range strings.Split(key, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	return true
}

func validPlatformFileDigest(digest string) bool {
	bytes, err := hex.DecodeString(digest)
	return err == nil && len(bytes) == sha256.Size && strings.ToLower(digest) == digest
}

func validPlatformFile(file *ossmodel.FileMeta, actorPTID string) bool {
	return validPlatformFileState(file, actorPTID) && file.DeletedAt == nil &&
		(file.ExpiresAt == nil || file.ExpiresAt.After(time.Now()))
}

func validPlatformFileState(file *ossmodel.FileMeta, actorPTID string) bool {
	return file != nil && file.OwnerPTID == actorPTID && file.ID != "" && len(file.ID) <= 64 &&
		validPlatformFileKey(file.Key) && file.Size >= 0 && len(file.Name) <= 4096 &&
		len(file.Mime) <= 100 && ossmodel.IsKnownVisibility(file.Visibility) &&
		file.Revision > 0 && file.Revision <= 9007199254740991 &&
		(file.Sha256 == "" || validPlatformFileDigest(file.Sha256))
}

// Never serialize the raw FileMeta: Path and backend details are not model
// resource locators. The byte digest identifies content, not metadata revision.
func platformFileMetadata(file *ossmodel.FileMeta) map[string]any {
	return map[string]any{
		"id": file.ID, "key": file.Key, "name": file.Name, "size": file.Size,
		"mime": file.Mime, "sha256": file.Sha256, "visibility": file.Visibility,
		"revision": file.Revision, "deleted_at": file.DeletedAt, "expires_at": file.ExpiresAt,
	}
}

func listOriginalPlatformFiles(ctx context.Context, owner PlatformFileReader, actorPTID string, input *platformFileInput) (*domain.ToolResult, error) {
	result, err := owner.ListMyFiles(ctx, actorPTID, ossservice.ListMyFilesRequest{
		Page: input.Page, PageSize: input.PageSize, BucketName: input.BucketName,
		Visibility: input.Visibility, MimePrefix: input.MimePrefix,
		IncludeDeleted: input.IncludeDeleted,
	})
	if err != nil {
		return nil, platformFileReadError(err)
	}
	if result == nil || result.Page != input.Page || result.PageSize != input.PageSize ||
		len(result.Files) > input.PageSize || result.Total < int64(len(result.Files)) {
		return nil, invalidToolState("original file page is invalid")
	}
	files := make([]map[string]any, 0, len(result.Files))
	for i := range result.Files {
		file := &result.Files[i]
		// Expiry may win between the original listing and publication.
		if file.OwnerPTID != actorPTID {
			return nil, invalidToolState("original file page contains a foreign owner")
		}
		if file.DeletedAt == nil && file.ExpiresAt != nil && !file.ExpiresAt.After(time.Now()) {
			continue
		}
		if !validPlatformFileState(file, actorPTID) || (file.DeletedAt != nil && !input.IncludeDeleted) {
			return nil, invalidToolState("original file page contains invalid metadata")
		}
		files = append(files, platformFileMetadata(file))
	}
	hasMore := int64(input.Page)*int64(input.PageSize) < result.Total
	nextPage := 0
	if hasMore {
		nextPage = input.Page + 1
	}
	return platformFileToolResult(map[string]any{
		"files": files, "page": result.Page, "page_size": result.PageSize,
		"total": result.Total, "has_more": hasMore, "next_page": nextPage,
	})
}

func readOriginalPlatformFile(ctx context.Context, owner PlatformFileReader, actorPTID string, input *platformFileInput) (*domain.ToolResult, error) {
	file, err := owner.GetOwnedFileMeta(ctx, actorPTID, input.Key)
	if err != nil {
		return nil, platformFileReadError(err)
	}
	if !validPlatformFile(file, actorPTID) || file.Key != input.Key || file.Sha256 != input.ObservedSHA256 {
		return nil, invalidToolState("original file identity or content version changed; read metadata again")
	}
	actual, stream, err := owner.OpenOwnedFile(ctx, actorPTID, input.Key, platformFileInputBytes)
	if err != nil {
		return nil, platformFileReadError(err)
	}
	if stream == nil {
		return nil, invalidToolState("original file stream is missing")
	}
	defer stream.Close()
	if !validPlatformFile(actual, actorPTID) || actual.Key != input.Key || actual.ID != file.ID ||
		actual.Sha256 != input.ObservedSHA256 || actual.Size > platformFileInputBytes {
		return nil, invalidToolState("original file identity or content version changed")
	}
	body, err := io.ReadAll(io.LimitReader(stream, platformFileInputBytes+1))
	if err != nil {
		return nil, platformFileReadError(err)
	}
	digest := sha256.Sum256(body)
	if int64(len(body)) != actual.Size || hex.EncodeToString(digest[:]) != input.ObservedSHA256 {
		return nil, invalidToolState("original file bytes failed integrity verification")
	}
	if !utf8.Valid(body) || input.Offset > len(body) ||
		(input.Offset < len(body) && !utf8.RuneStart(body[input.Offset])) {
		return nil, invalidAgentTool("file is not UTF-8 text or offset is not a text boundary")
	}
	end := min(len(body), input.Offset+input.MaxBytes)
	for end < len(body) && !utf8.RuneStart(body[end]) {
		end--
	}
	result := platformFileMetadata(actual)
	result["text"], result["offset"], result["next_offset"] = string(body[input.Offset:end]), input.Offset, end
	result["truncated"] = end < len(body)
	return platformFileToolResult(result)
}

func platformFileToolResult(value any) (*domain.ToolResult, error) {
	body, err := json.Marshal(value)
	if err != nil || len(body) > maxManagementToolResultBytes {
		return nil, invalidToolState("original file result exceeds the bound")
	}
	return &domain.ToolResult{Content: string(body)}, nil
}

func platformFileReadError(err error) error {
	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return invalidToolState("original file read was cancelled or exceeded its deadline")
	case errors.Is(err, ossservice.ErrFileNotFound):
		return invalidToolState("original file is missing, expired, deleted or inaccessible to this account")
	default:
		// Backend errors can include an absolute path or storage credential.
		return invalidToolState("original file service could not verify accessible metadata or intact bounded bytes")
	}
}
