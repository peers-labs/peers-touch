package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	defaultCLIProviderTimeoutSeconds = 120
	minCLIProviderTimeoutSeconds     = 10
	maxCLIProviderTimeoutSeconds     = 3600
)

func DefaultProviderRuntimeConfig(
	provider *catalog.CatalogProvider,
) *model.ProviderRuntimeConfig {
	if provider == nil {
		return &model.ProviderRuntimeConfig{}
	}
	timeout := provider.DefaultTimeout
	if timeout <= 0 {
		timeout = defaultCLIProviderTimeoutSeconds
	}
	return &model.ProviderRuntimeConfig{
		DefaultModel:   provider.DefaultModel,
		StartupArgs:    []string{},
		Environment:    map[string]string{},
		TimeoutSeconds: int32(timeout),
		TargetId:       defaultCLIExecutionTarget,
	}
}

func EffectiveProviderRuntimeConfig(
	provider *catalog.CatalogProvider,
	record *persistence.AgentProvider,
) *model.ProviderRuntimeConfig {
	defaults := DefaultProviderRuntimeConfig(provider)
	if record == nil || len(record.Config) == 0 {
		return defaults
	}
	var configured model.ProviderRuntimeConfig
	if err := json.Unmarshal(record.Config, &configured); err != nil {
		return defaults
	}
	if strings.TrimSpace(configured.DefaultModel) == "" {
		configured.DefaultModel = defaults.DefaultModel
	}
	if configured.TimeoutSeconds <= 0 {
		configured.TimeoutSeconds = defaults.TimeoutSeconds
	}
	if configured.StartupArgs == nil {
		configured.StartupArgs = []string{}
	}
	if configured.Environment == nil {
		configured.Environment = map[string]string{}
	}
	if configured.TargetId == "" {
		configured.TargetId = defaults.TargetId
	}
	return &configured
}

func EncodeProviderRuntimeConfig(
	provider *catalog.CatalogProvider,
	config *model.ProviderRuntimeConfig,
) ([]byte, error) {
	if err := ValidateProviderRuntimeConfig(provider, config); err != nil {
		return nil, err
	}
	return json.Marshal(config)
}

func ValidateProviderRuntimeConfig(
	provider *catalog.CatalogProvider,
	config *model.ProviderRuntimeConfig,
) error {
	if provider == nil ||
		!strings.EqualFold(strings.TrimSpace(provider.RuntimeKind), providerRuntimeCLI) {
		return fmt.Errorf("runtime configuration is available only for registered CLI providers")
	}
	if config == nil {
		return fmt.Errorf("runtime configuration is required")
	}
	if err := validateEffectiveNativeConfig(config); err != nil {
		return err
	}
	if target := config.GetTargetId(); target != "" &&
		(strings.TrimSpace(target) != target || len(target) > 128 || strings.ContainsRune(target, '\x00')) {
		return fmt.Errorf("native target is invalid")
	}
	if len(config.GlobalPrompt) > 32000 || strings.ContainsRune(config.GlobalPrompt, '\x00') {
		return fmt.Errorf("global prompt exceeds the allowed size or contains a null byte")
	}
	if !provider.SupportsConfiguration("default-model") &&
		strings.TrimSpace(config.DefaultModel) != "" {
		return fmt.Errorf("default model is not configurable for this provider")
	}
	if !provider.SupportsConfiguration("startup-args") && len(config.StartupArgs) > 0 {
		return fmt.Errorf("startup arguments are not configurable for this provider")
	}
	if err := providercli.ValidateStartupArgs(config.StartupArgs); err != nil {
		return err
	}
	if !provider.SupportsConfiguration("environment") && len(config.Environment) > 0 {
		return fmt.Errorf("environment is not configurable for this provider")
	}
	if len(config.Environment) > 64 {
		return fmt.Errorf("environment exceeds the allowed entry count")
	}
	if err := environment.ValidateConfiguration(config.Environment); err != nil {
		return err
	}
	if !provider.SupportsConfiguration("timeout") &&
		config.TimeoutSeconds != 0 {
		return fmt.Errorf("timeout is not configurable for this provider")
	}
	if config.TimeoutSeconds < minCLIProviderTimeoutSeconds ||
		config.TimeoutSeconds > maxCLIProviderTimeoutSeconds {
		return fmt.Errorf(
			"timeout must be between %d and %d seconds",
			minCLIProviderTimeoutSeconds,
			maxCLIProviderTimeoutSeconds,
		)
	}
	return nil
}

func validateEffectiveNativeConfig(config *model.ProviderRuntimeConfig) error {
	if config == nil || config.TimeoutSeconds < minCLIProviderTimeoutSeconds ||
		config.TimeoutSeconds > maxCLIProviderTimeoutSeconds {
		return fmt.Errorf("native timeout is outside the allowed range")
	}
	if len(config.DefaultModel) > 512 || strings.TrimSpace(config.DefaultModel) != config.DefaultModel ||
		strings.ContainsRune(config.DefaultModel, '\x00') {
		return fmt.Errorf("native model selection is invalid")
	}
	if target := config.GetTargetId(); len(target) > 128 ||
		strings.TrimSpace(target) != target || strings.ContainsRune(target, '\x00') {
		return fmt.Errorf("native target is invalid")
	}
	if len(config.GlobalPrompt) > 32000 || strings.ContainsRune(config.GlobalPrompt, '\x00') {
		return fmt.Errorf("native global prompt is invalid")
	}
	if err := providercli.ValidateStartupArgs(config.StartupArgs); err != nil {
		return err
	}
	if len(config.Environment) > 64 {
		return fmt.Errorf("native environment exceeds its bound")
	}
	return environment.ValidateConfiguration(config.Environment)
}

// RuntimeDefaultService owns the actor-scoped explicit default provider/model.
type RuntimeDefaultService struct{}

func NewRuntimeDefaultService() *RuntimeDefaultService {
	return &RuntimeDefaultService{}
}

// GetRuntimeDefault returns the actor's default row. A missing row is reported
// as found=false, not as an error.
func (s *RuntimeDefaultService) GetRuntimeDefault(
	ctx context.Context,
	actorPTID string,
) (*persistence.AgentRuntimeDefault, bool, error) {
	if err := ActorProviderOwner(actorPTID).Validate(); err != nil {
		return nil, false, err
	}
	db, err := runtimeDefaultDB(ctx)
	if err != nil {
		return nil, false, err
	}
	var row persistence.AgentRuntimeDefault
	if err := db.WithContext(ctx).
		Where("actor_ptid = ?", actorPTID).
		First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, nil
		}
		return nil, false, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to read runtime default", err)
	}
	return &row, true, nil
}

// SetRuntimeDefault upserts the actor's default under optimistic revision
// control. expectedRevision 0 creates the first selection; any other value
// must match the current revision.
func (s *RuntimeDefaultService) SetRuntimeDefault(
	ctx context.Context,
	actorPTID string,
	providerID string,
	modelID string,
	expectedRevision int64,
) (*persistence.AgentRuntimeDefault, error) {
	return s.setRuntimeDefault(ctx, actorPTID, providerID, modelID, nil, true, expectedRevision)
}

// SetExecutionDefault writes the same CAS row. Choosing CLI preserves the
// separate one-model default; choosing a model updates both projections.
func (s *RuntimeDefaultService) SetExecutionDefault(
	ctx context.Context, actorPTID string, selection *model.ExecutionSelection, expectedRevision int64,
) (*persistence.AgentRuntimeDefault, error) {
	if err := ValidateExecutionSelection(selection); err != nil {
		return nil, err
	}
	configs := NewProviderConfigService()
	providers, err := configs.ListEffective(ctx, actorPTID)
	if err != nil {
		return nil, err
	}
	for i := range providers {
		provider := &providers[i]
		if provider.ID != selection.RecordId {
			continue
		}
		isCLI := provider.RuntimeKind == providerRuntimeCLI
		if isCLI != (selection.Kind == model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI) {
			return nil, invalidModelSelection("default execution kind does not match its record", nil)
		}
		if err := configs.Authorize(ctx, actorPTID, provider, selection.ModelId); err != nil {
			return nil, err
		}
		if isCLI {
			config, err := readProviderRuntimeConfig(providerCatalog(provider), provider)
			if err != nil {
				return nil, err
			}
			target := config.GetTargetId()
			if target == "" {
				target = defaultCLIExecutionTarget
			}
			if target != selection.TargetId {
				return nil, invalidModelSelection("default native target does not belong to its record", nil)
			}
		}
		return s.setRuntimeDefault(ctx, actorPTID, provider.Name, selection.ModelId,
			selection, !isCLI, expectedRevision)
	}
	return nil, invalidModelSelection("default execution record is unavailable", nil)
}

func (s *RuntimeDefaultService) setRuntimeDefault(
	ctx context.Context, actorPTID, providerID, modelID string,
	selection *model.ExecutionSelection, updateModel bool, expectedRevision int64,
) (*persistence.AgentRuntimeDefault, error) {
	if err := ActorProviderOwner(actorPTID).Validate(); err != nil {
		return nil, err
	}
	db, err := runtimeDefaultDB(ctx)
	if err != nil {
		return nil, err
	}
	encoded, err := persistence.MarshalExecutionSelection(selection)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	var existing persistence.AgentRuntimeDefault
	findErr := db.WithContext(ctx).
		Where("actor_ptid = ?", actorPTID).
		First(&existing).Error
	switch {
	case findErr == nil:
		if existing.Revision != expectedRevision {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				fmt.Sprintf("runtime default revision conflict: current=%d submitted=%d",
					existing.Revision, expectedRevision), nil)
		}
		updates := map[string]any{
			"execution_selection": encoded,
			"revision":            gorm.Expr("revision + 1"),
			"updated_at":          now,
		}
		if updateModel {
			updates["default_provider_id"], updates["default_model_id"] = providerID, modelID
		}
		result := db.WithContext(ctx).
			Model(&persistence.AgentRuntimeDefault{}).
			Where("id = ? AND revision = ?", existing.ID, expectedRevision).
			Updates(updates)
		if err := result.Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to update runtime default", err)
		}
		if result.RowsAffected != 1 {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "runtime default changed during update", nil)
		}
		if err := db.WithContext(ctx).
			Where("id = ?", existing.ID).
			First(&existing).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to reload runtime default", err)
		}
		return &existing, nil
	case errors.Is(findErr, gorm.ErrRecordNotFound):
		if expectedRevision != 0 {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict,
				"runtime default does not exist for the submitted revision", nil)
		}
		row := &persistence.AgentRuntimeDefault{
			ActorPTID:          actorPTID,
			DefaultProviderID:  providerID,
			DefaultModelID:     modelID,
			ExecutionSelection: encoded,
			Revision:           1,
			CreatedAt:          now,
			UpdatedAt:          now,
		}
		if !updateModel {
			row.DefaultProviderID, row.DefaultModelID = "", ""
		}
		result := db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(row)
		if err := result.Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to persist runtime default", err)
		}
		if result.RowsAffected != 1 {
			return nil, errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "runtime default was created concurrently", nil)
		}
		return row, nil
	default:
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to query runtime default", findErr)
	}
}

func runtimeDefaultDB(ctx context.Context) (*gorm.DB, error) {
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"database unavailable", err)
	}
	return db, nil
}
