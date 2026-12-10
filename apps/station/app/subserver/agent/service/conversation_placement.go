package service

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func conversationPlacementMeta(row *persistence.Conversation) (map[string]string, error) {
	meta := map[string]string{}
	if len(row.Meta) > 0 {
		if err := json.Unmarshal(row.Meta, &meta); err != nil {
			return nil, err
		}
	}
	return meta, nil
}

// UpdateColumns deliberately leaves updated_at and all work state untouched.
func saveConversationPlacement(tx *gorm.DB, actor string, row *persistence.Conversation, meta map[string]string) (*model.Conversation, error) {
	data, err := json.Marshal(meta)
	if err != nil {
		return nil, err
	}
	result := tx.Model(&persistence.Conversation{}).
		Where("id = ? AND actor_ptid = ? AND version = ? AND status != ?", row.ID, actor, row.Version, "deleted").
		UpdateColumns(map[string]any{"meta": data, "version": row.Version + 1})
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected != 1 {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusConflict, "Conversation placement changed; read it again", nil)
	}
	current, err := readConversationTx(tx, actor, row.ID)
	if err != nil {
		return nil, err
	}
	return ConversationToProto(current), nil
}

func pinConversationTx(tx *gorm.DB, actor string, request *model.PinConversationRequest) (*model.Conversation, error) {
	var row persistence.Conversation
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ? AND status != ?", request.ConversationId, actor, "deleted").
		Take(&row).Error; err != nil {
		return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "Conversation unavailable", err)
	}
	if row.Version != request.ExpectedVersion {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusConflict, "Conversation placement changed; read it again", nil)
	}
	meta, err := conversationPlacementMeta(&row)
	if err != nil {
		return nil, err
	}
	meta["pinned"] = strconv.FormatBool(request.Pinned)
	// A moved member joins the end of its new partition. Subsequent replies do
	// not change this position, and the original topic is never recreated.
	meta["sort_order"] = "append:" + strconv.FormatInt(time.Now().UTC().UnixMilli(), 10)
	return saveConversationPlacement(tx, actor, &row, meta)
}

func reorderConversationsTx(tx *gorm.DB, actor string, request *model.ReorderConversationsRequest) ([]*model.Conversation, error) {
	var rows []persistence.Conversation
	// Lock in identity order rather than requested visual order to keep
	// concurrent opposite reorders from taking locks in opposite sequences.
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("actor_ptid = ? AND status != ?", actor, "deleted").Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	members := map[string]*persistence.Conversation{}
	metadata := map[string]map[string]string{}
	for index := range rows {
		meta, err := conversationPlacementMeta(&rows[index])
		if err != nil {
			return nil, err
		}
		if (meta["pinned"] == "true") == request.Pinned {
			members[rows[index].ID] = &rows[index]
			metadata[rows[index].ID] = meta
		}
	}
	conflict := func() error {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusConflict, "Complete Conversation partition changed; read it again", nil)
	}
	if len(members) != len(request.Targets) {
		return nil, conflict()
	}
	for _, target := range request.Targets {
		row := members[target.ConversationId]
		if row == nil || row.Version != target.ExpectedVersion {
			return nil, conflict()
		}
	}
	results := make([]*model.Conversation, 0, len(request.Targets))
	for index, target := range request.Targets {
		meta := metadata[target.ConversationId]
		meta["sort_order"] = strconv.Itoa(index)
		result, err := saveConversationPlacement(tx, actor, members[target.ConversationId], meta)
		if err != nil {
			return nil, err
		}
		results = append(results, result)
	}
	return results, nil
}
