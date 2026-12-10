package transport_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	notepb "github.com/peers-labs/peers-touch/apps/applets/note/service/model"
	"github.com/peers-labs/peers-touch/apps/applets/note/service/stationadapter"
	"github.com/peers-labs/peers-touch/apps/applets/note/service/transport"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestOriginalNoteHTTPVersionedCommandsAndRecovery(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := stationadapter.NewBundle(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	handler := bundle.Mount("/applets/note")
	call := func(method, path, owner, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, "/applets/note"+path, strings.NewReader(body))
		request.Header.Set(transport.OwnerPTIDHeader, owner)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	body := `{"title":"one","idempotencyKey":"http-create"}`
	created := call(http.MethodPost, "/v1/notes", "ptid:alice", body)
	original := &notepb.CreateNoteResponse{}
	if created.Code != http.StatusCreated || protojson.Unmarshal(created.Body.Bytes(), original) != nil || original.GetItem().GetRevision() != 1 {
		t.Fatal(created.Code, created.Body.String())
	}
	id := original.Item.NoteId
	deleted := call(http.MethodDelete, "/v1/notes/"+id, "ptid:alice",
		`{"observedRevision":"1","idempotencyKey":"http-delete"}`)
	deletion := &notepb.DeleteNoteResponse{}
	if deleted.Code != http.StatusOK || protojson.Unmarshal(deleted.Body.Bytes(), deletion) != nil ||
		deletion.GetItem().GetRevision() != 2 || !deletion.Deleted {
		t.Fatal(deleted.Code, deleted.Body.String())
	}
	restored := call(http.MethodPost, "/v1/notes/"+id+":restore", "ptid:alice",
		`{"observedRevision":"2","idempotencyKey":"http-restore"}`)
	if restored.Code != http.StatusOK {
		t.Fatal(restored.Code, restored.Body.String())
	}
	stale := call(http.MethodPatch, "/v1/notes/"+id, "ptid:alice", `{"observedRevision":"1","title":"stale"}`)
	if stale.Code != http.StatusConflict {
		t.Fatal("HTTP discarded observed revision", stale.Code, stale.Body.String())
	}
	replayed := call(http.MethodPost, "/v1/notes", "ptid:alice", body)
	recovery := &notepb.CreateNoteResponse{}
	if replayed.Code != http.StatusCreated || protojson.Unmarshal(replayed.Body.Bytes(), recovery) != nil || !proto.Equal(original, recovery) {
		t.Fatal("HTTP lost the original command key", replayed.Code, replayed.Body.String())
	}
	for _, test := range []struct {
		path, owner, body string
		status            int
	}{
		{"/v1/notes/" + id, "ptid:bob", `{"title":"foreign"}`, http.StatusNotFound},
		{"/v1/notes/" + id, "ptid:alice", `{"title":"x","owner_ptid":"bob"}`, http.StatusBadRequest},
		{"/v1/notes/" + id, "ptid:alice", fmt.Sprintf(`{"content":%q}`, strings.Repeat("a", 128<<10)), http.StatusBadRequest},
	} {
		result := call(http.MethodPatch, test.path, test.owner, test.body)
		if result.Code != test.status {
			t.Fatal(result.Code, result.Body.String())
		}
	}
}
