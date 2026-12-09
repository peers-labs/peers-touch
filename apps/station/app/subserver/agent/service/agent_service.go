package service

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type AgentService struct {
	eventBus        domain.EventBus
	conversations   *ConversationService
	externalRuntime *ExternalRuntimeService
}

func (s *AgentService) SetConversationDeletion(conversations *ConversationService, runtime *ExternalRuntimeService) {
	s.conversations = conversations
	s.externalRuntime = runtime
}

func NewAgentService() *AgentService {
	return &AgentService{conversations: NewConversationService()}
}

func (s *AgentService) SetEventBus(eventBus domain.EventBus) {
	s.eventBus = eventBus
}

func (s *AgentService) ListAgents(ctx context.Context, options domain.AgentListOptions) ([]domain.Agent, int64, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, 0, err
	}
	actorPTID := strings.TrimSpace(options.ActorPTID)
	if actorPTID == "" {
		return nil, 0, errcode.New(errcode.AgentUnauthorized, http.StatusUnauthorized, "actor_ptid is required", nil)
	}
	page, pageSize := normalizePage(options.Page, options.PageSize)
	query := db.WithContext(ctx).Model(&persistence.Agent{}).
		Where("owner_actor_ptid = ? OR visibility = ?", actorPTID, string(domain.AgentVisibilityWorkspace))
	if options.Visibility != "" {
		query = query.Where("visibility = ?", string(normalizeAgentVisibility(options.Visibility)))
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		logger.Errorf(ctx, "failed to count agents: actor_ptid=%s err=%v", actorPTID, err)
		return nil, 0, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to count agents", err)
	}

	var records []persistence.Agent
	if err := query.Order("updated_at DESC").Limit(pageSize).Offset((page - 1) * pageSize).Find(&records).Error; err != nil {
		logger.Errorf(ctx, "failed to list agents: actor_ptid=%s err=%v", actorPTID, err)
		return nil, 0, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to list agents", err)
	}
	agents := make([]domain.Agent, 0, len(records))
	for i := range records {
		agents = append(agents, persistenceAgentToDomain(&records[i]))
	}
	return agents, total, nil
}

func (s *AgentService) GetAgent(ctx context.Context, actorPTID, agentID string) (*domain.Agent, error) {
	record, err := s.getVisibleAgent(ctx, actorPTID, agentID)
	if err != nil {
		return nil, err
	}
	agent := persistenceAgentToDomain(record)
	return &agent, nil
}

func (s *AgentService) CreateAgent(ctx context.Context, options domain.AgentUpsertOptions) (*domain.Agent, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	agent, err := s.createAgentTx(ctx, db.WithContext(ctx), options)
	if err == nil {
		s.PublishAgentObjectEvent(ctx, domain.EventTypeAgentCreated, agent)
	}
	return agent, err
}

func (s *AgentService) createAgentTx(
	ctx context.Context,
	tx *gorm.DB,
	options domain.AgentUpsertOptions,
) (*domain.Agent, error) {
	actorPTID := strings.TrimSpace(options.ActorPTID)
	if actorPTID == "" {
		return nil, errcode.New(errcode.AgentUnauthorized, http.StatusUnauthorized, "actor_ptid is required", nil)
	}
	name := strings.TrimSpace(options.Name)
	if name == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "name is required", nil)
	}
	if err := ensureAgentNameAvailable(ctx, tx, actorPTID, name, ""); err != nil {
		return nil, err
	}
	thinkingMode, err := normalizeThinkingMode(options.ThinkingMode)
	if err != nil {
		return nil, err
	}
	configJSON, err := normalizeAgentConfigJSON(options.ConfigJSON)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	record := persistence.Agent{
		ID:                generateID("agent"),
		Name:              name,
		Title:             strings.TrimSpace(options.Title),
		Description:       strings.TrimSpace(options.Description),
		ProviderID:        strings.TrimSpace(options.ProviderID),
		ModelName:         strings.TrimSpace(options.ModelName),
		Effort:            strings.TrimSpace(options.Effort),
		ThinkingMode:      string(thinkingMode),
		Visibility:        string(normalizeAgentVisibility(options.Visibility)),
		OwnerActorPTID:    actorPTID,
		IdentityPrompt:    options.IdentityPrompt,
		AgentConfigPrompt: options.AgentConfigPrompt,
		ConfigJSON:        configJSON,
		Version:           1,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	if err := tx.WithContext(ctx).Create(&record).Error; err != nil {
		logger.Errorf(ctx, "failed to create agent: actor_ptid=%s err=%v", actorPTID, err)
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to create agent", err)
	}
	agent := persistenceAgentToDomain(&record)
	return &agent, nil
}

func (s *AgentService) UpdateAgent(ctx context.Context, options domain.AgentUpsertOptions) (*domain.Agent, error) {
	return s.updateAgent(ctx, options, nil, nil, nil)
}

func (s *AgentService) updateAgent(ctx context.Context, options domain.AgentUpsertOptions,
	before func(*gorm.DB) error, after func(*gorm.DB, *domain.Agent) error,
	details *model.AgentDetailsPatch) (*domain.Agent, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var updatedAgent domain.Agent
	var casLostResourceID string
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if before != nil {
			if err := before(tx); err != nil {
				return err
			}
		}
		record, loadErr := getOwnedAgentWithDB(ctx, tx, options.ActorPTID, options.AgentID)
		if loadErr != nil {
			return loadErr
		}
		if options.Version <= 0 || record.Version != options.Version {
			return errcode.NewActiveMutationConflict(record.ID, options.Version, record.Version)
		}
		if details != nil {
			options = agentUpdateOptions(options.ActorPTID, agentUpdateRequestFromRecord(record))
			if details.Name != nil {
				options.Name, options.Title = *details.Name, *details.Name
			}
			if details.Description != nil {
				options.Description = *details.Description
			}
			if details.AgentConfigPrompt != nil {
				options.AgentConfigPrompt = *details.AgentConfigPrompt
			}
		}
		configJSON, err := normalizeAgentConfigJSON(options.ConfigJSON)
		if err != nil {
			return err
		}
		if err := protectBuiltinCore(record, &options); err != nil {
			return err
		}
		requestedThinkingMode := options.ThinkingMode
		if strings.TrimSpace(string(requestedThinkingMode)) == "" {
			requestedThinkingMode = domain.ThinkingMode(record.ThinkingMode)
		}
		thinkingMode, normalizeErr := normalizeThinkingMode(requestedThinkingMode)
		if normalizeErr != nil {
			return normalizeErr
		}
		requestedName := strings.TrimSpace(options.Name)
		if requestedName != "" && requestedName != record.Name {
			if nameErr := ensureAgentNameAvailable(
				ctx,
				tx,
				options.ActorPTID,
				requestedName,
				record.ID,
			); nameErr != nil {
				return nameErr
			}
			record.Name = requestedName
		}
		record.Title = strings.TrimSpace(options.Title)
		record.Description = strings.TrimSpace(options.Description)
		record.ProviderID = strings.TrimSpace(options.ProviderID)
		record.ModelName = strings.TrimSpace(options.ModelName)
		record.Effort = strings.TrimSpace(options.Effort)
		record.ThinkingMode = string(thinkingMode)
		record.Visibility = string(normalizeAgentVisibility(options.Visibility))
		record.IdentityPrompt = options.IdentityPrompt
		record.AgentConfigPrompt = options.AgentConfigPrompt
		record.ConfigJSON = configJSON
		nextVersion := record.Version + 1
		now := time.Now()
		updates := map[string]interface{}{
			"name":                record.Name,
			"title":               record.Title,
			"description":         record.Description,
			"provider_id":         record.ProviderID,
			"model_name":          record.ModelName,
			"effort":              record.Effort,
			"thinking_mode":       record.ThinkingMode,
			"visibility":          record.Visibility,
			"identity_prompt":     record.IdentityPrompt,
			"agent_config_prompt": record.AgentConfigPrompt,
			"config_json":         record.ConfigJSON,
			"version":             nextVersion,
			"updated_at":          now,
		}
		result := tx.Model(&persistence.Agent{}).
			Where("id = ? AND owner_actor_ptid = ? AND version = ?", record.ID, options.ActorPTID, record.Version).
			Updates(updates)
		if result.Error != nil {
			logger.Errorf(ctx, "failed to update agent: actor_ptid=%s agent_id=%s err=%v", options.ActorPTID, options.AgentID, result.Error)
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to update agent", result.Error)
		}
		if result.RowsAffected != 1 {
			// No mutation precedes the CAS write, so ending this read-only loser
			// transaction allows an authoritative revision read after the winner commits.
			casLostResourceID = record.ID
			return nil
		}
		rebase := tx.Model(&persistence.AgentCapabilityBinding{}).
			Where("ptid = ? AND agent_id = ? AND tombstoned_at IS NULL", options.ActorPTID, record.ID).
			Updates(map[string]interface{}{
				"agent_version": nextVersion,
				"revision":      gorm.Expr("revision + 1"),
				"updated_at":    now,
			})
		if rebase.Error != nil {
			logger.Errorf(ctx, "failed to rebase agent capability bindings: actor_ptid=%s agent_id=%s err=%v",
				options.ActorPTID, options.AgentID, rebase.Error)
			return errcode.New(
				errcode.AgentInternal,
				http.StatusInternalServerError,
				"failed to rebase agent capability bindings",
				rebase.Error,
			)
		}
		if err := tx.Where("id = ? AND owner_actor_ptid = ?", record.ID, options.ActorPTID).
			First(record).Error; err != nil {
			return errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to re-read agent after update", err)
		}
		updatedAgent = persistenceAgentToDomain(record)
		if after != nil {
			return after(tx, &updatedAgent)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if casLostResourceID != "" {
		actualRevision, loadErr := loadAuthoritativeAgentRevision(ctx, db, options.ActorPTID, casLostResourceID)
		if loadErr != nil {
			logger.Errorf(ctx, "failed to load agent revision after CAS conflict: actor_ptid=%s agent_id=%s err=%v",
				options.ActorPTID, options.AgentID, loadErr)
			return nil, errcode.New(
				errcode.AgentInternal,
				http.StatusInternalServerError,
				"failed to load agent revision after update conflict",
				loadErr,
			)
		}
		return nil, errcode.NewActiveMutationConflict(casLostResourceID, options.Version, actualRevision)
	}
	s.publishAuthorityInvalidation(ctx, domain.AgentAuthorityInvalidation{
		Reason:       domain.AgentAuthorityInvalidationAgentUpdated,
		AgentID:      updatedAgent.AgentID,
		AgentVersion: uint64(updatedAgent.Version),
	}, updatedAgent.OwnerActorPTID)
	return &updatedAgent, nil
}

func (s *AgentService) DeleteAgent(ctx context.Context, actorPTID, agentID string, expectedScopeHash ...string) error {
	err := s.deleteAgent(ctx, actorPTID, agentID, nil, nil, expectedScopeHash...)
	if err == nil {
		s.PublishAgentObjectEvent(ctx, domain.EventTypeAgentDeleted, &domain.Agent{
			AgentID: agentID, OwnerActorPTID: actorPTID,
		})
	}
	return err
}

func (s *AgentService) deleteAgent(ctx context.Context, actorPTID, agentID string,
	before func(*gorm.DB) error, after func(*gorm.DB) error, expectedScopeHash ...string) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	record, err := getOwnedAgentWithDB(ctx, db, actorPTID, agentID)
	if err != nil {
		return err
	}
	if err := rejectBuiltinDeletion(record); err != nil {
		return err
	}
	if s.conversations != nil {
		var rows []persistence.Conversation
		if err := db.WithContext(ctx).Where("agent_id = ? AND status <> ?",
			agentID, string(domain.ConversationStatusDeleted)).Order("id ASC").Find(&rows).Error; err != nil {
			return err
		}
		targets := make([]ConversationDeletionTarget, 0, len(rows))
		for _, row := range rows {
			if row.ActorPTID != strings.TrimSpace(actorPTID) {
				return errcode.New(errcode.AgentActiveDependency, http.StatusConflict,
					"another actor has conversations depending on Agent", nil)
			}
			targets = append(targets, ConversationDeletionTarget{ConversationID: row.ID, ExpectedVersion: row.Version})
		}
		return s.conversations.deleteConversations(ctx, actorPTID, targets, s.externalRuntime,
			func(tx *gorm.DB) error {
				if before != nil {
					if err := before(tx); err != nil {
						return err
					}
				}
				if err := s.checkAgentDeletion(ctx, tx, actorPTID, agentID); err != nil {
					return err
				}
				if len(expectedScopeHash) > 0 {
					preview, err := s.previewAgentDeletionTx(ctx, tx, actorPTID, agentID)
					if err != nil {
						return err
					}
					if strings.TrimSpace(expectedScopeHash[0]) == "" {
						return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
							"deletion impact must be reviewed before confirmation", nil)
					}
					if preview.ScopeHash != expectedScopeHash[0] {
						return errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
							"Agent deletion scope changed; review the updated impact", nil)
					}
				}
				var count int64
				if err := tx.Model(&persistence.Conversation{}).
					Where("agent_id = ? AND status <> ?", agentID, string(domain.ConversationStatusDeleted)).
					Count(&count).Error; err != nil {
					return err
				}
				if count != int64(len(targets)) {
					return errcode.New(errcode.AgentActiveDependency, http.StatusConflict,
						"Agent conversations changed during deletion", nil)
				}
				return nil
			},
			func(tx *gorm.DB) error {
				now := time.Now()
				if err := tx.Model(&persistence.AgentCapabilityBinding{}).
					Where("agent_id = ? AND ptid = ? AND tombstoned_at IS NULL", agentID, actorPTID).
					Updates(map[string]interface{}{"tombstoned_at": now, "updated_at": now,
						"revision": gorm.Expr("revision + 1")}).Error; err != nil {
					return err
				}
				if err := tx.Where("agent_id = ?", agentID).
					Delete(&persistence.AgentKnowledgeBinding{}).Error; err != nil {
					return err
				}
				workspaces := tx.Model(&persistence.AgentWorkspace{}).Select("id").Where("agent_id = ?", agentID)
				if err := tx.Where("workspace_id IN (?)", workspaces).
					Delete(&persistence.AgentWorkspaceFile{}).Error; err != nil {
					return err
				}
				if err := tx.Where("agent_id = ?", agentID).Delete(&persistence.AgentWorkspace{}).Error; err != nil {
					return err
				}
				if err := tx.Where("id = ? AND owner_actor_ptid = ?", agentID, actorPTID).Delete(&persistence.Agent{}).Error; err != nil {
					return err
				}
				if after != nil {
					return after(tx)
				}
				return nil
			})
	}
	return errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
		"conversation deletion service is unavailable", nil)
}

func (s *AgentService) checkAgentDeletion(ctx context.Context, tx *gorm.DB, actorPTID, agentID string) error {
	record, err := getOwnedAgentWithDB(
		ctx,
		tx.Clauses(clause.Locking{Strength: "UPDATE"}),
		actorPTID,
		agentID,
	)
	if err != nil {
		return err
	}
	if err := rejectBuiltinDeletion(record); err != nil {
		return err
	}
	var activeRuns int64
	if err := tx.Model(&persistence.EvaluationRun{}).
		Where(
			"ptid = ? AND target_agent_id = ? AND deleted_at IS NULL AND status IN ?",
			strings.TrimSpace(actorPTID),
			record.ID,
			agentDeletionEvaluationStatuses(),
		).
		Count(&activeRuns).Error; err != nil {
		logger.Errorf(
			ctx,
			"failed to count active Agent evaluation runs: actor_ptid=%s agent_id=%s err=%v",
			actorPTID,
			agentID,
			err,
		)
		return errcode.New(
			errcode.AgentInternal,
			http.StatusInternalServerError,
			"failed to count active Agent evaluation runs",
			err,
		)
	}
	if activeRuns > 0 {
		return errcode.New(
			errcode.AgentActiveDependency,
			http.StatusConflict,
			"active evaluation run depends on Agent",
			nil,
		)
	}
	return nil
}

func (s *AgentService) getVisibleAgent(ctx context.Context, actorPTID, agentID string) (*persistence.Agent, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	actorPTID = strings.TrimSpace(actorPTID)
	agentID = strings.TrimSpace(agentID)
	if actorPTID == "" || agentID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "actor_ptid and agent_id are required", nil)
	}
	var record persistence.Agent
	err = db.WithContext(ctx).
		Where("id = ? AND (owner_actor_ptid = ? OR visibility = ?)", agentID, actorPTID, string(domain.AgentVisibilityWorkspace)).
		First(&record).Error
	if err == gorm.ErrRecordNotFound {
		return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "agent not found", err)
	}
	if err != nil {
		logger.Errorf(ctx, "failed to get visible agent: actor_ptid=%s agent_id=%s err=%v", actorPTID, agentID, err)
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to get agent", err)
	}
	return &record, nil
}

func (s *AgentService) getOwnedAgent(ctx context.Context, actorPTID, agentID string) (*persistence.Agent, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return getOwnedAgentWithDB(ctx, db.WithContext(ctx), actorPTID, agentID)
}

func getOwnedAgentWithDB(
	ctx context.Context,
	db *gorm.DB,
	actorPTID string,
	agentID string,
) (*persistence.Agent, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	agentID = strings.TrimSpace(agentID)
	if actorPTID == "" || agentID == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "actor_ptid and agent_id are required", nil)
	}
	var record persistence.Agent
	err := db.WithContext(ctx).Where("id = ?", agentID).First(&record).Error
	if err == gorm.ErrRecordNotFound {
		return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "agent not found", err)
	}
	if err != nil {
		logger.Errorf(ctx, "failed to get owned agent: actor_ptid=%s agent_id=%s err=%v", actorPTID, agentID, err)
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to get agent", err)
	}
	if record.OwnerActorPTID != actorPTID {
		return nil, errcode.New(errcode.AgentSecurityViolation, http.StatusForbidden, "agent mutation requires owner", nil)
	}
	return &record, nil
}

func loadAuthoritativeAgentRevision(
	ctx context.Context,
	db *gorm.DB,
	actorPTID string,
	agentID string,
) (int64, error) {
	var record struct {
		Version int64
	}
	err := db.WithContext(ctx).
		Model(&persistence.Agent{}).
		Select("version").
		Where("id = ? AND owner_actor_ptid = ?", strings.TrimSpace(agentID), strings.TrimSpace(actorPTID)).
		Take(&record).Error
	if err != nil {
		return 0, err
	}
	return record.Version, nil
}

func (s *AgentService) publishAuthorityInvalidation(
	ctx context.Context,
	payload domain.AgentAuthorityInvalidation,
	actorPTID string,
) {
	if s.eventBus == nil {
		return
	}
	if err := s.eventBus.Publish(ctx, domain.DomainEvent{
		EventID:    generateID("event"),
		EventType:  string(domain.EventTypeAgentAuthorityInvalidated),
		OccurredAt: time.Now().UTC(),
		ActorPTID:  actorPTID,
		Payload:    payload,
		Metadata: map[string]string{
			"agent_id": payload.AgentID,
		},
	}); err != nil {
		logger.Errorf(ctx, "failed to publish agent authority invalidation: actor_ptid=%s agent_id=%s err=%v",
			actorPTID, payload.AgentID, err)
	}
}

func (s *AgentService) getDB(ctx context.Context) (*gorm.DB, error) {
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to open agent db", err)
	}
	return db, nil
}

func normalizePage(page, pageSize int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	return page, pageSize
}

func normalizeAgentVisibility(visibility domain.AgentVisibility) domain.AgentVisibility {
	if visibility == domain.AgentVisibilityWorkspace {
		return domain.AgentVisibilityWorkspace
	}
	return domain.AgentVisibilityPrivate
}

func ensureAgentNameAvailable(
	ctx context.Context,
	db *gorm.DB,
	actorPTID string,
	name string,
	excludedAgentID string,
) error {
	query := db.WithContext(ctx).
		Model(&persistence.Agent{}).
		Where("builtin_key = ?", "").
		Where(
			"owner_actor_ptid = ? AND name = ?",
			strings.TrimSpace(actorPTID),
			strings.TrimSpace(name),
		)
	if excludedAgentID != "" {
		query = query.Where("id <> ?", strings.TrimSpace(excludedAgentID))
	}

	var count int64
	if err := query.Count(&count).Error; err != nil {
		logger.Errorf(
			ctx,
			"failed to validate Agent name uniqueness: actor_ptid=%s err=%v",
			actorPTID,
			err,
		)
		return errcode.New(
			errcode.AgentInternal,
			http.StatusInternalServerError,
			"failed to validate agent name",
			err,
		)
	}
	if count > 0 {
		return agentNameConflictError()
	}
	return nil
}

func agentNameConflictError() error {
	return errcode.NewAgentNameConflict()
}

func normalizeThinkingMode(mode domain.ThinkingMode) (domain.ThinkingMode, error) {
	switch domain.ThinkingMode(strings.ToLower(strings.TrimSpace(string(mode)))) {
	case "", domain.ThinkingModeAuto:
		return domain.ThinkingModeAuto, nil
	case domain.ThinkingModeEnabled:
		return domain.ThinkingModeEnabled, nil
	case domain.ThinkingModeDisabled:
		return domain.ThinkingModeDisabled, nil
	default:
		return "", errcode.New(
			errcode.AgentInvalidRequest,
			http.StatusBadRequest,
			"thinking_mode must be auto, enabled, or disabled",
			nil,
		)
	}
}

func persistenceAgentToDomain(record *persistence.Agent) domain.Agent {
	thinkingMode := domain.ThinkingMode(strings.ToLower(strings.TrimSpace(record.ThinkingMode)))
	if thinkingMode == "" {
		thinkingMode = domain.ThinkingModeAuto
	}
	return domain.Agent{
		AgentID:           record.ID,
		Name:              record.Name,
		Title:             record.Title,
		Description:       record.Description,
		ProviderID:        record.ProviderID,
		ModelName:         record.ModelName,
		Effort:            record.Effort,
		ThinkingMode:      thinkingMode,
		Visibility:        domain.AgentVisibility(record.Visibility),
		OwnerActorPTID:    record.OwnerActorPTID,
		IdentityPrompt:    record.IdentityPrompt,
		AgentConfigPrompt: record.AgentConfigPrompt,
		BuiltinKey:        record.BuiltinKey,
		CoreRevision:      record.CoreRevision,
		ConfigJSON:        record.ConfigJSON,
		Version:           record.Version,
		CreatedAt:         record.CreatedAt,
		UpdatedAt:         record.UpdatedAt,
	}
}
