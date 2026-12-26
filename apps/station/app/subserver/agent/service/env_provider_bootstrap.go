package service

import (
	"context"
	"fmt"
	"os"
	"strings"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

// Publish-time Agent provider contract. These are the same Profile variable
// names the acceptance provisioner consumes; the Station deployment maps them
// into the container so `make station` reproduces a station-owned dashboard
// provider on every environment.
const (
	envAgentProviderID       = "PT_AGENT_PROVIDER_ID"
	envAgentProviderAPIKey   = "PT_AGENT_PROVIDER_API_KEY"
	envAgentProviderBaseURL  = "PT_AGENT_PROVIDER_BASE_URL"
	envAgentDefaultModelID   = "PT_AGENT_DEFAULT_MODEL_ID"
	envAgentDefaultModelName = "PT_AGENT_DEFAULT_MODEL_NAME"

	defaultEnvProviderID = "ark"

	// credentialKindAPIKey matches providerv1.Credential kind for HTTP providers.
	credentialKindAPIKey = "api_key"
)

// EnvProviderConfig is the resolved publish-time provider entity.
type EnvProviderConfig struct {
	ProviderID string
	APIKey     string
	BaseURL    string
	ModelID    string
	ModelName  string
}

// LoadEnvProviderConfig reads the provider contract from getenv. A nil getter
// falls back to the process environment. The provider id defaults to the
// builtin Ark catalog entry; an empty API key means reconciliation is inert.
func LoadEnvProviderConfig(getenv func(string) string) EnvProviderConfig {
	if getenv == nil {
		getenv = os.Getenv
	}
	cfg := EnvProviderConfig{
		ProviderID: strings.TrimSpace(getenv(envAgentProviderID)),
		APIKey:     strings.TrimSpace(getenv(envAgentProviderAPIKey)),
		BaseURL:    strings.TrimSpace(getenv(envAgentProviderBaseURL)),
		ModelID:    strings.TrimSpace(getenv(envAgentDefaultModelID)),
		ModelName:  strings.TrimSpace(getenv(envAgentDefaultModelName)),
	}
	if cfg.ProviderID == "" {
		cfg.ProviderID = defaultEnvProviderID
	}
	return cfg
}

// Enabled reports whether a real credential is present. Without a key the
// reconciler must not create an empty provider.
func (c EnvProviderConfig) Enabled() bool {
	return c.APIKey != ""
}

// EnvProviderReconcileReport describes the idempotent result for logging. It
// never carries the secret.
type EnvProviderReconcileReport struct {
	ProviderID     string
	ModelID        string
	Created        bool
	Updated        bool
	CredentialSet  bool
	AccessGranted  bool
	CatalogMatched bool
}

// envProviderManager is the subset of ProviderManagementService the
// reconciler depends on. *ProviderManagementService satisfies it.
type envProviderManager interface {
	Get(ctx context.Context, owner ProviderOwner, providerID string) (*model.GetProviderResponse, error)
	Create(ctx context.Context, owner ProviderOwner, req *model.CreateProviderRequest) (*model.CreateProviderResponse, error)
	Update(ctx context.Context, owner ProviderOwner, req *model.UpdateProviderRequest) (*model.UpdateProviderResponse, error)
	SetCredential(ctx context.Context, owner ProviderOwner, req *model.SetCredentialRequest) (*model.SetCredentialResponse, error)
	EnsureEnvProviderOpenAccess(ctx context.Context, providerID string) (bool, error)
}

// ReconcileEnvProvider upserts the station-owned provider entity, seals its
// credential, and publishes an open access grant so every actor can list and
// use the provider's models. It is idempotent across restarts and re-deploys.
// Catalog models (including the Ark endpoint model) are projected by the
// provider directory, so no model rows are duplicated here. Actor-scoped
// runtime defaults remain an explicit per-actor selection.
//
// The access grant is additive: an all-actors/all-models row is ensured when
// absent, but grants an operator added for narrower access are never removed.
func ReconcileEnvProvider(
	ctx context.Context,
	manager envProviderManager,
	cfg EnvProviderConfig,
) (EnvProviderReconcileReport, error) {
	report := EnvProviderReconcileReport{ProviderID: cfg.ProviderID, ModelID: cfg.ModelID}
	if !cfg.Enabled() {
		return report, nil
	}
	if manager == nil {
		return report, fmt.Errorf("env provider reconciliation requires a management service")
	}

	owner := StationProviderOwner()
	protocol := ""
	displayName := cfg.ProviderID
	baseURL := cfg.BaseURL
	if entry := catalog.Find(cfg.ProviderID); entry != nil {
		report.CatalogMatched = true
		protocol = entry.Protocol
		if strings.TrimSpace(entry.Name) != "" {
			displayName = entry.Name
		}
		if baseURL == "" {
			baseURL = entry.DefaultBaseURL
		}
	}

	existing, err := manager.Get(ctx, owner, cfg.ProviderID)
	switch {
	case err == nil && existing.GetProvider() != nil:
		provider := existing.GetProvider()
		// A Version 0 projection is the builtin catalog entry with no
		// persisted row. Update with version 0 materializes the row, so count
		// that as creation rather than an update.
		materializing := provider.GetVersion() == 0
		update := &model.UpdateProviderRequest{ProviderId: cfg.ProviderID, Version: provider.GetVersion()}
		changed := materializing
		if baseURL != "" && provider.GetBaseUrl() != baseURL {
			url := baseURL
			update.BaseUrl = &url
			changed = true
		}
		if !provider.GetEnabled() {
			enabled := true
			update.Enabled = &enabled
			changed = true
		}
		if changed {
			if _, err := manager.Update(ctx, owner, update); err != nil {
				return report, fmt.Errorf("update env provider %s: %w", cfg.ProviderID, err)
			}
			if materializing {
				report.Created = true
			} else {
				report.Updated = true
			}
		}
	case err != nil:
		if _, createErr := manager.Create(ctx, owner, &model.CreateProviderRequest{
			ProviderId:  cfg.ProviderID,
			DisplayName: displayName,
			BaseUrl:     baseURL,
			Protocol:    protocol,
		}); createErr != nil {
			return report, fmt.Errorf("create env provider %s: %w", cfg.ProviderID, createErr)
		}
		report.Created = true
	}

	if _, err := manager.SetCredential(ctx, owner, &model.SetCredentialRequest{
		ProviderId: cfg.ProviderID,
		Credential: &providerv1.Credential{Kind: credentialKindAPIKey, Value: cfg.APIKey},
	}); err != nil {
		return report, fmt.Errorf("seal credential for env provider %s: %w", cfg.ProviderID, err)
	}
	report.CredentialSet = true

	// A station-scope provider is invisible to model listing and execution
	// until an access grant authorizes actors. Without this step the provider
	// and its credential exist but every actor sees an empty model picker.
	granted, err := manager.EnsureEnvProviderOpenAccess(ctx, cfg.ProviderID)
	if err != nil {
		return report, fmt.Errorf("publish open access for env provider %s: %w", cfg.ProviderID, err)
	}
	report.AccessGranted = granted
	return report, nil
}

// EnsureEnvProviderOpenAccess idempotently grants every actor access to every
// model of the named station-owned provider. It returns true only when a new
// grant row was inserted. It is additive and never rewrites or deletes other
// grants, so operator-configured narrower access survives reconciliation.
func (s *ProviderConfigService) EnsureEnvProviderOpenAccess(ctx context.Context, providerID string) (bool, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	created := false
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var provider persistence.AgentProvider
		if err := StationProviderOwner().Query(tx).
			Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&provider, "name = ?", providerID).Error; err != nil {
			return err
		}

		var count int64
		if err := tx.Model(&persistence.ProviderAccessGrant{}).
			Where("provider_record_id = ? AND all_actors = ? AND all_models = ?", provider.ID, true, true).
			Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return nil
		}

		grant := persistence.ProviderAccessGrant{
			ID:               uuid.NewString(),
			ProviderRecordID: provider.ID,
			AllActors:        true,
			AllModels:        true,
		}
		if err := tx.Create(&grant).Error; err != nil {
			return err
		}
		provider.AccessRevision++
		if err := tx.Model(&persistence.AgentProvider{}).
			Where("id = ?", provider.ID).
			Update("access_revision", provider.AccessRevision).Error; err != nil {
			return err
		}
		created = true
		return nil
	})
	if err != nil {
		return false, fmt.Errorf("ensure open access grant for provider %s: %w", providerID, err)
	}
	return created, nil
}

// EnsureEnvProviderOpenAccess delegates the env reconciliation grant step to
// the config service that owns provider access rows.
func (s *ProviderManagementService) EnsureEnvProviderOpenAccess(ctx context.Context, providerID string) (bool, error) {
	if s == nil || s.providers == nil {
		return false, fmt.Errorf("provider config service is unavailable")
	}
	return s.providers.EnsureEnvProviderOpenAccess(ctx, providerID)
}
