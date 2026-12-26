package gateway

import (
	"errors"
	"os"
	"strings"
	"time"
)

// defaultWindow is the production fixed-window quota when none is supplied.
const defaultWindow = time.Minute

// EnvGatewayKey is the environment variable carrying the D15 gateway HMAC
// signing key. It must be >= 32 bytes and is injected by the deployment secret
// manager — never hardcoded or committed.
const EnvGatewayKey = "PEERS_PLUGIN_GATEWAY_KEY"

// EnvRevocationFile optionally points at a durable JSON revocation store. When
// unset the gateway uses the in-process revocation set (correct for ephemeral
// or single-process runs; revocations do not survive a restart).
const EnvRevocationFile = "PEERS_PLUGIN_GATEWAY_REVOCATION_FILE"

// EnvAuditFile optionally points at a durable JSONL audit log. When unset the
// gateway keeps audit events in memory only.
const EnvAuditFile = "PEERS_PLUGIN_GATEWAY_AUDIT_FILE"

// EnvCatalogFile optionally points at a durable JSON catalog snapshot holding
// verified grants/install state and the D14 agent roster. When unset the
// gateway uses the in-process catalog (policies are supplied in-process).
const EnvCatalogFile = "PEERS_PLUGIN_GATEWAY_CATALOG_FILE"

// MinGatewayKeyBytes is the minimum accepted key length.
const MinGatewayKeyBytes = 32

// ProductionConfig wires the kernel from process environment. The catalog and
// revocation store default to the in-process implementations; deployments that
// need durability/clustering supply their own Catalog and RevocationStore via
// NewService.
type ProductionConfig struct {
	Key        []byte
	IssuerName string
	Catalog    Catalog
	Revocation RevocationStore
	// RevocationPath, when set and Revocation is nil, backs the revocation
	// store with durable atomic JSON file storage.
	RevocationPath string
	// AdminPTIDs is the explicit owner allowlist; used to build an
	// authoritative RoleResolver when Roles is not supplied.
	AdminPTIDs []string
	// AuditPath, when set and Audit is nil, writes JSONL audit events durably.
	AuditPath string
	Audit     AuditSink
	// CatalogPath, when set and Catalog is nil, backs the policy/agent catalog
	// with a durable atomic JSON snapshot.
	CatalogPath string
	Quota       QuotaGuard
	// Roles optionally supplies the authoritative PTID->role resolver (e.g.
	// the Station actor/admin roster). Nil falls back to the signed-token role.
	Roles RoleResolver
}

// ConfigFromEnv reads and validates the gateway signing key.
func ConfigFromEnv() (ProductionConfig, error) {
	key := strings.TrimSpace(os.Getenv(EnvGatewayKey))
	if len(key) < MinGatewayKeyBytes {
		return ProductionConfig{}, errors.New(
			"gateway requires " + EnvGatewayKey + " of at least 32 bytes")
	}
	return ProductionConfig{
		Key:            []byte(key),
		RevocationPath: strings.TrimSpace(os.Getenv(EnvRevocationFile)),
		AuditPath:      strings.TrimSpace(os.Getenv(EnvAuditFile)),
		CatalogPath:    strings.TrimSpace(os.Getenv(EnvCatalogFile)),
		AdminPTIDs:     ParseAdminPTIDs(os.Getenv(EnvAdminPTIDs)),
	}, nil
}

// NewProductionIssuer builds the JWT issuer from config.
func (c ProductionConfig) NewIssuer() (*Issuer, error) {
	return NewIssuer(c.Key, c.IssuerName)
}

// NewService builds a ready-to-use gateway Service, filling safe in-process
// defaults for catalog/revocation/audit/quota.
func (c ProductionConfig) NewService() (*Service, error) {
	issuer, err := c.NewIssuer()
	if err != nil {
		return nil, err
	}
	catalog := c.Catalog
	if catalog == nil && c.CatalogPath != "" {
		fileCatalog, err := NewFileCatalog(c.CatalogPath)
		if err != nil {
			// Fail closed: a corrupt catalog/whitelist must not start the
			// gateway with an empty grant set.
			return nil, err
		}
		catalog = fileCatalog
	}
	if catalog == nil {
		catalog = NewMemoryCatalog()
	}
	revocation := c.Revocation
	if revocation == nil && c.RevocationPath != "" {
		fileStore, err := NewFileRevocationStore(c.RevocationPath)
		if err != nil {
			// Fail closed: a corrupt/unwritable revocation set must not start
			// the gateway with an empty security state.
			return nil, err
		}
		revocation = fileStore
	}
	if revocation == nil {
		revocation = NewMemoryRevocationStore()
	}
	audit := c.Audit
	if audit == nil && c.AuditPath != "" {
		fileAudit, err := NewFileAuditSink(c.AuditPath)
		if err != nil {
			return nil, err
		}
		audit = fileAudit
	}
	if audit == nil {
		audit = NewMemoryAuditSink()
	}
	quota := c.Quota
	if quota == nil {
		quota = NewFixedWindowQuota(120, defaultWindow)
	}
	svc := NewService(issuer, catalog, revocation, audit, quota)
	switch {
	case c.Roles != nil:
		// Explicit durable resolver (composition root / tests) wins.
		svc.Roles = c.Roles
	default:
		// The catalog is the authoritative owner roster for the reference
		// deployment. Seed the legacy env allowlist idempotently so existing
		// installs keep their bootstrap owners; afterwards the durable roster
		// — including the first installer claim — is authoritative.
		if owners, ok := catalog.(OwnerDirectory); ok {
			for _, ptid := range c.AdminPTIDs {
				_ = owners.AddOwner(ptid)
			}
		}
		if resolver, ok := catalog.(RoleResolver); ok {
			svc.Roles = resolver
		} else if len(c.AdminPTIDs) > 0 {
			svc.Roles = NewOwnerAllowlistResolver(c.AdminPTIDs)
		}
	}
	return svc, nil
}
