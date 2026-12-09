package notification

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/notification/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
	pb "github.com/peers-labs/peers-touch/station/frame/touch/model/notification"
)

func (b *Bridge) preferenceService() (*application.Service, error) {
	globalBridge.mu.RLock()
	svc := globalBridge.service
	globalBridge.mu.RUnlock()
	if svc == nil {
		return nil, ErrBridgeUnregistered
	}
	return svc, nil
}

func (b *Bridge) GetPreferences(ctx context.Context, actorPTID string) (*pb.GetNotificationPreferencesResponse, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	svc, err := b.preferenceService()
	if err != nil {
		return nil, err
	}
	snapshot, err := svc.GetPreferencesContext(ctx, actorPTID)
	if err != nil {
		return nil, err
	}
	return &pb.GetNotificationPreferencesResponse{Snapshot: preferenceSnapshotToProto(snapshot)}, nil
}

func preferencePatches(req *pb.UpdateNotificationPreferencesRequest) ([]domain.NotificationPreferencePatch, error) {
	if req == nil {
		return nil, application.ErrEmptyPreferenceMutation
	}
	updates := make([]domain.NotificationPreferencePatch, 0, len(req.Updates))
	for _, patch := range req.Updates {
		if patch == nil {
			return nil, application.ErrInvalidPreferenceCategory
		}
		updates = append(updates, domain.NotificationPreferencePatch{
			Category: int32(patch.Category), Enabled: patch.Enabled,
			PushEnabled: patch.PushEnabled, SoundEnabled: patch.SoundEnabled,
		})
	}
	return updates, nil
}

func updatePreferenceService(
	ctx context.Context, svc *application.Service, actorPTID string, req *pb.UpdateNotificationPreferencesRequest,
) (*pb.UpdateNotificationPreferencesResponse, error) {
	updates, err := preferencePatches(req)
	if err != nil {
		return nil, err
	}
	result, err := svc.UpdatePreferencesCommand(ctx, actorPTID, req.IdempotencyKey, req.ObservedRevision, updates)
	if err != nil {
		return nil, err
	}
	return &pb.UpdateNotificationPreferencesResponse{
		Outcome: preferenceUpdateOutcomeToProto(result.Outcome), Snapshot: preferenceSnapshotToProto(result.Snapshot),
	}, nil
}

func (b *Bridge) UpdatePreferences(
	ctx context.Context, actorPTID string, req *pb.UpdateNotificationPreferencesRequest,
) (*pb.UpdateNotificationPreferencesResponse, error) {
	svc, err := b.preferenceService()
	if err != nil {
		return nil, err
	}
	return updatePreferenceService(ctx, svc, actorPTID, req)
}
