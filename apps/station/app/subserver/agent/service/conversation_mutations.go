package service

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// These are the original ConversationService owners shared by its ordinary
// APIs and durable command envelope. Receipt writes use the caller transaction.
func createConversationTx(tx *gorm.DB, actor, id string, request *model.CreateConversationRequest) (*domain.Conversation, error) {
	agentID := strings.TrimSpace(request.GetAgentId())
	if actor == "" || agentID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"agent_id and ptid are required", nil)
	}
	if _, err := getVisibleAgentForConversationTx(tx, actor, agentID); err != nil {
		return nil, err
	}
	id = strings.TrimSpace(id)
	if id == "" {
		id = generateID("conv")
	}
	title := strings.TrimSpace(request.GetTitle())
	if title == "" {
		title = "New Chat"
	}
	now := time.Now().UTC()
	row := &persistence.Conversation{
		ID: id, AgentID: agentID, ActorPTID: actor, Title: title,
		Description: optionalString(request.GetDescription()),
		ModelName:   optionalString(request.GetModelName()), ProviderID: request.GetProviderId(),
		Status: string(domain.ConversationStatusActive), Version: 1,
		CreatedAt: now, UpdatedAt: now,
	}
	if err := tx.Create(row).Error; err != nil {
		return nil, err
	}
	return persistenceConversationToDomain(row)
}

func readConversationTx(tx *gorm.DB, actor, id string) (*domain.Conversation, error) {
	var row persistence.Conversation
	if err := tx.Where("id = ? AND actor_ptid = ?", id, actor).First(&row).Error; err != nil {
		return nil, err
	}
	return persistenceConversationToDomain(&row)
}

func updateConversationTx(tx *gorm.DB, actor string, request *model.UpdateConversationRequest) (*domain.Conversation, error) {
	id := strings.TrimSpace(request.GetConversationId())
	if actor == "" || id == "" || request.GetExpectedVersion() == 0 {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"ptid, conversation_id and expected_version are required", nil)
	}
	row, err := lockDeletionTarget(tx, actor, ConversationDeletionTarget{
		ConversationID: id, ExpectedVersion: request.GetExpectedVersion(),
	})
	if err != nil {
		return nil, err
	}
	updates := map[string]interface{}{"updated_at": time.Now().UTC(), "version": gorm.Expr("version + 1")}
	if request.Title != nil && strings.TrimSpace(*request.Title) != "" {
		updates["title"] = *request.Title
	}
	if request.Description != nil {
		updates["description"] = optionalString(*request.Description)
	}
	if (request.ModelName == nil) != (request.ProviderId == nil) {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"model_name and provider_id must replace the Topic override together", nil)
	}
	if request.ModelName != nil {
		name, provider := strings.TrimSpace(*request.ModelName), strings.TrimSpace(*request.ProviderId)
		if (name == "") != (provider == "") {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
				"model_name and provider_id must both be set or both be empty", nil)
		}
		updates["model_name"], updates["provider_id"] = optionalString(name), provider
	}
	if len(request.Meta) > 0 {
		meta := map[string]string{}
		if len(row.Meta) > 0 {
			if err := json.Unmarshal(row.Meta, &meta); err != nil {
				return nil, err
			}
		}
		for key, value := range request.Meta {
			meta[key] = value
		}
		encoded, err := json.Marshal(meta)
		if err != nil {
			return nil, err
		}
		updates["meta"] = encoded
	}
	if request.ActiveBranchMessageId != nil {
		updates["active_branch_message_id"] = strings.TrimSpace(*request.ActiveBranchMessageId)
	}
	if err := tx.Model(row).Updates(updates).Error; err != nil {
		return nil, err
	}
	return readConversationTx(tx, actor, id)
}

func setConversationStatusTx(tx *gorm.DB, actor, id string, version uint64, status domain.ConversationStatus) (*domain.Conversation, error) {
	id = strings.TrimSpace(id)
	if actor == "" || id == "" || version == 0 {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"ptid, conversation_id and expected_version are required", nil)
	}
	row, err := lockDeletionTarget(tx, actor, ConversationDeletionTarget{ConversationID: id, ExpectedVersion: version})
	if err != nil {
		return nil, err
	}
	if status == domain.ConversationStatusActive && row.Status != string(domain.ConversationStatusArchived) {
		return nil, errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
			"conversation is not archived or version changed", nil)
	}
	if err := tx.Model(row).Updates(map[string]interface{}{
		"status": string(status), "updated_at": time.Now().UTC(), "version": gorm.Expr("version + 1"),
	}).Error; err != nil {
		return nil, err
	}
	return readConversationTx(tx, actor, id)
}
