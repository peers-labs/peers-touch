package intervention

import (
	"errors"
	"testing"
)

func TestPlanInvocationModeMapping(t *testing.T) {
	cases := []struct {
		name      string
		adapter   AdapterID
		version   string
		mode      Mode
		scope     Scope
		wantRoute ApprovalRoute
		wantArg   string
		wantErr   error
	}{
		{"claude ask", AdapterClaude, "2.1.0", ModeAsk, ScopeOnce, RouteNativeMode, "default", nil},
		{"claude acceptEdits", AdapterClaude, "1.2.3", ModeAcceptEdits, ScopeSession, RouteNativeMode, "acceptEdits", nil},
		{"claude plan", AdapterClaude, "2.0.0", ModePlan, ScopeOnce, RouteNativeMode, "plan", nil},
		{"trae trusted maps to real auto preset", AdapterTrae, "0.213.1", ModeTrustedWorkspace, ScopeWorkspace, RouteNativeMode, "auto", nil},
		{"codex trusted unsupported", AdapterCodex, "1.0.0", ModeTrustedWorkspace, ScopeOnce, "", "", ErrUnsupportedRuntime},
		{"cursor session unsupported scope", AdapterCursor, "1.0.0", ModeAsk, ScopeSession, "", "", ErrUnsupportedRuntime},
		{"unknown vendor degrades to peers", AdapterID("weird-cli"), "9.9.9", ModeAsk, ScopeOnce, RoutePeersPrompt, "peers", nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			plan, err := PlanInvocation(tc.adapter, tc.version, tc.mode, tc.scope)
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err=%v want %v", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected err: %v", err)
			}
			if plan.Route != tc.wantRoute {
				t.Fatalf("route=%s want %s (degraded=%v reason=%s)", plan.Route, tc.wantRoute, plan.Degraded, plan.DegradeReason)
			}
			if tc.wantArg != "" && !containsArg(plan.Args, tc.wantArg) {
				t.Fatalf("args=%v want containing %q", plan.Args, tc.wantArg)
			}
			for _, a := range plan.Args {
				if a == "bypassPermissions" || a == "--dangerously-skip-permissions" {
					t.Fatalf("must never emit bypass flag: %v", plan.Args)
				}
			}
		})
	}
}

func TestTraeLosslessMappingOnlyTrustedNativeOthersPeers(t *testing.T) {
	// Evidence: trae-cli 0.213.1 only exposes default/auto/bypass_permissions.
	for _, mode := range []Mode{ModeAsk, ModeAcceptEdits, ModePlan} {
		plan, err := PlanInvocation(AdapterTrae, "0.213.1", mode, ScopeOnce)
		if err != nil {
			t.Fatalf("mode %s: degradation should not be a hard error: %v", mode, err)
		}
		if plan.Route != RoutePeersPrompt || !plan.Degraded {
			t.Fatalf("mode %s must stay on Peers channel, got route=%s degraded=%v", mode, plan.Route, plan.Degraded)
		}
	}
	trusted, err := PlanInvocation(AdapterTrae, "0.213.1", ModeTrustedWorkspace, ScopeSession)
	if err != nil {
		t.Fatal(err)
	}
	if trusted.Route != RouteNativeMode || !containsArg(trusted.Args, "auto") {
		t.Fatalf("trusted should map natively to auto, got %+v", trusted)
	}
	for _, a := range trusted.Args {
		if a == "bypass_permissions" || a == "--dangerously-skip-permissions" {
			t.Fatalf("trae must never emit bypass: %v", trusted.Args)
		}
	}
}

func TestPlanInvocationVersionMismatchFailsClosed(t *testing.T) {
	plan, err := PlanInvocation(AdapterClaude, "0.9.0", ModeAcceptEdits, ScopeOnce)
	if err != nil {
		t.Fatalf("version drift should degrade, not hard error: %v", err)
	}
	if plan.Route != RoutePeersPrompt || !plan.Degraded {
		t.Fatalf("old version must fail closed to peers prompt, got %+v", plan)
	}
	if !containsArg(plan.Args, "peers") {
		t.Fatalf("expected peers prompt tool args, got %v", plan.Args)
	}

	// Malformed version also degrades rather than panics/allows.
	plan, err = PlanInvocation(AdapterClaude, "not-a-version", ModeAsk, ScopeOnce)
	if err != nil || plan.Route != RoutePeersPrompt {
		t.Fatalf("malformed version must degrade closed: plan=%+v err=%v", plan, err)
	}
}

func TestSemanticVersionCompare(t *testing.T) {
	v, err := ParseSemanticVersion("v1.2.3-beta+build")
	if err != nil {
		t.Fatal(err)
	}
	if !v.AtLeast(SemanticVersion{1, 2, 3}) || v.AtLeast(SemanticVersion{1, 3, 0}) {
		t.Fatalf("bad comparison: %+v", v)
	}
	if _, err := ParseSemanticVersion("nope"); !errors.Is(err, ErrVersionMismatch) {
		t.Fatalf("want ErrVersionMismatch, got %v", err)
	}
}

func TestParseCallbackDecisionFailClosed(t *testing.T) {
	d, err := ParseCallbackDecision(AdapterTrae, "allow", "session", "ok")
	if err != nil || d.Verdict != VerdictAllow || d.Scope != ScopeSession {
		t.Fatalf("session allow parse: %+v err=%v", d, err)
	}
	d, err = ParseCallbackDecision(AdapterClaude, "deny", "", "no")
	if err != nil || d.Verdict != VerdictDeny {
		t.Fatalf("deny parse: %+v err=%v", d, err)
	}
	// Unknown verdict must error (caller treats as ask).
	if _, err := ParseCallbackDecision(AdapterClaude, "maybe", "", ""); !errors.Is(err, ErrUnsupportedRuntime) {
		t.Fatalf("unknown verdict want ErrUnsupportedRuntime, got %v", err)
	}
	// Adapter that cannot persist workspace scope is downgraded to once.
	d, err = ParseCallbackDecision(AdapterCursor, "allow", "workspace", "")
	if err != nil || d.Scope != ScopeOnce {
		t.Fatalf("unsupported scope must downgrade to once: %+v err=%v", d, err)
	}
	// Vendor "always" maps to workspace when adapter supports it.
	d, err = ParseCallbackDecision(AdapterClaude, "allow", "always", "")
	if err != nil || d.Scope != ScopeWorkspace {
		t.Fatalf("always want workspace: %+v err=%v", d, err)
	}
}

func containsArg(args []string, want string) bool {
	for _, a := range args {
		if a == want {
			return true
		}
	}
	return false
}
