package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
)

const (
	browserStatusActive           = "active"
	browserStatusClosed           = "closed"
	browserStatusUnknown          = "unknown"
	browserLeaseAgent             = "agent"
	browserLeaseHuman             = "human"
	browserControlReceiptLimit    = 32
	browserControlReceiptLifetime = 24 * time.Hour
)

// BrowserSessionService persists device browser session metadata. The
// browser process and all page state stay on the Desktop worker; Station
// never stores page content, cookies or credentials.
type BrowserSessionService struct {
	db    *gorm.DB
	now   func() time.Time
	proof *ClientCapabilityProofService
	turns *TurnService
}

func NewBrowserSessionService() *BrowserSessionService {
	return &BrowserSessionService{now: func() time.Time { return time.Now().UTC() }}
}

func (s *BrowserSessionService) SetDB(db *gorm.DB) { s.db = db }

func (s *BrowserSessionService) SetCapabilityProofService(proof *ClientCapabilityProofService) {
	s.proof = proof
}

func (s *BrowserSessionService) SetTurnService(turns *TurnService) { s.turns = turns }

func (s *BrowserSessionService) getDB(ctx context.Context) (*gorm.DB, error) {
	if s.db != nil {
		return s.db.WithContext(ctx), nil
	}
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "open Agent database", nil)
	}
	return db, nil
}

var browserSessionIDPattern = regexp.MustCompile(`^brows-[0-9A-Z]{26}$`)

func (s *BrowserSessionService) validateSessionID(sessionID string) error {
	if !browserSessionIDPattern.MatchString(sessionID) {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "valid session_id is required", nil)
	}
	return nil
}

// Create records a browser session the local worker spawned. The request
// carries the worker-generated session id, which becomes the row primary
// key. The call is idempotent per (actor, session id) so a retried request
// after a transport timeout neither duplicates the row nor implies the
// browser should be killed.
func (s *BrowserSessionService) Create(
	ctx context.Context,
	actorID string,
	req *model.CreateBrowserSessionRequest,
) (*persistence.BrowserSession, error) {
	actorID = strings.TrimSpace(actorID)
	sessionID := strings.TrimSpace(req.GetSessionId())
	conversationID := strings.TrimSpace(req.GetConversationId())
	if strings.HasPrefix(conversationID, "draft:") {
		conversationID = ""
	}
	deviceID := strings.TrimSpace(req.GetDeviceId())
	if actorID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "actor is required", nil)
	}
	if err := s.validateSessionID(sessionID); err != nil {
		return nil, err
	}
	if deviceID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "device_id is required", nil)
	}
	if strings.TrimSpace(req.GetEngine()) == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "engine is required", nil)
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var row persistence.BrowserSession
	err = db.Transaction(func(tx *gorm.DB) error {
		// A session started from a still-draft topic has no Station
		// conversation yet; it is stored unbound.
		if conversationID != "" {
			if _, lockErr := s.ownedConversationTx(tx, actorID, conversationID); lockErr != nil {
				return lockErr
			}
		}
		row = persistence.BrowserSession{
			ID:             sessionID,
			ConversationID: conversationID,
			TurnID:         strings.TrimSpace(req.GetTurnId()),
			DeviceID:       deviceID,
			ActorPTID:      actorID,
			Engine:         strings.TrimSpace(req.GetEngine()),
			Status:         browserStatusActive,
			Lease:          browserLeaseAgent,
			TabsJSON:       "[]",
			CreatedAt:      now,
		}
		if createErr := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "id"}},
			DoNothing: true,
		}).Create(&row).Error; createErr != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "create browser session", createErr)
		}
		saved, loadErr := s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, sessionID)
		if loadErr != nil {
			return loadErr
		}
		if saved.DeviceID != deviceID || saved.Engine != strings.TrimSpace(req.GetEngine()) {
			return invalidToolState("browser session belongs to a different device or host")
		}
		if saved.ConversationID != "" && saved.ConversationID != conversationID {
			return invalidToolState("browser session is already bound to another conversation")
		}
		// The original draft's promotion binds the same worker session. It
		// cannot transfer a session from another actor, device or conversation.
		if saved.ConversationID == "" && conversationID != "" {
			if saved.Status != browserStatusActive {
				return invalidToolState("browser session is no longer active")
			}
			if bindErr := tx.Model(saved).Update("conversation_id", conversationID).Error; bindErr != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "bind browser conversation", bindErr)
			}
			saved.ConversationID = conversationID
		}
		row = *saved
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// Update applies a worker lifecycle/lease/tab report.
func (s *BrowserSessionService) Update(
	ctx context.Context,
	actorID string,
	req *model.UpdateBrowserSessionRequest,
) (*persistence.BrowserSession, error) {
	actorID = strings.TrimSpace(actorID)
	status := browserSessionStatusFromString(req.GetStatus())
	lease := browserLeaseFromString(req.GetLease())
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var saved persistence.BrowserSession
	err = db.Transaction(func(tx *gorm.DB) error {
		row, ownedErr := s.getOwnedTx(tx, actorID, req.GetSessionId())
		if ownedErr != nil {
			return ownedErr
		}
		if req.GetControlAction() != "" {
			return s.updateControlTx(tx, actorID, row, req, &saved)
		}
		if err := lockBrowserIntentOwnerTx(tx, row); err != nil {
			return err
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(row, "id = ?", row.ID).Error; err != nil {
			return err
		}
		if row.HandoffRequestID != "" || row.IntentJSON != "" || row.ReservationActive {
			if req.GetExpectedLeaseVersion() != row.LeaseVersion {
				return invalidToolState("browser lease changed; reload the original browser session")
			}
			// A lifecycle report cannot transfer authority or revive a lost host.
			lease = row.Lease
			if row.Status != browserStatusActive && status == browserStatusActive {
				status = row.Status
			}
		}
		tabsJSON, marshalErr := json.Marshal(browserTabsFromProto(req.GetTabs()))
		if marshalErr != nil {
			return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "invalid tabs", nil)
		}
		updates := map[string]interface{}{
			"status":    status,
			"lease":     lease,
			"tabs_json": string(tabsJSON),
		}
		if status == browserStatusClosed {
			updates["ended_at"] = now
		}
		if updateErr := tx.Model(&persistence.BrowserSession{}).
			Where("id = ?", row.ID).
			Updates(updates).Error; updateErr != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "update browser session", nil)
		}
		if findErr := tx.Where("id = ?", row.ID).First(&saved).Error; findErr != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "reload browser session", nil)
		}
		return s.reconcileBrowserIntentTx(tx, &saved)
	})
	if err != nil {
		return nil, err
	}
	return &saved, nil
}

// List returns the sessions bound to one conversation.
func (s *BrowserSessionService) List(
	ctx context.Context,
	actorID string,
	conversationID string,
	sessionID ...string,
) ([]persistence.BrowserSession, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var rows []persistence.BrowserSession
	if len(sessionID) > 0 && strings.TrimSpace(sessionID[0]) != "" {
		rows, err = s.ReadSession(ctx, actorID, conversationID, sessionID[0])
		if err != nil {
			return nil, err
		}
	} else if err := db.
		Where("actor_ptid = ? AND conversation_id = ?", strings.TrimSpace(actorID), strings.TrimSpace(conversationID)).
		Order("created_at DESC").
		Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "list browser sessions", nil)
	}
	for i := range rows {
		row, err := s.reconcileBrowserSession(ctx, actorID, rows[i].ID)
		if err != nil {
			return nil, err
		}
		if row.ConversationID != strings.TrimSpace(conversationID) {
			return nil, invalidToolState("browser session conversation changed")
		}
		rows[i] = *row
	}
	return rows, nil
}

// Reconcile downgrades every ACTIVE session of this device that the worker
// cannot currently prove alive to UNKNOWN. A fresh worker proves nothing:
// browsers do not survive an app restart, and the UI must never advertise a
// controllable page that nobody holds.
func (s *BrowserSessionService) Reconcile(
	ctx context.Context,
	actorID string,
	req *model.ReconcileBrowserSessionsRequest,
) ([]persistence.BrowserSession, error) {
	deviceID := strings.TrimSpace(req.GetDeviceId())
	if deviceID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "device_id is required", nil)
	}
	live := make(map[string]struct{}, len(req.GetLiveSessionIds()))
	for _, id := range req.GetLiveSessionIds() {
		id = strings.TrimSpace(id)
		if id != "" {
			live[id] = struct{}{}
		}
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var deviceRows []persistence.BrowserSession
	if err := db.Where("actor_ptid = ? AND device_id = ?", strings.TrimSpace(actorID), deviceID).
		Order("created_at DESC").Find(&deviceRows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load browser sessions", nil)
	}
	// Each session has one source owner. Do not retain a Conversation lock
	// while reconciling another session whose source is an active Turn.
	for i := range deviceRows {
		err = db.Transaction(func(tx *gorm.DB) error {
			if err := tx.First(&deviceRows[i], "id = ?", deviceRows[i].ID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				return err
			}
			if err := lockBrowserIntentOwnerTx(tx, &deviceRows[i]); err != nil {
				return err
			}
			expectedIntentID, authorityAvailable, err := browserPendingIntentAuthorityTx(tx, &deviceRows[i])
			if err != nil {
				return err
			}
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&deviceRows[i], "id = ?", deviceRows[i].ID).Error; err != nil {
				return err
			}
			// The original device reconciliation owns tombstone expiry.
			// Active sessions and unresolved handoffs never expire here.
			receipts, receiptErr := browserControlReceipts(&deviceRows[i], now)
			if receiptErr != nil {
				return receiptErr
			}
			if deviceRows[i].ControlReceiptsJSON != "" && deviceRows[i].ControlReceiptsJSON != "[]" {
				if err := persistBrowserControlReceiptsTx(tx, &deviceRows[i], receipts); err != nil {
					return err
				}
			}
			intentReceipts, err := browserIntentReceipts(&deviceRows[i], now)
			if err != nil {
				return err
			}
			if deviceRows[i].IntentReceiptsJSON != "" {
				if err := persistBrowserIntentReceiptsTx(tx, &deviceRows[i], intentReceipts); err != nil {
					return err
				}
			}
			if deviceRows[i].Status == browserStatusActive {
				if _, proven := live[deviceRows[i].ID]; !proven {
					deviceRows[i].Status = browserStatusUnknown
					if err := tx.Model(&deviceRows[i]).Update("status", browserStatusUnknown).Error; err != nil {
						return err
					}
				}
			}
			if err := s.reconcileBrowserIntentWithAuthorityTx(tx, &deviceRows[i], expectedIntentID, authorityAvailable); err != nil {
				return err
			}
			if deviceRows[i].Status == browserStatusClosed && deviceRows[i].HandoffRequestID == "" &&
				deviceRows[i].IntentJSON == "" && !deviceRows[i].ReservationActive && len(receipts) == 0 {
				intentReceipts, err = browserIntentReceipts(&deviceRows[i], now)
				if err != nil {
					return err
				}
				if len(intentReceipts) == 0 {
					if err := tx.Delete(&deviceRows[i]).Error; err != nil {
						return err
					}
				}
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	if err := db.Where("actor_ptid = ? AND device_id = ?", strings.TrimSpace(actorID), deviceID).
		Order("created_at DESC").Find(&deviceRows).Error; err != nil {
		return nil, err
	}
	return deviceRows, nil
}

// Remove deletes metadata for a browser session after the worker tore the
// browser down.
func (s *BrowserSessionService) Remove(
	ctx context.Context,
	actorID string,
	sessionID string,
) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		row, ownedErr := s.getOwnedTx(tx, actorID, sessionID)
		if ownedErr != nil {
			return ownedErr
		}
		if err := lockBrowserIntentOwnerTx(tx, row); err != nil {
			return err
		}
		row, ownedErr = s.getOwnedTx(tx.Clauses(clause.Locking{Strength: "UPDATE"}), actorID, sessionID)
		if ownedErr != nil {
			return ownedErr
		}
		if row.IntentJSON != "" || row.ReservationActive {
			row.Status = browserStatusClosed
			if err := tx.Model(row).Updates(map[string]interface{}{"status": browserStatusClosed, "ended_at": s.now()}).Error; err != nil {
				return err
			}
			row.ReservationActive = false
			if err := tx.Model(row).Update("reservation_active", false).Error; err != nil {
				return err
			}
			return s.reconcileBrowserIntentTx(tx, row)
		}
		if handoff := browserHandoff(row); handoff != nil &&
			(handoff.State == "waiting" || handoff.State == "human") {
			return tx.Model(row).Update("status", browserStatusClosed).Error
		}
		receipts, err := browserControlReceipts(row, s.now())
		if err != nil {
			return err
		}
		intentReceipts, err := browserIntentReceipts(row, s.now())
		if err != nil {
			return err
		}
		if len(receipts) != 0 || len(intentReceipts) != 0 {
			if err := persistBrowserControlReceiptsTx(tx, row, receipts); err != nil {
				return err
			}
			if err := persistBrowserIntentReceiptsTx(tx, row, intentReceipts); err != nil {
				return err
			}
			return tx.Model(row).Update("status", browserStatusClosed).Error
		}
		if deleteErr := tx.Delete(&persistence.BrowserSession{}, "id = ?", row.ID).Error; deleteErr != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "remove browser session", nil)
		}
		return nil
	})
}

func (s *BrowserSessionService) getOwnedTx(
	tx *gorm.DB,
	actorID string,
	sessionID string,
) (*persistence.BrowserSession, error) {
	var row persistence.BrowserSession
	if err := tx.
		Where("id = ? AND actor_ptid = ?", strings.TrimSpace(sessionID), strings.TrimSpace(actorID)).
		First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "browser session not found", nil)
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load browser session", nil)
	}
	return &row, nil
}

func (s *BrowserSessionService) ownedConversationTx(
	tx *gorm.DB,
	actorID string,
	conversationID string,
) (*persistence.Conversation, error) {
	var conversation persistence.Conversation
	if err := tx.
		Where("id = ? AND actor_ptid = ?", strings.TrimSpace(conversationID), strings.TrimSpace(actorID)).
		First(&conversation).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "conversation not found", nil)
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load conversation", nil)
	}
	if conversation.Status != string(domain.ConversationStatusActive) {
		return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, "conversation is not active", nil)
	}
	return &conversation, nil
}

func browserSessionStatusToString(status model.BrowserSessionStatus) string {
	switch status {
	case model.BrowserSessionStatus_BROWSER_SESSION_STATUS_ACTIVE:
		return browserStatusActive
	case model.BrowserSessionStatus_BROWSER_SESSION_STATUS_CLOSED:
		return browserStatusClosed
	case model.BrowserSessionStatus_BROWSER_SESSION_STATUS_UNKNOWN:
		return browserStatusUnknown
	default:
		return ""
	}
}

func browserSessionStatusFromString(status model.BrowserSessionStatus) string {
	if value := browserSessionStatusToString(status); value != "" {
		return value
	}
	return browserStatusUnknown
}

func browserLeaseFromString(lease model.BrowserControlLease) string {
	switch lease {
	case model.BrowserControlLease_BROWSER_CONTROL_LEASE_HUMAN:
		return browserLeaseHuman
	case model.BrowserControlLease_BROWSER_CONTROL_LEASE_AGENT:
		return browserLeaseAgent
	default:
		return browserLeaseAgent
	}
}

// BrowserSessionProto maps the persisted row to the contract.
func BrowserSessionProto(row *persistence.BrowserSession) *model.BrowserSession {
	protoRow := &model.BrowserSession{
		SessionId:        row.ID,
		ConversationId:   row.ConversationID,
		TurnId:           row.TurnID,
		DeviceId:         row.DeviceID,
		Engine:           row.Engine,
		Status:           browserSessionStatusToProto(row.Status),
		Lease:            browserLeaseToProto(row.Lease),
		Tabs:             browserTabsProto(row.TabsJSON),
		CreatedAt:        timestamppb.New(row.CreatedAt),
		LeaseVersion:     row.LeaseVersion,
		Handoff:          browserHandoff(row),
		IntentGeneration: row.IntentGeneration,
	}
	// This is metadata projection only; replay revalidates source and target
	// under the original Turn-first transaction.
	protoRow.ControlReceipts, _ = browserControlReceipts(row, time.Now().UTC())
	protoRow.Intent, _ = browserIntent(row)
	protoRow.IntentReceipts, _ = browserIntentReceipts(row, time.Now().UTC())
	if row.EndedAt != nil {
		protoRow.EndedAt = timestamppb.New(*row.EndedAt)
	}
	return protoRow
}

func browserHandoff(row *persistence.BrowserSession) *model.BrowserHandoff {
	if row.HandoffJSON == "" {
		return nil
	}
	var handoff model.BrowserHandoff
	if protojson.Unmarshal([]byte(row.HandoffJSON), &handoff) != nil {
		return nil
	}
	return &handoff
}

func browserControlReceipts(row *persistence.BrowserSession, now time.Time) ([]*model.BrowserControlReceipt, error) {
	if row.ControlReceiptsJSON == "" || row.ControlReceiptsJSON == "[]" {
		return nil, nil
	}
	var records []json.RawMessage
	if err := json.Unmarshal([]byte(row.ControlReceiptsJSON), &records); err != nil {
		return nil, internalToolError("decode browser control receipts", err)
	}
	if len(records) > browserControlReceiptLimit {
		return nil, invalidToolState("browser control receipt inventory is invalid")
	}
	var live []*model.BrowserControlReceipt
	for _, data := range records {
		var receipt model.BrowserControlReceipt
		if err := protojson.Unmarshal(data, &receipt); err != nil {
			return nil, internalToolError("decode browser control receipt", err)
		}
		if receipt.SourceSessionId != row.ID || receipt.CommittedAt == nil || receipt.CommittedAt.CheckValid() != nil {
			return nil, invalidToolState("browser control receipt source is invalid")
		}
		if now.Before(receipt.CommittedAt.AsTime().Add(browserControlReceiptLifetime)) {
			live = append(live, &receipt)
		}
	}
	return live, nil
}

func persistBrowserControlReceiptsTx(tx *gorm.DB, row *persistence.BrowserSession, receipts []*model.BrowserControlReceipt) error {
	if len(receipts) > browserControlReceiptLimit {
		receipts = receipts[len(receipts)-browserControlReceiptLimit:]
	}
	records := make([]json.RawMessage, 0, len(receipts))
	for _, receipt := range receipts {
		data, err := protojson.Marshal(receipt)
		if err != nil {
			return internalToolError("encode browser control receipt", err)
		}
		records = append(records, data)
	}
	data, err := json.Marshal(records)
	if err != nil {
		return internalToolError("encode browser control receipts", err)
	}
	row.ControlReceiptsJSON = string(data)
	return tx.Model(row).Update("control_receipts_json", row.ControlReceiptsJSON).Error
}

func browserControlReceiptFor(receipts []*model.BrowserControlReceipt, req *model.UpdateBrowserSessionRequest) *model.BrowserControlReceipt {
	for _, receipt := range receipts {
		if receipt.SourceSessionId == req.GetSessionId() && receipt.RequestId == req.GetHandoffRequestId() &&
			receipt.Action == req.GetControlAction() && receipt.TabId == req.GetTabId() &&
			receipt.ExpectedLeaseVersion == req.GetExpectedLeaseVersion() &&
			receipt.ReplacementSessionId == req.GetReplacementSessionId() &&
			receipt.ReplacementExpectedLeaseVersion == req.GetReplacementExpectedLeaseVersion() &&
			receipt.IntentId == req.GetHandoffIntentId() &&
			receipt.IntentRevision == req.GetExpectedIntentRevision() {
			return receipt
		}
	}
	return nil
}

func browserOrigin(raw string) (string, error) {
	location, err := url.Parse(raw)
	if err != nil || (location.Scheme != "http" && location.Scheme != "https") ||
		location.Host == "" || location.User != nil {
		return "", invalidToolRequest("browser handoff requires an HTTP site without embedded credentials")
	}
	return strings.ToLower(location.Scheme + "://" + location.Host), nil
}

func browserTabByID(row *persistence.BrowserSession, tabID string) *model.BrowserTab {
	for _, tab := range browserTabsProto(row.TabsJSON) {
		if tab.TabId == tabID {
			return tab
		}
	}
	return nil
}

func persistBrowserHandoffTx(tx *gorm.DB, row *persistence.BrowserSession, handoff *model.BrowserHandoff) error {
	if handoff == nil {
		row.HandoffRequestID, row.HandoffJSON = "", ""
		return tx.Model(row).Updates(map[string]interface{}{"handoff_request_id": "", "handoff_json": ""}).Error
	}
	data, err := protojson.Marshal(handoff)
	if err != nil {
		return internalToolError("encode browser handoff", err)
	}
	row.HandoffJSON = string(data)
	row.HandoffRequestID = handoff.RequestId
	return tx.Model(row).Updates(map[string]interface{}{
		"handoff_json": row.HandoffJSON, "handoff_request_id": row.HandoffRequestID,
		"lease": row.Lease, "lease_version": row.LeaseVersion,
	}).Error
}

// Called by the original ToolBatch proposal transaction after it locks the
// Turn. The ToolCall remains the durable decision and continuation authority.
func prepareBrowserHandoffTx(tx *gorm.DB, call *persistence.ToolCall) error {
	var question clarificationQuestion
	if call.ToolName != clarificationToolName || json.Unmarshal(call.BoundedArguments, &question) != nil ||
		question.Browser == nil || call.Status != persistence.ToolCallStatusWaitingApproval {
		return nil
	}
	var row persistence.BrowserSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ? AND conversation_id = ?",
			question.Browser.SessionID, call.ActorID, call.ConversationID).First(&row).Error; err != nil {
		return unauthorizedToolRequest("browser handoff must use this task's owned session")
	}
	if row.Status != browserStatusActive || row.Lease != browserLeaseAgent {
		return invalidToolState("browser is unavailable or already held by the user")
	}
	if old := browserHandoff(&row); old != nil {
		var pending int64
		if err := tx.Model(&persistence.ToolCall{}).
			Where("actor_id = ? AND tool_call_id = ? AND status = ?",
				call.ActorID, old.RequestId, persistence.ToolCallStatusWaitingApproval).
			Count(&pending).Error; err != nil {
			return err
		}
		if pending != 0 || (old.State != "returned" && old.State != "ended") {
			return invalidToolState("this browser already has a pending handoff")
		}
	}
	tab := browserTabByID(&row, question.Browser.TabID)
	if tab == nil {
		return invalidToolRequest("browser handoff tab is not registered in this task")
	}
	origin, err := browserOrigin(tab.Url)
	if err != nil {
		return err
	}
	return persistBrowserHandoffTx(tx, &row, &model.BrowserHandoff{
		RequestId: call.ToolCallID, TurnId: call.TurnID, AttemptId: call.AttemptID,
		TabId: tab.TabId, Origin: origin, State: "waiting",
	})
}

func lockBrowserHandoffSourceTx(tx *gorm.DB, actorID string, handoff *model.BrowserHandoff) (*persistence.ToolCall, *persistence.AgentTurn, error) {
	if handoff == nil {
		return nil, nil, invalidToolState("browser has no pending task handoff")
	}
	var turn persistence.AgentTurn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&turn, "id = ?", handoff.TurnId).Error; err != nil {
		return nil, nil, notFoundToolError("original browser turn", err)
	}
	attempt, err := currentTurnAttemptIDTx(tx, turn.ID)
	if err != nil || attempt != handoff.AttemptId {
		return nil, nil, invalidToolState("browser handoff belongs to an older task attempt")
	}
	var call persistence.ToolCall
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("actor_id = ? AND tool_call_id = ? AND turn_id = ? AND attempt_id = ?",
			actorID, handoff.RequestId, handoff.TurnId, handoff.AttemptId).First(&call).Error; err != nil {
		return nil, nil, unauthorizedToolRequest("original browser handoff request is unavailable")
	}
	if call.ToolName != clarificationToolName || call.ConversationID != turn.ConversationID {
		return nil, nil, invalidToolState("original browser handoff decision has a different source")
	}
	return &call, &turn, nil
}

func validateBrowserHandoffPending(call *persistence.ToolCall, turn *persistence.AgentTurn) error {
	if turn.Status != string(domain.TurnStatusRunning) && turn.Status != string(domain.TurnStatusWaitingLocalTool) {
		return invalidToolState("original browser task is no longer waiting")
	}
	if call.Status != persistence.ToolCallStatusWaitingApproval {
		return invalidToolState("original browser handoff decision is no longer pending")
	}
	return nil
}

func lockBrowserHandoffCallTx(tx *gorm.DB, actorID string, handoff *model.BrowserHandoff) (*persistence.ToolCall, error) {
	call, turn, err := lockBrowserHandoffSourceTx(tx, actorID, handoff)
	if err != nil {
		return nil, err
	}
	if err := validateBrowserHandoffPending(call, turn); err != nil {
		return nil, err
	}
	return call, nil
}

func (s *BrowserSessionService) updateControlTx(
	tx *gorm.DB, actorID string, original *persistence.BrowserSession,
	req *model.UpdateBrowserSessionRequest, saved *persistence.BrowserSession,
) error {
	receipts, err := browserControlReceipts(original, s.now())
	if err != nil {
		return err
	}
	receipt := browserControlReceiptFor(receipts, req)
	handoff := browserHandoff(original)
	if (handoff != nil && handoff.DecisionOwner == model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER) ||
		(receipt != nil && receipt.DecisionOwner == model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER) {
		return s.updateRetainedControlTx(tx, actorID, original, req, saved)
	}
	if receipt != nil {
		handoff = receipt.Handoff
	}
	if handoff == nil || handoff.RequestId != req.GetHandoffRequestId() {
		return invalidToolRequest("browser handoff request does not match this session")
	}
	call, turn, err := lockBrowserHandoffSourceTx(tx, actorID, handoff)
	if err != nil {
		return err
	}
	var row persistence.BrowserSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&row, "id = ?", original.ID).Error; err != nil {
		return err
	}
	handoff = browserHandoff(&row)
	receipts, err = browserControlReceipts(&row, s.now())
	if err != nil {
		return err
	}
	receipt = browserControlReceiptFor(receipts, req)
	if receipt != nil {
		// Resolve the exact committed result before consulting the old mutable
		// handoff. Never reinstall a receipt after the canonical lease moves.
		var canonical persistence.BrowserSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND device_id = ?",
				receipt.SessionId, actorID, row.ConversationID, row.DeviceID).First(&canonical).Error; err != nil {
			return invalidToolState("committed browser control target is unavailable")
		}
		current := browserHandoff(&canonical)
		if receipt.Action != "return" {
			if err := validateBrowserHandoffPending(call, turn); err != nil {
				return err
			}
		}
		if current == nil || !proto.Equal(current, receipt.Handoff) || canonical.LeaseVersion != receipt.LeaseVersion ||
			canonical.Status != browserStatusActive ||
			(canonical.Lease == browserLeaseAgent) != (receipt.Action == "return") {
			return invalidToolState("committed browser control result has been superseded")
		}
		*saved = canonical
		return nil
	}
	if handoff == nil || handoff.RequestId != req.GetHandoffRequestId() {
		return invalidToolState("browser handoff changed; reload its original task")
	}
	intent, err := browserIntentControlExpected(&row, req)
	if err != nil {
		return err
	}
	if intent == nil && (req.HandoffIntentId != "" || handoff.IntentId != "") {
		return invalidToolState("browser control intent is unavailable")
	}
	action := req.GetControlAction()
	pendingErr := validateBrowserHandoffPending(call, turn)
	if pendingErr != nil {
		return pendingErr
	}
	if row.LeaseVersion != req.GetExpectedLeaseVersion() {
		return invalidToolState("browser lease version is stale; reload this task")
	}
	source := row
	if row.LeaseVersion == ^uint64(0) {
		return invalidToolState("browser control lease version is exhausted")
	}
	nextLeaseVersion := row.LeaseVersion + 1
	switch action {
	case "takeover":
		if handoff.State != "waiting" || row.Status != browserStatusActive ||
			browserTabByID(&row, handoff.TabId) == nil || req.GetTabId() != handoff.TabId {
			return invalidToolState("original browser tab is unavailable; select a same-site replacement in this task")
		}
		row.Lease, handoff.State = browserLeaseHuman, "human"
	case "return":
		if handoff.State != "human" || row.Status != browserStatusActive ||
			req.GetTabId() != handoff.TabId {
			return invalidToolState("return the same owned tab or explicitly select a same-site replacement")
		}
		// Use the worker's fresh report; the old persisted tab observation may
		// precede login navigation.
		reported := browserTabsFromProto(req.GetTabs())
		data, _ := json.Marshal(reported)
		row.TabsJSON = string(data)
		if browserTabByID(&row, handoff.TabId) == nil {
			return invalidToolState("the returned browser tab is no longer alive")
		}
		row.Lease, handoff.State = browserLeaseAgent, "returned"
	case "replace":
		if handoff.State != "human" && handoff.State != "waiting" {
			return invalidToolState("only a pending browser wait accepts a replacement")
		}
		var replacement persistence.BrowserSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND device_id = ?",
				req.GetReplacementSessionId(), actorID, row.ConversationID, row.DeviceID).
			First(&replacement).Error; err != nil {
			return unauthorizedToolRequest("replacement must be this task's browser on the original device")
		}
		tab := browserTabByID(&replacement, req.GetTabId())
		if tab == nil || replacement.Status != browserStatusActive ||
			((replacement.HandoffRequestID != "" || replacement.IntentJSON != "") && replacement.ID != row.ID) {
			return invalidToolState("replacement browser tab is unavailable or belongs to another wait")
		}
		if replacement.LeaseVersion != req.GetReplacementExpectedLeaseVersion() || replacement.LeaseVersion == ^uint64(0) {
			return invalidToolState("replacement browser lease changed")
		}
		nextLeaseVersion, err = nextBrowserControlLeaseVersion(source.LeaseVersion, replacement.LeaseVersion)
		if err != nil {
			return err
		}
		origin, err := browserOrigin(tab.Url)
		if err != nil || origin != handoff.Origin {
			return invalidToolRequest("replacement must have the same site origin as the original tab")
		}
		if replacement.ID != row.ID {
			if err := tx.Model(&row).Updates(map[string]interface{}{
				"handoff_request_id": "", "handoff_json": "", "lease_version": row.LeaseVersion + 1,
				"intent_json": "",
			}).Error; err != nil {
				return err
			}
			// Retain the source row as a bounded replay tombstone. Its old
			// handoff is not authority; the receipt resolves the moved question.
			row = replacement
			if intent != nil {
				row.IntentGeneration = max(row.IntentGeneration, source.IntentGeneration)
			}
		}
		handoff.TabId, handoff.State = tab.TabId, "human"
		row.Lease = browserLeaseHuman
	case "end":
		handoff.State = "ended"
		row.Lease = browserLeaseHuman
	default:
		return invalidToolRequest("unknown browser control action")
	}
	row.LeaseVersion = nextLeaseVersion
	if intent != nil {
		intent.CanonicalSessionId, intent.TabId = row.ID, handoff.TabId
		intent.Revision++
		switch action {
		case "takeover", "replace":
			intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_HUMAN
		case "return":
			intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RETURN_CONFIRMATION_PENDING
		case "end":
			intent.State = model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED
			intent.Reason = "decision_required"
		}
		handoff.IntentRevision = intent.Revision
		if err := persistBrowserIntentTx(tx, &row, intent); err != nil {
			return err
		}
	}
	if err := persistBrowserHandoffTx(tx, &row, handoff); err != nil {
		return err
	}
	if action == "return" {
		if err := tx.Model(&row).Update("tabs_json", row.TabsJSON).Error; err != nil {
			return err
		}
	}
	if action != "end" {
		receipts = append(receipts, &model.BrowserControlReceipt{
			SourceSessionId: source.ID, RequestId: req.GetHandoffRequestId(), Action: action,
			TabId: req.GetTabId(), ExpectedLeaseVersion: req.GetExpectedLeaseVersion(),
			ReplacementSessionId:            req.GetReplacementSessionId(),
			ReplacementExpectedLeaseVersion: req.GetReplacementExpectedLeaseVersion(),
			SessionId:                       row.ID, LeaseVersion: row.LeaseVersion,
			Handoff: proto.Clone(handoff).(*model.BrowserHandoff), CommittedAt: timestamppb.New(s.now()),
			IntentId: req.HandoffIntentId, IntentRevision: req.ExpectedIntentRevision, DecisionOwner: handoff.DecisionOwner,
		})
		if err := persistBrowserControlReceiptsTx(tx, &source, receipts); err != nil {
			return err
		}
		if source.ID == row.ID {
			row.ControlReceiptsJSON = source.ControlReceiptsJSON
		}
	}
	*saved = row
	return nil
}

func browserHandoffAnswerTx(tx *gorm.DB, call *persistence.ToolCall, approved bool) (string, error) {
	var question clarificationQuestion
	if json.Unmarshal(call.BoundedArguments, &question) != nil || question.Browser == nil {
		return "", nil
	}
	var row persistence.BrowserSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("actor_ptid = ? AND handoff_request_id = ?", call.ActorID, call.ToolCallID).First(&row).Error; err != nil {
		return "", invalidToolState("original browser wait is unavailable")
	}
	handoff := browserHandoff(&row)
	if handoff == nil || handoff.TurnId != call.TurnID || handoff.AttemptId != call.AttemptID ||
		row.ConversationID != call.ConversationID {
		return "", invalidToolState("browser wait does not match the original task attempt")
	}
	if !approved {
		handoff.State = "ended"
		if err := persistBrowserHandoffTx(tx, &row, handoff); err != nil {
			return "", err
		}
		if intent, err := browserIntent(&row); err != nil {
			return "", err
		} else if intent != nil {
			return "", closeBrowserIntentTx(tx, &row, intent, "decision_declined", time.Now().UTC())
		}
		return "", nil
	}
	if handoff.State != "returned" || row.Lease != browserLeaseAgent || row.Status != browserStatusActive {
		return "", invalidToolState("return browser control before resuming this task")
	}
	if intent, err := browserIntent(&row); err != nil {
		return "", err
	} else if intent == nil && handoff.IntentId != "" {
		return "", invalidToolState("the original browser intent has closed")
	} else if intent != nil {
		if intent.QuestionToolCallId != call.ToolCallID || intent.ApprovalId != call.ApprovalID ||
			intent.Source.GetActive() == nil || intent.Source.GetActive().AttemptId != call.AttemptID {
			return "", invalidToolState("browser return must answer the original intent question")
		}
		if intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RETURNED_BUT_UNDECIDED ||
			intent.ConfirmedLeaseVersion != row.LeaseVersion {
			return "", invalidToolState("confirm the exact worker return before answering the browser question")
		}
		if err := closeBrowserIntentTx(tx, &row, intent, "decision_answered", time.Now().UTC()); err != nil {
			return "", err
		}
	}
	data, err := json.Marshal(map[string]interface{}{
		"browser_returned": true, "session_id": row.ID, "tab_id": handoff.TabId,
		"lease_version": row.LeaseVersion, "screenshot_required": true,
		"instruction": "Take a new browser_screenshot from this exact tab before any page action. Old page refs and images are invalid.",
	})
	return string(data), err
}

func browserSessionStatusToProto(status string) model.BrowserSessionStatus {
	switch status {
	case browserStatusActive:
		return model.BrowserSessionStatus_BROWSER_SESSION_STATUS_ACTIVE
	case browserStatusClosed:
		return model.BrowserSessionStatus_BROWSER_SESSION_STATUS_CLOSED
	case browserStatusUnknown:
		return model.BrowserSessionStatus_BROWSER_SESSION_STATUS_UNKNOWN
	default:
		return model.BrowserSessionStatus_BROWSER_SESSION_STATUS_UNSPECIFIED
	}
}

func browserLeaseToProto(lease string) model.BrowserControlLease {
	if lease == browserLeaseHuman {
		return model.BrowserControlLease_BROWSER_CONTROL_LEASE_HUMAN
	}
	return model.BrowserControlLease_BROWSER_CONTROL_LEASE_AGENT
}

type storedBrowserTab struct {
	TabID      string `json:"tabId"`
	Generation uint64 `json:"generation"`
	URL        string `json:"url"`
	Title      string `json:"title"`
}

func browserTabsFromProto(tabs []*model.BrowserTab) []storedBrowserTab {
	out := make([]storedBrowserTab, 0, len(tabs))
	for _, tab := range tabs {
		out = append(out, storedBrowserTab{
			TabID:      tab.GetTabId(),
			Generation: tab.GetGeneration(),
			URL:        tab.GetUrl(),
			Title:      tab.GetTitle(),
		})
	}
	return out
}

func browserTabsProto(tabsJSON string) []*model.BrowserTab {
	if strings.TrimSpace(tabsJSON) == "" {
		return nil
	}
	var stored []storedBrowserTab
	if err := json.Unmarshal([]byte(tabsJSON), &stored); err != nil {
		return nil
	}
	out := make([]*model.BrowserTab, 0, len(stored))
	for _, tab := range stored {
		out = append(out, &model.BrowserTab{
			TabId:      tab.TabID,
			Generation: tab.Generation,
			Url:        tab.URL,
			Title:      tab.Title,
		})
	}
	return out
}
