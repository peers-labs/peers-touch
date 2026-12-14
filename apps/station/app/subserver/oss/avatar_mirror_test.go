package oss

import (
	"context"
	"errors"
	"testing"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
)

// avatarOnlyFileService embeds the broad FileService interface and overrides
// only the avatar writer so the adapter can be tested without a full OSS
// database wiring.
type avatarOnlyFileService struct {
	service.FileService
	meta *ossmodel.FileMeta
	err  error
	got  service.UploadAttribution
}

func (f *avatarOnlyFileService) SaveAvatarBytes(
	_ context.Context,
	attr service.UploadAttribution,
	_ string,
	_ []byte,
) (*ossmodel.FileMeta, error) {
	f.got = attr
	if f.err != nil {
		return nil, f.err
	}
	return f.meta, nil
}

func TestStoreActorAvatarBuildsStationURL(t *testing.T) {
	fs := &avatarOnlyFileService{
		meta: &ossmodel.FileMeta{Key: "avatar/ab/deadbeef.png"},
	}
	s := &ossSubServer{pathBase: "/sub-oss", fileService: fs}

	key, url, err := s.StoreActorAvatar(context.Background(), "ptid:alice", "image/png", []byte("bytes"))
	if err != nil {
		t.Fatalf("StoreActorAvatar: %v", err)
	}
	if key != "avatar/ab/deadbeef.png" {
		t.Fatalf("key = %q", key)
	}
	if url != "/sub-oss/file?key=avatar/ab/deadbeef.png" {
		t.Fatalf("url = %q", url)
	}
	if fs.got.ActorPTID != "ptid:alice" || fs.got.BucketName != "avatar" || fs.got.Visibility != "public" {
		t.Fatalf("attribution = %+v", fs.got)
	}
}

func TestStoreActorAvatarDefaultsPathBaseAndSurfacesError(t *testing.T) {
	fs := &avatarOnlyFileService{err: errors.New("boom")}
	s := &ossSubServer{fileService: fs}
	if _, _, err := s.StoreActorAvatar(context.Background(), "ptid:a", "image/png", []byte("x")); err == nil {
		t.Fatal("expected store error to propagate")
	}

	if _, _, err := (&ossSubServer{}).StoreActorAvatar(context.Background(), "ptid:a", "image/png", []byte("x")); err == nil {
		t.Fatal("nil file service must error")
	}
}
