package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"strings"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossrepo "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/repo"
)

type FileCommandRequest struct {
	Key              string
	CommandID        string
	ObservedRevision uint64
	Operation        string
	Filename         string
	Visibility       string
}

// ExecuteFileCommand encloses the original lifecycle algorithms and their
// original accounting in OSS's transaction. It has no Agent dependency.
func (s *fileService) ExecuteFileCommand(
	ctx context.Context, owner string, request FileCommandRequest,
) (*ossmodel.FileMeta, error) {
	if owner == "" || strings.TrimSpace(owner) != owner {
		return nil, ErrActorRequired
	}
	if request.Key == "" || len(request.Key) > 255 || strings.TrimSpace(request.Key) != request.Key ||
		request.CommandID == "" || len(request.CommandID) > 128 ||
		request.ObservedRevision == 0 || request.ObservedRevision >= 9007199254740991 {
		return nil, ossrepo.ErrFileCommandConflict
	}
	switch request.Operation {
	case "rename":
		if request.Filename == "" || len(request.Filename) > 255 ||
			strings.TrimSpace(request.Filename) != request.Filename ||
			request.Filename == "." || request.Filename == ".." ||
			strings.ContainsAny(request.Filename, "/\\\x00\r\n") || request.Visibility != "" {
			return nil, ossrepo.ErrFileCommandConflict
		}
	case "visibility":
		// Agent does not invent a Chat audience; that coupling remains in
		// the original PatchFile owner. This command supports public/private.
		if (request.Visibility != "public" && request.Visibility != "private") || request.Filename != "" {
			return nil, ErrInvalidVisibility
		}
	case "delete", "restore":
		if request.Filename != "" || request.Visibility != "" {
			return nil, ossrepo.ErrFileCommandConflict
		}
	default:
		return nil, ossrepo.ErrFileCommandConflict
	}
	commands, ok := s.repo.(ossrepo.FileCommandRepository)
	if !ok || s.buckets == nil || s.blobs == nil || s.meta == nil {
		return nil, ossrepo.ErrFileCommandConflict
	}
	body, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}
	hash := sha256.Sum256(body)
	return commands.WithFileCommand(ctx, owner, request.Key, request.CommandID,
		hex.EncodeToString(hash[:]), request.ObservedRevision, func(ctx context.Context) error {
			row, err := s.repo.FindByOwnerKeyIncludeDeleted(ctx, owner, request.Key)
			if err != nil {
				return err
			}
			if request.Operation != "restore" {
				if row.DeletedAt != nil || (row.ExpiresAt != nil && !row.ExpiresAt.After(s.clock())) {
					return ErrFileNotFound
				}
				if _, _, err := s.ownedFileMeta(ctx, owner, request.Key); err != nil {
					return err
				}
			}
			switch request.Operation {
			case "rename":
				_, err = s.PatchFile(ctx, owner, request.Key, PatchRequest{Filename: &request.Filename})
			case "visibility":
				_, err = s.PatchFile(ctx, owner, request.Key, PatchRequest{Visibility: &request.Visibility})
			case "delete":
				_, err = s.DeleteFile(ctx, owner, request.Key)
			case "restore":
				_, err = s.RestoreFile(ctx, owner, request.Key, s.softDeleteGrace)
				if err == nil {
					// Read the original verified stream before committing the
					// restore. A retained blob row cannot stand in for bytes.
					_, stream, openErr := s.OpenOwnedFile(ctx, owner, request.Key, uint64(max(row.Size, 1)))
					if openErr != nil {
						return openErr
					}
					defer stream.Close()
					_, err = io.Copy(io.Discard, stream)
				}
			}
			return err
		})
}
