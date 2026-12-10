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
	browserStatusActive  = "active"
	browserStatusClosed  = "closed"
	browserStatusUnknown = "unknown"
	browserLeaseAgent    = "agent"
	browserLeaseHuman    = "human"
)

// BrowserSessionService persists device browser session metadata. The
// browser process and all page state stay on the Desktop worker; Station
// never stores page content, cookies or credentials.
type BrowserSessionService struct {
	db  *gorm.DB
	now func() time.Time
}

func NewBrowserSessionService() *BrowserSessionService {
	return &BrowserSessionService{now: func() time.Time { return time.Now().UTC() }}
}

func (s *BrowserSessionService) SetDB(db *gorm.DB) { s.db = db }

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
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(row, "id = ?", row.ID).Error; err != nil {
			return err
		}
		if row.HandoffRequestID != "" {
			if req.GetExpectedLeaseVersion() != row.LeaseVersion {
				return invalidToolState("browser lease changed; reload the original browser session")
			}
			// A lifecycle report cannot transfer authority or revive a lost host.
			lease = row.Lease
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
		return nil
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
	if len(sessionID) > 0 && strings.TrimSpace(sessionID[0]) != "" {
		return s.ReadSession(ctx, actorID, conversationID, sessionID[0])
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var rows []persistence.BrowserSession
	if err := db.
		Where("actor_ptid = ? AND conversation_id = ?", strings.TrimSpace(actorID), strings.TrimSpace(conversationID)).
		Order("created_at DESC").
		Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "list browser sessions", nil)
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
	var deviceRows []persistence.BrowserSession
	err = db.Transaction(func(tx *gorm.DB) error {
		findErr := tx.
			Where("actor_ptid = ? AND device_id = ?", strings.TrimSpace(actorID), deviceID).
			Order("created_at DESC").
			Find(&deviceRows).Error
		if findErr != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load browser sessions", nil)
		}
		staleIDs := make([]string, 0)
		for i := range deviceRows {
			if deviceRows[i].Status == browserStatusActive {
				if _, proven := live[deviceRows[i].ID]; !proven {
					staleIDs = append(staleIDs, deviceRows[i].ID)
				}
			}
		}
		if len(staleIDs) > 0 {
			if updateErr := tx.Model(&persistence.BrowserSession{}).
				Where("id IN ?", staleIDs).
				Updates(map[string]interface{}{"status": browserStatusUnknown}).Error; updateErr != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "reconcile browser sessions", nil)
			}
			if findErr = tx.
				Where("actor_ptid = ? AND device_id = ?", strings.TrimSpace(actorID), deviceID).
				Order("created_at DESC").
				Find(&deviceRows).Error; findErr != nil {
				return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "reload browser sessions", nil)
			}
		}
		return nil
	})
	if err != nil {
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
		if handoff := browserHandoff(row); handoff != nil &&
			(handoff.State == "waiting" || handoff.State == "human") {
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
		SessionId:      row.ID,
		ConversationId: row.ConversationID,
		TurnId:         row.TurnID,
		DeviceId:       row.DeviceID,
		Engine:         row.Engine,
		Status:         browserSessionStatusToProto(row.Status),
		Lease:          browserLeaseToProto(row.Lease),
		Tabs:           browserTabsProto(row.TabsJSON),
		CreatedAt:      timestamppb.New(row.CreatedAt),
		LeaseVersion:   row.LeaseVersion,
		Handoff:        browserHandoff(row),
	}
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
	handoff := browserHandoff(original)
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
	if handoff == nil || handoff.RequestId != req.GetHandoffRequestId() {
		return invalidToolState("browser handoff changed; reload its original task")
	}
	action := req.GetControlAction()
	pendingErr := validateBrowserHandoffPending(call, turn)
	// An exact replay does not advance the lease or re-enable page actions.
	if row.LeaseVersion == req.GetExpectedLeaseVersion()+1 && handoff.TabId == req.GetTabId() &&
		((action == "takeover" && pendingErr == nil && handoff.State == "human" && row.Lease == browserLeaseHuman) ||
			(action == "return" && handoff.State == "returned" && row.Lease == browserLeaseAgent)) {
		*saved = row
		return nil
	}
	if pendingErr != nil {
		return pendingErr
	}
	if row.LeaseVersion != req.GetExpectedLeaseVersion() {
		return invalidToolState("browser lease version is stale; reload this task")
	}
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
			(replacement.HandoffRequestID != "" && replacement.ID != row.ID) {
			return invalidToolState("replacement browser tab is unavailable or belongs to another wait")
		}
		origin, err := browserOrigin(tab.Url)
		if err != nil || origin != handoff.Origin {
			return invalidToolRequest("replacement must have the same site origin as the original tab")
		}
		if replacement.ID != row.ID {
			if err := tx.Model(&row).Updates(map[string]interface{}{
				"handoff_request_id": "", "handoff_json": "", "lease_version": row.LeaseVersion + 1,
			}).Error; err != nil {
				return err
			}
			if row.Status == browserStatusClosed {
				if err := tx.Delete(&row).Error; err != nil {
					return err
				}
			}
			replacement.LeaseVersion = row.LeaseVersion
			row = replacement
		}
		handoff.TabId, handoff.State = tab.TabId, "human"
		row.Lease = browserLeaseHuman
	case "end":
		handoff.State = "ended"
		row.Lease = browserLeaseHuman
	default:
		return invalidToolRequest("unknown browser control action")
	}
	row.LeaseVersion++
	if err := persistBrowserHandoffTx(tx, &row, handoff); err != nil {
		return err
	}
	if action == "return" {
		if err := tx.Model(&row).Update("tabs_json", row.TabsJSON).Error; err != nil {
			return err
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
		return "", persistBrowserHandoffTx(tx, &row, handoff)
	}
	if handoff.State != "returned" || row.Lease != browserLeaseAgent || row.Status != browserStatusActive {
		return "", invalidToolState("return browser control before resuming this task")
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
