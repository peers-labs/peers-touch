package providercli

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestListAcceptsProtoJSONStringVersions(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer owner-token" {
			t.Fatalf("missing auth header: %q", r.Header.Get("Authorization"))
		}
		_, _ = w.Write([]byte(`{"providers":[{"id":"trae-cli","runtime_kind":"cli","install_state":"ready","enabled":true,"version":"4","record_id":"rec-1","runtime_config":{"default_model":"GPT-6-Astra"}}]}`))
	}))
	defer server.Close()

	client := NewClient(server.URL, "owner-token")
	providers, err := client.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(providers) != 1 || providers[0].ID != "trae-cli" {
		t.Fatalf("unexpected providers: %+v", providers)
	}
	if providers[0].Version != "4" || providers[0].RuntimeConfig.DefaultModel != "GPT-6-Astra" {
		t.Fatalf("version/model not decoded: %+v", providers[0])
	}
}

func TestSetNativeAccountEncodesFilesAndUsesRecordID(t *testing.T) {
	var captured map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != pathCredentialSet {
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&captured); err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte(`{"status":{"configured":true,"kind":"native_account"}}`))
	}))
	defer server.Close()

	client := NewClient(server.URL, "tok")
	err := client.SetNativeAccount("trae-cli", "trae-cli", "rec-1", []AccountFile{
		{Path: "trae/cli/auth.json", Content: []byte(`{"ok":true}`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	account := captured["native_account"].(map[string]any)
	if account["record_id"] != "rec-1" || account["adapter_id"] != "trae-cli" {
		t.Fatalf("account envelope wrong: %+v", account)
	}
	files := account["files"].([]any)
	file := files[0].(map[string]any)
	if file["path"] != "trae/cli/auth.json" {
		t.Fatalf("path wrong: %+v", file)
	}
	decoded, err := base64.StdEncoding.DecodeString(file["content"].(string))
	if err != nil || string(decoded) != `{"ok":true}` {
		t.Fatalf("content not base64 round-tripped: %q %v", decoded, err)
	}
}

func TestParseAccountMapping(t *testing.T) {
	mapping, err := ParseAccountMapping("trae/cli/auth.json=/home/u/.trae/cli/auth.json")
	if err != nil {
		t.Fatal(err)
	}
	if mapping.RelativePath != "trae/cli/auth.json" || mapping.LocalPath != "/home/u/.trae/cli/auth.json" {
		t.Fatalf("mapping wrong: %+v", mapping)
	}
	if _, err := ParseAccountMapping("no-equals"); err == nil {
		t.Fatal("expected error for malformed mapping")
	}
}
