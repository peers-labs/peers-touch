package actor

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/frame/core/store"
	modelpb "github.com/peers-labs/peers-touch/station/frame/touch/model"
	"github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrProfileCommandConflict = errors.New("profile command identity or receipt is invalid")

// ProfileOwner exposes the existing profile read/CAS writer with PTID at the
// boundary. Numeric Actor IDs stay inside this original persistence adapter.
type ProfileOwner struct{ db *gorm.DB }

func NewProfileOwner(rds *gorm.DB) *ProfileOwner { return &ProfileOwner{db: rds} }

func (o *ProfileOwner) database(ctx context.Context) (*gorm.DB, error) {
	if o.db != nil {
		return o.db.WithContext(ctx), nil
	}
	return store.GetRDS(ctx)
}

func (o *ProfileOwner) GetProfile(ctx context.Context, actorPTID string) (*modelpb.ActorProfile, error) {
	rds, err := o.database(ctx)
	if err != nil {
		return nil, err
	}
	var result *modelpb.ActorProfile
	err = rds.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var record db.Actor
		if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
			Where("ptid = ? AND namespace = ? AND origin = ? AND kind = ?", actorPTID, "peers", OriginLocal, "p").
			First(&record).Error; err != nil {
			return err
		}
		profile, err := getWebProfileFromActor(ctx, tx, &record, "")
		if err != nil {
			return err
		}
		result = WebProfileToActorProfileProto(profile)
		return nil
	})
	return result, err
}

func (o *ProfileOwner) UpdateProfile(
	ctx context.Context, actorPTID, commandKey string, request *modelpb.UpdateProfileRequest,
) (*modelpb.UpdateProfileResponse, error) {
	if request == nil || commandKey == "" {
		return nil, ErrProfileCommandConflict
	}
	rds, err := o.database(ctx)
	if err != nil {
		return nil, err
	}
	var record db.Actor
	if err := rds.WithContext(ctx).Where("ptid = ?", actorPTID).First(&record).Error; err != nil {
		return nil, err
	}
	input := UpdateProfileRequestFromProto(request)
	input.CommandActorPTID, input.CommandKey = actorPTID, commandKey
	result, err := updateProfileInternal(ctx, rds, record.ID, "", input)
	if err != nil {
		return nil, err
	}
	return &modelpb.UpdateProfileResponse{Outcome: result.Outcome, Profile: WebProfileToActorProfileProto(result.Profile)}, nil
}

func profileCommandHash(record *db.Actor, request UpdateProfileRequest) ([]byte, error) {
	if request.CommandKey == "" && request.CommandActorPTID == "" {
		return nil, nil
	}
	if request.CommandKey == "" || len(request.CommandKey) > 200 ||
		strings.TrimSpace(request.CommandKey) != request.CommandKey ||
		request.CommandActorPTID == "" || request.CommandActorPTID != record.PTID ||
		record.Namespace != "peers" || record.Origin != OriginLocal || record.Kind != "p" {
		return nil, ErrProfileCommandConflict
	}
	payload, err := json.Marshal(request)
	if err != nil || len(payload) > 8192 {
		return nil, ErrProfileCommandConflict
	}
	digest := sha256.Sum256(payload)
	return digest[:], nil
}

func readProfileCommandReceipt(
	tx *gorm.DB, record *db.Actor, request UpdateProfileRequest, result *ProfileUpdateResult,
) (bool, error) {
	inputHash, err := profileCommandHash(record, request)
	if err != nil || inputHash == nil {
		return false, err
	}
	var receipt db.ActorProfileMutationReceipt
	err = tx.Where("actor_ptid = ? AND command_key = ?", record.PTID, request.CommandKey).First(&receipt).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	responseHash := sha256.Sum256(receipt.ResponseBytes)
	if !bytes.Equal(inputHash, receipt.RequestSHA256) || !receipt.ExpiresAt.After(time.Now().UTC()) ||
		len(receipt.ResponseBytes) > 256*1024 || !bytes.Equal(responseHash[:], receipt.ResponseSHA256) ||
		json.Unmarshal(receipt.ResponseBytes, result) != nil ||
		result.Profile == nil || result.Profile.Ref.GetPtid() != record.PTID || result.Profile.ProfileRevision == 0 ||
		result.Outcome < modelpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_APPLIED ||
		result.Outcome > modelpb.ProfileUpdateOutcome_PROFILE_UPDATE_OUTCOME_CONFLICT {
		return false, ErrProfileCommandConflict
	}
	return true, nil
}

func writeProfileCommandReceipt(
	tx *gorm.DB, record *db.Actor, request UpdateProfileRequest, result *ProfileUpdateResult,
) error {
	inputHash, err := profileCommandHash(record, request)
	if err != nil || inputHash == nil {
		return err
	}
	payload, err := json.Marshal(result)
	if err != nil || len(payload) > 256*1024 {
		return ErrProfileCommandConflict
	}
	responseHash := sha256.Sum256(payload)
	now := time.Now().UTC()
	if err := tx.Where("actor_ptid = ? AND expires_at < ?", record.PTID, now).
		Delete(&db.ActorProfileMutationReceipt{}).Error; err != nil {
		return err
	}
	return tx.Create(&db.ActorProfileMutationReceipt{
		ActorPTID: record.PTID, CommandKey: request.CommandKey, RequestSHA256: inputHash,
		ResponseBytes: payload, ResponseSHA256: responseHash[:], CreatedAt: now, ExpiresAt: now.Add(7 * 24 * time.Hour),
	}).Error
}
