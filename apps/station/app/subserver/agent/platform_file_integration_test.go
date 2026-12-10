package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossrepo "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/repo"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"github.com/peers-labs/peers-touch/station/frame/core/facility/storage"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	nativestore "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/store"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

var platformFileStoreOnce sync.Once
var platformFileStoreErr error

func platformFileFixture(t *testing.T) (*gorm.DB, ossservice.FileService, storage.Backend, *service.ToolRegistryService, *domain.ToolCallMeta) {
	t.Helper()
	ctx := context.Background()
	const database = "agent-file-original"
	platformFileStoreOnce.Do(func() {
		store.RegisterDriver("sqlite", sqlite.Open)
		platformFileStoreErr = nativestore.NewStore(option.WithRootCtx(ctx), store.WithRDS(&store.RDSInit{
			Name: database, Driver: "sqlite", Enable: true, Default: true,
			DSN: "file:agent-file-original?mode=memory&cache=shared",
		})).Init(ctx)
		if platformFileStoreErr == nil {
			_, platformFileStoreErr = ossrepo.Bootstrap(ctx, ossrepo.BootstrapDeps{DBName: database})
		}
	})
	if platformFileStoreErr != nil {
		t.Fatal(platformFileStoreErr)
	}
	db, err := store.GetRDS(ctx, store.WithRDSDBName(database))
	if err != nil {
		t.Fatal(err)
	}
	backend := storage.NewLocalBackend(t.TempDir())
	owner := ossservice.NewFileService(ossservice.Config{
		SoftDeleteGrace: 24 * time.Hour,
		Files:           ossrepo.NewFileRepository(database), Buckets: ossrepo.NewBucketRepository(database),
		Blobs: ossrepo.NewBlobRepository(database), Meta: ossrepo.NewMetaRepository(database),
		Backend: backend, BackendName: "local", Strategy: ossservice.KeyStrategyRandom,
	})
	registry := service.NewToolRegistryService(nil, nil)
	registry.RegisterPlatformFileTools(func() service.PlatformFileReader { return owner })
	return db, owner, backend, registry, &domain.ToolCallMeta{
		ActorID: "ptid:file:" + t.Name(), AgentID: "agent-original",
		ConversationID: "conversation-original", TurnID: "turn-original", ToolCallID: "file-tool",
	}
}

func savePlatformFile(t *testing.T, owner ossservice.FileService, actor, name string, body []byte) *ossmodel.FileMeta {
	t.Helper()
	var wire bytes.Buffer
	writer := multipart.NewWriter(&wire)
	part, err := writer.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(body); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	form, err := multipart.NewReader(&wire, writer.Boundary()).ReadForm(int64(wire.Len()))
	if err != nil {
		t.Fatal(err)
	}
	defer form.RemoveAll()
	header := form.File["file"][0]
	file, err := header.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	meta, err := owner.SaveFile(context.Background(), ossservice.UploadAttribution{
		ActorPTID: actor, Visibility: "private",
	}, file, header)
	if err != nil {
		t.Fatal(err)
	}
	return meta
}

func platformFileResult(t *testing.T, result *domain.ToolResult) map[string]json.RawMessage {
	t.Helper()
	if result == nil || result.IsError {
		t.Fatalf("original file tool failed: %+v", result)
	}
	var value map[string]json.RawMessage
	if err := json.Unmarshal([]byte(result.Content), &value); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(result.Content, `"path"`) || strings.Contains(result.Content, `"backend"`) ||
		strings.Contains(result.Content, `"owner_ptid"`) {
		t.Fatal("model result disclosed backend paths or introduced an account selector")
	}
	return value
}

func TestPlatformFileOriginalUploadListReadAndExactUTF8Pages(t *testing.T) {
	_, owner, _, registry, meta := platformFileFixture(t)
	body := []byte("ab中文🙂original")
	file := savePlatformFile(t, owner, meta.ActorID, "original.txt", body)
	page := platformFileResult(t, registry.Dispatch(context.Background(), meta, "platform_file_list", `{"page_size":1}`))
	var files []map[string]any
	if err := json.Unmarshal(page["files"], &files); err != nil || len(files) != 1 || files[0]["key"] != file.Key {
		t.Fatal("original file listing was not read back", err, files)
	}
	info := platformFileResult(t, registry.Dispatch(context.Background(), meta, "platform_file_get",
		fmt.Sprintf(`{"key":%q}`, file.Key)))
	var hash string
	if err := json.Unmarshal(info["sha256"], &hash); err != nil || hash != file.Sha256 {
		t.Fatal("original content digest changed", err)
	}
	var actual strings.Builder
	offset := 0
	for {
		result := platformFileResult(t, registry.Dispatch(context.Background(), meta, "platform_file_read",
			fmt.Sprintf(`{"key":%q,"observed_sha256":%q,"offset":%d,"max_bytes":4}`, file.Key, hash, offset)))
		var text string
		var next int
		var truncated bool
		if json.Unmarshal(result["text"], &text) != nil || json.Unmarshal(result["next_offset"], &next) != nil ||
			json.Unmarshal(result["truncated"], &truncated) != nil || !utf8.ValidString(text) ||
			len(text) > 4 || next <= offset {
			t.Fatal("page did not preserve original UTF-8 byte offsets")
		}
		actual.WriteString(text)
		offset = next
		if !truncated {
			break
		}
	}
	if actual.String() != string(body) {
		t.Fatal("tool pages changed original bytes")
	}
	_, bytes, err := owner.ReadOwnedFile(context.Background(), meta.ActorID, file.Key, 1024)
	if err != nil || string(bytes) != string(body) {
		t.Fatal("tool modified the original file", err)
	}
}

func TestPlatformFileRefusesForeignDeletedExpiredAndCorruptOriginal(t *testing.T) {
	for _, failure := range []string{"foreign", "deleted", "expired", "corrupt", "missing-bytes", "changed-hash", "binary", "oversized", "offset"} {
		t.Run(failure, func(t *testing.T) {
			db, owner, backend, registry, meta := platformFileFixture(t)
			body := []byte("ab中文original")
			if failure == "binary" {
				body = []byte{0xff, 0xfe, 0x80}
			} else if failure == "oversized" {
				body = []byte(strings.Repeat("x", (1<<20)+1))
			}
			file := savePlatformFile(t, owner, meta.ActorID, "original.txt", body)
			offset := 0
			switch failure {
			case "foreign":
				meta.ActorID = "ptid:another"
			case "deleted":
				if _, err := owner.DeleteFile(context.Background(), meta.ActorID, file.Key); err != nil {
					t.Fatal(err)
				}
			case "expired":
				if err := db.Model(&ossmodel.FileMeta{}).Where("id = ?", file.ID).
					Update("expires_at", time.Now().Add(-time.Hour)).Error; err != nil {
					t.Fatal(err)
				}
			case "corrupt", "missing-bytes":
				key, err := ossrepo.NewBlobRepository("agent-file-original").ResolveStorageKey(context.Background(), "local", file.Key)
				if err != nil {
					t.Fatal(err)
				}
				if failure == "missing-bytes" {
					if err := backend.Delete(context.Background(), key); err != nil {
						t.Fatal(err)
					}
				} else {
					changed := append([]byte(nil), body...)
					changed[0] ^= 1
					if _, err := backend.Save(context.Background(), key, bytes.NewReader(changed)); err != nil {
						t.Fatal(err)
					}
				}
			case "changed-hash":
				file.Sha256 = strings.Repeat("0", 64)
			case "offset":
				offset = 3
			}
			result := registry.Dispatch(context.Background(), meta, "platform_file_read",
				fmt.Sprintf(`{"key":%q,"observed_sha256":%q,"offset":%d}`, file.Key, file.Sha256, offset))
			if result == nil || !result.IsError {
				t.Fatal("invalid original file reached model content", failure)
			}
			if failure == "missing-bytes" && (strings.Contains(result.Content, "open ") ||
				strings.Contains(result.Content, "no such file")) {
				t.Fatal("original backend error exposed its filesystem path")
			}
		})
	}
}

func TestPlatformFileBoundsAndUnavailableOwnerCannotInventResults(t *testing.T) {
	_, owner, _, registry, meta := platformFileFixture(t)
	file := savePlatformFile(t, owner, meta.ActorID, "file.txt", []byte("file"))
	for _, input := range []struct{ tool, raw string }{
		{"platform_file_list", `[]`}, {"platform_file_list", `{"page_size":null}`},
		{"platform_file_list", `{"page":0}`}, {"platform_file_list", `{"page_size":9}`},
		{"platform_file_list", `{"actor_ptid":"other"}`}, {"platform_file_list", `{"mime_prefix":"%"}`},
		{"platform_file_get", `{"key":"/private/path"}`}, {"platform_file_get", `{"key":"https://host/file"}`},
		{"platform_file_get", `{"key":"a/../b"}`}, {"platform_file_get", `{"key":"a","page":1}`},
		{"platform_file_read", fmt.Sprintf(`{"key":%q,"observed_sha256":%q,"max_bytes":16385}`, file.Key, file.Sha256)},
		{"platform_file_read", fmt.Sprintf(`{"key":%q,"observed_sha256":%q,"max_bytes":3}`, file.Key, file.Sha256)},
		{"platform_file_read", fmt.Sprintf(`{"key":%q,"observed_sha256":null}`, file.Key)},
	} {
		if result := registry.Dispatch(context.Background(), meta, input.tool, input.raw); result == nil || !result.IsError {
			t.Fatal("invalid file tool arguments accepted", input)
		}
	}
	registry.RegisterPlatformFileTools(nil)
	if result := registry.Dispatch(context.Background(), meta, "platform_file_get", fmt.Sprintf(`{"key":%q}`, file.Key)); !result.IsError {
		t.Fatal("unavailable original OSS invented a result")
	}
	registry.RegisterPlatformFileTools(func() service.PlatformFileReader { return owner })
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if result := registry.Dispatch(cancelled, meta, "platform_file_read",
		fmt.Sprintf(`{"key":%q,"observed_sha256":%q}`, file.Key, file.Sha256)); !result.IsError {
		t.Fatal("cancelled original read continued")
	}
}

func TestPlatformFileOriginalPagesRetainOwnerAndExpiryFiltering(t *testing.T) {
	db, owner, _, registry, meta := platformFileFixture(t)
	for i := 0; i < 3; i++ {
		savePlatformFile(t, owner, meta.ActorID, fmt.Sprintf("original-%d.txt", i), []byte("original"))
	}
	expired := savePlatformFile(t, owner, meta.ActorID, "expired.txt", []byte("expired"))
	if err := db.Model(&ossmodel.FileMeta{}).Where("id = ?", expired.ID).
		Update("expires_at", time.Now().Add(-time.Hour)).Error; err != nil {
		t.Fatal(err)
	}
	savePlatformFile(t, owner, "ptid:foreign-files", "foreign.txt", []byte("foreign"))
	var original []string
	page := 1
	for {
		result := platformFileResult(t, registry.Dispatch(context.Background(), meta, "platform_file_list",
			fmt.Sprintf(`{"page":%d,"page_size":1,"visibility":"private","mime_prefix":"text/"}`, page)))
		var files []struct{ Key string }
		var next int
		if json.Unmarshal(result["files"], &files) != nil || json.Unmarshal(result["next_page"], &next) != nil ||
			len(files) > 1 {
			t.Fatal("original page shape changed")
		}
		for _, file := range files {
			if file.Key == expired.Key {
				t.Fatal("expired file advertised as live")
			}
			if _, err := owner.GetOwnedFileMeta(context.Background(), meta.ActorID, file.Key); err != nil {
				t.Fatal("original page included a foreign or unavailable file", err)
			}
			original = append(original, file.Key)
		}
		if next == 0 {
			break
		}
		if next != page+1 || page > 4 {
			t.Fatal("original pagination did not advance")
		}
		page = next
	}
	if len(original) != 3 {
		t.Fatal("original pagination lost or added an owned live file", original)
	}
}

var _ service.PlatformFileReader = (ossservice.FileService)(nil)
