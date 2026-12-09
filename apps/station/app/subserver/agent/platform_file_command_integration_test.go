package agent

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossrepo "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/repo"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func fileToolAuthority(t *testing.T, registry *service.ToolRegistryService, owner ossservice.FileService, meta *domain.ToolCallMeta) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:file-authority-"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&persistence.Agent{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Agent{ID: meta.AgentID, Name: "Original", OwnerActorPTID: meta.ActorID,
		ThinkingMode: "auto", Visibility: "private", Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	registry.RegisterPlatformFileMutationTools(db, func() service.PlatformFileReader { return owner })
	return db
}

func approveFileTool(t *testing.T, db *gorm.DB, source *domain.ToolCallMeta, name, id, raw string) *domain.ToolCallMeta {
	t.Helper()
	meta := *source
	meta.ToolCallID = id
	deadline := time.Now().Add(time.Minute)
	hash := sha256.Sum256([]byte(meta.ActorID + "\x00" + id))
	call := persistence.ToolCall{ID: "file-call-" + id, ActorID: meta.ActorID, ToolCallID: id,
		ConversationID: meta.ConversationID, TurnID: meta.TurnID, ToolName: name,
		Approved: true, ApprovalPolicy: "manual", ExecutionOwner: persistence.ToolOwnerStation,
		Status: persistence.ToolCallStatusPrepared, BoundedArguments: []byte(raw), ResourceRefs: []byte("[]"),
		ExecutionDeadline: &deadline, ExecutionClaimID: "claim-" + id, FencingToken: 1, PayloadHash: "payload-" + id,
		ReplayPolicy:           int32(model.ClientExecutionReplayPolicy_CLIENT_EXECUTION_REPLAY_POLICY_WITH_EXTERNAL_IDEMPOTENCY),
		ExternalIdempotencyKey: "tool:" + hex.EncodeToString(hash[:])}
	if err := db.Create(&call).Error; err != nil {
		t.Fatal(err)
	}
	return &meta
}

func originalFileState(t *testing.T, db *gorm.DB, fileID string) ossmodel.FileMeta {
	t.Helper()
	var row ossmodel.FileMeta
	if err := db.First(&row, "id = ?", fileID).Error; err != nil {
		t.Fatal(err)
	}
	return row
}

func TestPlatformFileMutationOriginalOwnerLostAgentReceiptAndLifecycle(t *testing.T) {
	resourceDB, owner, _, registry, source := platformFileFixture(t)
	ctx := context.Background()
	body := []byte("original file bytes")
	file := savePlatformFile(t, owner, source.ActorID, "original.txt", body)
	authority := fileToolAuthority(t, registry, owner, source)
	raw := fmt.Sprintf(`{"key":%q,"observed_revision":1,"filename":"approved.txt"}`, file.Key)
	meta := approveFileTool(t, authority, source, "platform_file_rename", "rename", raw)
	if err := authority.Exec(`CREATE TRIGGER fail_file_agent_receipt BEFORE UPDATE ON agent_tool_calls
		WHEN NEW.station_receipt_status <> '' BEGIN SELECT RAISE(ABORT, 'receipt interrupted'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if result := registry.Dispatch(ctx, meta, "platform_file_rename", raw); !result.IsError {
		t.Fatal("lost Agent receipt was hidden")
	}
	if row := originalFileState(t, resourceDB, file.ID); row.Revision != 2 || row.Name != "approved.txt" {
		t.Fatal("original effect did not commit")
	}
	laterName := "later-ui.txt"
	if _, err := owner.PatchFile(ctx, source.ActorID, file.Key, ossservice.PatchRequest{Filename: &laterName}); err != nil {
		t.Fatal(err)
	}
	if err := authority.Exec("DROP TRIGGER fail_file_agent_receipt").Error; err != nil {
		t.Fatal(err)
	}
	recovered := registry.Dispatch(ctx, meta, "platform_file_rename", raw)
	var snapshot struct {
		ID       string
		Name     string
		Revision uint64
	}
	if json.Unmarshal([]byte(recovered.Content), &snapshot) != nil || recovered.IsError ||
		snapshot.ID != file.ID || snapshot.Name != "approved.txt" || snapshot.Revision != 2 {
		t.Fatal("recovery lost immutable original readback", recovered)
	}
	if row := originalFileState(t, resourceDB, file.ID); row.Name != laterName || row.Revision != 3 {
		t.Fatal("recovery changed later original UI edit")
	}
	var commands int64
	resourceDB.Model(&ossmodel.FileCommand{}).Where("owner_ptid = ?", source.ActorID).Count(&commands)
	if commands != 1 || resourceDB.Migrator().HasTable(&persistence.ToolCall{}) ||
		authority.Migrator().HasTable(&ossmodel.FileCommand{}) {
		t.Fatal("duplicate effect or resource ownership crossed")
	}

	for i, operation := range []string{"visibility", "visibility", "delete", "restore"} {
		revision := uint64(i + 3)
		raw := fmt.Sprintf(`{"key":%q,"observed_revision":%d}`, file.Key, revision)
		if operation == "visibility" {
			audience := "public"
			if i == 1 {
				audience = "private"
			}
			raw = fmt.Sprintf(`{"key":%q,"observed_revision":%d,"visibility":%q}`, file.Key, revision, audience)
		}
		tool := "platform_file_" + operation
		current := approveFileTool(t, authority, source, tool, fmt.Sprintf("lifecycle-%d", i), raw)
		result := registry.Dispatch(ctx, current, tool, raw)
		platformFileResult(t, result)
		row := originalFileState(t, resourceDB, file.ID)
		if row.Revision != revision+1 || ((operation == "delete") != (row.DeletedAt != nil)) {
			t.Fatal("original version or deletion state changed", row)
		}
		if operation == "delete" {
			page := platformFileResult(t, registry.Dispatch(ctx, source, "platform_file_list", `{"include_deleted":true}`))
			var files []struct {
				ID        string
				Revision  uint64
				DeletedAt *time.Time `json:"deleted_at"`
			}
			if json.Unmarshal(page["files"], &files) != nil || len(files) != 1 || files[0].ID != file.ID ||
				files[0].Revision != row.Revision || files[0].DeletedAt == nil {
				t.Fatal("deleted original cannot be selected for restoration")
			}
		}
	}
	if replay := registry.Dispatch(ctx, meta, "platform_file_rename", raw); replay.Content != recovered.Content {
		t.Fatal("later state changed original receipt")
	}
	stale := approveFileTool(t, authority, source, "platform_file_rename", "stale", raw)
	if result := registry.Dispatch(ctx, stale, "platform_file_rename", raw); !result.IsError {
		t.Fatal("stale approval edited current file")
	}
	if row := originalFileState(t, resourceDB, file.ID); row.Revision != 7 || row.Name != laterName || row.Visibility != "private" {
		t.Fatal("stale operation changed current metadata")
	}
	_, read, err := owner.ReadOwnedFile(ctx, source.ActorID, file.Key, 1024)
	if err != nil || string(read) != string(body) {
		t.Fatal("metadata commands changed original bytes", err)
	}
	bucket, err := ossrepo.NewBucketRepository("agent-file-original").FindByID(ctx, file.BucketID)
	blob, blobErr := ossrepo.NewBlobRepository("agent-file-original").Get(ctx, file.Backend, file.Key)
	if err != nil || blobErr != nil || bucket.UsedBytes != file.Size || blob.RefCount != 1 {
		t.Fatal("lifecycle accounting drifted", bucket, blob, err, blobErr)
	}
}

func TestPlatformFileCommandReceiptFailureRollsBackOriginalAccounting(t *testing.T) {
	for _, operation := range []string{"rename", "visibility", "delete", "restore"} {
		t.Run(operation, func(t *testing.T) {
			db, owner, _, _, source := platformFileFixture(t)
			ctx := context.Background()
			file := savePlatformFile(t, owner, source.ActorID, "before.txt", []byte("bytes"))
			if operation == "visibility" {
				public := "public"
				if _, err := owner.PatchFile(ctx, source.ActorID, file.Key, ossservice.PatchRequest{Visibility: &public}); err != nil {
					t.Fatal(err)
				}
			} else if operation == "restore" {
				if _, err := owner.DeleteFile(ctx, source.ActorID, file.Key); err != nil {
					t.Fatal(err)
				}
			}
			before := originalFileState(t, db, file.ID)
			buckets := ossrepo.NewBucketRepository("agent-file-original")
			blobs := ossrepo.NewBlobRepository("agent-file-original")
			bucket, _ := buckets.FindByID(ctx, file.BucketID)
			blob, _ := blobs.Get(ctx, file.Backend, file.Key)
			version, _ := ossrepo.NewMetaRepository("agent-file-original").Get(ctx, ossmodel.MetaKeyCapabilityVersion)
			if err := db.Exec(`CREATE TRIGGER fail_original_file_receipt BEFORE INSERT ON oss_file_commands
				BEGIN SELECT RAISE(ABORT, 'original receipt interrupted'); END`).Error; err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { db.Exec("DROP TRIGGER IF EXISTS fail_original_file_receipt") })
			request := ossservice.FileCommandRequest{Key: file.Key, CommandID: "rollback", ObservedRevision: before.Revision, Operation: operation}
			if operation == "rename" {
				request.Filename = "after.txt"
			}
			if operation == "visibility" {
				request.Visibility = "private"
			}
			if _, err := owner.ExecuteFileCommand(ctx, source.ActorID, request); err == nil {
				t.Fatal("failed resource receipt reported success")
			}
			after := originalFileState(t, db, file.ID)
			old, _ := json.Marshal(before)
			new, _ := json.Marshal(after)
			currentBucket, _ := buckets.FindByID(ctx, file.BucketID)
			currentBlob, _ := blobs.Get(ctx, file.Backend, file.Key)
			currentVersion, _ := ossrepo.NewMetaRepository("agent-file-original").Get(ctx, ossmodel.MetaKeyCapabilityVersion)
			if string(old) != string(new) || currentBucket.UsedBytes != bucket.UsedBytes ||
				currentBlob.RefCount != blob.RefCount || currentVersion != version {
				t.Fatal("original command failure left partial metadata, quota, blob or policy state")
			}
		})
	}
}

func TestPlatformFileMutationsRefuseInvalidAuthorityAndArguments(t *testing.T) {
	for _, refusal := range []string{"approval", "foreign", "changed-arguments", "claim", "key", "deadline", "policy", "invalid-input"} {
		t.Run(refusal, func(t *testing.T) {
			db, owner, _, registry, source := platformFileFixture(t)
			file := savePlatformFile(t, owner, source.ActorID, "before.txt", []byte("bytes"))
			authority := fileToolAuthority(t, registry, owner, source)
			raw := fmt.Sprintf(`{"key":%q,"observed_revision":1,"filename":"after.txt"}`, file.Key)
			if refusal == "invalid-input" {
				raw = fmt.Sprintf(`{"key":%q,"observed_revision":1,"filename":"../after.txt"}`, file.Key)
			}
			meta := approveFileTool(t, authority, source, "platform_file_rename", "denied", raw)
			patch := map[string]any{}
			switch refusal {
			case "approval":
				patch["approved"] = false
			case "foreign":
				meta.ActorID = "ptid:foreign"
			case "changed-arguments":
				patch["bounded_arguments"] = []byte("{}")
			case "claim":
				patch["execution_claim_id"] = ""
			case "key":
				patch["external_idempotency_key"] = "foreign"
			case "deadline":
				patch["execution_deadline"] = time.Now().Add(-time.Minute)
			case "policy":
				patch["approval_policy"] = "auto"
			}
			if len(patch) != 0 {
				if err := authority.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", meta.ToolCallID).Updates(patch).Error; err != nil {
					t.Fatal(err)
				}
			}
			if result := registry.Dispatch(context.Background(), meta, "platform_file_rename", raw); !result.IsError {
				t.Fatal("invalid authority changed file")
			}
			if after := originalFileState(t, db, file.ID); after.Revision != 1 || after.Name != "before.txt" {
				t.Fatal("refusal left an effect")
			}
		})
	}
}

func TestPlatformFileOriginalCommandRefusesChangedIdentityCorruptReceiptAndExpiredRestore(t *testing.T) {
	db, owner, _, _, source := platformFileFixture(t)
	ctx := context.Background()
	file := savePlatformFile(t, owner, source.ActorID, "before.txt", []byte("bytes"))
	request := ossservice.FileCommandRequest{Key: file.Key, CommandID: "immutable",
		ObservedRevision: 1, Operation: "rename", Filename: "approved.txt"}
	result, err := owner.ExecuteFileCommand(ctx, source.ActorID, request)
	if err != nil || result.Revision != 2 {
		t.Fatal("original command failed", err)
	}
	changed := request
	changed.Filename = "changed.txt"
	if _, err := owner.ExecuteFileCommand(ctx, source.ActorID, changed); err == nil {
		t.Fatal("same command accepted different intent")
	}
	if _, err := owner.ExecuteFileCommand(ctx, "ptid:foreign", request); err == nil {
		t.Fatal("foreign owner recovered original command")
	}
	if err := db.Model(&ossmodel.FileCommand{}).Where("owner_ptid = ? AND command_id = ?", source.ActorID, request.CommandID).
		Update("result", []byte("{}")).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := owner.ExecuteFileCommand(ctx, source.ActorID, request); err == nil {
		t.Fatal("corrupt original receipt became a readback")
	}
	if after := originalFileState(t, db, file.ID); after.Revision != 2 || after.Name != "approved.txt" {
		t.Fatal("invalid replay changed original state")
	}
	if _, err := owner.DeleteFile(ctx, source.ActorID, file.Key); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&ossmodel.FileMeta{}).Where("id = ?", file.ID).
		Update("deleted_at", time.Now().Add(-48*time.Hour)).Error; err != nil {
		t.Fatal(err)
	}
	restore := ossservice.FileCommandRequest{Key: file.Key, CommandID: "expired", Operation: "restore", ObservedRevision: 3}
	if _, err := owner.ExecuteFileCommand(ctx, source.ActorID, restore); err == nil {
		t.Fatal("original grace window was ignored")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := owner.ExecuteFileCommand(cancelled, source.ActorID, restore); err == nil {
		t.Fatal("cancelled original command executed")
	}
	if after := originalFileState(t, db, file.ID); after.Revision != 3 || after.DeletedAt == nil {
		t.Fatal("expired restoration changed original state")
	}
}

func TestPlatformFileRestoreMissingOriginalBytesRollsBack(t *testing.T) {
	db, owner, backend, _, source := platformFileFixture(t)
	ctx := context.Background()
	file := savePlatformFile(t, owner, source.ActorID, "before.txt", []byte("bytes"))
	if _, err := owner.DeleteFile(ctx, source.ActorID, file.Key); err != nil {
		t.Fatal(err)
	}
	blobs := ossrepo.NewBlobRepository("agent-file-original")
	storageKey, err := blobs.ResolveStorageKey(ctx, file.Backend, file.Key)
	if err != nil {
		t.Fatal(err)
	}
	if err := backend.Delete(ctx, storageKey); err != nil {
		t.Fatal(err)
	}
	if _, err := owner.ExecuteFileCommand(ctx, source.ActorID, ossservice.FileCommandRequest{
		Key: file.Key, CommandID: "missing-bytes", Operation: "restore", ObservedRevision: 2,
	}); err == nil {
		t.Fatal("missing original bytes were restored as available")
	}
	if after := originalFileState(t, db, file.ID); after.Revision != 2 || after.DeletedAt == nil {
		t.Fatal("missing-byte restore changed metadata")
	}
	blob, err := blobs.Get(ctx, file.Backend, file.Key)
	if err != nil || blob.RefCount != 0 {
		t.Fatal("missing-byte restore retained a reference", err)
	}
}
