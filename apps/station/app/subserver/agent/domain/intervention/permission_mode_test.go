package intervention

import (
	"testing"
)

// permissionModeFileReq builds a normal in-root file request for the given
// body kind; destructive is toggled explicitly by tests.
func permissionModeFileReq(body BodyKind) Request {
	req := baseReq()
	req.Body = body
	switch body {
	case BodyEdit:
		req.Capability = "local_file_edit"
	case BodyRead:
		req.Capability = "local_file_read"
	}
	return req
}

func TestNormalizeModeLegacyAndFailClosed(t *testing.T) {
	cases := []struct {
		raw  string
		want Mode
	}{
		{"", ""},
		{"   ", ""},
		{"ASK", ModeAsk},
		{"ask", ModeAsk},
		{" accept_edits ", ModeAcceptEdits},
		{"TRUSTED_WORKSPACE", ModeTrustedWorkspace},
		{"plan", ModePlan},
		{"bypass", ModeAsk}, // unknown non-empty value fails closed
		{"AUTO", ModeAsk},
	}
	for _, tc := range cases {
		if got := NormalizeMode(tc.raw); got != tc.want {
			t.Fatalf("NormalizeMode(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}
}

func TestModePolicyMatrix(t *testing.T) {
	// Every mode's verdict for ordinary file bodies and shell.
	cases := []struct {
		mode        Mode
		body        BodyKind
		allowlisted bool
		destructive bool
		want        Verdict
		reason      string
	}{
		{ModeAsk, BodyRead, false, false, VerdictAllow, "permission_mode_root_read"},
		{ModeAsk, BodyWrite, false, false, VerdictAsk, "permission_mode_ask"},
		{ModeAsk, BodyEdit, false, false, VerdictAsk, "permission_mode_ask"},
		{ModeAsk, BodyShell, false, false, VerdictAsk, "permission_mode_ask"},

		{ModeAcceptEdits, BodyWrite, false, false, VerdictAllow, "permission_mode_accept_edits"},
		{ModeAcceptEdits, BodyEdit, false, false, VerdictAllow, "permission_mode_accept_edits"},
		{ModeAcceptEdits, BodyRead, false, false, VerdictAllow, "permission_mode_root_read"},
		{ModeAcceptEdits, BodyShell, false, false, VerdictAsk, "permission_mode_ask"},
		{ModeAcceptEdits, BodyShell, true, false, VerdictAllow, "permission_mode_allowlist_command"},

		{ModeTrustedWorkspace, BodyWrite, false, false, VerdictAllow, "permission_mode_trusted_workspace"},
		{ModeTrustedWorkspace, BodyEdit, false, false, VerdictAllow, "permission_mode_trusted_workspace"},
		{ModeTrustedWorkspace, BodyRead, false, false, VerdictAllow, "permission_mode_trusted_workspace"},
		{ModeTrustedWorkspace, BodyShell, false, false, VerdictAsk, "permission_mode_ask"},
		{ModeTrustedWorkspace, BodyShell, true, false, VerdictAllow, "permission_mode_allowlist_command"},

		{ModePlan, BodyRead, false, false, VerdictAllow, "permission_mode_plan_read"},
		{ModePlan, BodyWrite, false, false, VerdictDeny, "permission_mode_plan_write_denied"},
		{ModePlan, BodyEdit, false, false, VerdictDeny, "permission_mode_plan_write_denied"},
		{ModePlan, BodyShell, false, false, VerdictDeny, "permission_mode_plan_write_denied"},
	}
	for _, tc := range cases {
		req := permissionModeFileReq(tc.body)
		req.Destructive = tc.destructive
		if tc.body == BodyShell {
			req.Body = BodyShell
			req.Family = "shell"
			req.Capability = "local_shell_exec"
			req.Command = "pnpm test"
			req.Allowlisted = tc.allowlisted
		}
		d := Decide(req, PolicyContext{Mode: tc.mode})
		if d.Verdict != tc.want || d.ReasonCode != tc.reason {
			t.Fatalf("%s/%s allowlisted=%v: got %+v want %s/%s",
				tc.mode, tc.body, tc.allowlisted, d, tc.want, tc.reason)
		}
		if d.Verdict == VerdictAllow && d.MatchedGrantID != "" {
			t.Fatalf("mode allow must not carry a grant id: %+v", d)
		}
	}
}

func TestDestructiveOperationsAreNeverAutoAllowedByRelaxedModes(t *testing.T) {
	for _, mode := range []Mode{ModeAcceptEdits, ModeTrustedWorkspace, ModeAsk} {
		for _, tool := range []struct {
			name string
			cap  string
		}{
			{"local_file_delete", "filesystem.delete"},
			{"local_file_remove", "filesystem.remove"},
			{"local_file_rename", "filesystem.rename"},
			{"local_file_move", "filesystem.move"},
		} {
			req, err := MapToolCall(ToolCallInput{
				ID: "destructive", ToolName: tool.name, CapabilityID: tool.cap,
				Arguments: []byte(`{"path":"/srv/ws/a.ts"}`), RootFallback: "/srv/ws",
			})
			if err != nil {
				t.Fatalf("map %s: %v", tool.name, err)
			}
			if !req.Destructive {
				t.Fatalf("%s must be classified destructive", tool.name)
			}
			d := Decide(req, PolicyContext{Mode: mode})
			if d.Verdict != VerdictAsk || d.ReasonCode != "permission_mode_destructive_ask" {
				t.Fatalf("%s under %s: got %+v, want ask/destructive", tool.name, mode, d)
			}
		}
	}

	// PLAN still hard-denies destructive writes.
	req, err := MapToolCall(ToolCallInput{
		ID: "destructive-plan", ToolName: "local_file_delete", CapabilityID: "filesystem.delete",
		Arguments: []byte(`{"path":"/srv/ws/a.ts"}`), RootFallback: "/srv/ws",
	})
	if err != nil {
		t.Fatal(err)
	}
	if d := Decide(req, PolicyContext{Mode: ModePlan}); d.Verdict != VerdictDeny {
		t.Fatalf("plan must deny destructive, got %+v", d)
	}
}

func TestOrdinaryWriteIsNotClassifiedDestructive(t *testing.T) {
	for _, tool := range []struct {
		name string
		cap  string
	}{
		{"local_file_write", "filesystem.write"},
		{"local_file_edit", "filesystem.edit"},
		{"local_file_patch", "filesystem.patch"},
	} {
		req, err := MapToolCall(ToolCallInput{
			ID: "write", ToolName: tool.name, CapabilityID: tool.cap,
			Arguments: []byte(`{"path":"/srv/ws/a.ts","content":"x"}`), RootFallback: "/srv/ws",
		})
		if err != nil {
			t.Fatalf("map %s: %v", tool.name, err)
		}
		if req.Destructive {
			t.Fatalf("%s must not be destructive", tool.name)
		}
	}
}

func TestBlacklistAndAuditBeatEveryMode(t *testing.T) {
	req := p5ShellReq("blacklist", "sudo rm -rf / --no-preserve-root")
	for _, mode := range p5AllModes {
		d := Decide(req, PolicyContext{Mode: mode})
		if d.Verdict != VerdictDeny || d.ReasonCode != "security_blacklist" {
			t.Fatalf("blacklist under %s: %+v", mode, d)
		}
	}

	audited := permissionModeFileReq(BodyWrite)
	audited.Audits = []Audit{{Policy: AuditAlways, Reason: "credential_surface"}}
	for _, mode := range p5AllModes {
		d := Decide(audited, PolicyContext{Mode: mode})
		if d.Verdict != VerdictAsk || d.ReasonCode != "audit_always" {
			t.Fatalf("always audit under %s: %+v", mode, d)
		}
	}
}

func TestUnknownModeFailsClosedToAsk(t *testing.T) {
	req := permissionModeFileReq(BodyWrite)
	d := Decide(req, PolicyContext{Mode: Mode("BYPASS")})
	if d.Verdict != VerdictAsk || d.ReasonCode != "permission_mode_unknown_ask" {
		t.Fatalf("unknown mode must fail closed to ask, got %+v", d)
	}
}

func TestEmptyModeRemainsLegacyAskPosture(t *testing.T) {
	// The empty mode sentinel must behave like ASK inside the kernel so
	// legacy grant matching keeps its historical semantics.
	write := permissionModeFileReq(BodyWrite)
	if d := Decide(write, PolicyContext{Mode: ""}); d.Verdict != VerdictAsk {
		t.Fatalf("empty mode write: %+v", d)
	}
	read := permissionModeFileReq(BodyRead)
	if d := Decide(read, PolicyContext{Mode: ""}); d.Verdict != VerdictAllow {
		t.Fatalf("empty mode read: %+v", d)
	}
}
