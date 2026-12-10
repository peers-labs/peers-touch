package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"hash"
	"io"
	"strings"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossrepo "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/repo"
	"github.com/peers-labs/peers-touch/station/frame/core/facility/storage"
)

// ownedFileMeta is shared by the original full and range readers. Authorization
// precedes opening storage; range reads never turn an object key into authority.
func (s *fileService) ownedFileMeta(ctx context.Context, ownerActorID, key string) (*ossmodel.FileMeta, string, error) {
	owner, key := strings.TrimSpace(ownerActorID), strings.TrimSpace(key)
	if owner == "" {
		return nil, "", ErrActorRequired
	}
	if key == "" {
		return nil, "", ErrFileNotFound
	}
	meta, err := s.repo.FindByOwnerKey(ctx, owner, key)
	if err != nil {
		return nil, "", err
	}
	if meta == nil || meta.OwnerPTID != owner || meta.DeletedAt != nil ||
		(meta.ExpiresAt != nil && !meta.ExpiresAt.After(s.clock())) || meta.Size < 0 {
		return nil, "", ErrFileNotFound
	}
	storageKey, err := s.blobs.ResolveStorageKey(ctx, meta.Backend, key)
	return meta, storageKey, err
}

// Metadata consumers use the same live owner/expiry check as byte readers.
// A backend key alone never authorizes even a metadata read.
func (s *fileService) GetOwnedFileMeta(ctx context.Context, ownerPTID, key string) (*ossmodel.FileMeta, error) {
	meta, _, err := s.ownedFileMeta(ctx, ownerPTID, key)
	return meta, err
}

func (s *fileService) OpenOwnedFile(ctx context.Context, ownerActorID, key string, maxBytes uint64) (*ossmodel.FileMeta, io.ReadCloser, error) {
	meta, storageKey, err := s.ownedFileMeta(ctx, ownerActorID, key)
	if err != nil {
		return nil, nil, err
	}
	if maxBytes == 0 || uint64(meta.Size) > maxBytes {
		return nil, nil, ossrepo.ErrQuotaExceeded
	}
	reader, size, _, err := s.backend.Open(ctx, storageKey, nil)
	if err != nil {
		return nil, nil, err
	}
	if size != meta.Size {
		reader.Close()
		return nil, nil, errors.New("oss: object size differs from metadata")
	}
	return meta, &ownedFileStream{
		ctx: ctx, reader: reader, remaining: uint64(meta.Size), digest: sha256.New(),
		expectedDigest: strings.ToLower(meta.Sha256),
	}, nil
}

// A consumer must reach EOF before publishing the bytes. Closing early only
// releases the source; it cannot manufacture a verified complete read.
type ownedFileStream struct {
	ctx            context.Context
	reader         io.ReadCloser
	remaining      uint64
	digest         hash.Hash
	expectedDigest string
	terminal       error
}

func (r *ownedFileStream) Read(p []byte) (int, error) {
	if r.terminal != nil {
		return 0, r.terminal
	}
	if err := r.ctx.Err(); err != nil {
		r.terminal = err
		return 0, err
	}
	if len(p) == 0 {
		return 0, nil
	}
	if uint64(len(p)) > r.remaining+1 {
		p = p[:r.remaining+1]
	}
	n, err := r.reader.Read(p)
	if uint64(n) > r.remaining {
		r.terminal = errors.New("oss: object exceeds metadata length")
		return 0, r.terminal
	}
	r.remaining -= uint64(n)
	r.digest.Write(p[:n])
	if err == io.EOF {
		if r.remaining != 0 || (r.expectedDigest != "" && hex.EncodeToString(r.digest.Sum(nil)) != r.expectedDigest) {
			r.terminal = errors.New("oss: object length or checksum differs from metadata")
			return n, r.terminal
		}
	}
	if err != nil {
		r.terminal = err
	}
	return n, err
}

func (r *ownedFileStream) Close() error { return r.reader.Close() }

func (s *fileService) ReadOwnedFileRange(ctx context.Context, ownerActorID, key string, offset, maxBytes uint64) (*ossmodel.FileMeta, []byte, error) {
	if maxBytes == 0 || maxBytes > 64<<10 {
		return nil, nil, errors.New("oss: range bound must be between 1 and 65536")
	}
	meta, storageKey, err := s.ownedFileMeta(ctx, ownerActorID, key)
	if err != nil {
		return nil, nil, err
	}
	if offset > uint64(meta.Size) {
		return nil, nil, errors.New("oss: range offset exceeds object length")
	}
	if offset == uint64(meta.Size) {
		return meta, []byte{}, nil
	}
	count := min(maxBytes, uint64(meta.Size)-offset)
	reader, size, _, err := s.backend.Open(ctx, storageKey, &storage.Range{
		Start: int64(offset), End: int64(offset + count - 1),
	})
	if err != nil {
		return nil, nil, err
	}
	defer reader.Close()
	if size != meta.Size {
		return nil, nil, errors.New("oss: ranged object size differs from metadata")
	}
	body, err := io.ReadAll(io.LimitReader(reader, int64(count)+1))
	if err != nil {
		return nil, nil, err
	}
	if uint64(len(body)) != count {
		return nil, nil, errors.New("oss: ranged body differs from requested length")
	}
	return meta, body, nil
}
