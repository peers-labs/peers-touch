package intervention

import (
	"crypto/sha256"
	"encoding/hex"
	"path"
	"regexp"
	"strings"
)

// NormalizePath trims a trailing slash and cleans lexical components without
// touching the filesystem. The root containment check is intentionally lexical
// in the pure kernel; the host performs the authoritative realpath audit in P3.
func NormalizePath(p string) string {
	if p == "" {
		return ""
	}
	return path.Clean(strings.TrimSpace(p))
}

// ParentDir returns the parent directory of a file path.
func ParentDir(p string) string {
	n := NormalizePath(p)
	if n == "/" || n == "" {
		return n
	}
	return path.Dir(n)
}

// IsInsideRoot reports whether target is root or a lexical descendant of root.
// A grant can never use this to enlarge the authorized root: callers compare
// grant.Root to request.Root before calling.
func IsInsideRoot(root, target string) bool {
	r := NormalizePath(root)
	t := NormalizePath(target)
	if r == "" || t == "" {
		return false
	}
	if r == "/" {
		return strings.HasPrefix(t, "/")
	}
	return t == r || strings.HasPrefix(t, r+"/")
}

var (
	// destructiveRootRm matches rm -rf /, rm -fr /, --no-preserve-root forms.
	destructiveRootRm = regexp.MustCompile(`(?i)rm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive\s+--force|--no-preserve-root)[^\n;|&]*\s/(?:\s|$)`)
	rmRootAny         = regexp.MustCompile(`(?i)rm\s+-[a-z]*rf?\s+/(?:\s|$)`)
	mkfsPattern       = regexp.MustCompile(`(?i)\bmkfs\.`)
	ddDevicePattern   = regexp.MustCompile(`(?i)dd\s+if=[^\s]+\s+of=/dev/`)
	// pipeToShellPattern matches download/decode piped directly into an
	// interpreter (`curl ... | sh`, `wget -qO- ... | bash`,
	// `base64 -d ... | sh`). P5 requires this class to be un-rememberable
	// and never coverable by a shell grant regardless of mode/scope.
	pipeToShellPattern = regexp.MustCompile(`(?i)(?:curl|wget|base64)\b[^\n;|&]*\|\s*(?:sudo\s+)?(?:[A-Za-z0-9_./-]*?)(?:bash|sh|zsh|dash|fish)\b`)
	credentialPath     = regexp.MustCompile(`(^|/)\.ssh/(id_[^/]+|authorized_keys|config)(/|$)`)
)

// DefaultBlacklistRule returns the stable rule id for a call, or "" when the
// call does not hit the security blacklist. The caller-supplied RiskBlacklist
// classification is honored first so dynamic audits can force a block.
func DefaultBlacklistRule(req Request) string {
	if req.Risk == RiskBlacklist {
		if strings.TrimSpace(req.BlacklistRule) != "" {
			return req.BlacklistRule
		}
		return "security-blacklist"
	}
	if req.Body == BodyShell && req.Command != "" {
		cmd := normalizeCommand(req.Command)
		if destructiveRootRm.MatchString(cmd) || rmRootAny.MatchString(cmd) {
			return "destructive_system_command"
		}
		if mkfsPattern.MatchString(cmd) || ddDevicePattern.MatchString(cmd) {
			return "destructive_device_command"
		}
		if pipeToShellPattern.MatchString(cmd) {
			return "pipe_to_shell"
		}
	}
	if req.Path != "" && credentialPath.MatchString(NormalizePath(req.Path)) {
		return "credential_file"
	}
	return ""
}

func normalizeCommand(command string) string {
	return strings.Join(strings.Fields(command), " ")
}

var envAssignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)

// CommandFingerprint returns the full order-sensitive argv (whitespace
// normalized, volatile leading env assignments stripped) used to match
// remembered shell commands. P5 security contract (plan §9.2): a remembered
// command matches only the exact argv; positional arguments, flags, pipes and
// redirects are all part of the fingerprint, so `pnpm vitest run foo` never
// covers `pnpm vitest run bar`, `... | tee out` or `... > out`. The host
// command audit remains authoritative for shell metacharacter semantics;
// lexical inequality is fail-closed (re-ask), never fail-open.
func CommandFingerprint(command string) string {
	tokens := strings.Fields(command)
	kept := make([]string, 0, len(tokens))
	for _, tok := range tokens {
		if envAssignment.MatchString(tok) {
			continue
		}
		kept = append(kept, tok)
	}
	return strings.Join(kept, " ")
}

// FileTargetFingerprint hashes the lexically normalized file target for an
// opaque-resource grant. Station cannot verify a local canonical prefix
// behind the opaque resource_ref, so the target is stored as a one-way
// fingerprint rather than a plaintext path and matching is exact. The device
// still performs the authoritative realpath containment against its
// registered locator; this fingerprint only decides whether Station may
// pre-authorize the same argument shape.
func FileTargetFingerprint(target string) string {
	normalized := NormalizePath(target)
	if normalized == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(normalized))
	return "filefp-" + hex.EncodeToString(sum[:])
}

// grantCoversRequest reports whether a grant authorizes this exact call
// family. Canonical-root grants match inside the same host-known root;
// opaque-resource SESSION grants and shell grants match only the same resource
// identity, device, capability and argument fingerprint; opaque file-family
// WORKSPACE grants match the shared folder identity (WorkspaceRef) on the same
// device and ignore capability, resource_ref and the concrete target. Neither
// mode ever crosses roots, devices or folder identities.
func grantCoversRequest(req Request, grant Grant) bool {
	if grant.Revoked {
		return false
	}
	// Only durable scopes cover later calls. ONCE (and any empty/unknown scope
	// from a legacy client/row) is single-call by contract and must never
	// authorize a subsequent request, even if its prefix/fingerprint matches.
	switch grant.Scope {
	case ScopeSession, ScopeWorkspace:
	default:
		return false
	}
	// Lowest-level fail-closed guard: a remembered grant can never cover an
	// absolute security boundary even if its fingerprint/prefix matches.
	if DefaultBlacklistRule(req) != "" || req.Risk == RiskBlacklist || req.Risk == RiskOutOfRoot {
		return false
	}
	if grant.Family != req.Family {
		return false
	}
	// Folder-level opaque WORKSPACE grants precede the capability equality
	// guard by design: resource_ref hashes include the capability, so the same
	// workspace produces a distinct resource_ref per capability while sharing
	// permission_grant_id. The authorization domain is folder identity +
	// device; family is already checked, so only file calls reach this branch.
	if grant.Scope == ScopeWorkspace && grant.WorkspaceRef != "" {
		if req.WorkspaceRef == "" || req.WorkspaceRef != grant.WorkspaceRef {
			return false
		}
		if grant.DeviceID == "" || grant.DeviceID != req.DeviceID {
			return false
		}
		return true
	}
	// New grants always carry the tool capability. Require equality for those;
	// legacy/raw rows with an empty capability are governed by family + root +
	// prefix/fingerprint alone so existing persisted rows keep matching.
	if grant.Capability != "" && grant.Capability != req.Capability {
		return false
	}
	// Opaque desktop resource mode: the canonical root never reached
	// Station, so there is no root/prefix comparison. Identity, device and
	// the exact argument fingerprint are the authorization domain; the
	// device-side runtime is the path-containment hard boundary.
	if grant.ResourceRef != "" {
		if req.ResourceRef == "" || req.ResourceRef != grant.ResourceRef {
			return false
		}
		if grant.DeviceID == "" || grant.DeviceID != req.DeviceID {
			return false
		}
		switch req.Family {
		case "file":
			if req.Path == "" || grant.Fingerprint == "" {
				return false
			}
			return grant.Fingerprint == FileTargetFingerprint(req.Path)
		case "shell":
			if req.Command == "" || grant.Fingerprint == "" {
				return false
			}
			return CommandFingerprint(req.Command) == grant.Fingerprint
		default:
			return false
		}
	}
	if NormalizePath(grant.Root) != NormalizePath(req.Root) {
		return false
	}
	switch req.Family {
	case "file":
		if req.Path == "" || grant.Prefix == "" {
			return false
		}
		return IsInsideRoot(grant.Prefix, req.Path)
	case "shell":
		if req.Command == "" || grant.Fingerprint == "" {
			return false
		}
		return CommandFingerprint(req.Command) == grant.Fingerprint
	default:
		return false
	}
}

// FindMatchingGrant returns the first non-revoked covering grant and its index.
func FindMatchingGrant(req Request, grants []Grant) (Grant, int, bool) {
	for i, g := range grants {
		if grantCoversRequest(req, g) {
			return g, i, true
		}
	}
	return Grant{}, -1, false
}

// StrictestAudit returns the highest audit policy (Always > Required > Never).
func StrictestAudit(audits []Audit) AuditPolicy {
	strictest := AuditNever
	for _, a := range audits {
		if a.Policy > strictest {
			strictest = a.Policy
		}
	}
	return strictest
}

// Decide is the pure adjudication entry point. See package comment for order.
func Decide(req Request, ctx PolicyContext) Decision {
	// 1. Security blacklist is absolute and first.
	if rule := DefaultBlacklistRule(req); rule != "" {
		return Decision{Verdict: VerdictDeny, ReasonCode: "security_blacklist", BlacklistRule: rule}
	}

	// 2. Boundary containment. Out-of-root writes are hard denials; out-of-root
	// reads may still be answered by an explicit single-call human decision.
	if req.Risk == RiskOutOfRoot {
		if req.Body != BodyRead {
			return Decision{Verdict: VerdictDeny, ReasonCode: "out_of_root_write"}
		}
		return Decision{Verdict: VerdictAsk, ReasonCode: "out_of_root_read"}
	}

	// Dynamic audits: an "always" audit forces ask and forbids remember; a
	// "required" audit asks. Both are evaluated before grants so a grant can
	// never silence a stricter audit (the fixed order is audit -> grant, and
	// strictest wins). P5: an untrusted or remembered scope cannot cover an
	// audited/privileged call.
	strictest := StrictestAudit(req.Audits)
	if strictest == AuditAlways {
		return Decision{Verdict: VerdictAsk, ReasonCode: "audit_always", StrictestAudit: strictest}
	}
	if strictest == AuditRequired {
		return Decision{Verdict: VerdictAsk, ReasonCode: "audit_required", StrictestAudit: strictest}
	}

	// 3. Existing grants.
	if _, idx, ok := FindMatchingGrant(req, ctx.Grants); ok {
		id := ""
		if ctx.GrantIDs != nil {
			id = ctx.GrantIDs[idx]
		}
		return Decision{Verdict: VerdictAllow, ReasonCode: "grant_match", MatchedGrantID: id, StrictestAudit: strictest}
	}

	// 4. Mode policy. Mode-derived auto-allow reasons use the stable
	// permission_mode_* prefix so admission evidence can never be confused
	// with a persisted grant match (MatchedGrantID stays empty).
	//
	// Destructive file operations (delete/remove/rename/move) are never
	// auto-allowed by a relaxed mode: every non-PLAN posture asks. PLAN
	// reaches its write denial below. Explicit grants were already evaluated
	// above and remain the only remembered allowance.
	if req.Destructive && ctx.Mode != ModePlan {
		return Decision{Verdict: VerdictAsk, ReasonCode: "permission_mode_destructive_ask"}
	}
	switch ctx.Mode {
	case ModePlan:
		if req.Body == BodyRead {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_plan_read"}
		}
		return Decision{Verdict: VerdictDeny, ReasonCode: "permission_mode_plan_write_denied"}
	case ModeAcceptEdits:
		if req.Body == BodyWrite || req.Body == BodyEdit {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_accept_edits"}
		}
		if req.Body == BodyRead && req.Risk == RiskNormal {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_root_read"}
		}
		if req.Body == BodyShell && req.Allowlisted {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_allowlist_command"}
		}
		return Decision{Verdict: VerdictAsk, ReasonCode: "permission_mode_ask"}
	case ModeTrustedWorkspace:
		if req.Body == BodyWrite || req.Body == BodyEdit || req.Body == BodyRead {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_trusted_workspace"}
		}
		if req.Body == BodyShell && req.Allowlisted {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_allowlist_command"}
		}
		return Decision{Verdict: VerdictAsk, ReasonCode: "permission_mode_ask"}
	case ModeAsk, "":
		// Root-scoped reads do not interrupt in the ask posture either.
		if req.Body == BodyRead && req.Risk == RiskNormal {
			return Decision{Verdict: VerdictAllow, ReasonCode: "permission_mode_root_read"}
		}
		return Decision{Verdict: VerdictAsk, ReasonCode: "permission_mode_ask"}
	default:
		return Decision{Verdict: VerdictAsk, ReasonCode: "permission_mode_unknown_ask"}
	}
}

// NormalizeMode maps a wire permission_mode value to the kernel vocabulary.
// Empty input returns "" as the legacy sentinel: old clients that omit the
// field must keep the exact pre-mode AUTO/MANUAL behavior. Any non-empty
// unknown value fails closed to ModeAsk. Values are case/whitespace
// tolerant so lower-case client encodings still map.
func NormalizeMode(raw string) Mode {
	switch strings.ToUpper(strings.TrimSpace(raw)) {
	case "":
		return ""
	case string(ModeAsk):
		return ModeAsk
	case string(ModeAcceptEdits):
		return ModeAcceptEdits
	case string(ModeTrustedWorkspace):
		return ModeTrustedWorkspace
	case string(ModePlan):
		return ModePlan
	default:
		return ModeAsk
	}
}

// BuildGrant constructs the grant produced by a remember decision. A WORKSPACE
// grant trusts the canonical root; a SESSION grant is scoped to the closest
// resource prefix (file parent directory / shell fingerprint). In opaque
// resource mode the grant binds resource identity + device + exact argument
// fingerprint and carries no root/prefix, except file-family WORKSPACE, which
// binds the shared folder identity (WorkspaceRef) and stores no target
// fingerprint. Shell WORKSPACE stays on the exact argv fingerprint.
func BuildGrant(req Request, scope Scope) Grant {
	g := Grant{Scope: scope, Family: req.Family, Capability: req.Capability}
	if req.ResourceRef != "" {
		// Opaque resource mode: never persist a canonical root or a lexical
		// prefix Station cannot verify. The device remains the containment
		// authority; the opaque identity/fingerprint only decide Station-side
		// pre-authorization.
		g.ResourceRef = req.ResourceRef
		g.DeviceID = req.DeviceID
		switch {
		case req.Family == "file" && scope == ScopeWorkspace && req.WorkspaceRef != "":
			// Folder-level grant: the same permission_grant_id spans every
			// capability resource_ref under the workspace, so no per-target
			// fingerprint is stored.
			g.WorkspaceRef = req.WorkspaceRef
		case req.Family == "file":
			g.Fingerprint = FileTargetFingerprint(req.Path)
		default:
			g.Fingerprint = CommandFingerprint(req.Command)
		}
		return g
	}
	g.Root = NormalizePath(req.Root)
	if req.Family == "file" {
		if scope == ScopeWorkspace {
			g.Prefix = NormalizePath(req.Root)
		} else {
			g.Prefix = ParentDir(req.Path)
		}
		return g
	}
	g.Fingerprint = CommandFingerprint(req.Command)
	return g
}

// Rememberable reports whether a call may produce a remembered grant. It is
// the server-side guard mirroring the UI gate: blacklist, always-audit,
// credential forms and out-of-root calls are never remembered.
func Rememberable(req Request) bool {
	if DefaultBlacklistRule(req) != "" {
		return false
	}
	if req.Risk == RiskOutOfRoot {
		return false
	}
	if StrictestAudit(req.Audits) == AuditAlways {
		return false
	}
	return req.Rememberable
}

// LegacyScope normalizes an omitted/unknown scope to ONCE. Old clients do not
// send scope; they must keep single-call semantics.
func LegacyScope(scope Scope) Scope {
	switch scope {
	case ScopeSession, ScopeWorkspace:
		return scope
	case ScopeOnce:
		return ScopeOnce
	default:
		return ScopeOnce
	}
}
