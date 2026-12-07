package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossrepo "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/repo"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"github.com/peers-labs/peers-touch/station/frame/core/facility/storage"
)

func TestNativeArtifactCaptureUsesRealOSSWithSharedSingleConnection(t *testing.T) {
	f, turns, config, _ := nativeArtifactFixture(t)
	if _, err := ossrepo.Bootstrap(context.Background(), ossrepo.BootstrapDeps{DBName: "oss"}); err != nil {
		t.Fatal(err)
	}
	originals := ossservice.NewFileService(ossservice.Config{
		Files: ossrepo.NewFileRepository("oss"), Buckets: ossrepo.NewBucketRepository("oss"),
		Blobs: ossrepo.NewBlobRepository("oss"), Meta: ossrepo.NewMetaRepository("oss"),
		Backend: storage.NewLocalBackend(t.TempDir()), Strategy: ossservice.KeyStrategyCAS,
	})
	turns.SetNativeArtifactStorageResolver(func() NativeArtifactStorage { return originals })
	body := []byte("# Original from the shared SQLite owner\n")
	activity := capturedNativeFile(t, "completed", body)
	// Establish that the actual OSS path works before entering capture.
	if _, err := storeNativeOriginal(context.Background(), originals, config.ActorID, "original.md",
		activity.NativeItem.Outputs[0].MIMEType, body, uint64(len(body)), hashBytes(body)); err != nil {
		t.Fatal("real OSS setup failed", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	for repeat := 0; repeat < 2; repeat++ {
		if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
			t.Fatal("native capture blocked the shared OSS connection", err)
		}
	}
	rows, err := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	if err != nil || len(rows) != 1 || rows[0].NativeSource == nil {
		t.Fatal("capture did not commit its original artifact", rows, err)
	}
	_, actual, err := originals.ReadOwnedFile(context.Background(), config.ActorID,
		rows[0].GetLocator().GetStationObjectRef(), uint64(len(body)))
	if err != nil || !bytes.Equal(actual, body) {
		t.Fatal("capture changed its original OSS bytes", err)
	}
	var files, events int64
	f.db.Model(&ossmodel.FileMeta{}).Count(&files)
	f.db.Model(&persistence.TurnEvent{}).Where("turn_id = ? AND event_type = ?",
		config.TurnID, "external_activity").Count(&events)
	if files != 1 || events != 1 {
		t.Fatal("capture replay duplicated OSS material or original events", files, events)
	}
}

func TestNativeArtifactCaptureRechecksAuthorityAfterOriginalStorage(t *testing.T) {
	for _, change := range []string{"turn-completed", "provider-disabled", "topic-reassigned", "location-changed"} {
		t.Run(change, func(t *testing.T) {
			f, turns, config, originals := nativeArtifactFixture(t)
			activity := capturedNativeFile(t, "completed", []byte("# Retained original\n"))
			originals.afterRead = func() {
				var err error
				switch change {
				case "turn-completed":
					err = f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).Update("status", "completed").Error
				case "provider-disabled":
					err = f.db.Model(&persistence.AgentProvider{}).Where("name = ?", config.Provider).Update("enabled", false).Error
				case "topic-reassigned":
					err = f.db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).Update("actor_ptid", "foreign-actor").Error
				case "location-changed":
					err = f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).Update("native_execution_location_hash", "changed").Error
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			if err := turns.persistNativeArtifacts(ctx, config, activity); err == nil || ctx.Err() != nil {
				t.Fatal("capture did not refuse changed authority after bounded original storage", err, ctx.Err())
			}
			var artifacts, events int64
			f.db.Model(&persistence.TurnArtifact{}).Count(&artifacts)
			f.db.Model(&persistence.TurnEvent{}).Where("turn_id = ?", config.TurnID).Count(&events)
			if artifacts != 0 || events != 0 || len(originals.files) != 1 {
				t.Fatal("refusal published partial capture or discarded retained OSS bytes", artifacts, events, len(originals.files))
			}
		})
	}
}

type nativeArtifactTestStorage struct {
	metas     map[string]*ossmodel.FileMeta
	files     map[string][]byte
	saves     int
	fail      bool
	failAt    int
	afterRead func()
}

func (s *nativeArtifactTestStorage) SaveFile(ctx context.Context, attr ossservice.UploadAttribution,
	file multipart.File, header *multipart.FileHeader,
) (*ossmodel.FileMeta, error) {
	if s.fail || (s.failAt != 0 && s.saves+1 == s.failAt) || ctx.Err() != nil {
		return nil, errors.New("private storage unavailable")
	}
	body, err := io.ReadAll(file)
	if err != nil {
		return nil, err
	}
	s.saves++
	key := fmt.Sprintf("cas/native-%d", s.saves)
	meta := &ossmodel.FileMeta{Key: key, Name: header.Filename, OwnerPTID: attr.ActorPTID,
		Visibility: attr.Visibility, Size: int64(len(body)), Sha256: hashBytes(body),
		Mime: header.Header.Get("Content-Type")}
	s.files[key], s.metas[key] = append([]byte(nil), body...), meta
	return meta, nil
}

func (s *nativeArtifactTestStorage) ReadOwnedFile(ctx context.Context, owner, key string, limit uint64) (*ossmodel.FileMeta, []byte, error) {
	meta := s.metas[key]
	if ctx.Err() != nil || meta == nil || meta.OwnerPTID != owner || uint64(len(s.files[key])) > limit {
		return nil, nil, errors.New("private original unavailable")
	}
	if s.afterRead != nil {
		afterRead := s.afterRead
		s.afterRead = nil
		afterRead()
	}
	return meta, append([]byte(nil), s.files[key]...), nil
}

func (s *nativeArtifactTestStorage) OpenOwnedFile(ctx context.Context, owner, key string, limit uint64) (*ossmodel.FileMeta, io.ReadCloser, error) {
	meta, body, err := s.ReadOwnedFile(ctx, owner, key, limit)
	return meta, io.NopCloser(bytes.NewReader(body)), err
}

func (s *nativeArtifactTestStorage) ReadOwnedFileRange(ctx context.Context, owner, key string, offset, limit uint64) (*ossmodel.FileMeta, []byte, error) {
	meta, body, err := s.ReadOwnedFile(ctx, owner, key, cli.NativeOutputFileLimit)
	if err != nil || offset > uint64(len(body)) {
		return nil, nil, errors.New("private range unavailable")
	}
	return meta, body[offset:min(offset+limit, uint64(len(body)))], nil
}

func nativeArtifactFixture(t *testing.T) (toolDispatchFixture, *TurnService, *TurnConfig, *nativeArtifactTestStorage) {
	t.Helper()
	f, turns, config := nativeApprovalFixture(t)
	if err := f.db.AutoMigrate(&persistence.TurnArtifact{}, &persistence.LogicalArtifact{},
		&persistence.ArtifactVersion{}, &persistence.ArtifactVersionBody{}, &persistence.ArtifactFeedback{},
		&persistence.ArtifactCheck{}, &persistence.ArtifactAcceptance{}, &persistence.TaskRun{}); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&persistence.TaskRun{TaskID: "native-artifact-task", ConversationID: config.ConversationID,
		OwnerActorPTID: config.ActorID, Surface: int32(model.TaskSurface_TASK_SURFACE_CHAT),
		Status:    int32(model.CollaborationTaskStatus_COLLABORATION_TASK_STATUS_RUNNING),
		CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}).Error; err != nil {
		t.Fatal(err)
	}
	storage := &nativeArtifactTestStorage{metas: map[string]*ossmodel.FileMeta{}, files: map[string][]byte{}}
	turns.SetNativeArtifactStorageResolver(func() NativeArtifactStorage { return storage })
	return f, turns, config, storage
}

func capturedNativeFile(t *testing.T, status string, body []byte) *externalruntime.Activity {
	t.Helper()
	project := t.TempDir()
	if err := os.WriteFile(filepath.Join(project, "original.md"), body, 0600); err != nil {
		t.Fatal(err)
	}
	params, _ := json.Marshal(map[string]any{"threadId": "original-session", "turnId": "native-turn",
		"item": map[string]any{"id": "native-file", "type": "fileChange", "status": status,
			"changes": []any{map[string]any{"path": "original.md", "kind": map[string]string{"type": "add"}, "diff": "+actual"}}}})
	event := &cli.NativeItemEvent{Method: "item/completed", Params: params}
	if err := cli.CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
		t.Fatal(err)
	}
	return &externalruntime.Activity{ID: "native-file", Kind: "file_change", Status: status,
		Title: "File change", NativeItem: event}
}

func TestNativeArtifactUsesOriginalCaptureReaderAndVersionWithoutToolDispatch(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	body := []byte("# Actual original\n\n  全量内容\r\n")
	activity := capturedNativeFile(t, "completed", body)
	for repeat := 0; repeat < 2; repeat++ {
		if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	if err != nil || len(rows) != 1 || storage.saves != 1 || rows[0].ToolCallId != "" ||
		rows[0].NativeSource == nil || rows[0].ToolSource != nil || rows[0].NativeSource.ExecutionLocation == nil {
		t.Fatal("native capture invented a device ToolCall or lost its source", rows, storage.saves, err)
	}
	registry := NewToolRegistryService(nil, nil)
	RegisterTurnArtifactReadTool(registry, turns, func() ossservice.AttachmentReader { return storage })
	meta := &domain.ToolCallMeta{ActorID: config.ActorID, ConversationID: config.ConversationID}
	read := registry.Dispatch(context.Background(), meta, "tool_artifact_read",
		fmt.Sprintf(`{"artifact_id":%q,"max_bytes":2048}`, rows[0].ArtifactId))
	if read.IsError {
		t.Fatal(read.Content)
	}
	var page struct {
		Content string `json:"content"`
	}
	if json.Unmarshal([]byte(read.Content), &page) != nil || page.Content != string(body) {
		t.Fatal("native resource reader lost original bytes", read.Content)
	}
	versions := newLogicalArtifactSvc(f.db)
	versions.SetAttachmentReaderResolver(func() ossservice.AttachmentReader { return storage })
	request := &model.ClaimArtifactVersionRequest{ConversationId: config.ConversationID,
		SourceTurnArtifactId: rows[0].ArtifactId, ClientIdempotencyKey: "native-original-v1",
		Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT}
	_, version, err := versions.ClaimVersion(context.Background(), config.ActorID, request)
	if err != nil || version.SourceToolCallID != "" ||
		version.SourceTurnArtifactID != rows[0].ArtifactId {
		t.Fatal("native original did not use the existing version owner", version, err)
	}
	_, stored, err := versions.GetVersionBody(context.Background(), config.ActorID, version.ID)
	if err != nil || !bytes.Equal(stored.Body, body) {
		t.Fatal("version did not retain original capture bytes", err)
	}
	for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolResult{},
		&persistence.ToolDispatchOutbox{}, &persistence.ToolContinuation{}} {
		var count int64
		f.db.Model(table).Count(&count)
		if count != 0 {
			t.Fatal("artifact capture added an execution path", table, count)
		}
	}
	var events []persistence.TurnEvent
	f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "external_activity").Find(&events)
	if len(events) != 1 {
		t.Fatal("capture duplicated durable events or stored file bodies in activity")
	}
	var retainedEvent TurnEvent
	var retainedActivity externalruntime.Activity
	if json.Unmarshal([]byte(events[0].Payload), &retainedEvent) != nil ||
		json.Unmarshal([]byte(retainedEvent.Result), &retainedActivity) != nil ||
		retainedActivity.NativeItem == nil || len(retainedActivity.NativeItem.Outputs) != 1 ||
		len(retainedActivity.NativeItem.Outputs[0].Body) != 0 {
		t.Fatal("durable native activity retained a second file-body store")
	}
}

func TestNativeArtifactExecKeepsOriginalSessionItemAndVersion(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	project := t.TempDir()
	body := []byte("# Exec original\n\n  原始完整内容\r\n")
	if err := os.WriteFile(filepath.Join(project, "original.md"), body, 0600); err != nil {
		t.Fatal(err)
	}
	line := `{"type":"item.completed","item":{"id":"exec-file","type":"file_change","status":"completed","changes":[{"path":"original.md","kind":"add"}],"extension":9007199254740993}}`
	var captured struct {
		Activity externalruntime.Activity `json:"activity"`
	}
	if err := cli.ConsumeNativeTaskOutput(context.Background(),
		&cli.NativeTaskRequest{Command: []string{"codex"}, SessionID: "original-session", Workspace: project},
		bytes.NewBufferString(line+"\n"), func(_ context.Context, output io.Reader) error {
			return json.NewDecoder(output).Decode(&captured)
		}); err != nil {
		t.Fatal(err)
	}
	for repeat := 0; repeat < 2; repeat++ {
		if err := turns.persistNativeArtifacts(context.Background(), config, &captured.Activity); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	if err != nil || len(rows) != 1 || storage.saves != 1 {
		t.Fatal("exec source did not use original artifact owner", rows, err)
	}
	source := rows[0].NativeSource
	if source == nil || source.NativeThreadId != "original-session" || source.NativeTurnId != "" ||
		source.NativeItemId != "exec-file" || source.AttemptId != config.AttemptID ||
		rows[0].ToolCallId != "" || rows[0].UnifiedDiff != "" {
		t.Fatal("exec artifact invented source data", source)
	}
	versions := newLogicalArtifactSvc(f.db)
	versions.SetAttachmentReaderResolver(func() ossservice.AttachmentReader { return storage })
	_, version, err := versions.ClaimVersion(context.Background(), config.ActorID, &model.ClaimArtifactVersionRequest{
		ConversationId: config.ConversationID, SourceTurnArtifactId: rows[0].ArtifactId,
		ClientIdempotencyKey: "exec-original-v1", Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT,
	})
	if err != nil {
		t.Fatal("exec original was refused by the original version owner", err)
	}
	_, retained, err := versions.GetVersionBody(context.Background(), config.ActorID, version.ID)
	if err != nil || !bytes.Equal(retained.Body, body) {
		t.Fatal("exec version lost original file bytes", err)
	}
	for _, table := range []any{&persistence.ToolCall{}, &persistence.ToolResult{},
		&persistence.ToolDispatchOutbox{}, &persistence.ToolContinuation{}} {
		var count int64
		if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatal("exec artifact invented another execution", table, count, err)
		}
	}
}

func TestNativeArtifactStorageFailureRetainsRetryAndNoEmptyArtifact(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	activity := capturedNativeFile(t, "completed", []byte("# Retry original\n"))
	storage.fail = true
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	var artifacts int64
	f.db.Model(&persistence.TurnArtifact{}).Count(&artifacts)
	var events []persistence.TurnEvent
	f.db.Where("turn_id = ?", config.TurnID).Find(&events)
	var retained TurnEvent
	if artifacts != 0 || len(events) != 1 || json.Unmarshal([]byte(events[0].Payload), &retained) != nil ||
		retained.Error != "native_output_store_pending" {
		t.Fatal("storage failure lost its retry state or created an empty artifact")
	}
	firstPayload := events[0].Payload
	storage.fail = false
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	rows, _ := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	if len(rows) != 1 || storage.saves != 1 {
		t.Fatal("original retry did not capture exactly one real artifact")
	}
	f.db.Where("turn_id = ?", config.TurnID).Order("event_seq").Find(&events)
	if len(events) != 2 || events[0].Payload != firstPayload ||
		rows[0].NativeSource.OriginalEventSeq != uint64(events[1].EventSeq) {
		t.Fatal("retry rewrote its failure or bound a different capture event")
	}
}

func TestNativeArtifactHistoricalReadKeepsCustodyWithoutCurrentExecutionGrant(t *testing.T) {
	f, turns, config, _ := nativeArtifactFixture(t)
	activity := capturedNativeFile(t, "completed", []byte("# Retained original\n"))
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	rows, _ := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	f.db.Model(&persistence.AgentProvider{}).Where("name = ?", config.Provider).Update("enabled", false)
	f.db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).Update("status", "completed")
	if _, err := resolveNativeArtifactSourceTx(f.db, config.ActorID, config.ConversationID, rows[0]); err != nil {
		t.Fatal("retained native bytes wrongly required a current execution grant", err)
	}
	if _, err := resolveNativeArtifactSourceTx(f.db, "foreign-actor", config.ConversationID, rows[0]); err == nil {
		t.Fatal("foreign actor could read the native original")
	}
	f.db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).Update("status", "deleted")
	if _, err := resolveNativeArtifactSourceTx(f.db, config.ActorID, config.ConversationID, rows[0]); err == nil {
		t.Fatal("deleted Topic retained native artifact authority")
	}
}

func TestNativeArtifactRefusesChangedReplayAndSourceWithoutDiscardingOriginal(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	activity := capturedNativeFile(t, "completed", []byte("# Original\n"))
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	rows, _ := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	output := activity.NativeItem.Outputs[0]
	output.Body, output.Size, output.SHA256 = []byte("# Changed!\n"), 11, hashBytes([]byte("# Changed!\n"))
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err == nil || storage.saves != 1 {
		t.Fatal("native replay replaced its captured original")
	}
	f.db.Model(&persistence.TurnAttempt{}).Where("id = ?", config.AttemptID).
		Update("native_execution_location_hash", "changed")
	if _, err := resolveNativeArtifactSourceTx(f.db, config.ActorID, config.ConversationID, rows[0]); err == nil {
		t.Fatal("changed native location supplied an original")
	}
	var count int64
	f.db.Model(&persistence.TurnArtifact{}).Count(&count)
	if count != 1 {
		t.Fatal("refusal discarded the original capture")
	}
}

func TestNativeArtifactFailedItemCannotClaimCompletedDocument(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	activity := capturedNativeFile(t, "failed", []byte("# Partial original\n"))
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	rows, _ := turns.ListTurnArtifacts(context.Background(), config.ActorID,
		&model.ListTurnArtifactsRequest{ConversationId: config.ConversationID})
	versions := newLogicalArtifactSvc(f.db)
	versions.SetAttachmentReaderResolver(func() ossservice.AttachmentReader { return storage })
	_, _, err := versions.ClaimVersion(context.Background(), config.ActorID, &model.ClaimArtifactVersionRequest{
		ConversationId: config.ConversationID, SourceTurnArtifactId: rows[0].ArtifactId, ClientIdempotencyKey: "native-failed",
		Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT})
	if err == nil {
		t.Fatal("failed native file became a completed document version")
	}
	var count int64
	f.db.Model(&persistence.ArtifactVersion{}).Count(&count)
	if count != 0 {
		t.Fatal("failed native file left a version")
	}
}
