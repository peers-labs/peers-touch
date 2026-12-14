// avatar_backfill.go — operational backfill for actors whose icon still
// points at an external OAuth avatar URL.
//
// Every successful rewrite goes through updateProfileInternal, i.e. the same
// CAS profile write and the same post-commit notifyProfileChanged hook as a
// user-driven avatar edit. There is no second event channel: devices refresh
// through the existing realtime ActorProfileChanged event.
package actor

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"github.com/peers-labs/peers-touch/station/frame/touch/actor/avatarmirror"
	modelpb "github.com/peers-labs/peers-touch/station/frame/touch/model"
	"github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"gorm.io/gorm"
)

// AvatarMirrorPort is the narrow mirror capability the backfill needs. The
// production implementation is *avatarmirror.Service; tests inject a fake.
type AvatarMirrorPort interface {
	Mirror(ctx context.Context, actorPTID, externalURL string) (avatarmirror.Result, error)
}

// AvatarBackfillStatus is the per-actor outcome of a backfill attempt.
type AvatarBackfillStatus string

const (
	AvatarBackfillMirrored AvatarBackfillStatus = "mirrored"
	AvatarBackfillSkipped  AvatarBackfillStatus = "skipped"
	AvatarBackfillFailed   AvatarBackfillStatus = "failed"
)

// AvatarBackfillItem is one actor's result.
type AvatarBackfillItem struct {
	ActorID uint64
	PTID    string
	Status  AvatarBackfillStatus
	From    string
	To      string
	Detail  string
}

// AvatarBackfillReport summarizes a batch run.
type AvatarBackfillReport struct {
	Scanned  int
	Mirrored int
	Skipped  int
	Failed   int
	Items    []AvatarBackfillItem
}

// DefaultAvatarBackfillBatchSize bounds one backfill query.
const DefaultAvatarBackfillBatchSize = 100

// MirrorActorAvatarByID mirrors one actor's current icon and persists the
// station-local URL through the canonical profile update path. It is the
// single-actor entry point usable by admin tooling.
func MirrorActorAvatarByID(ctx context.Context, actorID uint64) (AvatarBackfillItem, error) {
	rds, err := store.GetRDS(ctx)
	if err != nil {
		return AvatarBackfillItem{}, err
	}
	return mirrorActorAvatarWith(ctx, rds, actorID, avatarmirror.Default())
}

// MirrorActorAvatarByPTID resolves an actor by PTID and mirrors its icon.
func MirrorActorAvatarByPTID(ctx context.Context, ptid string) (AvatarBackfillItem, error) {
	rds, err := store.GetRDS(ctx)
	if err != nil {
		return AvatarBackfillItem{}, err
	}
	var actor db.Actor
	if err := rds.WithContext(ctx).Where("ptid = ?", strings.TrimSpace(ptid)).First(&actor).Error; err != nil {
		return AvatarBackfillItem{}, err
	}
	return mirrorActorAvatarWith(ctx, rds, actor.ID, avatarmirror.Default())
}

// BackfillExternalActorAvatars scans up to batchSize local actors whose icon
// is an external http(s) URL and mirrors each one. Per-actor failures are
// recorded, never fatal to the batch. A zero/negative batchSize defaults to
// DefaultAvatarBackfillBatchSize.
func BackfillExternalActorAvatars(ctx context.Context, batchSize int) (*AvatarBackfillReport, error) {
	rds, err := store.GetRDS(ctx)
	if err != nil {
		return nil, err
	}
	return backfillExternalActorAvatars(ctx, rds, batchSize, avatarmirror.Default())
}

func backfillExternalActorAvatars(
	ctx context.Context,
	rds *gorm.DB,
	batchSize int,
	mirror AvatarMirrorPort,
) (*AvatarBackfillReport, error) {
	if batchSize <= 0 {
		batchSize = DefaultAvatarBackfillBatchSize
	}
	var actors []db.Actor
	err := rds.WithContext(ctx).
		Where("origin = ? AND (icon LIKE ? OR icon LIKE ?)", OriginLocal, "http://%", "https://%").
		Order("id ASC").
		Limit(batchSize).
		Find(&actors).Error
	if err != nil {
		return nil, fmt.Errorf("backfill external avatars: query actors: %w", err)
	}

	report := &AvatarBackfillReport{Scanned: len(actors)}
	for i := range actors {
		item, mirrorErr := mirrorActorAvatarWith(ctx, rds, actors[i].ID, mirror)
		if mirrorErr != nil {
			// The item already carries the failure detail; a DB-level error
			// here is unexpected and still must not abort the batch.
			item = AvatarBackfillItem{
				ActorID: actors[i].ID,
				PTID:    actors[i].PTID,
				Status:  AvatarBackfillFailed,
				From:    actors[i].Icon,
				Detail:  mirrorErr.Error(),
			}
		}
		report.Items = append(report.Items, item)
		switch item.Status {
		case AvatarBackfillMirrored:
			report.Mirrored++
		case AvatarBackfillFailed:
			report.Failed++
			logger.Warnf(ctx, "avatar backfill failed actor_ptid=%s: %s", item.PTID, item.Detail)
		default:
			report.Skipped++
		}
	}
	return report, nil
}

// mirrorActorAvatarWith loads the actor, runs the mirror and, only when the
// URL actually changes, applies the canonical profile update (which emits
// ActorProfileChanged after commit).
func mirrorActorAvatarWith(
	ctx context.Context,
	rds *gorm.DB,
	actorID uint64,
	mirror AvatarMirrorPort,
) (AvatarBackfillItem, error) {
	var actor db.Actor
	if err := rds.WithContext(ctx).First(&actor, actorID).Error; err != nil {
		return AvatarBackfillItem{}, fmt.Errorf("load actor %d: %w", actorID, err)
	}
	item := AvatarBackfillItem{ActorID: actor.ID, PTID: actor.PTID, From: actor.Icon}

	icon := strings.TrimSpace(actor.Icon)
	if icon == "" || avatarmirror.IsLocalURL(icon) {
		item.Status = AvatarBackfillSkipped
		item.Detail = "icon already local or empty"
		return item, nil
	}
	if mirror == nil {
		item.Status = AvatarBackfillFailed
		item.Detail = avatarmirror.ErrUnavailable.Error()
		return item, nil
	}

	result, err := mirror.Mirror(ctx, actor.PTID, icon)
	if err != nil {
		item.Status = AvatarBackfillFailed
		item.Detail = err.Error()
		return item, nil
	}
	if !result.Mirrored || strings.TrimSpace(result.URL) == "" || result.URL == icon {
		item.Status = AvatarBackfillSkipped
		item.To = result.URL
		item.Detail = "mirror produced no change"
		return item, nil
	}

	revision, err := currentProfileRevision(ctx, rds, actor.ID)
	if err != nil {
		return item, err
	}
	next := result.URL
	updated, err := updateProfileInternal(ctx, rds, actor.ID, "", UpdateProfileRequest{
		Avatar:           &next,
		ObservedRevision: revision,
	})
	if err != nil {
		item.Status = AvatarBackfillFailed
		item.Detail = fmt.Sprintf("persist mirrored avatar: %v", err)
		return item, nil
	}
	if updated != nil && updated.Outcome == modelpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_CONFLICT {
		item.Status = AvatarBackfillSkipped
		item.To = next
		item.Detail = "profile revision conflict; retry on next pass"
		return item, nil
	}

	item.Status = AvatarBackfillMirrored
	item.To = next
	return item, nil
}

// currentProfileRevision reads the actor meta revision using the same
// canonicalization as the profile write path.
func currentProfileRevision(ctx context.Context, rds *gorm.DB, actorID uint64) (uint64, error) {
	var meta db.ActorTouchMeta
	err := rds.WithContext(ctx).Where("actor_id = ?", actorID).First(&meta).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return canonicalProfileRevision(0), nil
	}
	if err != nil {
		return 0, fmt.Errorf("load profile revision for actor %d: %w", actorID, err)
	}
	return canonicalProfileRevision(meta.ProfileRevision), nil
}
