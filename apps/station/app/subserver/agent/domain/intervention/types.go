// Package intervention is the Station-side pure decision kernel for the
// long-term local tool default-access and permission-mode alignment
// (docs/architecture/domains/agent/execution-plans/
//
//	20261223-local-tool-default-access-and-permission-modes.md §3.6).
//
// It is deliberately framework/storage free: the same adjudication semantics
// are used by the Station dispatch path and mirrored by the P0 prototype. The
// fixed adjudication order is a safety contract and must not be reordered:
//
//	security blacklist -> boundary/path audit -> grants -> mode policy -> default ask
//
// Blacklist and out-of-root containment can never be relaxed by a mode, a
// grant, or a human allow. Callers persist grants and perform I/O; this
// package only computes decisions.
package intervention

// Mode is the effective permission posture for a turn or canonical workspace
// root. The string values mirror the proto enum names so mapping is trivial.
type Mode string

const (
	// ModeAsk asks before every non-read action (the safest interactive mode).
	ModeAsk Mode = "ASK"
	// ModeAcceptEdits auto-allows in-root file writes/edits; shell still asks.
	ModeAcceptEdits Mode = "ACCEPT_EDITS"
	// ModeTrustedWorkspace auto-allows in-root edits and allowlisted commands.
	ModeTrustedWorkspace Mode = "TRUSTED_WORKSPACE"
	// ModePlan is read-only until the plan is approved.
	ModePlan Mode = "PLAN"
)

// Scope is how long a remembered grant lives. ScopeOnce is the legacy default:
// older clients that omit a scope must behave exactly as a single-call allow.
type Scope string

const (
	ScopeOnce      Scope = "ONCE"
	ScopeSession   Scope = "SESSION"
	ScopeWorkspace Scope = "WORKSPACE"
)

// Verdict is the adjudication outcome.
type Verdict string

const (
	VerdictAllow Verdict = "ALLOW"
	VerdictAsk   Verdict = "ASK"
	VerdictDeny  Verdict = "DENY"
)

// RuntimeKind distinguishes the Station-authoritative direct model from an
// external CLI agent bridge.
type RuntimeKind string

const (
	RuntimeDirectModel RuntimeKind = "DIRECT_MODEL"
	RuntimeExternalCLI RuntimeKind = "EXTERNAL_CLI"
)

// AdapterID identifies a concrete runtime adapter for capability gating.
type AdapterID string

const (
	AdapterDirectModel AdapterID = "direct-model"
	AdapterTrae        AdapterID = "trae"
	AdapterClaude      AdapterID = "claude"
	AdapterCodex       AdapterID = "codex"
	AdapterCursor      AdapterID = "cursor"
	AdapterOpenCode    AdapterID = "opencode"
)

// BodyKind classifies the call payload for policy and presentation.
type BodyKind string

const (
	BodyWrite BodyKind = "write"
	BodyEdit  BodyKind = "edit"
	BodyRead  BodyKind = "read"
	BodyShell BodyKind = "shell"
)

// RiskClass is the containment/security classification of a call.
type RiskClass string

const (
	RiskNormal    RiskClass = "normal"
	RiskOutOfRoot RiskClass = "out_of_root"
	RiskBlacklist RiskClass = "blacklist"
)

// AuditPolicy is the strictness level contributed by a dynamic audit
// (path/command). Higher wins when several audits apply.
type AuditPolicy int

const (
	AuditNever    AuditPolicy = 0 // auto-execute
	AuditRequired AuditPolicy = 1 // ask
	AuditAlways   AuditPolicy = 2 // always ask / never remembered
)

// Audit is a caller-supplied dynamic path/command audit result.
type Audit struct {
	Policy AuditPolicy
	// Reason is recorded for evidence/UI and must never carry secrets.
	Reason string
}

// Request is the normalized, side-effect-free description of one tool call.
type Request struct {
	ID          string
	BatchID     string
	Ordinal     int
	Capability  string
	Family      string // "file" | "shell"
	Body        BodyKind
	Runtime     RuntimeKind
	Adapter     AdapterID
	Source      string // peers_capability | cli_builtin | mcp
	Root        string // canonical authorized workspace root (display form)
	Path        string // target path for file calls
	Command     string // raw command for shell calls
	Allowlisted bool   // command is on the workspace allowlist
	Risk        RiskClass
	// BlacklistRule is set when the caller already classified a blacklist hit.
	BlacklistRule string
	// Audits are dynamic path/command audits; the strictest wins.
	Audits []Audit
	// ScopeOptions are the scopes the runtime adapter can honor for this call.
	ScopeOptions []Scope
	// Rememberable is false for credential/always-audit/blacklist calls.
	Rememberable bool
	// ResourceRef is the opaque device-local workspace identity declared by
	// the desktop worker (agent_client_capability_resource_grants.resource_ref).
	// Non-empty selects opaque-resource mode: Station never learns the
	// canonical local root and cannot perform lexical prefix containment, so
	// grants match on resource identity plus the argument fingerprint only.
	// The device-side runtime (Rust) remains the hard realpath containment
	// boundary. ResourceRef is never derived from model arguments.
	ResourceRef string
	// Destructive marks a file operation that removes, renames or moves user
	// data (delete/remove/rename/move). Modes that auto-allow ordinary
	// write/edit (ACCEPT_EDITS) and even TRUSTED_WORKSPACE must keep asking
	// for destructive calls; only an explicit remembered grant or a human
	// decision can cover them. PLAN denies them as ordinary writes.
	Destructive bool
	// DeviceID is the authenticated device that owns ResourceRef.
	DeviceID string
	// WorkspaceRef is the folder-level identity shared by every capability
	// resource grant of one device workspace: the deterministic
	// permission_grant_id stored on agent_client_capability_resource_grants.
	// It is populated only by the host from the device-declared grant row, never
	// from model arguments. File-family WORKSPACE grants match on this identity
	// alone; SESSION and shell grants keep the exact resource_ref + fingerprint
	// domain. Empty means no folder identity is available (fail-closed).
	WorkspaceRef string
}

// Grant is a persisted remembered authorization. It never widens Root.
type Grant struct {
	Scope       Scope
	Family      string // file | shell
	Root        string
	Prefix      string // file: normalized directory prefix; shell: argv fingerprint
	Fingerprint string
	Capability  string
	// ResourceRef/DeviceID bind an opaque desktop resource-scoped grant. When
	// ResourceRef is non-empty the grant is opaque mode: Root/Prefix are empty
	// and Fingerprint is the argument fingerprint (hashed file target or full
	// argv). Such a grant never matches a canonical-root request or another
	// resource identity.
	ResourceRef string
	DeviceID    string
	// WorkspaceRef binds an opaque file-family WORKSPACE grant to the folder
	// identity (permission_grant_id shared across capabilities of one
	// workspace). When non-empty, matching ignores capability, resource_ref and
	// the target fingerprint and covers every file tool under that folder on
	// the same device. SESSION grants and shell grants leave it empty and keep
	// the exact resource_ref + argument-fingerprint domain.
	WorkspaceRef string
	// Revoked grants are ignored but retained for audit.
	Revoked bool
}

// Decision is the pure result of Decide.
type Decision struct {
	Verdict Verdict
	// ReasonCode is a stable machine-readable code for logs/evidence.
	ReasonCode string
	// StrictestAudit is the winning audit policy, if any.
	StrictestAudit AuditPolicy
	// MatchedGrantID is populated when a persisted grant produced ALLOW.
	MatchedGrantID string
	// BlacklistRule is echoed when denied by the security blacklist.
	BlacklistRule string
}

// PolicyContext is the mutable posture and current grants.
type PolicyContext struct {
	Mode   Mode
	Grants []Grant
	// GrantIDs maps a grant's identity for evidence; optional in pure core.
	GrantIDs map[int]string
}
