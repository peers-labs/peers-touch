package oss

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"github.com/peers-labs/peers-touch/station/frame/core/facility/storage"
)

type rangeBackend struct {
	integHandlerBackend
	body string
	read bool
}

func (b *rangeBackend) Open(_ context.Context, _ string, rng *storage.Range) (io.ReadCloser, int64, string, error) {
	b.read = true
	body := b.body
	if rng != nil {
		body = body[rng.Start : rng.End+1]
	}
	return io.NopCloser(strings.NewReader(body)), int64(len(b.body)), "text/plain", nil
}

func TestFileGetRangeRetainsOriginalAuthorizationAndDigest(t *testing.T) {
	db := initOSSIntegStore(t)
	resetOSSInteg(t, db)
	s := newIntegrationServer(t)
	backend := &rangeBackend{body: "0123456789"}
	s.backend = backend
	bucket := seedBucket(t, db, "alice")
	key, id := seedFile(t, db, "alice", bucket, "original-range", 10, ossmodel.VisibilityPublic)
	digest := sha256.Sum256([]byte(backend.body))
	hash := hex.EncodeToString(digest[:])
	if err := db.Model(&ossmodel.FileMeta{}).Where("id = ?", id).Update("sha256", hash).Error; err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		rangeValue, checksum, visibility string
		status                          int
		body, contentRange              string
		read                            bool
	}{
		{"bytes=2-5", hash, ossmodel.VisibilityPublic, 206, "2345", "bytes 2-5/10", true},
		{"bytes=7-", hash, ossmodel.VisibilityPublic, 206, "789", "bytes 7-9/10", true},
		{"bytes=-3", hash, ossmodel.VisibilityPublic, 206, "789", "bytes 7-9/10", true},
		{"bytes=8-999", hash, ossmodel.VisibilityPublic, 206, "89", "bytes 8-9/10", true},
		{"bytes=10-12", hash, ossmodel.VisibilityPublic, 416, "", "bytes */10", false},
		{"bytes=0-1,3-4", hash, ossmodel.VisibilityPublic, 416, "", "bytes */10", false},
		{"bytes=0-1", strings.Repeat("f", 64), ossmodel.VisibilityPublic, 412, "", "", false},
		{"bytes=0-1", hash, ossmodel.VisibilityPrivate, 403, "", "", false},
	} {
		t.Run(fmt.Sprintf("%s/%s/%d", tc.rangeValue, tc.visibility, tc.status), func(t *testing.T) {
			if err := db.Model(&ossmodel.FileMeta{}).Where("id = ?", id).Update("visibility", tc.visibility).Error; err != nil {
				t.Fatal(err)
			}
			backend.read = false
			req := httptest.NewRequest(http.MethodGet, "/sub-oss/file?key="+key, nil)
			req.Header.Set("Range", tc.rangeValue)
			req.Header.Set("If-Match", `"`+tc.checksum+`"`)
			out := httptest.NewRecorder()
			s.handleFileGet(out, req)
			if out.Code != tc.status || backend.read != tc.read || out.Header().Get("Content-Range") != tc.contentRange {
				t.Fatalf("status=%d read=%v range=%q body=%q", out.Code, backend.read, out.Header().Get("Content-Range"), out.Body.String())
			}
			if tc.read && (out.Body.String() != tc.body || out.Header().Get("ETag") != `"`+hash+`"`) {
				t.Fatalf("range bytes or original digest changed: %q", out.Body.String())
			}
		})
	}
}

func TestFileRangeRejectsInvalidAndOverflowBounds(t *testing.T) {
	for _, value := range []string{"bytes=+1-2", "bytes=1--2", "bytes=2-1", "bytes=-0", "bytes=9999999999999999999999-", "items=0-1"} {
		if _, err := parseFileRange(value, 10); err == nil {
			t.Fatalf("accepted invalid range %q", value)
		}
	}
	if _, err := parseFileRange("bytes=0-0", 0); err == nil {
		t.Fatal("accepted range of empty original")
	}
}
