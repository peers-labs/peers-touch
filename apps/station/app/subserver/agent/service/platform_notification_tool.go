package service

import (
	"bytes"
	"context"
	"encoding/json"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	ntf "github.com/peers-labs/peers-touch/station/frame/touch/model/notification"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
)

// This capability is implemented by the registered original Notification
// bridge, not by another preference service inside Agent.
type NotificationPreferencesOwner interface {
	GetPreferences(context.Context, string) (*ntf.GetNotificationPreferencesResponse, error)
	UpdatePreferences(context.Context, string, *ntf.UpdateNotificationPreferencesRequest) (*ntf.UpdateNotificationPreferencesResponse, error)
}

func (r *ToolRegistryService) RegisterNotificationPreferencesTools(db *gorm.DB, owner NotificationPreferencesOwner) {
	r.Register(&domain.ToolDefinition{
		Name: "notification_preferences_get", Description: builtinDescription("notification_preferences_get"),
		JSONSchema: builtinSchema("notification_preferences_get"),
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			if err := decodeAgentTool(meta, raw, &struct{}{}); err != nil {
				return nil, err
			}
			if owner == nil {
				return nil, invalidToolState("original Notification settings capability is unavailable")
			}
			ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			result, err := owner.GetPreferences(ctx, meta.ActorID)
			if err != nil {
				return nil, err
			}
			if result == nil || !validNotificationSnapshot(result.Snapshot, meta.ActorID) {
				return nil, invalidToolState("original Notification settings readback is invalid")
			}
			return agentToolResult(result)
		},
	})
	r.Register(&domain.ToolDefinition{
		Name: "notification_preferences_update", Description: builtinDescription("notification_preferences_update"),
		JSONSchema: builtinSchema("notification_preferences_update"),
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			request, err := decodeNotificationPreferenceTool(meta, raw)
			if err != nil {
				return nil, err
			}
			if owner == nil || db == nil {
				return nil, invalidToolState("original Notification settings capability is unavailable")
			}
			return executeOriginalPlatformTool(ctx, db, meta, "notification_preferences_update", raw,
				func(ctx context.Context, key string) (*domain.ToolResult, error) {
					request.IdempotencyKey = key
					// The resource transaction commits in the original Notification
					// database. Its key recovers an effect if this Agent tx later fails.
					original, err := owner.UpdatePreferences(ctx, meta.ActorID, request)
					if err != nil {
						return nil, err
					}
					if original == nil || !validNotificationSnapshot(original.Snapshot, meta.ActorID) ||
						original.Outcome < ntf.NotificationPreferencesUpdateOutcome_NOTIFICATION_PREFERENCES_UPDATE_OUTCOME_APPLIED ||
						original.Outcome > ntf.NotificationPreferencesUpdateOutcome_NOTIFICATION_PREFERENCES_UPDATE_OUTCOME_CONFLICT {
						return nil, invalidToolState("original settings mutation readback is invalid")
					}
					return agentToolResult(original)
				})
		},
	})
}

func validNotificationSnapshot(snapshot *ntf.NotificationPreferencesSnapshot, actorPTID string) bool {
	if snapshot == nil || snapshot.NotificationPreferencesRevision == 0 || len(snapshot.Preferences) != 4 {
		return false
	}
	seen := make(map[ntf.NotificationCategory]bool, 4)
	for _, item := range snapshot.Preferences {
		if item == nil || item.ActorPtid != actorPTID || seen[item.Category] ||
			item.Category < ntf.NotificationCategory_NOTIFICATION_CATEGORY_SOCIAL ||
			item.Category > ntf.NotificationCategory_NOTIFICATION_CATEGORY_TASK {
			return false
		}
		seen[item.Category] = true
	}
	return true
}

func decodeNotificationPreferenceTool(meta *domain.ToolCallMeta, raw json.RawMessage) (*ntf.UpdateNotificationPreferencesRequest, error) {
	var fields struct {
		ObservedRevision uint64                       `json:"observed_revision"`
		Updates          []map[string]json.RawMessage `json:"updates"`
	}
	if len(raw) > 4096 {
		return nil, invalidAgentTool("settings mutation exceeds the input bound")
	}
	if err := decodeAgentTool(meta, raw, &fields); err != nil {
		return nil, err
	}
	if fields.ObservedRevision == 0 || fields.ObservedRevision > 9007199254740991 ||
		len(fields.Updates) == 0 || len(fields.Updates) > 4 {
		return nil, invalidAgentTool("original settings revision and at most four complete categories are required")
	}
	for _, patch := range fields.Updates {
		for _, key := range []string{"category", "enabled", "push_enabled", "sound_enabled"} {
			if value, ok := patch[key]; !ok || bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
				return nil, invalidAgentTool("each selected category requires all original boolean settings")
			}
		}
	}
	request := &ntf.UpdateNotificationPreferencesRequest{}
	if err := protojson.Unmarshal(raw, request); err != nil {
		return nil, err
	}
	return request, nil
}
