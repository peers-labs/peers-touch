package service

import (
	"context"
	"fmt"
	"net/http"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func matchingDerivedCredential(state *providerv1.CredentialState, record *persistence.AgentProvider, version string) *providerv1.DerivedCredential {
	for _, entry := range state.Derived {
		if entry != nil && entry.Derived != nil && entry.SourceVersion == fmt.Sprint(record.Version) &&
			entry.PluginVersion == version && entry.Endpoint == record.BaseURL &&
			providerv1.ValidateExchange(entry.Derived, time.Now()) == nil {
			return proto.Clone(entry.Derived).(*providerv1.DerivedCredential)
		}
	}
	return nil
}

// Publish only to the original encrypted owner. Derived refreshes do not bump
// source/configuration or credential-pool revisions.
func publishProviderExchange(ctx context.Context, record *persistence.AgentProvider, version string, exchange *providerv1.DerivedCredential) error {
	if exchange == nil {
		return validateProviderSource(ctx, record, version)
	}
	if err := providerv1.ValidateExchange(exchange, time.Now()); err != nil {
		return err
	}
	db, err := NewCredentialConfigService().getDB(ctx)
	if err != nil {
		return err
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current persistence.AgentProvider
		if err := providerOwner(record).Query(tx).Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&current, "id = ?", record.ID).Error; err != nil {
			return staleProviderSource()
		}
		if !sameProviderSource(record, &current, version) {
			return staleProviderSource()
		}
		state, err := providerCredentialState(&current)
		if err != nil || state.Source == nil {
			return errcode.NewProviderCredentialMissing(record.Name)
		}
		if state.Source.ExpiresAt != 0 && exchange.ExpiresAt > state.Source.ExpiresAt {
			exchange = proto.Clone(exchange).(*providerv1.DerivedCredential)
			exchange.ExpiresAt = state.Source.ExpiresAt
		}
		state.Derived = []*providerv1.CredentialCacheEntry{{
			SourceVersion: fmt.Sprint(current.Version), PluginVersion: version,
			Endpoint: current.BaseURL, Derived: exchange,
		}}
		sealed, err := sealProviderCredentialState(&current, state)
		if err != nil {
			return err
		}
		return tx.Model(&current).Update("key_vaults", sealed).Error
	})
}

func sameProviderSource(expected, current *persistence.AgentProvider, version string) bool {
	return current.ID == expected.ID && current.Name == expected.Name && current.Enabled &&
		current.Version == expected.Version && providerOwner(current) == providerOwner(expected) &&
		current.Protocol == expected.Protocol && current.BaseURL == expected.BaseURL &&
		(version == "" || providerAdapterVersion(current.Protocol) == version)
}

func staleProviderSource() error {
	return errcode.New(errcode.AgentVersionConflict, http.StatusConflict, "provider source changed during preparation", nil)
}

func validateProviderSource(ctx context.Context, record *persistence.AgentProvider, version string) error {
	current, err := NewProviderConfigService().GetOwned(ctx, providerOwner(record), record.Name)
	if err != nil || !sameProviderSource(record, current, version) {
		return staleProviderSource()
	}
	return nil
}
