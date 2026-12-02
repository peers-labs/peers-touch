package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
)

type workspaceOSSReadFunc func(context.Context, string, string, uint64) (*ossmodel.FileMeta, []byte, error)

func (f workspaceOSSReadFunc) ReadOwnedFile(ctx context.Context, owner, key string, maxBytes uint64) (*ossmodel.FileMeta, []byte, error) {
	return f(ctx, owner, key, maxBytes)
}
func (f workspaceOSSReadFunc) OpenOwnedFile(ctx context.Context, owner, key string, maxBytes uint64) (*ossmodel.FileMeta, io.ReadCloser, error) {
	meta, body, err := f(ctx, owner, key, maxBytes)
	return meta, io.NopCloser(bytes.NewReader(body)), err
}
func (f workspaceOSSReadFunc) ReadOwnedFileRange(ctx context.Context, owner, key string, offset, maxBytes uint64) (*ossmodel.FileMeta, []byte, error) {
	return nil, nil, errors.New("unused stub range")
}

func TestWorkspaceOSSUploadResolvesReaderAfterRegistration(t *testing.T) {
	const actor, artifactID, objectRef = "ptid:person:owner", "summary-artifact", "cas/summary"
	ctx := context.Background()
	db := openConversationAuthorityDB(t, "workspace_oss_late_reader")
	if err := db.AutoMigrate(&persistence.TurnArtifact{}); err != nil {
		t.Fatal(err)
	}
	body := []byte("# Summary\n")
	row := persistence.TurnArtifact{
		ID: artifactID, ActorPTID: actor, Name: "summary.md",
		Size: uint64(len(body)), SHA256: fmt.Sprintf("%x", sha256.Sum256(body)),
	}
	if err := db.Create(&row).Error; err != nil {
		t.Fatal(err)
	}

	var reader ossservice.AttachmentReader
	svc := NewWorkspaceOSSService(&TurnService{}, func() ossservice.AttachmentReader { return reader })
	prepare := &model.PrepareTurnArtifactUploadRequest{ArtifactId: artifactID}
	complete := &model.CompleteTurnArtifactUploadRequest{ArtifactId: artifactID, StationObjectRef: objectRef}
	assertStatus := func(err error, want int) {
		t.Helper()
		var bizErr *errcode.BizError
		if !errors.As(err, &bizErr) || bizErr.HTTPStatus != want {
			t.Fatalf("want HTTP %d, got %v", want, err)
		}
	}
	_, err := svc.PrepareArtifactUpload(ctx, actor, prepare)
	assertStatus(err, http.StatusServiceUnavailable)
	_, err = svc.CompleteArtifactUpload(ctx, actor, complete)
	assertStatus(err, http.StatusServiceUnavailable)

	stored := []byte("# Invalid\n")
	reader = workspaceOSSReadFunc(func(_ context.Context, owner, key string, maxBytes uint64) (*ossmodel.FileMeta, []byte, error) {
		if owner != actor || key != objectRef || maxBytes != row.Size {
			t.Fatalf("unexpected OSS read: owner=%q key=%q maxBytes=%d", owner, key, maxBytes)
		}
		return &ossmodel.FileMeta{Size: int64(len(stored))}, stored, nil
	})
	result, err := svc.PrepareArtifactUpload(ctx, actor, prepare)
	if err != nil || result.GetArtifact().GetArtifactId() != artifactID || result.GetUploadEndpoint() == "" {
		t.Fatalf("prepare after OSS became available: %v, %v", result, err)
	}
	_, err = svc.CompleteArtifactUpload(ctx, "ptid:person:other", complete)
	assertStatus(err, http.StatusNotFound)
	_, err = svc.CompleteArtifactUpload(ctx, actor, complete)
	assertStatus(err, http.StatusBadRequest)

	req := &model.GetTurnArtifactDownloadRequest{ArtifactId: artifactID}
	_, err = svc.GetArtifactDownload(ctx, actor, req)
	assertStatus(err, http.StatusConflict)
	stored = body
	linked, err := svc.CompleteArtifactUpload(ctx, actor, complete)
	if err != nil || linked.GetArtifact().GetLocator().GetStationObjectRef() != objectRef {
		t.Fatalf("complete after OSS became available: %v, %v", linked, err)
	}
	download, err := svc.GetArtifactDownload(ctx, actor, req)
	if err != nil || download.GetDownloadUrl() != "/sub-oss/file?key=cas%2Fsummary" {
		t.Fatalf("download after linking the verified object: %v, %v", download, err)
	}
}

func TestWorkspaceOSSOriginalResourceRequiresExactPrivateMetadata(t *testing.T) {
	const actor, artifactID, objectRef = "ptid:person:owner", "mcp-resource", "cas/catalogue.bin"
	ctx := context.Background()
	db := openConversationAuthorityDB(t, "workspace_oss_original_mime")
	if err := db.AutoMigrate(&persistence.TurnArtifact{}); err != nil {
		t.Fatal(err)
	}
	body := []byte("label,count\r\nmaple,2\r\n")
	digest := fmt.Sprintf("%x", sha256.Sum256(body))
	row := persistence.TurnArtifact{
		ID: artifactID, ActorPTID: actor, Name: "catalogue.bin", Kind: "file",
		Size: uint64(len(body)), SHA256: digest, MIMEType: "text/csv", ToolSourceJSON: "{}",
	}
	if err := db.Create(&row).Error; err != nil {
		t.Fatal(err)
	}
	exact := ossmodel.FileMeta{
		OwnerPTID: actor, Visibility: ossmodel.VisibilityPrivate,
		Size: int64(len(body)), Sha256: digest, Mime: "text/csv",
	}
	meta := exact
	reader := workspaceOSSReadFunc(func(_ context.Context, owner, key string, limit uint64) (*ossmodel.FileMeta, []byte, error) {
		if owner != actor || limit != row.Size {
			t.Fatalf("original resource read lost its owner or limit: %q, %d", owner, limit)
		}
		return &meta, body, nil
	})
	svc := NewWorkspaceOSSService(&TurnService{}, func() ossservice.AttachmentReader { return reader })
	request := &model.CompleteTurnArtifactUploadRequest{ArtifactId: artifactID, StationObjectRef: objectRef}
	for _, tc := range []struct {
		name   string
		mutate func(*ossmodel.FileMeta)
	}{
		{"lost MIME", func(m *ossmodel.FileMeta) { m.Mime = "application/octet-stream" }},
		{"foreign owner", func(m *ossmodel.FileMeta) { m.OwnerPTID = "ptid:person:other" }},
		{"public copy", func(m *ossmodel.FileMeta) { m.Visibility = ossmodel.VisibilityPublic }},
		{"wrong digest", func(m *ossmodel.FileMeta) { m.Sha256 = fmt.Sprintf("%x", sha256.Sum256([]byte("different"))) }},
		{"deleted copy", func(m *ossmodel.FileMeta) { now := time.Now(); m.DeletedAt = &now }},
		{"expired copy", func(m *ossmodel.FileMeta) { past := time.Now().Add(-time.Hour); m.ExpiresAt = &past }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			meta = exact
			tc.mutate(&meta)
			if _, err := svc.CompleteArtifactUpload(ctx, actor, request); err == nil {
				t.Fatal("nonmatching original was accepted")
			}
			var stored persistence.TurnArtifact
			if err := db.First(&stored, "id = ?", artifactID).Error; err != nil || stored.StationObjectRef != "" {
				t.Fatalf("rejection changed original artifact: %+v, %v", stored, err)
			}
		})
	}
	meta = exact
	for i := 0; i < 2; i++ {
		result, err := svc.CompleteArtifactUpload(ctx, actor, request)
		if err != nil || result.GetArtifact().GetLocator().GetStationObjectRef() != objectRef {
			t.Fatalf("matching original could not complete idempotently: %v, %v", result, err)
		}
	}
	request.StationObjectRef = "cas/another-copy"
	if _, err := svc.CompleteArtifactUpload(ctx, actor, request); err == nil {
		t.Fatal("completion replaced the immutable original object")
	}
}
