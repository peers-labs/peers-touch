package intervention

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// ErrUnsupportedRuntime is returned when an adapter/mode combination cannot be
// honored safely. Callers must fail closed (ask via the Peers channel), never
// widen to allow.
var ErrUnsupportedRuntime = errors.New("intervention: unsupported runtime capability")

// ErrVersionMismatch is returned when the detected vendor version does not meet
// the minimum verified for the requested mapping.
var ErrVersionMismatch = errors.New("intervention: runtime version mismatch")

// ApprovalRoute selects where the human decision is collected.
type ApprovalRoute string

const (
	// RouteNativeMode lets the vendor CLI enforce a permission mode itself.
	RouteNativeMode ApprovalRoute = "vendor-native-mode"
	// RoutePeersPrompt keeps the Peers prompt tool / Station channel as the
	// authority; used for unverified vendors or version drift (fail-closed).
	RoutePeersPrompt ApprovalRoute = "peers-prompt"
)

// InvocationPlan is the translated, side-effect-free launch intent.
type InvocationPlan struct {
	Adapter       AdapterID
	Version       string
	Mode          Mode
	Scope         Scope
	Args          []string
	Route         ApprovalRoute
	Degraded      bool
	DegradeReason string
	// FlagsSpecVerified means the flag vocabulary is from upstream/reference
	// knowledge; RuntimeVerified is set only after a real-binary P6 check.
	FlagsSpecVerified bool
	RuntimeVerified   bool
}

// CallbackDecision is a normalized vendor approval callback.
type CallbackDecision struct {
	Verdict Verdict
	Scope   Scope
	Reason  string
}

// PermissionRuntime is the P2 port boundary that concrete adapters
// (DIRECT_MODEL / TRAE / Claude / ...) implement. The pure package supplies the
// canonical translation; service-layer adapters own process I/O and callbacks.
type PermissionRuntime interface {
	ID() AdapterID
	Capability() AdapterCapability
	Plan(version string, mode Mode, scope Scope) (InvocationPlan, error)
	ParseCallback(verdict, scope, reason string) (CallbackDecision, error)
}

// MappedRuntime is the default table-driven implementation of PermissionRuntime.
type MappedRuntime struct{ id AdapterID }

var _ PermissionRuntime = (*MappedRuntime)(nil)

// NewMappedRuntime builds the pure mapping runtime for an adapter id.
func NewMappedRuntime(id AdapterID) *MappedRuntime { return &MappedRuntime{id: id} }

func (r *MappedRuntime) ID() AdapterID                 { return r.id }
func (r *MappedRuntime) Capability() AdapterCapability { return CapabilityFor(r.id) }
func (r *MappedRuntime) Plan(version string, mode Mode, scope Scope) (InvocationPlan, error) {
	return PlanInvocation(r.id, version, mode, scope)
}
func (r *MappedRuntime) ParseCallback(verdict, scope, reason string) (CallbackDecision, error) {
	return ParseCallbackDecision(r.id, verdict, scope, reason)
}

// SemanticVersion is a minimal major.minor.patch parser.
type SemanticVersion struct {
	Major, Minor, Patch int
}

// ParseSemanticVersion accepts "1.2.3", "v1.2.3", and trailing build suffixes.
func ParseSemanticVersion(raw string) (SemanticVersion, error) {
	s := strings.TrimSpace(strings.TrimPrefix(raw, "v"))
	if s == "" {
		return SemanticVersion{}, fmt.Errorf("%w: empty version", ErrVersionMismatch)
	}
	core := s
	if i := strings.IndexAny(s, "+-"); i > 0 {
		core = s[:i]
	}
	parts := strings.Split(core, ".")
	if len(parts) < 2 || len(parts) > 3 {
		return SemanticVersion{}, fmt.Errorf("%w: %q", ErrVersionMismatch, raw)
	}
	nums := make([]int, 3)
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return SemanticVersion{}, fmt.Errorf("%w: %q", ErrVersionMismatch, raw)
		}
		nums[i] = n
	}
	return SemanticVersion{Major: nums[0], Minor: nums[1], Patch: nums[2]}, nil
}

// AtLeast reports whether v >= min.
func (v SemanticVersion) AtLeast(min SemanticVersion) bool {
	if v.Major != min.Major {
		return v.Major > min.Major
	}
	if v.Minor != min.Minor {
		return v.Minor > min.Minor
	}
	return v.Patch >= min.Patch
}

// minNativeModeVersion is the floor at which the Claude-Code-compatible
// --permission-mode vocabulary is assumed present. Exact TRAE/Claude binary
// behavior is confirmed in P6; this floor only gates the pure translation.
var minNativeModeVersion = map[AdapterID]SemanticVersion{
	// --permission-mode has existed since the early Claude Code line; the
	// exact supported floor is re-confirmed against shipped binaries in P6.
	AdapterClaude: {1, 0, 0},
	// TRAE bridge floor is bridge-specific and verified in P6; a zero floor
	// means "no pure-kernel gate", and the real-binary check remains required.
	AdapterTrae: {0, 0, 0},
}

// vendorModeFlag maps a canonical mode to a concrete vendor --permission-mode
// value. The boolean reports whether the vendor vocabulary can express the
// mode WITHOUT weakening it. When false the caller must keep the Peers prompt
// channel as the authority instead of emitting a lossy/weaker native flag.
//
// Evidence 2026-12-24 from trae-cli 0.213.1 `exec --help`: its real enum is
// only `default | auto | bypass_permissions`. `default` already auto-runs
// in-workspace shell commands, so it is weaker than Peers ASK / ACCEPT_EDITS
// (which require shell approval), and there is no plan/read-only permission
// preset (read-only is a separate --sandbox that cannot combine with
// --permission-mode). Only TRUSTED_WORKSPACE has a safe native equivalent
// (`auto`, an auto-reviewer that still reviews on-request actions). We never
// emit bypass_permissions: the four Peers modes have no bypass posture.
func vendorModeFlag(adapter AdapterID, m Mode) (flag string, mappable bool) {
	if adapter == AdapterTrae {
		switch m {
		case ModeTrustedWorkspace:
			return "auto", true
		default:
			return "", false
		}
	}
	// Claude-Code vocabulary (also the bridge target for AdapterClaude).
	switch m {
	case ModeAsk:
		return "default", true
	case ModeAcceptEdits:
		return "acceptEdits", true
	case ModePlan:
		return "plan", true
	case ModeTrustedWorkspace:
		// Trust is expressed as acceptEdits plus an explicit allowlist; the
		// dangerous blanket bypass flag is never used.
		return "acceptEdits", true
	default:
		return "", false
	}
}

// PlanInvocation translates a canonical decision context into launch args.
//
// version may be empty for an unverified adapter. The function never returns
// bypass flags. Unsupported mode/capability is a hard error; version drift or
// unknown vendors degrade to the Peers prompt channel (fail-closed).
func PlanInvocation(adapter AdapterID, version string, mode Mode, scope Scope) (InvocationPlan, error) {
	cap := CapabilityFor(adapter)
	scope = LegacyScope(scope)
	plan := InvocationPlan{Adapter: adapter, Version: version, Mode: mode, Scope: scope}

	if !cap.SupportsMode(mode) {
		return plan, fmt.Errorf("%w: adapter %s cannot enforce mode %s", ErrUnsupportedRuntime, adapter, mode)
	}
	if !cap.SupportsScope(scope) && scope != ScopeOnce {
		return plan, fmt.Errorf("%w: adapter %s cannot honor scope %s", ErrUnsupportedRuntime, adapter, scope)
	}

	// Unknown/unverified vendor -> Peers prompt authority, ask-only.
	if adapter != AdapterClaude && adapter != AdapterTrae {
		plan.Route = RoutePeersPrompt
		plan.Degraded = true
		plan.DegradeReason = "unverified adapter; routing approval through Peers channel"
		plan.Args = []string{"--permission-prompt-tool", "peers"}
		return plan, nil
	}

	// Version gate for the native-mode vocabulary.
	if version != "" {
		v, err := ParseSemanticVersion(version)
		if err != nil {
			plan.Route = RoutePeersPrompt
			plan.Degraded = true
			plan.DegradeReason = err.Error()
			return plan, nil
		}
		if min, ok := minNativeModeVersion[adapter]; ok && min.Major > 0 && !v.AtLeast(min) {
			plan.Route = RoutePeersPrompt
			plan.Degraded = true
			plan.DegradeReason = fmt.Sprintf("version %s below minimum %d.%d.%d", version, min.Major, min.Minor, min.Patch)
			plan.Args = []string{"--permission-prompt-tool", "peers"}
			return plan, nil
		}
	}

	flag, mappable := vendorModeFlag(adapter, mode)
	if !mappable {
		// The vendor cannot express this mode without weakening it (e.g. trae
		// has no acceptEdits/plan equivalent). Keep Peers as the authority and
		// enforce the canonical decision per call.
		plan.Route = RoutePeersPrompt
		plan.Degraded = true
		plan.DegradeReason = fmt.Sprintf("%s has no lossless native flag for mode %s; Peers channel enforces", adapter, mode)
		plan.Args = []string{"--permission-prompt-tool", "peers"}
		return plan, nil
	}
	plan.Route = RouteNativeMode
	plan.FlagsSpecVerified = true
	plan.Args = []string{"--permission-mode", flag}
	if mode == ModeTrustedWorkspace && adapter == AdapterClaude {
		// Claude allowlist is supplied separately by the resource-grant layer;
		// never a blanket skip flag. trae uses its own auto-reviewer preset and
		// does not accept this --allowedTools form.
		plan.Args = append(plan.Args, "--allowedTools", "peers-workspace-allowlist")
	}
	// Scope is carried to the prompt/bridge callback, not as a launch flag.
	return plan, nil
}

// ParseCallbackDecision normalizes a vendor/bridge approval callback. Unknown
// verdicts fail closed to ASK (never silently allow).
func ParseCallbackDecision(adapter AdapterID, verdict string, scope string, reason string) (CallbackDecision, error) {
	out := CallbackDecision{Reason: reason}
	switch strings.ToLower(strings.TrimSpace(verdict)) {
	case "allow", "approved", "once", "session", "always":
		out.Verdict = VerdictAllow
	default:
		switch strings.ToLower(strings.TrimSpace(verdict)) {
		case "deny", "reject", "denied":
			out.Verdict = VerdictDeny
		default:
			return out, fmt.Errorf("%w: unknown callback verdict %q", ErrUnsupportedRuntime, verdict)
		}
	}
	switch LegacyScope(Scope(strings.ToUpper(strings.TrimSpace(scope)))) {
	case ScopeSession:
		out.Scope = ScopeSession
	case ScopeWorkspace:
		out.Scope = ScopeWorkspace
	default:
		// Vendor "always" for a project rule maps to workspace; bare once/empty
		// stays ONCE. Caller passes explicit scope when known.
		if strings.EqualFold(scope, "always") {
			out.Scope = ScopeWorkspace
		} else {
			out.Scope = ScopeOnce
		}
	}
	if !CapabilityFor(adapter).SupportsScope(out.Scope) && out.Scope != ScopeOnce {
		// Adapter cannot honor the requested persistence; downgrade to ONCE so
		// the decision still runs but no unsupported grant is stored.
		out.Scope = ScopeOnce
	}
	return out, nil
}
