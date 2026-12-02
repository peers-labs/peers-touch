package service

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

const (
	skillLibraryPrivate  = "agent_private"
	skillLibraryPersonal = "personal"
)

type skillLibraryContextKey struct{}

// This identity is produced by the Skill owner from a verified principal. It
// identifies the existing Skill/SkillVersion resource container, not an Agent.
type skillLibraryIdentity struct {
	scope     string
	ownerPtid string
	sourceID  string
}

func personalSkillSourceID(ownerPtid string) string {
	sum := sha256.Sum256([]byte(ownerPtid))
	return fmt.Sprintf("personal_%x", sum[:12])
}

func skillResourceOwner(row *persistence.Skill) string {
	if row.OwnerPtid != "" {
		return row.OwnerPtid
	}
	return "agent:" + row.AgentID
}

// ResolveSkillLibrary qualifies management requests at the original owner.
// Personal ownership never comes from an input owner or a container name.
func (s *SkillService) ResolveSkillLibrary(
	ctx context.Context, ownerPtid, agentID string, scope model.SkillLibraryScope,
) (context.Context, string, error) {
	ownerPtid = strings.TrimSpace(ownerPtid)
	agentID = strings.TrimSpace(agentID)
	if ownerPtid == "" {
		return ctx, "", errcode.New(errcode.AgentInvalidRequest, http.StatusUnauthorized, "authentication required", nil)
	}
	identity := skillLibraryIdentity{ownerPtid: ownerPtid}
	switch scope {
	case model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL:
		identity.scope = skillLibraryPersonal
		identity.sourceID = personalSkillSourceID(ownerPtid)
	case model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_UNSPECIFIED,
		model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_AGENT_PRIVATE:
		if err := s.requireSkillAgentOwner(ctx, ownerPtid, agentID); err != nil {
			return ctx, "", err
		}
		identity.scope = skillLibraryPrivate
		identity.sourceID = agentID
	default:
		return ctx, "", errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "invalid Skill library scope", nil)
	}
	return context.WithValue(ctx, skillLibraryContextKey{}, identity), identity.sourceID, nil
}

func (s *SkillService) requireSkillAgentOwner(ctx context.Context, ownerPtid, agentID string) error {
	if ownerPtid == "" || agentID == "" {
		return skillResourceNotFound("owned executing Agent is required")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var agent persistence.Agent
	if err := db.WithContext(ctx).Where("id = ? AND owner_actor_ptid = ?", agentID, ownerPtid).
		First(&agent).Error; err != nil {
		return skillResourceNotFound("owned executing Agent is unavailable")
	}
	return nil
}

func skillSourceQuery(ctx context.Context, db *gorm.DB, sourceID string) *gorm.DB {
	query := db.WithContext(ctx).Where("agent_id = ?", sourceID)
	identity, ok := ctx.Value(skillLibraryContextKey{}).(skillLibraryIdentity)
	if ok && identity.sourceID == sourceID && identity.scope == skillLibraryPersonal {
		return query.Where("library_scope = ? AND owner_ptid = ?", skillLibraryPersonal, identity.ownerPtid)
	}
	// Internal Agent-private callers still require the exact original Agent.
	// A guessed personal container string does not grant personal access.
	return query.Where("COALESCE(library_scope, '') <> ?", skillLibraryPersonal)
}

func (s *SkillService) consumableSkillSource(
	ctx context.Context, ownerPtid, agentID, skillID string,
) (context.Context, *persistence.Skill, error) {
	if err := s.requireSkillAgentOwner(ctx, ownerPtid, agentID); err != nil {
		return ctx, nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return ctx, nil, err
	}
	var row persistence.Skill
	if err := db.WithContext(ctx).Where("id = ?", skillID).
		Where(
			"(library_scope = ? AND owner_ptid = ?) OR (COALESCE(library_scope, '') <> ? AND agent_id = ?)",
			skillLibraryPersonal, ownerPtid, skillLibraryPersonal, agentID,
		).First(&row).Error; err != nil {
		return ctx, nil, skillResourceNotFound("authorized Skill source is unavailable")
	}
	if row.LibraryScope == skillLibraryPersonal {
		identity := skillLibraryIdentity{scope: skillLibraryPersonal, ownerPtid: ownerPtid, sourceID: row.AgentID}
		ctx = context.WithValue(ctx, skillLibraryContextKey{}, identity)
	}
	return ctx, &row, nil
}

func (s *SkillService) GetSkillAtVersionForActor(
	ctx context.Context, ownerPtid, agentID, skillID string, version int,
) (*domain.SkillManifest, error) {
	ctx, row, err := s.consumableSkillSource(ctx, ownerPtid, agentID, skillID)
	if err != nil {
		return nil, err
	}
	return s.GetSkillAtVersion(ctx, row.AgentID, skillID, version)
}

func (s *SkillService) ReadSkillResourceForActor(
	ctx context.Context, ownerPtid, agentID, skillID string, version int, resourcePath string,
) (*model.SkillResource, []byte, error) {
	ctx, row, err := s.consumableSkillSource(ctx, ownerPtid, agentID, skillID)
	if err != nil {
		return nil, nil, err
	}
	return s.ReadSkillResource(ctx, row.AgentID, skillID, version, resourcePath)
}

// Deletion invalidates every retained pin through the existing manifest owner.
func (s *SkillService) retirePersonalSkillVersionsTx(
	tx *gorm.DB, row *persistence.Skill,
) ([]*model.CapabilityManifest, error) {
	var records []persistence.CapabilityManifest
	query := tx.Where("capability_id = ? AND owner_ptid = ? AND retired_at IS NULL", "skill:"+row.ID, row.OwnerPtid)
	if err := query.Find(&records).Error; err != nil {
		return nil, err
	}
	if err := tx.Model(&persistence.CapabilityManifest{}).
		Where("capability_id = ? AND owner_ptid = ? AND retired_at IS NULL", "skill:"+row.ID, row.OwnerPtid).
		Updates(map[string]interface{}{
			"availability":      int32(model.CapabilityAvailability_CAPABILITY_AVAILABILITY_BLOCKED),
			"retired_at":        time.Now().UTC(),
			"retired_by_ptid":   "station:skill-lifecycle",
			"retirement_reason": "skill_deleted",
		}).Error; err != nil {
		return nil, err
	}
	manifests := make([]*model.CapabilityManifest, 0, len(records))
	for i := range records {
		manifests = append(manifests, capabilityManifestModel(&records[i]))
	}
	return manifests, nil
}
