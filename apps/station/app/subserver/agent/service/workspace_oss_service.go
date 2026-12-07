package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
)

// WorkspaceOSSService links TurnArtifact metadata to the existing OSS
// subserver. It never stores file bytes or creates a parallel object store.
type WorkspaceOSSService struct {
	turnService   *TurnService
	resolveReader func() ossservice.AttachmentReader
}

func NewWorkspaceOSSService(
	turnService *TurnService,
	resolveReader func() ossservice.AttachmentReader,
) *WorkspaceOSSService {
	return &WorkspaceOSSService{
		turnService:   turnService,
		resolveReader: resolveReader,
	}
}

func (s *WorkspaceOSSService) attachmentReader() (ossservice.AttachmentReader, error) {
	if s.resolveReader != nil {
		if reader := s.resolveReader(); reader != nil {
			return reader, nil
		}
	}
	return nil, errcode.New(errcode.AgentInternal, http.StatusServiceUnavailable, "OSS service is unavailable", nil)
}

func (s *WorkspaceOSSService) PrepareArtifactUpload(
	ctx context.Context,
	actorPTID string,
	req *model.PrepareTurnArtifactUploadRequest,
) (*model.PrepareTurnArtifactUploadResponse, error) {
	if _, err := s.attachmentReader(); err != nil {
		return nil, err
	}
	artifact, err := s.turnService.GetTurnArtifact(ctx, actorPTID, req.GetArtifactId())
	if err != nil {
		return nil, err
	}
	return &model.PrepareTurnArtifactUploadResponse{
		Artifact:         artifact,
		UploadEndpoint:   "/sub-oss/upload",
		CompleteEndpoint: "/sub-agent/agent/turn/artifact/upload/complete",
	}, nil
}

func (s *WorkspaceOSSService) CompleteArtifactUpload(
	ctx context.Context,
	actorPTID string,
	req *model.CompleteTurnArtifactUploadRequest,
) (*model.CompleteTurnArtifactUploadResponse, error) {
	reader, err := s.attachmentReader()
	if err != nil {
		return nil, err
	}
	row, err := s.turnService.getTurnArtifactRow(ctx, actorPTID, req.GetArtifactId())
	if err != nil {
		return nil, err
	}
	objectRef := strings.TrimSpace(req.GetStationObjectRef())
	if objectRef == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "station_object_ref is required", nil)
	}
	readLimit := row.Size
	if readLimit == 0 {
		readLimit = 1
	}
	meta, stream, err := reader.OpenOwnedFile(ctx, actorPTID, objectRef, readLimit)
	if err != nil {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "uploaded OSS object is unavailable", err)
	}
	defer stream.Close()
	sum := sha256.New()
	count, err := io.Copy(sum, stream)
	digest := hex.EncodeToString(sum.Sum(nil))
	if err != nil || meta == nil || uint64(count) != row.Size || meta.Size != int64(row.Size) || digest != row.SHA256 {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "uploaded OSS object does not match artifact", nil)
	}
	immutable := row.Kind == "image" || row.ToolSourceJSON != "" || row.NativeSourceJSON != ""
	if immutable && (meta.OwnerPTID != actorPTID ||
		meta.Visibility != ossmodel.VisibilityPrivate || meta.DeletedAt != nil ||
		(meta.ExpiresAt != nil && !meta.ExpiresAt.After(time.Now().UTC())) ||
		attachmentMimeEssence(meta.Mime) != row.MIMEType || normalizedSHA256(meta.Sha256) != row.SHA256) {
		return nil, toolObservationError("uploaded object is not the matching actor-private original")
	}
	if immutable && row.StationObjectRef != "" {
		if row.StationObjectRef != objectRef {
			return nil, browserObservationError("the original image already has a different Station copy")
		}
		return &model.CompleteTurnArtifactUploadResponse{Artifact: turnArtifactToProto(row)}, nil
	}
	db, err := s.turnService.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	query := db.WithContext(ctx).Model(&persistence.TurnArtifact{}).
		Where("id = ? AND actor_ptid = ?", row.ID, actorPTID)
	if immutable {
		query = query.Where("station_object_ref = ? OR station_object_ref = ?", "", objectRef)
	}
	result := query.
		Updates(map[string]any{
			"station_object_ref": objectRef,
			"updated_at":         now,
		})
	if result.Error != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to link artifact OSS object", result.Error)
	}
	if result.RowsAffected != 1 {
		return nil, browserObservationError("the original Station copy changed during upload")
	}
	row.StationObjectRef = objectRef
	row.UpdatedAt = now
	return &model.CompleteTurnArtifactUploadResponse{Artifact: turnArtifactToProto(row)}, nil
}

func (s *WorkspaceOSSService) GetArtifactDownload(
	ctx context.Context,
	actorPTID string,
	req *model.GetTurnArtifactDownloadRequest,
) (*model.GetTurnArtifactDownloadResponse, error) {
	artifact, err := s.turnService.GetTurnArtifact(ctx, actorPTID, req.GetArtifactId())
	if err != nil {
		return nil, err
	}
	objectRef := strings.TrimSpace(artifact.GetLocator().GetStationObjectRef())
	if objectRef == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusConflict, "artifact has no Station copy", nil)
	}
	return &model.GetTurnArtifactDownloadResponse{
		Artifact:    artifact,
		DownloadUrl: "/sub-oss/file?key=" + url.QueryEscape(objectRef),
	}, nil
}
