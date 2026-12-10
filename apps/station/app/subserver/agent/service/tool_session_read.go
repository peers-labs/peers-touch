package service

import (
	"context"
	"net/http"
	"strings"

	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
)

// This is a read dependency on the existing Conversation owner, not a session
// grant or a second truth store. Archived history remains readable; deletion,
// another account and a detached session cannot authorize a mobile read.
func readableToolConversation(db *gorm.DB, actorID, conversationID string) *gorm.DB {
	return db.Model(&persistence.Conversation{}).Select("id").
		Where("id = ? AND actor_ptid = ? AND status IN ?",
			strings.TrimSpace(conversationID), strings.TrimSpace(actorID),
			[]string{"active", "archived", "compressed"})
}

func exactToolSessionRead(db *gorm.DB, actorID, conversationID, sessionID string) (*gorm.DB, error) {
	actorID, conversationID, sessionID = strings.TrimSpace(actorID), strings.TrimSpace(conversationID), strings.TrimSpace(sessionID)
	if actorID == "" || conversationID == "" || sessionID == "" || len(conversationID) > 256 || len(sessionID) > 160 {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "exact session and conversation required", nil)
	}
	return db.Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND conversation_id IN (?)",
		sessionID, actorID, conversationID, readableToolConversation(db, actorID, conversationID)).Limit(1), nil
}

func (s *BrowserSessionService) ReadSession(ctx context.Context, actorID, conversationID, sessionID string) ([]persistence.BrowserSession, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	query, err := exactToolSessionRead(db, actorID, conversationID, sessionID)
	if err != nil {
		return nil, err
	}
	var rows []persistence.BrowserSession
	if err := query.Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "read browser session", err)
	}
	if len(rows) == 0 {
		return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "browser session unavailable", nil)
	}
	return rows, nil
}

func (s *TerminalSessionService) ReadSession(ctx context.Context, actorID, conversationID, sessionID string) ([]persistence.TerminalSession, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	query, err := exactToolSessionRead(db, actorID, conversationID, sessionID)
	if err != nil {
		return nil, err
	}
	var rows []persistence.TerminalSession
	if err := query.Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "read terminal session", err)
	}
	if len(rows) == 0 {
		return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "terminal session unavailable", nil)
	}
	return rows, nil
}
