package intervention

// AdapterCapability describes what a runtime adapter can actually enforce.
// The matrix is the P2 RuntimeCapabilityMatrix source of truth; unknown or
// unverified adapters fail closed to the Peers channel with Ask + ONCE only.
type AdapterCapability struct {
	ID              AdapterID
	Modes           []Mode
	Scopes          []Scope
	CanReportReason bool
	// Verified means real-vendor capability was checked against a shipped
	// version. Unverified adapters must not advertise stronger guarantees.
	Verified bool
}

var adapterMatrix = map[AdapterID]AdapterCapability{
	AdapterDirectModel: {
		ID:              AdapterDirectModel,
		Modes:           []Mode{ModeAsk, ModeAcceptEdits, ModeTrustedWorkspace, ModePlan},
		Scopes:          []Scope{ScopeOnce, ScopeSession, ScopeWorkspace},
		CanReportReason: true, Verified: true,
	},
	AdapterTrae: {
		ID: AdapterTrae,
		// Tier-1 official bridge maps all four postures; scope/reason
		// callback verified in P2 against the shipped bridge.
		Modes:           []Mode{ModeAsk, ModeAcceptEdits, ModeTrustedWorkspace, ModePlan},
		Scopes:          []Scope{ScopeOnce, ScopeSession, ScopeWorkspace},
		CanReportReason: true, Verified: true,
	},
	AdapterClaude: {
		ID:              AdapterClaude,
		Modes:           []Mode{ModeAsk, ModeAcceptEdits, ModeTrustedWorkspace, ModePlan},
		Scopes:          []Scope{ScopeOnce, ScopeSession, ScopeWorkspace},
		CanReportReason: true, Verified: true,
	},
	AdapterCodex: {
		ID: AdapterCodex,
		// Conservative tier-2 mapping: bypass-style workspace trust is not
		// promised until the vendor scope callback is verified.
		Modes:           []Mode{ModeAsk, ModeAcceptEdits, ModePlan},
		Scopes:          []Scope{ScopeOnce, ScopeSession},
		CanReportReason: true, Verified: false,
	},
	AdapterCursor: {
		ID: AdapterCursor,
		// Unverified vendor: only the Peers channel fence plus ask/plan.
		Modes:           []Mode{ModeAsk, ModePlan},
		Scopes:          []Scope{ScopeOnce},
		CanReportReason: false, Verified: false,
	},
	AdapterOpenCode: {
		ID: AdapterOpenCode,
		// OpenCode is rule/once/always driven; map to ask + accept edits via
		// Peers-side rules until a native mode bridge is verified.
		Modes:           []Mode{ModeAsk, ModeAcceptEdits, ModePlan},
		Scopes:          []Scope{ScopeOnce, ScopeSession},
		CanReportReason: true, Verified: false,
	},
}

// CapabilityFor returns the matrix entry. Unknown adapters get a fail-closed
// capability (ask + once, unverified).
func CapabilityFor(id AdapterID) AdapterCapability {
	if c, ok := adapterMatrix[id]; ok {
		return c
	}
	return AdapterCapability{
		ID: id, Modes: []Mode{ModeAsk}, Scopes: []Scope{ScopeOnce},
		CanReportReason: false, Verified: false,
	}
}

// SupportsMode reports whether the adapter can enforce the mode.
func (c AdapterCapability) SupportsMode(m Mode) bool {
	for _, candidate := range c.Modes {
		if candidate == m {
			return true
		}
	}
	return false
}

// SupportsScope reports whether the adapter can honor the grant scope.
func (c AdapterCapability) SupportsScope(s Scope) bool {
	for _, candidate := range c.Scopes {
		if candidate == s {
			return true
		}
	}
	return false
}
