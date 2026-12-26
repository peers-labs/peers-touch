package intervention

import (
	"errors"
	"testing"
)

func TestMapToolCallFileWriteEdit(t *testing.T) {
	cases := []struct {
		name       string
		tool       string
		capability string
		args       string
		body       BodyKind
		path       string
	}{
		{
			name:       "write",
			tool:       "local_file_write",
			capability: "filesystem.write",
			args:       `{"cwd":"/srv/ws","path":"src/a.ts","content":"x"}`,
			body:       BodyWrite,
			path:       "/srv/ws/src/a.ts",
		},
		{
			name:       "edit",
			tool:       "local_file_edit",
			capability: "filesystem.edit",
			args:       `{"workspace_root":"/srv/ws","path":"src/a.ts","old_string":"x","new_string":"y"}`,
			body:       BodyEdit,
			path:       "/srv/ws/src/a.ts",
		},
		{
			name:       "patch via capability prefix",
			tool:       "local_file_patch",
			capability: "filesystem.patch",
			args:       `{"root":"/srv/ws","path":"./src/a.ts"}`,
			body:       BodyEdit,
			path:       "/srv/ws/src/a.ts",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req, err := MapToolCall(ToolCallInput{
				ID: "call-1", ToolName: tc.tool, CapabilityID: tc.capability,
				Arguments:    []byte(tc.args),
				RootFallback: "/srv/ws",
			})
			if err != nil {
				t.Fatalf("map: %v", err)
			}
			if req.Family != "file" || req.Body != tc.body {
				t.Fatalf("classification = %s/%s, want file/%s", req.Family, req.Body, tc.body)
			}
			if req.Capability != tc.tool {
				t.Fatalf("capability = %q, want tool name %q", req.Capability, tc.tool)
			}
			if req.Root != "/srv/ws" || req.Path != tc.path {
				t.Fatalf("root/path = %q/%q, want /srv/ws/%q", req.Root, req.Path, tc.path)
			}
			if req.Risk != RiskNormal || !req.Rememberable {
				t.Fatalf("normal in-root call should be rememberable, got %+v", req)
			}
		})
	}
}

func TestMapToolCallShellExecBuildsArgvFingerprint(t *testing.T) {
	req, err := MapToolCall(ToolCallInput{
		ID:           "call-shell",
		ToolName:     "local_shell_exec",
		CapabilityID: "shell.allowlist",
		Arguments:    []byte(`{"cwd":"/srv/ws","command":"pnpm","args":["vitest","run","foo"]}`),
		RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatalf("map shell: %v", err)
	}
	if req.Family != "shell" || req.Body != BodyShell {
		t.Fatalf("classification = %s/%s", req.Family, req.Body)
	}
	if req.Command != "pnpm vitest run foo" {
		t.Fatalf("command = %q", req.Command)
	}
	if got := CommandFingerprint(req.Command); got != "pnpm vitest run foo" {
		t.Fatalf("fingerprint = %q", got)
	}

	// argv array form is accepted too.
	req2, err := MapToolCall(ToolCallInput{
		ToolName:     "local_shell_exec",
		Arguments:    []byte(`{"root":"/srv/ws","argv":["git","log","--oneline"]}`),
		RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatalf("map argv: %v", err)
	}
	if req2.Command != "git log --oneline" {
		t.Fatalf("argv command = %q", req2.Command)
	}
}

func TestMapToolCallBadJSONConservative(t *testing.T) {
	req, err := MapToolCall(ToolCallInput{
		ToolName:  "local_file_write",
		Arguments: []byte(`{not json`),
	})
	if err == nil {
		t.Fatal("malformed JSON must return an error")
	}
	if !errors.Is(err, ErrInvalidArguments) {
		t.Fatalf("want ErrInvalidArguments, got %v", err)
	}
	if req.Family != "file" || req.Path != "" || req.Root != "" {
		t.Fatalf("partial request must stay conservative, got %+v", req)
	}
}

func TestMapToolCallMissingRootAndPath(t *testing.T) {
	if _, err := MapToolCall(ToolCallInput{
		ToolName:  "local_file_write",
		Arguments: []byte(`{"path":"src/a.ts"}`),
	}); !errors.Is(err, ErrRootUnavailable) {
		t.Fatalf("missing root want ErrRootUnavailable, got %v", err)
	}

	if _, err := MapToolCall(ToolCallInput{
		ToolName:  "local_shell_exec",
		Arguments: []byte(`{"command":"ls"}`),
	}); !errors.Is(err, ErrRootUnavailable) {
		t.Fatalf("shell missing root want ErrRootUnavailable, got %v", err)
	}

	// Model-supplied cwd alone is never a fence: without a host root the
	// call fails with ErrRootUnavailable before path validation.
	if _, err := MapToolCall(ToolCallInput{
		ToolName:  "local_file_write",
		Arguments: []byte(`{"cwd":"/srv/ws"}`),
	}); !errors.Is(err, ErrRootUnavailable) {
		t.Fatalf("model cwd must not establish a root, got %v", err)
	}

	// With a host root but no target path, argument validation still fails.
	if _, err := MapToolCall(ToolCallInput{
		ToolName:     "local_file_write",
		Arguments:    []byte(`{"cwd":"/srv/ws"}`),
		RootFallback: "/srv/ws",
	}); !errors.Is(err, ErrInvalidArguments) {
		t.Fatalf("missing path want ErrInvalidArguments, got %v", err)
	}
}

func TestMapToolCallModelRootArgumentsAreIgnored(t *testing.T) {
	for _, rootKey := range []string{
		"cwd", "root", "workspace_root", "workspaceRoot", "root_path", "project_root", "workspace",
	} {
		args := `{"` + rootKey + `":"/model/claimed","path":"src/a.ts"}`
		if _, err := MapToolCall(ToolCallInput{
			ToolName:  "local_file_write",
			Arguments: []byte(args),
		}); !errors.Is(err, ErrRootUnavailable) {
			t.Fatalf("model-supplied %s must not anchor root, got %v", rootKey, err)
		}
	}
}

func TestMapToolCallUnknownFamily(t *testing.T) {
	_, err := MapToolCall(ToolCallInput{
		ToolName:  "browser_open",
		Arguments: []byte(`{"url":"https://example.test"}`),
	})
	if !errors.Is(err, ErrUnsupportedToolFamily) {
		t.Fatalf("want ErrUnsupportedToolFamily, got %v", err)
	}
}

func TestMapToolCallOutOfRootAndBlacklist(t *testing.T) {
	// Lexical escape relative to the host root.
	out, err := MapToolCall(ToolCallInput{
		ToolName:     "local_file_write",
		Arguments:    []byte(`{"cwd":"/srv/ws","path":"../../etc/shadow"}`),
		RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatalf("out-of-root mapping still returns request: %v", err)
	}
	if out.Risk != RiskOutOfRoot || out.Rememberable {
		t.Fatalf("escape must be out_of_root and not rememberable, got %+v", out)
	}

	// Absolute path outside root.
	abs, err := MapToolCall(ToolCallInput{
		ToolName:     "local_file_read",
		Arguments:    []byte(`{"cwd":"/srv/ws","path":"/etc/hostname"}`),
		RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatalf("map: %v", err)
	}
	if abs.Risk != RiskOutOfRoot {
		t.Fatalf("absolute outside root want out_of_root, got %+v", abs)
	}

	// Blacklisted shell command is mapped but marked non-rememberable.
	bl, err := MapToolCall(ToolCallInput{
		ToolName:     "local_shell_exec",
		Arguments:    []byte(`{"cwd":"/srv/ws","command":"rm","args":["-rf","/"]}`),
		RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatalf("blacklist mapping: %v", err)
	}
	if bl.Risk != RiskBlacklist || bl.BlacklistRule != "destructive_system_command" || bl.Rememberable {
		t.Fatalf("blacklist request must be flagged and non-rememberable: %+v", bl)
	}

	// Credential file hit even inside the claimed root.
	cred, err := MapToolCall(ToolCallInput{
		ToolName:     "local_file_read",
		Arguments:    []byte(`{"cwd":"/home/u/ws","path":"/home/u/ws/.ssh/id_rsa"}`),
		RootFallback: "/home/u/ws",
	})
	if err != nil {
		t.Fatalf("credential mapping: %v", err)
	}
	if cred.Risk != RiskBlacklist || cred.BlacklistRule != "credential_file" {
		t.Fatalf("credential file must be blacklist, got %+v", cred)
	}
}

func TestMapToolCallHostRootWinsOverModelRoot(t *testing.T) {
	req, err := MapToolCall(ToolCallInput{
		ToolName:     "local_file_write",
		RootFallback: "/host/canonical",
		Arguments:    []byte(`{"cwd":"/model/claimed","path":"a.ts"}`),
	})
	if err != nil {
		t.Fatalf("map: %v", err)
	}
	if req.Root != "/host/canonical" {
		t.Fatalf("host root must win, got %q", req.Root)
	}
	if req.Path != "/host/canonical/a.ts" {
		t.Fatalf("path anchored to host root, got %q", req.Path)
	}
}

func TestMappedGrantAndAuditPrecedence(t *testing.T) {
	req, err := MapToolCall(ToolCallInput{
		ToolName:     "local_shell_exec",
		Arguments:    []byte(`{"cwd":"/srv/ws","command":"pnpm","args":["test"]}`),
		RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatalf("map: %v", err)
	}
	grant := BuildGrant(req, ScopeSession)

	// Clean call hits the grant.
	d := Decide(req, PolicyContext{Mode: ModeAsk, Grants: []Grant{grant}})
	if d.Verdict != VerdictAllow || d.ReasonCode != "grant_match" {
		t.Fatalf("clean call should match grant, got %+v", d)
	}

	// A required audit forces ask before the grant.
	audited := req
	audited.Audits = []Audit{{Policy: AuditRequired, Reason: "host audit"}}
	if d := Decide(audited, PolicyContext{Mode: ModeAsk, Grants: []Grant{grant}}); d.Verdict != VerdictAsk {
		t.Fatalf("required audit must win over grant, got %+v", d)
	}

	// An always audit forces ask and stays un-rememberable.
	always := req
	always.Audits = []Audit{{Policy: AuditAlways, Reason: "privilege"}}
	if d := Decide(always, PolicyContext{Mode: ModeAsk, Grants: []Grant{grant}}); d.Verdict != VerdictAsk {
		t.Fatalf("always audit must win over grant, got %+v", d)
	}
	if Rememberable(always) {
		t.Fatal("always-audit call must not be rememberable")
	}
}
