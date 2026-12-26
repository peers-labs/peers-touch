package hertzadapter

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/common/ut"

	dashapp "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	dashdomain "github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
)

type fakeDashboardOSS struct {
	buckets *dashdomain.OSSBucketListResponse
	usage   *dashdomain.OSSUsageSummary
	audit   *dashdomain.OSSAuditListResponse
	created *dashdomain.OSSBucketCreateRequest
	deletedID string
	deletedForce bool
	uploaded *dashapp.AdminUploadInput
	uploadedContent string
}

func (f *fakeDashboardOSS) ListBuckets(context.Context) (*dashdomain.OSSBucketListResponse, error) {
	return f.buckets, nil
}

func (f *fakeDashboardOSS) Usage(context.Context) (*dashdomain.OSSUsageSummary, error) {
	return f.usage, nil
}

func (f *fakeDashboardOSS) ListAudit(context.Context, int, int) (*dashdomain.OSSAuditListResponse, error) {
	return f.audit, nil
}

func (f *fakeDashboardOSS) CreateBucket(_ context.Context, req dashdomain.OSSBucketCreateRequest) (*dashdomain.OSSBucketSummary, error) {
	f.created = &req
	return &dashdomain.OSSBucketSummary{ID: "b-new", Name: req.Name}, nil
}

func (f *fakeDashboardOSS) DeleteBucket(_ context.Context, id string, force bool) error {
	f.deletedID = id
	f.deletedForce = force
	return nil
}

func (f *fakeDashboardOSS) UploadObject(_ context.Context, in dashapp.AdminUploadInput) (*dashdomain.OSSObjectAdminDetail, error) {
	f.uploaded = &in
	if in.File != nil {
		data, _ := io.ReadAll(in.File)
		f.uploadedContent = string(data)
	}
	return &dashdomain.OSSObjectAdminDetail{ID: "obj-1", BucketID: in.BucketID, Name: in.Filename}, nil
}

func TestDashboardOSSReads(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardOSS = &fakeDashboardOSS{
		buckets: &dashdomain.OSSBucketListResponse{
			Items: []dashdomain.OSSBucketSummary{{ID: "b1", Name: "assets", UsedBytes: 12}},
			Total: 1,
		},
		usage: &dashdomain.OSSUsageSummary{TotalBytes: 12, TotalFiles: 3, BucketCount: 1},
		audit: &dashdomain.OSSAuditListResponse{
			Items: []dashdomain.OSSAuditEvent{{ID: 1, Action: "upload", Outcome: "ok"}},
			Total: 1, Page: 1,
		},
	}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)

	buckets := ut.PerformRequest(engine.Engine, "GET", PathDashboardOSSBuckets, nil, relayAuthHeader(token))
	if buckets.Result().StatusCode() != http.StatusOK {
		t.Fatalf("buckets status=%d body=%s", buckets.Result().StatusCode(), buckets.Result().Body())
	}
	var bucketWire struct {
		Items []dashdomain.OSSBucketSummary `json:"items"`
	}
	if err := json.Unmarshal(buckets.Result().Body(), &bucketWire); err != nil || len(bucketWire.Items) != 1 {
		t.Fatalf("buckets wire invalid: %s %v", buckets.Result().Body(), err)
	}

	usage := ut.PerformRequest(engine.Engine, "GET", PathDashboardOSSUsage, nil, relayAuthHeader(token))
	if usage.Result().StatusCode() != http.StatusOK {
		t.Fatalf("usage status=%d body=%s", usage.Result().StatusCode(), usage.Result().Body())
	}

	audit := ut.PerformRequest(engine.Engine, "GET", PathDashboardOSSAudit+"?page=1&page_size=20", nil, relayAuthHeader(token))
	if audit.Result().StatusCode() != http.StatusOK {
		t.Fatalf("audit status=%d body=%s", audit.Result().StatusCode(), audit.Result().Body())
	}
}

func TestDashboardOSSBucketWrite(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardOSS{}
	h.DashboardOSS = fake
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.oss.manage"]`)

	body := `{"name":"assets","default_visibility":"private","quota_bytes":1024}`
	create := ut.PerformRequest(engine.Engine, "POST", PathDashboardOSSBucketCreate,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	)
	if create.Result().StatusCode() != http.StatusOK {
		t.Fatalf("create status=%d body=%s", create.Result().StatusCode(), create.Result().Body())
	}
	if fake.created == nil || fake.created.Name != "assets" {
		t.Fatalf("create not delegated: %+v", fake.created)
	}

	delBody := `{"id":"b1","force":true}`
	del := ut.PerformRequest(engine.Engine, "POST", PathDashboardOSSBucketDelete,
		&ut.Body{Body: strings.NewReader(delBody), Len: len(delBody)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	)
	if del.Result().StatusCode() != http.StatusOK {
		t.Fatalf("delete status=%d body=%s", del.Result().StatusCode(), del.Result().Body())
	}
	if fake.deletedID != "b1" || !fake.deletedForce {
		t.Fatalf("delete not delegated: id=%s force=%v", fake.deletedID, fake.deletedForce)
	}
}

func TestDashboardOSSBucketWriteRequiresCap(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardOSS = &fakeDashboardOSS{}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	body := `{"name":"assets"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardOSSBucketCreate,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	)
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
}

func TestDashboardOSSUploadMultipart(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardOSS{}
	h.DashboardOSS = fake
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.oss.manage"]`)

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if err := mw.WriteField("bucket_id", "b1"); err != nil {
		t.Fatal(err)
	}
	if err := mw.WriteField("filename", "notes.txt"); err != nil {
		t.Fatal(err)
	}
	part, err := mw.CreateFormFile("file", "notes.txt")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte("hello-oss")); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardOSSUpload,
		&ut.Body{Body: &buf, Len: buf.Len()},
		ut.Header{Key: "Content-Type", Value: mw.FormDataContentType()},
		relayAuthHeader(token),
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("upload status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if fake.uploaded == nil || fake.uploaded.BucketID != "b1" {
		t.Fatalf("upload not delegated: %+v", fake.uploaded)
	}
	if fake.uploaded.Filename != "notes.txt" || fake.uploadedContent != "hello-oss" {
		t.Fatalf("upload content wrong: name=%q content=%q", fake.uploaded.Filename, fake.uploadedContent)
	}
}

func TestDashboardOSSUploadRequiresFileAndCap(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardOSS = &fakeDashboardOSS{}
	manageToken := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.oss.manage"]`)
	noFile := ut.PerformRequest(engine.Engine, "POST", PathDashboardOSSUpload,
		&ut.Body{Body: strings.NewReader("bucket_id=b1"), Len: len("bucket_id=b1")},
		ut.Header{Key: "Content-Type", Value: "application/x-www-form-urlencoded"},
		relayAuthHeader(manageToken),
	)
	if noFile.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("expected 400 missing file, got %d body=%s", noFile.Result().StatusCode(), noFile.Result().Body())
	}
	readOnlyToken := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	forbidden := ut.PerformRequest(engine.Engine, "POST", PathDashboardOSSUpload, nil, relayAuthHeader(readOnlyToken))
	if forbidden.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403, got %d", forbidden.Result().StatusCode())
	}
}
