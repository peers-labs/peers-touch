package intervention

// CoverageDecision records that a sibling was settled by a remember grant.
type CoverageDecision struct {
	RequestID          string
	Verdict            Verdict
	Scope              Scope
	CoveredByRequestID string
}

// BatchCoverage is the result of re-auditing undecided siblings after a
// remember choice. Covered siblings are allowed; every uncovered sibling stays
// pending (fail-closed). Blacklist and out-of-root siblings are never covered.
type BatchCoverage struct {
	Grants     []Grant
	Decisions  map[string]CoverageDecision
	CoveredIDs []string
}

// CoverBatchSiblings re-audits the batch after requestID was remembered with
// scope. existingGrants are retained. The source call itself is not included
// in the coverage decisions.
func CoverBatchSiblings(batch []Request, requestID string, scope Scope, existingGrants []Grant) BatchCoverage {
	out := BatchCoverage{Grants: append([]Grant(nil), existingGrants...), Decisions: map[string]CoverageDecision{}}
	// ONCE is single-call by contract and must never be upgraded into a
	// remembered grant or batch coverage; empty/unknown scopes normalize to
	// ONCE (legacy clients) and therefore cannot cover siblings either.
	scope = LegacyScope(scope)
	if scope == ScopeOnce {
		return out
	}
	var source *Request
	for i := range batch {
		if batch[i].ID == requestID {
			source = &batch[i]
			break
		}
	}
	if source == nil {
		return out
	}
	grant := BuildGrant(*source, scope)
	out.Grants = append(out.Grants, grant)

	for _, sibling := range batch {
		if sibling.ID == source.ID {
			continue
		}
		if !grantCoversRequest(sibling, grant) {
			continue
		}
		// Defense in depth: even a covering grant must not relax an absolute
		// security boundary or any non-never audit (required/always), which
		// covers privilege-escalation and other dynamic host audits.
		if DefaultBlacklistRule(sibling) != "" || sibling.Risk == RiskOutOfRoot {
			continue
		}
		if StrictestAudit(sibling.Audits) != AuditNever {
			continue
		}
		out.Decisions[sibling.ID] = CoverageDecision{
			RequestID:          sibling.ID,
			Verdict:            VerdictAllow,
			Scope:              grant.Scope,
			CoveredByRequestID: source.ID,
		}
		out.CoveredIDs = append(out.CoveredIDs, sibling.ID)
	}
	return out
}
