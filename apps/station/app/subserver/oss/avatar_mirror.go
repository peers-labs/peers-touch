package oss

import (
	"context"
	"errors"
	"os"
	"sync"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"github.com/peers-labs/peers-touch/station/frame/touch/actor/avatarmirror"
)

// avatarMirrorAllowHTTPEnv is the explicit local/test escape hatch that lets
// the mirror fetch plain http avatar URLs. Production leaves it unset so the
// https-only SSRF policy applies.
const avatarMirrorAllowHTTPEnv = "PEERS_AVATAR_MIRROR_ALLOW_HTTP"

// StoreActorAvatar persists verified external-avatar bytes through the OSS
// FileService and returns the key plus the Station-relative read URL. It is
// the application-layer adapter for avatarmirror.ObjectStore.
func (s *ossSubServer) StoreActorAvatar(
	ctx context.Context,
	actorPTID, contentType string,
	body []byte,
) (string, string, error) {
	if s == nil || s.fileService == nil {
		return "", "", errors.New("oss: file service is unavailable")
	}
	writer, ok := s.fileService.(service.AvatarByteWriter)
	if !ok {
		return "", "", errors.New("oss: avatar content writer is unavailable")
	}
	meta, err := writer.SaveAvatarBytes(ctx, service.UploadAttribution{
		ActorPTID:  actorPTID,
		BucketName: ossmodel.SystemBucketAvatar,
		Visibility: ossmodel.VisibilityPublic,
	}, contentType, body)
	if err != nil {
		return "", "", err
	}
	base := s.pathBase
	if base == "" {
		base = "/sub-oss"
	}
	return meta.Key, base + "/file?key=" + meta.Key, nil
}

// lazyAvatarObjectStore resolves the live OSS subserver at call time so the
// frame seam can be installed at process start without knowing subserver
// construction order.
type lazyAvatarObjectStore struct{}

func (lazyAvatarObjectStore) StoreAvatar(
	ctx context.Context,
	ownerPTID, contentType string,
	body []byte,
) (string, string, error) {
	opts := server.GetOptions()
	if opts == nil {
		return "", "", errors.New("oss: server options are unavailable")
	}
	instance, ok := opts.SubserverInstances["oss"]
	if !ok {
		return "", "", errors.New("oss: subserver instance is not registered")
	}
	store, ok := instance.(interface {
		StoreActorAvatar(ctx context.Context, actorPTID, contentType string, body []byte) (key, url string, err error)
	})
	if !ok {
		return "", "", errors.New("oss: subserver does not support actor avatar storage")
	}
	return store.StoreActorAvatar(ctx, ownerPTID, contentType, body)
}

var installAvatarMirrorOnce sync.Once

// InstallAvatarMirror registers the OSS-backed avatar mirror into the frame
// seam exactly once per process. It is invoked from the OSS plugin factory.
func InstallAvatarMirror() {
	installAvatarMirrorOnce.Do(func() {
		policy := avatarmirror.Policy{}
		if os.Getenv(avatarMirrorAllowHTTPEnv) == "true" {
			policy.AllowHTTP = true
		}
		avatarmirror.SetDefault(avatarmirror.New(avatarmirror.Config{
			Store:  lazyAvatarObjectStore{},
			Policy: policy,
		}))
	})
}
