package provisioning

import (
	"context"
	"encoding/json"
	"errors"

	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestOwnedReleaseRecoveryNeverAdoptsAnotherOnlineVersion(t *testing.T) {
	for _, status := range []int{0, 1, 2, -1} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/developers/v1/contact_range/cli_retained":
					fmt.Fprint(w, `{"code":0,"data":{"contactRangeDetail":{"members":[{"id":"owner"}]}}}`)
				case "/developers/v1/app_version/list/cli_retained":
					versions := []map[string]any{{"versionId": "other-online", "versionStatus": 2}}
					if status >= 0 {
						versions = append(versions, map[string]any{"versionId": "owned", "versionStatus": status})
					}
					_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": map[string]any{"versions": versions}})
				default:
					t.Errorf("recovery wrote a new configuration: %s", r.URL.Path)
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			dev := newDeveloperClient(server.URL, server.Client())
			dev.releaseVersionID = "owned"
			outcome, _, err := dev.publish(context.Background(), "cli_retained")
			if status == 2 {
				if err != nil || outcome != publishOnline {
					t.Fatalf("approved owned release = %v, %v", outcome, err)
				}
			} else if status == 1 {
				if err != nil || outcome != publishReviewRequired {
					t.Fatalf("pending owned release = %v, %v", outcome, err)
				}
			} else if err == nil {
				t.Fatal("unsubmitted or missing release accepted an unrelated online version")
			}
		})
	}
}

func TestReleasePersistenceFailurePreventsSubmission(t *testing.T) {
	fake := &fakeFeishu{}
	server := httptest.NewServer(fake.handler())
	defer server.Close()
	dev := newDeveloperClient(server.URL, newHTTPClient())
	dev.sleep = func(time.Duration) {}
	if err := dev.fetchCSRF(context.Background()); err != nil {
		t.Fatal(err)
	}
	saveErr := errors.New("durable setup write failed")
	dev.onRelease = func(version string) error {
		if version != "ver-1" {
			t.Errorf("unexpected owned version: %s", version)
		}
		return saveErr
	}
	_, _, err := dev.publish(context.Background(), "cli_test")
	if !errors.Is(err, saveErr) {
		t.Fatalf("save failure = %v", err)
	}
	if fake.has("/developers/v1/approval_nodes/get/cli_test") || fake.has("/developers/v1/publish/commit/cli_test/ver-1") {
		t.Fatal("publication proceeded without a durable release identity")
	}
}

func TestSetupPublishesConfigurationAfterAnOlderOnlineVersion(t *testing.T) {
	var created atomic.Bool
	var committed atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/developers/v1/contact_range/cli_retained":
			fmt.Fprint(w, `{"code":0,"data":{"contactRangeDetail":{"members":[{"id":"owner"}]}}}`)
		case "/developers/v1/app_version/list/cli_retained":
			version := `{"versionId":"old","appVersion":"1.0.0","versionStatus":2}`
			if committed.Load() {
				version = `{"versionId":"new","appVersion":"1.0.1","versionStatus":2},` + version
			}
			fmt.Fprintf(w, `{"code":0,"data":{"versions":[%s]}}`, version)
		case "/developers/v1/app_version/create/cli_retained":
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
			}
			if body["appVersion"] != "1.0.1" {
				t.Errorf("new release = %v", body["appVersion"])
			}
			visible, _ := body["visibleSuggest"].(map[string]any)
			excluded, _ := body["blackVisibleSuggest"].(map[string]any)
			if len(visible["members"].([]any)) != 2 || len(excluded["members"].([]any)) != 1 {
				t.Error("updated release changed its audience or exclusions")
			}
			created.Store(true)
			fmt.Fprint(w, `{"code":0,"data":{"versionId":"new"}}`)
		case "/developers/v1/visible/online/cli_retained":
			fmt.Fprint(w, `{"code":0,"data":{"whiteList":{"isAll":0,"members":[{"id":"owner"},{"id":"member"}]},"blackList":{"isAll":0,"members":[{"id":"excluded"}]}}}`)
		case "/developers/v1/approval_nodes/get/cli_retained":
			fmt.Fprint(w, `{"code":0,"data":{"canAutoApproval":true}}`)
		case "/developers/v1/config/audit_rule_notify/cli_retained":
			fmt.Fprint(w, `{"code":0}`)
		case "/developers/v1/publish/commit/cli_retained/new":
			if !created.Load() {
				t.Error("submitted a version before creating it")
			}
			committed.Store(true)
			fmt.Fprint(w, `{"code":0}`)
		default:
			t.Errorf("unexpected console request: %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	dev := newDeveloperClient(server.URL, server.Client())
	dev.sleep = func(time.Duration) {}
	outcome, _, err := dev.publish(context.Background(), "cli_retained")
	if err != nil || outcome != publishOnline || !created.Load() || !committed.Load() {
		t.Fatalf("new configuration was not published: outcome=%v created=%v committed=%v err=%v",
			outcome, created.Load(), committed.Load(), err)
	}
}
