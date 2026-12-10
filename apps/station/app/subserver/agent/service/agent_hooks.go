package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Station variants are reached only through the existing trusted Dashboard
// administrator boundary. Actor methods never accept a caller-supplied owner.
func (s *AgentService) ListAgentHooks(ctx context.Context, ptid string) (*model.ListAgentHooksResponse, error) {
	if strings.TrimSpace(ptid) == "" {
		return nil, hookRequestError("authenticated Actor is required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return listAgentHooksTx(db.WithContext(ctx), ptid, false)
}

func (s *AgentService) ListStationAgentHooks(ctx context.Context) (*model.ListAgentHooksResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return listAgentHooksTx(db.WithContext(ctx), "", true)
}

func listAgentHooksTx(tx *gorm.DB, ptid string, station bool) (*model.ListAgentHooksResponse, error) {
	query := tx.Where("deleted_at IS NULL")
	if station {
		query = query.Where("owner_kind = ? AND owner_ptid = ?", "station", "")
	} else {
		query = query.Where("(owner_kind = ? AND owner_ptid = ?) OR (owner_kind = ? AND owner_ptid = ?)",
			"actor", ptid, "station", "")
	}
	var rows []persistence.AgentHook
	// Selection and admission transactions retain the rule until their Agent
	// update or snapshot commits; deletion cannot leave a new dangling ref.
	if err := query.Clauses(clause.Locking{Strength: "SHARE"}).Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	response := &model.ListAgentHooksResponse{}
	for _, row := range rows {
		rule, err := decodeAgentHookRule(&row)
		if err != nil {
			return nil, err
		}
		response.Rules = append(response.Rules, rule)
	}
	return response, nil
}

func (s *AgentService) PutAgentHook(ctx context.Context, ptid string, request *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error) {
	if strings.TrimSpace(ptid) == "" {
		return nil, hookRequestError("authenticated Actor is required")
	}
	return s.putAgentHook(ctx, ptid, false, request)
}

func (s *AgentService) PutStationAgentHook(ctx context.Context, request *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error) {
	return s.putAgentHook(ctx, "", true, request)
}

func (s *AgentService) putAgentHook(ctx context.Context, ptid string, station bool, request *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return putAgentHookTx(db.WithContext(ctx), ptid, station, request)
}

func putAgentHookTx(tx *gorm.DB, ptid string, station bool, request *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error) {
	if request == nil {
		return nil, hookRequestError("Hook request is required")
	}
	if err := validateAgentHookDefinition(request.Definition, station); err != nil {
		return nil, hookRequestError(err.Error())
	}
	owner := "actor"
	if station {
		owner = "station"
	}
	body, err := proto.Marshal(request.Definition)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	row := persistence.AgentHook{ID: request.HookId, OwnerKind: owner, OwnerPTID: ptid,
		Version: request.ExpectedVersion + 1, Definition: body, CreatedAt: now, UpdatedAt: now}
	if row.ID == "" {
		if request.ExpectedVersion != 0 {
			return nil, hookRequestError("new Hook cannot carry an existing revision")
		}
		row.ID = generateID("hook")
		if err := tx.Create(&row).Error; err != nil {
			return nil, err
		}
	} else {
		if request.ExpectedVersion == 0 || request.ExpectedVersion == ^uint64(0) {
			return nil, hookRequestError("Hook update requires its observed revision")
		}
		result := tx.Model(&persistence.AgentHook{}).Where(
			"id = ? AND owner_kind = ? AND owner_ptid = ? AND version = ? AND deleted_at IS NULL",
			row.ID, owner, ptid, request.ExpectedVersion).Updates(map[string]any{
			"definition": body, "version": row.Version, "updated_at": now,
		})
		if result.Error != nil {
			return nil, result.Error
		}
		if result.RowsAffected != 1 {
			return nil, hookConflict("Hook changed or is not owned by the requesting principal")
		}
	}
	rule, err := decodeAgentHookRule(&row)
	return &model.PutAgentHookResponse{Rule: rule}, err
}

func (s *AgentService) DeleteAgentHook(ctx context.Context, ptid string, request *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error) {
	if strings.TrimSpace(ptid) == "" {
		return nil, hookRequestError("authenticated Actor is required")
	}
	return s.deleteAgentHook(ctx, ptid, false, request)
}

func (s *AgentService) DeleteStationAgentHook(ctx context.Context, request *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error) {
	return s.deleteAgentHook(ctx, "", true, request)
}

func (s *AgentService) deleteAgentHook(ctx context.Context, ptid string, station bool, request *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	response, changed, err := deleteAgentHookAndSelectionsTx(db.WithContext(ctx), ptid, station, request)
	if err == nil {
		for _, agent := range changed {
			s.publishAuthorityInvalidation(ctx, domain.AgentAuthorityInvalidation{
				Reason:  domain.AgentAuthorityInvalidationAgentUpdated,
				AgentID: agent.ID, AgentVersion: uint64(agent.Version),
			}, agent.OwnerActorPTID)
		}
	}
	return response, err
}

func deleteAgentHookTx(tx *gorm.DB, ptid string, station bool, request *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error) {
	response, _, err := deleteAgentHookAndSelectionsTx(tx, ptid, station, request)
	return response, err
}

func deleteAgentHookAndSelectionsTx(db *gorm.DB, ptid string, station bool, request *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, []persistence.Agent, error) {
	if request == nil || request.HookId == "" || request.ExpectedVersion == 0 ||
		request.ExpectedVersion == ^uint64(0) {
		return nil, nil, hookRequestError("Hook deletion requires its identity and observed revision")
	}
	owner := "actor"
	if station {
		owner = "station"
	}
	now := time.Now().UTC()
	var changed []persistence.Agent
	err := db.Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&persistence.AgentHook{}).Where(
			"id = ? AND owner_kind = ? AND owner_ptid = ? AND version = ? AND deleted_at IS NULL",
			request.HookId, owner, ptid, request.ExpectedVersion).Updates(map[string]any{
			"deleted_at": now, "updated_at": now, "version": request.ExpectedVersion + 1,
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return hookConflict("Hook changed or is not owned by the requesting principal")
		}
		query := tx.Where("config_json LIKE ?", "%"+request.HookId+"%")
		if !station {
			query = query.Where("owner_actor_ptid = ?", ptid)
		}
		var agents []persistence.Agent
		if err := query.Order("id ASC").Find(&agents).Error; err != nil {
			return err
		}
		for _, agent := range agents {
			selection, err := readAgentHookSelection(agent.ConfigJSON)
			if err != nil {
				return err
			}
			ids := make([]string, 0, len(selection.HookIds))
			for _, id := range selection.HookIds {
				if id != request.HookId {
					ids = append(ids, id)
				}
			}
			if len(ids) == len(selection.HookIds) {
				continue
			}
			selection.HookIds = ids
			// Reuse the Agent selection owner for CAS, config preservation and
			// capability revisions. Already admitted snapshots remain intact.
			response, err := setAgentHookSelectionTx(tx.Statement.Context, tx, agent.OwnerActorPTID,
				&model.SetAgentHookSelectionRequest{AgentId: agent.ID,
					ExpectedAgentVersion: uint64(agent.Version), Selection: selection})
			if err != nil {
				return err
			}
			agent.Version = int64(response.AgentVersion)
			changed = append(changed, agent)
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	return &model.DeleteAgentHookResponse{Deleted: true}, changed, nil
}

func decodeAgentHookRule(row *persistence.AgentHook) (*model.AgentHookRule, error) {
	def := &model.AgentHookDefinition{}
	if row == nil || proto.Unmarshal(row.Definition, def) != nil ||
		(row.OwnerKind != "station" && row.OwnerKind != "actor") ||
		(row.OwnerKind == "station") != (row.OwnerPTID == "") || row.Version == 0 {
		return nil, hookConflict("persisted Agent Hook is invalid")
	}
	if err := validateAgentHookDefinition(def, row.OwnerKind == "station"); err != nil {
		return nil, hookConflict("persisted Agent Hook is invalid: " + err.Error())
	}
	return &model.AgentHookRule{HookId: row.ID, OwnerKind: row.OwnerKind, OwnerPtid: row.OwnerPTID,
		Version: row.Version, Definition: def, UpdatedAt: timestamppb.New(row.UpdatedAt)}, nil
}

const agentHookSelectionKey = "hook_selection"

func readAgentHookSelection(configJSON string) (*model.AgentHookSelection, error) {
	selection := &model.AgentHookSelection{InheritGlobal: true}
	if strings.TrimSpace(configJSON) == "" {
		return selection, nil
	}
	var config map[string]json.RawMessage
	if err := json.Unmarshal([]byte(configJSON), &config); err != nil || config == nil {
		return nil, hookConflict("Agent Hook selection requires a valid Agent config object")
	}
	if body, exists := config[agentHookSelectionKey]; exists {
		if string(body) == "null" {
			return nil, hookRequestError("Agent Hook selection cannot be null")
		}
		selection.Reset()
		if err := protojson.Unmarshal(body, selection); err != nil {
			return nil, hookRequestError("Agent Hook selection is invalid")
		}
	}
	if err := validateHookIdentifiers(selection.HookIds, 64); err != nil {
		return nil, hookRequestError(err.Error())
	}
	return selection, nil
}

func (s *AgentService) SetAgentHookSelection(ctx context.Context, ptid string, request *model.SetAgentHookSelectionRequest) (*model.SetAgentHookSelectionResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var response *model.SetAgentHookSelectionResponse
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var saveErr error
		response, saveErr = setAgentHookSelectionTx(ctx, tx, ptid, request)
		return saveErr
	})
	if err == nil {
		s.publishAuthorityInvalidation(ctx, domain.AgentAuthorityInvalidation{
			Reason:  domain.AgentAuthorityInvalidationAgentUpdated,
			AgentID: request.AgentId, AgentVersion: response.AgentVersion,
		}, ptid)
	}
	return response, err
}

func setAgentHookSelectionTx(ctx context.Context, tx *gorm.DB, ptid string, request *model.SetAgentHookSelectionRequest) (*model.SetAgentHookSelectionResponse, error) {
	if request == nil || request.Selection == nil || request.ExpectedAgentVersion == 0 ||
		request.ExpectedAgentVersion >= 1<<63-1 {
		return nil, hookRequestError("Agent Hook selection requires the observed Agent revision")
	}
	if err := validateHookIdentifiers(request.Selection.HookIds, 64); err != nil {
		return nil, hookRequestError(err.Error())
	}
	agent, err := getOwnedAgentWithDB(ctx, tx, ptid, request.AgentId)
	if err != nil {
		return nil, err
	}
	if uint64(agent.Version) != request.ExpectedAgentVersion {
		return nil, hookConflict("Agent changed during Hook selection")
	}
	if _, err := resolveAgentHookSelectionTx(tx, agent, request.Selection); err != nil {
		return nil, err
	}
	config := map[string]json.RawMessage{}
	if agent.ConfigJSON != "" {
		if json.Unmarshal([]byte(agent.ConfigJSON), &config) != nil || config == nil {
			return nil, hookConflict("Agent configuration is invalid")
		}
	}
	config[agentHookSelectionKey], err = protojson.Marshal(request.Selection)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(config)
	if err != nil {
		return nil, err
	}
	next := agent.Version + 1
	result := tx.Model(&persistence.Agent{}).Where("id = ? AND owner_actor_ptid = ? AND version = ?",
		agent.ID, ptid, agent.Version).Updates(map[string]any{
		"config_json": string(body), "version": next, "updated_at": time.Now().UTC(),
	})
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected != 1 {
		return nil, hookConflict("Agent changed during Hook selection")
	}
	// Keep the existing Agent capability revision projection coherent.
	if err := tx.Model(&persistence.AgentCapabilityBinding{}).
		Where("ptid = ? AND agent_id = ? AND tombstoned_at IS NULL", ptid, agent.ID).
		Updates(map[string]any{"agent_version": next, "revision": gorm.Expr("revision + 1"),
			"updated_at": time.Now().UTC()}).Error; err != nil {
		return nil, err
	}
	return &model.SetAgentHookSelectionResponse{AgentVersion: uint64(next),
		Selection: proto.Clone(request.Selection).(*model.AgentHookSelection)}, nil
}

func resolveAgentHookSelectionTx(tx *gorm.DB, agent *persistence.Agent, selection *model.AgentHookSelection) (*model.AgentHookSnapshot, error) {
	response, err := listAgentHooksTx(tx, agent.OwnerActorPTID, false)
	if err != nil {
		return nil, err
	}
	selected := make(map[string]bool, len(selection.HookIds))
	for _, id := range selection.HookIds {
		selected[id] = true
	}
	snapshot := &model.AgentHookSnapshot{AgentId: agent.ID, AgentVersion: uint64(agent.Version)}
	for _, rule := range response.Rules {
		def := rule.Definition
		explicit := selected[rule.HookId]
		delete(selected, rule.HookId)
		if def.Enabled && (explicit || def.Required || (def.Global && selection.InheritGlobal)) {
			snapshot.Rules = append(snapshot.Rules, rule)
		}
	}
	if len(selected) != 0 {
		return nil, hookConflict("Agent selects a deleted or unauthorized Hook")
	}
	if len(snapshot.Rules) > 64 {
		return nil, hookConflict("effective Agent Hooks exceed 64 rules")
	}
	sort.Slice(snapshot.Rules, func(i, j int) bool {
		a, b := snapshot.Rules[i], snapshot.Rules[j]
		if a.Definition.Order != b.Definition.Order {
			return a.Definition.Order < b.Definition.Order
		}
		return a.HookId < b.HookId
	})
	return snapshot, nil
}

func freezeAgentHooksTx(tx *gorm.DB, ptid, agentID string) (*model.AgentHookSnapshot, error) {
	var agent persistence.Agent
	if err := tx.Where("id = ? AND (owner_actor_ptid = ? OR visibility = ?)",
		agentID, ptid, "workspace").First(&agent).Error; err != nil {
		return nil, err
	}
	selection, err := readAgentHookSelection(agent.ConfigJSON)
	if err != nil {
		return nil, err
	}
	return resolveAgentHookSelectionTx(tx, &agent, selection)
}

func agentHooksForAttemptTx(tx *gorm.DB, config *TurnConfig, candidate *model.RuntimeSnapshot) (*model.AgentHookSnapshot, error) {
	// Replay and retry belong to an already admitted Turn. Rules changed after
	// that admission cannot replace its original, integrity-checked snapshot.
	query := func() *gorm.DB {
		return tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
			Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
			Joins("JOIN agent_conversations AS conversations ON conversations.id = turns.conversation_id").
			Where("attempts.turn_id = ? AND conversations.id = ? AND conversations.actor_ptid = ? AND conversations.agent_id = ?",
				config.TurnID, config.ConversationID, config.ActorID, config.AgentID)
	}
	var attempt persistence.TurnAttempt
	if err := query().Where("attempts.id = ?", config.AttemptID).First(&attempt).Error; err != nil {
		return nil, err
	}
	if len(attempt.RuntimeSnapshot) == 0 && config.ExistingTurnID != "" {
		if config.ExistingTurnID != config.TurnID {
			return nil, hookConflict("retry Hook source belongs to another Turn")
		}
		attempt = persistence.TurnAttempt{}
		if err := query().Where("attempts.id <> ? AND attempts.runtime_snapshot IS NOT NULL", config.AttemptID).
			Order("attempts.attempt_index ASC").First(&attempt).Error; err != nil {
			return nil, err
		}
	}
	if len(attempt.RuntimeSnapshot) != 0 {
		original, err := checkedAttemptRuntimeSnapshot(&attempt)
		if err != nil {
			return nil, err
		}
		if original.HookSnapshot == nil {
			return nil, nil
		}
		return proto.Clone(original.HookSnapshot).(*model.AgentHookSnapshot), nil
	}
	frozen, err := freezeAgentHooksTx(tx, config.ActorID, config.AgentID)
	if err != nil {
		return nil, err
	}
	version, err := strconv.ParseUint(candidate.AgentConfigVersion, 10, 64)
	if err != nil || frozen.AgentVersion != version {
		return nil, hookConflict("Agent changed while freezing Hook rules")
	}
	return frozen, nil
}

func hookRequestError(message string) error {
	return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, message, nil)
}

func hookConflict(message string) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, fmt.Sprintf("Agent Hook: %s", message), nil)
}
