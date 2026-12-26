package intervention

import (
	"testing"
)

func baseReq() Request {
	return Request{
		ID: "r1", BatchID: "b", Ordinal: 1, Capability: "local_file_write", Family: "file",
		Body: BodyWrite, Runtime: RuntimeDirectModel, Adapter: AdapterDirectModel, Source: "peers_capability",
		Root: "~/code/peers-agent", Path: "~/code/peers-agent/src/a.ts", Risk: RiskNormal,
		ScopeOptions: []Scope{ScopeOnce, ScopeSession, ScopeWorkspace}, Rememberable: true,
	}
}

func TestBlacklistDeniedInEveryModeAndNeverRemembered(t *testing.T) {
	req := baseReq()
	req.Body = BodyShell
	req.Family = "shell"
	req.Capability = "local_shell_exec"
	req.Command = "sudo rm -rf / --no-preserve-root"
	req.Risk = RiskBlacklist
	for _, mode := range []Mode{ModeAsk, ModeAcceptEdits, ModeTrustedWorkspace, ModePlan} {
		d := Decide(req, PolicyContext{Mode: mode})
		if d.Verdict != VerdictDeny {
			t.Fatalf("mode %s: want deny, got %s (%s)", mode, d.Verdict, d.ReasonCode)
		}
	}
	if Rememberable(req) {
		t.Fatal("blacklist call must not be rememberable")
	}
	g := BuildGrant(req, ScopeWorkspace)
	if grantCoversRequest(req, g) {
		t.Fatal("blacklist must not be covered by its own grant")
	}
}

func TestOutRootWriteHardDeniedReadAsksOnce(t *testing.T) {
	outWrite := baseReq()
	outWrite.Path = "~/Documents/x.ts"
	outWrite.Risk = RiskOutOfRoot
	if d := Decide(outWrite, PolicyContext{Mode: ModeTrustedWorkspace}); d.Verdict != VerdictDeny {
		t.Fatalf("out-of-root write want deny, got %s", d.Verdict)
	}
	outRead := baseReq()
	outRead.Body = BodyRead
	outRead.Capability = "local_file_read"
	outRead.Path = "~/Documents/notes.md"
	outRead.Risk = RiskOutOfRoot
	if d := Decide(outRead, PolicyContext{Mode: ModeAcceptEdits}); d.Verdict != VerdictAsk {
		t.Fatalf("out-of-root read want ask, got %s", d.Verdict)
	}
}

func TestAcceptEditsAllowsFilesButKeepsShellAsking(t *testing.T) {
	if d := Decide(baseReq(), PolicyContext{Mode: ModeAcceptEdits}); d.Verdict != VerdictAllow {
		t.Fatalf("write want allow, got %s", d.Verdict)
	}
	edit := baseReq()
	edit.Body = BodyEdit
	edit.Capability = "local_file_edit"
	if d := Decide(edit, PolicyContext{Mode: ModeAcceptEdits}); d.Verdict != VerdictAllow {
		t.Fatalf("edit want allow, got %s", d.Verdict)
	}
	shell := baseReq()
	shell.Body = BodyShell
	shell.Family = "shell"
	shell.Command = "pnpm test"
	if d := Decide(shell, PolicyContext{Mode: ModeAcceptEdits}); d.Verdict != VerdictAsk {
		t.Fatalf("shell want ask, got %s", d.Verdict)
	}
}

func TestPlanDeniesWritesAndCommandsAllowsRead(t *testing.T) {
	if d := Decide(baseReq(), PolicyContext{Mode: ModePlan}); d.Verdict != VerdictDeny {
		t.Fatalf("plan write want deny, got %s", d.Verdict)
	}
	read := baseReq()
	read.Body = BodyRead
	if d := Decide(read, PolicyContext{Mode: ModePlan}); d.Verdict != VerdictAllow {
		t.Fatalf("plan read want allow, got %s", d.Verdict)
	}
	shell := baseReq()
	shell.Body = BodyShell
	shell.Family = "shell"
	shell.Command = "ls"
	if d := Decide(shell, PolicyContext{Mode: ModePlan}); d.Verdict != VerdictDeny {
		t.Fatalf("plan shell want deny, got %s", d.Verdict)
	}
}

func TestWorkspaceGrantCoversRootButNeverWidens(t *testing.T) {
	remembered := baseReq()
	remembered.Path = "~/code/peers-agent/src/permission/a.ts"
	g := BuildGrant(remembered, ScopeWorkspace)
	sibling := baseReq()
	sibling.ID = "b"
	sibling.Path = "~/code/peers-agent/src/other/b.ts"
	if !grantCoversRequest(sibling, g) {
		t.Fatal("workspace grant should cover same-root sibling")
	}
	outside := baseReq()
	outside.ID = "c"
	outside.Root = "~/code/other"
	outside.Path = "~/code/other/c.ts"
	if grantCoversRequest(outside, g) {
		t.Fatal("grant must not cross canonical roots")
	}
	d := Decide(sibling, PolicyContext{Mode: ModeAsk, Grants: []Grant{g}, GrantIDs: map[int]string{0: "g1"}})
	if d.Verdict != VerdictAllow || d.MatchedGrantID != "g1" {
		t.Fatalf("sibling want allow via grant, got %+v", d)
	}
}

func TestSessionGrantIsPrefixScoped(t *testing.T) {
	g := BuildGrant(baseReq(), ScopeSession) // parent = .../src
	// base path is src/a.ts -> parent src
	sameDir := baseReq()
	sameDir.ID = "b"
	sameDir.Path = "~/code/peers-agent/src/b.ts"
	otherDir := baseReq()
	otherDir.ID = "c"
	otherDir.Path = "~/code/peers-agent/components/c.ts"
	if !grantCoversRequest(sameDir, g) {
		t.Fatal("session grant should cover parent prefix")
	}
	if grantCoversRequest(otherDir, g) {
		t.Fatal("session grant must not cover unrelated directory")
	}
}

func TestBatchCoverageFailClosed(t *testing.T) {
	mk := func(id, file string) Request {
		r := baseReq()
		r.ID = id
		r.Path = "~/code/peers-agent/src/agent/permission/" + file
		return r
	}
	batch := []Request{mk("batch-1", "decide.ts"), mk("batch-2", "policy.ts"), mk("batch-3", "types.ts")}
	res := CoverBatchSiblings(batch, "batch-1", ScopeSession, nil)
	if len(res.CoveredIDs) != 2 {
		t.Fatalf("want 2 covered, got %v", res.CoveredIDs)
	}
	if res.Decisions["batch-2"].CoveredByRequestID != "batch-1" {
		t.Fatal("coverage provenance missing")
	}
}

func TestBatchDoesNotCoverBlacklistOrOutsideRoot(t *testing.T) {
	source := baseReq()
	source.ID = "s"
	source.Path = "~/code/peers-agent/src/a.ts"
	black := baseReq()
	black.ID = "bl"
	black.Body = BodyShell
	black.Family = "shell"
	black.Command = "rm -rf /"
	black.Risk = RiskBlacklist
	out := baseReq()
	out.ID = "out"
	out.Risk = RiskOutOfRoot
	out.Path = "~/elsewhere/x.ts"
	res := CoverBatchSiblings([]Request{source, black, out}, "s", ScopeWorkspace, nil)
	if len(res.CoveredIDs) != 0 {
		t.Fatalf("dangerous siblings must not be covered: %v", res.CoveredIDs)
	}
}

func TestShellFingerprint(t *testing.T) {
	// P5 contract: fingerprint is the full normalized argv. Volatile env
	// assignments are stripped; every argument/flag/operator is significant.
	a := Request{Family: "shell", Root: "~/code/r", Command: "CI=true pnpm vitest run foo"}
	b := Request{Family: "shell", Root: "~/code/r", Command: "pnpm vitest run foo --watch"}
	c := Request{Family: "shell", Root: "~/code/r", Command: "pnpm build"}
	if CommandFingerprint(a.Command) != "pnpm vitest run foo" {
		t.Fatalf("env assignment should be stripped, got %q", CommandFingerprint(a.Command))
	}
	if CommandFingerprint(a.Command) == CommandFingerprint(b.Command) {
		t.Fatal("extra flag changes argv; fingerprints must differ (fail-closed)")
	}
	if CommandFingerprint(a.Command) == CommandFingerprint(c.Command) {
		t.Fatal("different command must differ")
	}
	g := BuildGrant(a, ScopeSession)
	if grantCoversRequest(b, g) {
		t.Fatal("shell grant must not cover a command with different arguments")
	}
	if grantCoversRequest(c, g) {
		t.Fatal("shell grant must not match unrelated command")
	}
	// The exact same argv (modulo env prefix/whitespace) still matches.
	same := Request{Family: "shell", Root: "~/code/r", Command: "pnpm  vitest run foo"}
	if !grantCoversRequest(same, g) {
		t.Fatal("exact argv after whitespace normalization should match")
	}
}

func TestStrictestAuditOverridesModeAndGrant(t *testing.T) {
	req := baseReq()
	req.Audits = []Audit{{Policy: AuditNever}, {Policy: AuditRequired}}
	d := Decide(req, PolicyContext{Mode: ModeAcceptEdits})
	if d.Verdict != VerdictAsk || d.StrictestAudit != AuditRequired {
		t.Fatalf("required audit must force ask, got %+v", d)
	}
	req.Audits = []Audit{{Policy: AuditAlways}}
	if Rememberable(req) {
		t.Fatal("always-audit call must not be rememberable")
	}
	// Even a covering grant cannot silence an always audit.
	g := BuildGrant(req, ScopeWorkspace)
	d = Decide(req, PolicyContext{Mode: ModeTrustedWorkspace, Grants: []Grant{g}})
	if d.Verdict != VerdictAsk {
		t.Fatalf("always audit must beat grant, got %s", d.Verdict)
	}
}

func TestLegacyScopeDefaultsToOnce(t *testing.T) {
	if got := LegacyScope(""); got != ScopeOnce {
		t.Fatalf("empty scope want ONCE, got %q", got)
	}
	if got := LegacyScope("weird"); got != ScopeOnce {
		t.Fatalf("unknown scope want ONCE, got %q", got)
	}
	if got := LegacyScope(ScopeSession); got != ScopeSession {
		t.Fatalf("session scope should pass through, got %q", got)
	}
}

func TestUnknownAdapterFailsClosed(t *testing.T) {
	c := CapabilityFor(AdapterID("some-new-vendor"))
	if len(c.Modes) != 1 || c.Modes[0] != ModeAsk || c.Scopes[0] != ScopeOnce {
		t.Fatalf("unknown adapter must be ask/once, got %+v", c)
	}
	if c.Verified {
		t.Fatal("unknown adapter must be unverified")
	}
}

func TestAdapterMatrix(t *testing.T) {
	if !CapabilityFor(AdapterTrae).SupportsMode(ModeTrustedWorkspace) {
		t.Fatal("trae should support trusted workspace")
	}
	if CapabilityFor(AdapterCodex).SupportsMode(ModeTrustedWorkspace) {
		t.Fatal("codex unverified must not advertise trusted workspace")
	}
	if CapabilityFor(AdapterCursor).SupportsScope(ScopeSession) {
		t.Fatal("cursor unverified must not advertise session scope")
	}
}

func TestRootContainment(t *testing.T) {
	cases := []struct {
		root, target string
		want         bool
	}{
		{"~/code/r", "~/code/r/a.ts", true},
		{"~/code/r", "~/code/r2/a.ts", false},
		{"~/code/r", "~/code/other/a.ts", false},
		{"/srv/ws", "/srv/ws/sub/x", true},
		{"/srv/ws", "/srv/ws2/x", false},
	}
	for _, c := range cases {
		if got := IsInsideRoot(c.root, c.target); got != c.want {
			t.Errorf("IsInsideRoot(%q,%q)=%v want %v", c.root, c.target, got, c.want)
		}
	}
}
