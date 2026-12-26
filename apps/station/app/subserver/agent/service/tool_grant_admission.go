package service

import (
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// requestGrantScope normalizes the wire scope. Empty/unknown values are
// legacy ONCE and never create a durable grant.
func requestGrantScope(request *model.SubmitToolApprovalDecisionRequest) intervention.Scope {
	return intervention.LegacyScope(intervention.Scope(
		strings.ToUpper(strings.TrimSpace(request.GetGrantScope())),
	))
}

// NormalizePermissionMode maps the authenticated ExecuteTurnRequest
// permission_mode field into TurnConfig. Empty input stays "" so legacy
// clients keep the historical AUTO/MANUAL behavior; any non-empty unknown
// value fails closed to ASK.
func NormalizePermissionMode(raw string) string {
	return string(intervention.NormalizeMode(raw))
}

func interventionRequestFromCall(call *persistence.ToolCall, rootFallback string) (intervention.Request, error) {
	return intervention.MapToolCall(intervention.ToolCallInput{
		ID:           call.ToolCallID,
		ToolName:     call.ToolName,
		CapabilityID: call.CapabilityID,
		Arguments:    call.BoundedArguments,
		RootFallback: rootFallback,
	})
}

// persistApprovalGrantTx writes the remembered grant inside the approval
// decision transaction. It must be called only for an approved decision whose
// scope is SESSION/WORKSPACE.
//
// Two host-known fences are supported and never mixed:
//
//  1. Canonical root mode: the batch pinned WorkspaceRoot (execution
//     placement / TurnConfig). Grants carry root + prefix as before.
//  2. Opaque desktop resource mode: no root reached Station, but the device
//     declared an active ClientCapabilityResourceGrant for the call's
//     capability session. Grants bind actor/device/resource_ref + the
//     argument fingerprint; the device-side Rust runtime remains the path
//     containment boundary.
//
// Safety order (plan §3.5/§3.6): the mapped request must pass the blacklist,
// out-of-root and always-audit gates and the pure Decide kernel must not deny
// it. A refused remember scope does not undo the single-call human approval;
// only an actual store failure aborts the transaction so a Put error can never
// be silently swallowed. Missing host root AND missing/expired opaque resource
// identity fail closed: no durable grant is written, while the one-call
// approval still commits.
func persistApprovalGrantTx(
	tx *gorm.DB,
	actorID string,
	call *persistence.ToolCall,
	request *model.SubmitToolApprovalDecisionRequest,
	now time.Time,
) error {
	scope := requestGrantScope(request)
	if !request.GetApproved() || scope == intervention.ScopeOnce {
		return nil
	}

	anchor, err := toolBatchGrantAnchorTx(tx, actorID, call.ToolBatchID)
	if err != nil {
		return err
	}

	var req intervention.Request
	var deviceID string
	if strings.TrimSpace(anchor.workspaceRoot) != "" {
		// Canonical-root mode (server sandbox / managed placement). The fence
		// is host-known data captured on the batch at proposal time and is
		// never derived from model arguments.
		req, err = interventionRequestFromCall(call, anchor.workspaceRoot)
		if err != nil {
			if errors.Is(err, intervention.ErrRootUnavailable) {
				// Defensive: the batch reported a root that normalizes empty.
				return nil
			}
			// The client explicitly asked for a durable scope whose target is
			// malformed. Fail the decision rather than inventing a root or
			// downgrading the remember request.
			return invalidToolRequest("grant scope cannot be persisted: " + err.Error())
		}
		deviceID = call.TargetDeviceID
	} else {
		// Opaque desktop resource mode. The resource identity comes only from
		// the device-declared grant row, never from model arguments.
		sessionID := strings.TrimSpace(call.CapabilitySessionID)
		if sessionID == "" {
			sessionID = strings.TrimSpace(anchor.capabilitySessionID)
		}
		resource, err := activeOpaqueResourceGrantTx(
			tx, actorID, sessionID, call.CapabilityID, call.TargetDeviceID, now,
		)
		if err != nil {
			return err
		}
		if resource == nil {
			// No active opaque identity: remember cannot be anchored safely.
			// Keep the one-call human approval but write no grant.
			return nil
		}
		req, err = intervention.MapToolCall(intervention.ToolCallInput{
			ID:           call.ToolCallID,
			ToolName:     call.ToolName,
			CapabilityID: call.CapabilityID,
			Arguments:    call.BoundedArguments,
			ResourceRef:  resource.ResourceRef,
			DeviceID:     resource.DeviceID,
		})
		if err != nil {
			if errors.Is(err, intervention.ErrRootUnavailable) {
				return nil
			}
			return invalidToolRequest("grant scope cannot be persisted: " + err.Error())
		}
		// The folder identity is the deterministic permission_grant_id shared
		// across the workspace's capability resource rows. It is never derived
		// from model arguments.
		req.WorkspaceRef = strings.TrimSpace(resource.PermissionGrantID)
		deviceID = resource.DeviceID
	}

	// Blacklist, out-of-root and always-audit calls are never remembered. The
	// one-call approval remains valid, so the decision itself is not blocked.
	if !intervention.Rememberable(req) {
		return nil
	}
	if decision := intervention.Decide(req, intervention.PolicyContext{
		Mode: intervention.ModeAsk,
	}); decision.Verdict == intervention.VerdictDeny {
		return nil
	}

	// SESSION grants bind to the approving conversation; WORKSPACE grants
	// remain unbound and match across conversations under the same actor +
	// root or opaque resource identity.
	conversationID := ""
	if scope == intervention.ScopeSession {
		conversationID = strings.TrimSpace(call.ConversationID)
		if conversationID == "" {
			// Fail closed: a SESSION grant without a conversation binding
			// could only be inert, so do not write it.
			return nil
		}
	}

	// In opaque resource mode a file-family WORKSPACE grant without the
	// device-declared folder identity could only be inert (the kernel matches
	// WorkspaceRef strictly), so skip the write fail-closed while keeping the
	// one-call approval. Canonical-root mode needs no folder identity (root
	// prefix binds the grant), and shell WORKSPACE keeps the exact argv
	// fingerprint instead.
	if req.ResourceRef != "" &&
		scope == intervention.ScopeWorkspace &&
		req.Family == "file" &&
		strings.TrimSpace(req.WorkspaceRef) == "" {
		return nil
	}

	grant := intervention.BuildGrant(req, scope)
	// Reason records only the scope; arguments, paths and commands are never
	// copied into the ledger reason column.
	reason := "user approved scope=" + string(scope)
	store := persistence.NewToolGrantStore(tx)
	if _, err := store.Put(
		actorID,
		deviceID,
		request.GetDecisionId(),
		call.ToolBatchID,
		reason,
		conversationID,
		grant,
		nil,
	); err != nil {
		return internalToolError("persist tool grant", err)
	}
	return nil
}

type toolBatchGrantAnchor struct {
	workspaceRoot       string
	capabilitySessionID string
}

// toolBatchGrantAnchorTx loads the host-known workspace root and capability
// session pinned on the tool batch at proposal time. A missing batch yields
// empty values; callers must fail closed for durable remember.
func toolBatchGrantAnchorTx(tx *gorm.DB, actorID, batchID string) (toolBatchGrantAnchor, error) {
	var batch persistence.ToolBatch
	if err := tx.Select("workspace_root", "capability_session_id").
		Where("id = ? AND actor_id = ?", batchID, actorID).
		First(&batch).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return toolBatchGrantAnchor{}, nil
		}
		return toolBatchGrantAnchor{}, internalToolError("load tool batch grant anchor", err)
	}
	return toolBatchGrantAnchor{
		workspaceRoot:       strings.TrimSpace(batch.WorkspaceRoot),
		capabilitySessionID: strings.TrimSpace(batch.CapabilitySessionID),
	}, nil
}

// activeOpaqueResourceGrantTx loads the non-expired resource grant a device
// declared for one capability session. A missing/expired row or a device
// mismatch returns nil so durable remember fails closed without aborting the
// one-call approval; only real storage errors are returned.
func activeOpaqueResourceGrantTx(
	tx *gorm.DB,
	actorID, sessionID, capabilityID, expectedDeviceID string,
	now time.Time,
) (*persistence.ClientCapabilityResourceGrant, error) {
	if strings.TrimSpace(sessionID) == "" ||
		strings.TrimSpace(capabilityID) == "" ||
		strings.TrimSpace(actorID) == "" {
		return nil, nil
	}
	var row persistence.ClientCapabilityResourceGrant
	err := tx.
		Where(
			"session_id = ? AND capability_id = ? AND actor_id = ? AND expires_at > ?",
			sessionID, capabilityID, actorID, now,
		).
		First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, internalToolError("load active capability resource grant", err)
	}
	if expectedDeviceID != "" && row.DeviceID != expectedDeviceID {
		return nil, nil
	}
	return &row, nil
}

// interventionAdmissionTx loads the grants applicable to the proposed call
// and runs the pure intervention kernel at the unique pre-execution
// admission point. It returns the full Decision so the caller can distinguish
// a persisted grant match (MatchedGrantID) from a mode-derived allow.
//
// mapped=false means the call is not a grantable file/shell intervention
// request (unsupported family, missing host root/resource identity, invalid
// arguments); the caller must retain the policy-based branch instead of
// inventing a decision. Load failures propagate as internal errors; mapping
// failures stay fail-closed to the existing manual policy.
func interventionAdmissionTx(
	tx *gorm.DB,
	actorID, rootFallback, conversationID string,
	resourceRef *model.ClientResourceRef,
	call AuthorizedToolProposal,
	boundedArguments []byte,
	now time.Time,
	mode intervention.Mode,
) (decision intervention.Decision, mapped bool, err error) {
	input := intervention.ToolCallInput{
		ID:           call.ToolCallID,
		ToolName:     call.ToolName,
		CapabilityID: call.CapabilityID,
		Arguments:    boundedArguments,
		RootFallback: rootFallback,
	}
	if strings.TrimSpace(rootFallback) == "" && resourceRef != nil {
		input.ResourceRef = resourceRef.GetResourceRef()
		input.DeviceID = resourceRef.GetDeviceId()
	}
	req, mapErr := intervention.MapToolCall(input)
	if mapErr != nil {
		// Missing host root/resource identity, unsupported family or invalid
		// arguments: never match a grant or mode from model-supplied root
		// fields. The caller falls back to binding policy (MANUAL waits).
		return intervention.Decision{}, false, nil
	}
	if req.ResourceRef != "" {
		// Folder identity is the deterministic permission_grant_id shared by
		// all capabilities of the device workspace; it comes from the
		// device-declared reference, never from model arguments.
		req.WorkspaceRef = strings.TrimSpace(resourceRef.GetPermissionGrantId())
	}

	store := persistence.NewToolGrantStore(tx)
	var rows []persistence.AgentToolGrant
	if req.ResourceRef != "" {
		// Exact resource rows keep SESSION and shell semantics (resource_ref +
		// fingerprint); folder WORKSPACE rows are loaded by the shared
		// permission_grant_id because their resource_ref differs per
		// capability. Merge and de-duplicate before adjudication.
		resourceRows, resourceErr := store.ActiveForResource(
			actorID, req.DeviceID, req.ResourceRef, conversationID, now,
		)
		if resourceErr != nil {
			return intervention.Decision{}, false, internalToolError("load active tool grants", resourceErr)
		}
		workspaceRows, workspaceErr := store.ActiveForWorkspace(
			actorID, req.DeviceID, req.WorkspaceRef, conversationID, now,
		)
		if workspaceErr != nil {
			return intervention.Decision{}, false, internalToolError("load active workspace tool grants", workspaceErr)
		}
		rows = mergeToolGrantRows(resourceRows, workspaceRows)
	} else {
		rows, err = store.ActiveForRoot(actorID, req.Root, conversationID, now)
		if err != nil {
			return intervention.Decision{}, false, internalToolError("load active tool grants", err)
		}
	}
	grants := make([]intervention.Grant, 0, len(rows))
	grantIDs := make(map[int]string, len(rows))
	for index, row := range rows {
		grants = append(grants, row.ToDomain())
		grantIDs[index] = row.ID
	}

	decision = intervention.Decide(req, intervention.PolicyContext{
		Mode:     mode,
		Grants:   grants,
		GrantIDs: grantIDs,
	})
	return decision, true, nil
}

// mergeToolGrantRows combines exact-resource and folder-level grant rows,
// de-duplicating by row id (a folder WORKSPACE row anchored to the requesting
// capability's resource_ref is returned by both lookups). Order follows the
// exact-resource result then the workspace result; the pure kernel only needs
// an ordered candidate list.
func mergeToolGrantRows(
	resourceRows, workspaceRows []persistence.AgentToolGrant,
) []persistence.AgentToolGrant {
	merged := make([]persistence.AgentToolGrant, 0, len(resourceRows)+len(workspaceRows))
	seen := make(map[string]struct{}, len(resourceRows)+len(workspaceRows))
	for _, row := range append(append([]persistence.AgentToolGrant{}, resourceRows...), workspaceRows...) {
		if _, ok := seen[row.ID]; ok {
			continue
		}
		seen[row.ID] = struct{}{}
		merged = append(merged, row)
	}
	return merged
}
