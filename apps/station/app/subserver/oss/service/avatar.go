package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"mime/multipart"
	"strings"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	touchutil "github.com/peers-labs/peers-touch/station/frame/touch/util"
)

// AvatarByteWriter is the narrow server-side ingest port for mirrored
// external avatars. It is implemented by *fileService alongside the regular
// upload path but does not expand the broad FileService interface, so other
// implementers are unaffected.
type AvatarByteWriter interface {
	// SaveAvatarBytes persists verified avatar bytes into the system
	// `avatar` bucket under a content-addressed key
	// (`avatar/<sha256[:2]>/<sha256>.<ext>`). Repeating the same bytes for
	// the same owner returns the existing live row without a new object or
	// usage debit.
	SaveAvatarBytes(ctx context.Context, attr UploadAttribution, contentType string, body []byte) (*ossmodel.FileMeta, error)
}

// avatarContentTypes maps canonical image MIME types to file extensions. The
// frame mirror already verifies magic bytes; this is defence in depth at
// the storage boundary.
var avatarContentTypes = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/gif":  ".gif",
	"image/webp": ".webp",
}

type avatarMemoryFile struct {
	*bytes.Reader
}

func (f *avatarMemoryFile) Close() error { return nil }

// SaveAvatarBytes stores server-fetched avatar bytes with the same bucket,
// quota, blob refcount and metadata invariants as a client upload. The key is
// content-addressed so identical avatars dedupe; the returned meta carries the
// stable key the OSS read endpoint serves.
func (s *fileService) SaveAvatarBytes(
	ctx context.Context,
	attr UploadAttribution,
	contentType string,
	body []byte,
) (*ossmodel.FileMeta, error) {
	if strings.TrimSpace(attr.ActorPTID) == "" {
		return nil, ErrActorRequired
	}
	if len(body) == 0 {
		return nil, errors.New("oss: avatar body is empty")
	}
	mt := strings.ToLower(strings.TrimSpace(contentType))
	ext, ok := avatarContentTypes[mt]
	if !ok {
		return nil, fmt.Errorf("%w: unsupported avatar content type %q", ErrMimeBlocked, contentType)
	}
	if isBlockedMime(s.mimeBlocklist, mt) {
		return nil, fmt.Errorf("%w: %s", ErrMimeBlocked, mt)
	}

	sum := sha256.Sum256(body)
	digest := hex.EncodeToString(sum[:])
	key := avatarContentKey(digest, ext)

	// Avatars always land in the public system avatar bucket regardless of
	// caller-supplied attribution; this is the bucket whose default
	// visibility is public and whose reads are anonymous-friendly.
	attr.BucketName = ossmodel.SystemBucketAvatar
	attr.Visibility = ossmodel.VisibilityPublic
	attr.ChatSessionID = ""
	res, err := s.resolveAttribution(ctx, attr)
	if err != nil {
		return nil, err
	}

	// Idempotent live dedup: same actor + same content key.
	if existing, err := s.repo.FindByOwnerKey(ctx, attr.ActorPTID, key); err == nil && existing != nil && existing.Key == key {
		return existing, nil
	}

	// Revive a previously soft-deleted avatar row for the same bytes.
	if maybeDeleted, err := s.repo.FindByOwnerKeyIncludeDeleted(ctx, attr.ActorPTID, key); err == nil &&
		maybeDeleted != nil && maybeDeleted.Key == key && maybeDeleted.DeletedAt != nil {
		file := &avatarMemoryFile{Reader: bytes.NewReader(body)}
		return s.reviveCASRowFromUpload(ctx, res, attr, maybeDeleted, file)
	}

	size := int64(len(body))
	if err := s.buckets.AddUsage(ctx, res.bucket.ID, size); err != nil {
		return nil, err
	}

	file := &avatarMemoryFile{Reader: bytes.NewReader(body)}
	fullPath, _, err := s.writeBlob(ctx, key, size, digest, file, file)
	if err != nil {
		_ = s.buckets.AddUsage(ctx, res.bucket.ID, -size)
		return nil, err
	}

	id, _ := touchutil.RandomString(16)
	now := s.clock()
	meta := &ossmodel.FileMeta{
		ID:            id,
		Key:           key,
		Name:          "avatar" + ext,
		Size:          size,
		Mime:          mt,
		Backend:       s.backendName,
		Path:          fullPath,
		Sha256:        digest,
		BucketID:      res.bucket.ID,
		OwnerPTID:     attr.ActorPTID,
		Visibility:    res.visibility,
		ChatSessionID: "",
		ExpiresAt:     defaultExpiresAt(now, res.bucket),
		CreatedAt:     now,
	}
	if err := s.repo.Create(ctx, meta); err != nil {
		s.compensateAfterCreateFail(ctx, res.bucket.ID, key, size)
		if existing, findErr := s.repo.FindByOwnerKey(ctx, attr.ActorPTID, key); findErr == nil && existing != nil && existing.Key == key {
			return existing, nil
		}
		return nil, err
	}
	return meta, nil
}

// avatarContentKey derives the fixed content-addressed key for mirrored
// avatars. It is intentionally namespaced under `avatar/` so operators can
// distinguish mirrored profile pictures from chat CAS objects.
func avatarContentKey(sha256Hex, ext string) string {
	return "avatar/" + sha256Hex[:2] + "/" + sha256Hex + ext
}

var _ multipart.File = (*avatarMemoryFile)(nil)
