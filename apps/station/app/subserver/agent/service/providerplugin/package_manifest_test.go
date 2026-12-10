package providerplugin

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
)

func validManifestRaw() []byte {
	return []byte(`{
  "schemaVersion": 1,
  "kind": "model",
  "id": "llmbox",
  "version": "0.1.0",
  "name": "LLMBox Provider",
  "entry": { "linux/amd64": { "path": "bin/peers-provider-llmbox", "args": [] } },
  "protocol": { "min": 1, "max": 1 },
  "capabilities": ["connect", "list_models", "generate", "stream", "cancel"],
  "models": [
    { "id": "gpt-5.5", "displayName": "GPT-5.5", "contextWindow": 272000, "protocols": ["responses", "anthropic"] }
  ]
}`)
}

func TestParseManifestValid(t *testing.T) {
	m, entry, err := ParseManifest(validManifestRaw())
	if err != nil {
		t.Fatalf("expected valid manifest, got %v", err)
	}
	if m.ID != "llmbox" || m.Kind != KindModel || m.Version != "0.1.0" {
		t.Fatalf("unexpected manifest: %+v", m)
	}
	if entry.Path != "bin/peers-provider-llmbox" {
		t.Fatalf("unexpected entrypoint: %+v", entry)
	}
}

func TestDriftLLMBoxFixtureRejected(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "drift-llmbox", ManifestFileName))
	if err != nil {
		t.Fatalf("read drift fixture: %v", err)
	}
	_, _, err = ParseManifest(raw)
	if err == nil {
		t.Fatal("stale manifest with prepare_backend must be rejected")
	}
	ve, ok := err.(*ValidationError)
	if !ok {
		t.Fatalf("expected *ValidationError, got %T: %v", err, err)
	}
	joined := strings.Join(ve.Problems, "; ")
	if !strings.Contains(joined, "prepare_backend") {
		t.Fatalf("problems should name the drifted capability, got: %v", ve.Problems)
	}
}

func TestManifestLintTable(t *testing.T) {
	tests := []struct {
		name     string
		raw      string
		platform string
		want     string // substring expected in problems
	}{
		{
			name:     "bad schema version",
			raw:      `{"schemaVersion":2,"kind":"model","id":"x","version":"1","name":"X","entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},"capabilities":["generate","cancel"]}`,
			platform: "linux/amd64", want: "schemaVersion",
		},
		{
			name:     "bad id",
			raw:      `{"schemaVersion":1,"kind":"model","id":"Bad_ID","version":"1","name":"X","entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},"capabilities":["generate","cancel"]}`,
			platform: "linux/amd64", want: "id must match",
		},
		{
			name:     "missing required capability",
			raw:      `{"schemaVersion":1,"kind":"model","id":"ok","version":"1","name":"X","entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},"capabilities":["generate"]}`,
			platform: "linux/amd64", want: "cancel",
		},
		{
			name:     "invalid model protocol",
			raw:      `{"schemaVersion":1,"kind":"model","id":"ok","version":"1","name":"X","entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},"capabilities":["generate","cancel"],"models":[{"id":"m","contextWindow":100,"protocols":["websocket"]}]}`,
			platform: "linux/amd64", want: "invalid protocol",
		},
		{
			name:     "no entry for platform",
			raw:      `{"schemaVersion":1,"kind":"model","id":"ok","version":"1","name":"X","entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},"capabilities":["generate","cancel"]}`,
			platform: "windows/amd64", want: "no executable entry",
		},
		{
			name:     "traversal entry path",
			raw:      `{"schemaVersion":1,"kind":"model","id":"ok","version":"1","name":"X","entry":{"linux/amd64":{"path":"../../bin/x"}},"protocol":{"min":1,"max":1},"capabilities":["generate","cancel"]}`,
			platform: "linux/amd64", want: "safe relative path",
		},
		{
			name:     "bad kind",
			raw:      `{"schemaVersion":1,"kind":"wasm","id":"ok","version":"1","name":"X","entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1}}`,
			platform: "linux/amd64", want: `kind must be`,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var m Manifest
			if err := json.Unmarshal([]byte(tc.raw), &m); err != nil {
				t.Fatalf("test manifest invalid JSON: %v", err)
			}
			_, err := m.Lint(tc.platform)
			if err == nil {
				t.Fatalf("expected lint problem containing %q", tc.want)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error %q does not contain %q", err.Error(), tc.want)
			}
		})
	}
}

func TestRuntimeKindAllowsNativeCapabilities(t *testing.T) {
	raw := []byte(`{
  "schemaVersion": 1, "kind": "runtime", "id": "codex-cli", "version": "1.2.3", "name": "Codex Runtime",
  "entry": { "linux/amd64": { "path": "bin/codex-plugin" } },
  "protocol": { "min": 1, "max": 4 },
  "capabilities": ["native_tools", "native_approval", "native_resume"]
}`)
	m, entry, err := ParseManifest(raw)
	if err != nil {
		t.Fatalf("runtime manifest should pass manifest lint: %v", err)
	}
	if m.Kind != KindRuntime || entry.Path != "bin/codex-plugin" {
		t.Fatalf("unexpected runtime parse: %+v %+v", m, entry)
	}
}

// TestModelAllowlistMatchesSDKDescriptor proves the manifest install allow-list
// and the SDK Describe validator cannot drift apart.
func TestModelAllowlistMatchesSDKDescriptor(t *testing.T) {
	valid := &providerv1.DescribeResponse{
		Protocol:     providerv1.Protocol,
		PluginId:     "llmbox",
		Version:      "0.1.0",
		Name:         "LLMBox",
		Kind:         "http",
		Capabilities: []string{"connect", "list_models", "generate", "stream", "cancel"},
		Models: []*providerv1.Model{{
			Id: "gpt-5.5", ContextWindow: 272000, Protocols: []string{"responses"},
		}},
	}
	if err := providerv1.ValidateDescriptor(valid); err != nil {
		t.Fatalf("allow-listed descriptor must pass SDK validation: %v", err)
	}

	drifted := &providerv1.DescribeResponse{
		Protocol:     providerv1.Protocol,
		PluginId:     "llmbox",
		Version:      "0.1.0",
		Kind:         "http",
		Capabilities: []string{"generate", "cancel", "prepare_backend"},
	}
	if err := providerv1.ValidateDescriptor(drifted); err == nil ||
		!strings.Contains(err.Error(), "unknown provider capability") {
		t.Fatalf("drifted descriptor must be rejected by SDK, got: %v", err)
	}
}

func TestEnrollmentModeLint(t *testing.T) {
	base := `"schemaVersion":1,"kind":"model","id":"ok","version":"0.2.0","name":"X",` +
		`"entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},` +
		`"capabilities":["generate","cancel"]`

	cases := []struct {
		name    string
		extra   string
		wantReq bool
		wantErr string
	}{
		{name: "absent defaults off", extra: ``, wantReq: false},
		{name: "explicit off", extra: `,"enrollment":{"mode":"off"}`, wantReq: false},
		{name: "empty mode defaults off", extra: `,"enrollment":{}`, wantReq: false},
		{name: "required", extra: `,"enrollment":{"mode":"required"}`, wantReq: true},
		{name: "unknown mode rejected", extra: `,"enrollment":{"mode":"shadow"}`, wantErr: `enrollment.mode`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw := []byte("{" + base + tc.extra + "}")
			m, _, err := ParseManifest(raw)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("want error containing %q, got %v", tc.wantErr, err)
				}
				return
			}
			if err != nil {
				t.Fatalf("expected valid manifest, got %v", err)
			}
			if got := m.EnrollmentRequired(); got != tc.wantReq {
				t.Fatalf("EnrollmentRequired=%v want %v", got, tc.wantReq)
			}
		})
	}
}

func TestEnrollMustNotBeBusinessCapability(t *testing.T) {
	// "enroll" is an admission declaration, not a model capability; the
	// closed allow-list must reject it inside capabilities.
	raw := []byte(`{"schemaVersion":1,"kind":"model","id":"ok","version":"1","name":"X",` +
		`"entry":{"linux/amd64":{"path":"b"}},"protocol":{"min":1,"max":1},` +
		`"capabilities":["generate","cancel","enroll"]}`)
	_, _, err := ParseManifest(raw)
	if err == nil || !strings.Contains(err.Error(), "unknown model capability") {
		t.Fatalf("enroll as capability must be rejected, got %v", err)
	}
}
