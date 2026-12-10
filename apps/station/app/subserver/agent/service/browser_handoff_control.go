package service

import (
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func nextBrowserControlLeaseVersion(source, target uint64) (uint64, error) {
	version := max(source, target)
	if version == ^uint64(0) {
		return 0, invalidToolState("browser control lease version is exhausted")
	}
	return version + 1, nil
}

func (s *BrowserSessionService) updateRetainedControlTx(tx *gorm.DB, actorID string, original *persistence.BrowserSession,
	req *model.UpdateBrowserSessionRequest, saved *persistence.BrowserSession,
) error {
	// Retained control never locks or mutates a historical Turn.
	if _, err := s.ownedConversationTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, original.ConversationID); err != nil {
		return err
	}
	row, err := s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, original.ID)
	if err != nil {
		return err
	}
	receipts, err := browserControlReceipts(row, s.now())
	if err != nil {
		return err
	}
	if receipt := browserControlReceiptFor(receipts, req); receipt != nil {
		canonical, err := s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, receipt.SessionId)
		if err != nil {
			return err
		}
		handoff := browserHandoff(canonical)
		if canonical.DeviceID != row.DeviceID || canonical.ConversationID != row.ConversationID ||
			canonical.Status != browserStatusActive || canonical.LeaseVersion != receipt.LeaseVersion ||
			handoff == nil || !proto.Equal(handoff, receipt.Handoff) {
			return invalidToolState("committed retained control has been superseded")
		}
		*saved = *canonical
		return nil
	}
	intent, err := browserIntentControlExpected(row, req)
	if err != nil {
		return err
	}
	if intent == nil || intent.Source.GetRetained() == nil ||
		intent.DecisionOwner != model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER ||
		!row.ReservationActive || row.LeaseVersion != req.ExpectedLeaseVersion {
		return invalidToolState("retained browser reservation changed")
	}
	if err := browserConversationIdleTx(tx, row.ConversationID); err != nil {
		return err
	}
	if err := s.reconcileBrowserIntentTx(tx, row); err != nil {
		return err
	}
	current, err := browserIntent(row)
	if err != nil || current == nil || current.Revision != intent.Revision {
		return invalidToolState("retained browser intent requires reconciliation")
	}
	handoff := browserHandoff(row)
	if handoff == nil || handoff.RequestId != req.HandoffRequestId || handoff.IntentId != intent.IntentId {
		return invalidToolState("retained browser handoff changed")
	}
	source := *row
	if row.LeaseVersion == ^uint64(0) {
		return invalidToolState("browser lease version is exhausted")
	}
	nextLeaseVersion := row.LeaseVersion + 1
	switch req.ControlAction {
	case "takeover":
		if intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING ||
			row.Status != browserStatusActive || row.Lease != browserLeaseAgent ||
			handoff.TabId != req.TabId || browserTabByID(row, req.TabId) == nil {
			return invalidToolState("retained browser tab is unavailable")
		}
		row.Lease, handoff.State = browserLeaseHuman, "human"
		intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_HUMAN
	case "return":
		if intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_HUMAN ||
			row.Status != browserStatusActive || row.Lease != browserLeaseHuman || handoff.TabId != req.TabId {
			return invalidToolState("return the same retained browser tab")
		}
		data, err := json.Marshal(browserTabsFromProto(req.Tabs))
		if err != nil {
			return err
		}
		row.TabsJSON = string(data)
		tab := browserTabByID(row, req.TabId)
		if tab == nil || tab.Generation <= intent.TabGeneration {
			return invalidToolState("returned browser requires a fresh observation generation")
		}
		row.Lease, handoff.State = browserLeaseAgent, "returned"
		intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RETURN_CONFIRMATION_PENDING
		intent.TabGeneration = tab.Generation
	case "replace":
		if intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_WAITING &&
			intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_HUMAN {
			return invalidToolState("only an unresolved retained wait accepts a replacement")
		}
		replacement, err := s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, req.ReplacementSessionId)
		if err != nil {
			return err
		}
		tab := browserTabByID(replacement, req.TabId)
		if replacement.DeviceID != row.DeviceID || replacement.ConversationID != row.ConversationID ||
			replacement.Status != browserStatusActive || tab == nil ||
			replacement.LeaseVersion != req.ReplacementExpectedLeaseVersion || replacement.LeaseVersion == ^uint64(0) ||
			(replacement.ID != row.ID && (replacement.IntentJSON != "" || replacement.ReservationActive || replacement.HandoffRequestID != "")) {
			return invalidToolState("retained replacement source or lease changed")
		}
		nextLeaseVersion, err = nextBrowserControlLeaseVersion(source.LeaseVersion, replacement.LeaseVersion)
		if err != nil {
			return err
		}
		origin, err := browserOrigin(tab.Url)
		if err != nil || origin != handoff.Origin {
			return invalidToolRequest("retained replacement requires the original site origin")
		}
		if replacement.ID != row.ID {
			if err := tx.Model(row).Updates(map[string]interface{}{
				"intent_json": "", "reservation_active": false, "handoff_json": "",
				"handoff_request_id": "", "lease_version": row.LeaseVersion + 1,
			}).Error; err != nil {
				return err
			}
			row = replacement
			row.IntentGeneration = max(row.IntentGeneration, source.IntentGeneration)
		}
		intent.CanonicalSessionId, intent.TabId = row.ID, tab.TabId
		intent.TabGeneration = tab.Generation
		intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_HUMAN
		handoff.TabId, handoff.State = tab.TabId, "human"
		row.ReservationActive, row.Lease = true, browserLeaseHuman
	case "end":
		// Ending a live human wait does not prove that native control stopped.
		intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED
		intent.Reason, handoff.State = "end_confirmation_required", "ended"
	default:
		return invalidToolRequest("unknown retained browser control action")
	}
	row.LeaseVersion = nextLeaseVersion
	intent.Revision++
	handoff.IntentRevision = intent.Revision
	if err := persistBrowserIntentTx(tx, row, intent); err != nil {
		return err
	}
	if err := persistBrowserHandoffTx(tx, row, handoff); err != nil {
		return err
	}
	if err := tx.Model(row).Update("tabs_json", row.TabsJSON).Error; err != nil {
		return err
	}
	receipts = append(receipts, &model.BrowserControlReceipt{
		SourceSessionId: source.ID, RequestId: req.HandoffRequestId, Action: req.ControlAction, TabId: req.TabId,
		ExpectedLeaseVersion: req.ExpectedLeaseVersion, ReplacementSessionId: req.ReplacementSessionId,
		ReplacementExpectedLeaseVersion: req.ReplacementExpectedLeaseVersion,
		SessionId:                       row.ID, LeaseVersion: row.LeaseVersion, Handoff: proto.Clone(handoff).(*model.BrowserHandoff),
		CommittedAt: timestamppb.New(s.now()), IntentId: intent.IntentId,
		IntentRevision: req.ExpectedIntentRevision, DecisionOwner: intent.DecisionOwner,
	})
	if err := persistBrowserControlReceiptsTx(tx, &source, receipts); err != nil {
		return err
	}
	if source.ID == row.ID {
		row.ControlReceiptsJSON = source.ControlReceiptsJSON
	}
	*saved = *row
	return nil
}

func (s *BrowserSessionService) ConfirmHandoffControl(ctx context.Context, actorID, deviceID string,
	req *model.ConfirmBrowserHandoffControlRequest,
) (*model.ConfirmBrowserHandoffControlResponse, error) {
	if req == nil || req.IntentId == "" || req.SourceSessionId == "" || req.SessionId == "" ||
		req.ConversationId == "" || req.ExpectedIntentRevision == 0 {
		return nil, invalidToolRequest("exact browser control confirmation is required")
	}
	verified, err := s.verifyBrowserCommand(ctx, actorID, deviceID, req, req.CommandProof,
		model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_CONFIRM_BROWSER_HANDOFF_CONTROL)
	if err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var response *model.ConfirmBrowserHandoffControlResponse
	err = db.Transaction(func(tx *gorm.DB) error {
		var original persistence.BrowserSession
		if err := tx.Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND device_id = ?",
			req.SourceSessionId, actorID, req.ConversationId, deviceID).First(&original).Error; err != nil {
			return unauthorizedToolRequest("browser confirmation source is unavailable")
		}
		if req.DecisionOwner == model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER {
			if _, err := s.ownedConversationTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, req.ConversationId); err != nil {
				return err
			}
		} else {
			handoff := browserHandoff(&original)
			if handoff == nil {
				receipts, err := browserControlReceipts(&original, s.now())
				if err != nil {
					return err
				}
				for _, receipt := range receipts {
					if receipt.IntentId == req.IntentId && receipt.SessionId == req.SessionId {
						handoff = receipt.Handoff
					}
				}
			}
			if _, _, err := lockBrowserHandoffSourceTx(tx, actorID, handoff); err != nil {
				return err
			}
		}
		source, err := s.getOwnedTx(tx, actorID, req.SourceSessionId)
		if err != nil {
			return err
		}
		row := source
		if req.SessionId != source.ID {
			row, err = s.getOwnedTx(tx, actorID, req.SessionId)
			if err != nil {
				return err
			}
		}
		intent, replayed, err := browserConfirmationIntentTx(source, row, deviceID, req, s.now())
		if err != nil {
			return err
		}
		if replayed {
			response = &model.ConfirmBrowserHandoffControlResponse{Session: BrowserSessionProto(row), Intent: intent, Replayed: true}
			return nil
		}
		// Exact readback needs no live lease. Fresh confirmation shares the
		// dispatch order: source owner -> device lease -> browser rows.
		if err := s.verifyBrowserCommandLeaseTx(tx, actorID, req.CapabilitySessionId, verified); err != nil {
			return err
		}
		source, err = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, req.SourceSessionId)
		if err != nil {
			return err
		}
		row = source
		if req.SessionId != source.ID {
			row, err = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, req.SessionId)
			if err != nil {
				return err
			}
		}
		intent, replayed, err = browserConfirmationIntentTx(source, row, deviceID, req, s.now())
		if err != nil {
			return err
		}
		if replayed {
			response = &model.ConfirmBrowserHandoffControlResponse{Session: BrowserSessionProto(row), Intent: intent, Replayed: true}
			return nil
		}
		if _, _, err := bindCapabilityCommandTx(tx, actorID,
			model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_CONFIRM_BROWSER_HANDOFF_CONTROL, verified, s.now()); err != nil {
			return err
		}
		intent.ConfirmedLeaseVersion, intent.TabGeneration = req.LeaseVersion, req.TabGeneration
		if req.Action == "return" {
			if row.Lease != browserLeaseAgent || intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RETURN_CONFIRMATION_PENDING {
				return invalidToolState("browser return is not awaiting confirmation")
			}
			if intent.Source.GetRetained() != nil {
				row.ReservationActive = false
				if err := closeBrowserIntentTx(tx, row, intent, "returned", s.now()); err != nil {
					return err
				}
			} else {
				intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RETURNED_BUT_UNDECIDED
				intent.Revision++
				if err := persistBrowserIntentTx(tx, row, intent); err != nil {
					return err
				}
			}
		} else if req.Action == "takeover" || req.Action == "replace" {
			if row.Lease != browserLeaseHuman || intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_HUMAN {
				return invalidToolState("browser human control is not awaiting confirmation")
			}
			intent.Revision++
			if err := persistBrowserIntentTx(tx, row, intent); err != nil {
				return err
			}
		} else {
			return invalidToolRequest("browser confirmation action is not supported")
		}
		response = &model.ConfirmBrowserHandoffControlResponse{Session: BrowserSessionProto(row), Intent: intent}
		return nil
	})
	return response, err
}

func browserConfirmationIntentTx(source, row *persistence.BrowserSession, deviceID string,
	req *model.ConfirmBrowserHandoffControlRequest, now time.Time,
) (*model.BrowserHandoffIntent, bool, error) {
	if row.ConversationID != req.ConversationId || row.DeviceID != deviceID ||
		source.ConversationID != req.ConversationId || source.DeviceID != deviceID {
		return nil, false, unauthorizedToolRequest("browser confirmation canonical source changed")
	}
	receipts, err := browserControlReceipts(source, now)
	if err != nil {
		return nil, false, err
	}
	matched := false
	for _, receipt := range receipts {
		if receipt.IntentId == req.IntentId && receipt.SessionId == req.SessionId &&
			receipt.LeaseVersion == req.LeaseVersion && receipt.IntentRevision+1 == req.ExpectedIntentRevision &&
			receipt.DecisionOwner == req.DecisionOwner && receipt.TabId == req.TabId &&
			receipt.RequestId == req.HandoffRequestId && receipt.Action == req.Action {
			matched = true
		}
	}
	if !matched {
		return nil, false, invalidToolState("browser confirmation has no exact control receipt")
	}
	intent, err := browserIntent(row)
	if err != nil {
		return nil, false, err
	}
	if intent == nil {
		receipts, err := browserIntentReceipts(row, now)
		if err != nil {
			return nil, false, err
		}
		for _, receipt := range receipts {
			if receipt.IntentId == req.IntentId && receipt.ConfirmedLeaseVersion == req.LeaseVersion &&
				receipt.Revision == req.ExpectedIntentRevision+1 && receipt.TabGeneration == req.TabGeneration &&
				receipt.DecisionOwner == req.DecisionOwner && receipt.TabId == req.TabId &&
				receipt.CanonicalSessionId == req.SessionId && req.Action == "return" {
				return receipt, true, nil
			}
		}
		return nil, false, invalidToolState("browser confirmation intent is unavailable")
	}
	if intent.IntentId == req.IntentId && intent.Revision == req.ExpectedIntentRevision+1 &&
		intent.DecisionOwner == req.DecisionOwner && intent.ConfirmedLeaseVersion == req.LeaseVersion &&
		intent.TabGeneration == req.TabGeneration && intent.CanonicalSessionId == req.SessionId &&
		intent.TabId == req.TabId && row.LeaseVersion == req.LeaseVersion {
		return intent, true, nil
	}
	if intent.IntentId != req.IntentId || intent.Revision != req.ExpectedIntentRevision ||
		intent.DecisionOwner != req.DecisionOwner || intent.CanonicalSessionId != req.SessionId || intent.TabId != req.TabId {
		return nil, false, invalidToolState("browser confirmation intent identity changed")
	}
	tab := browserTabByID(row, req.TabId)
	if row.LeaseVersion != req.LeaseVersion || row.Status != browserStatusActive ||
		tab == nil || tab.Generation != req.TabGeneration {
		return nil, false, invalidToolState("browser confirmation does not match the applied control receipt")
	}
	return intent, false, nil
}
