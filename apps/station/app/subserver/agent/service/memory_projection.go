package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// HTTP and controlled tools expose the same original Memory object.
func MemoryItemModel(item *domain.MemoryItem) *model.MemoryItem {
	if item == nil {
		return nil
	}
	layer := map[domain.MemoryLayer]model.MemoryLayer{
		domain.MemoryLayerIdentity:   model.MemoryLayer_MEMORY_LAYER_IDENTITY,
		domain.MemoryLayerPreference: model.MemoryLayer_MEMORY_LAYER_PREFERENCE,
		domain.MemoryLayerContext:    model.MemoryLayer_MEMORY_LAYER_CONTEXT,
		domain.MemoryLayerExperience: model.MemoryLayer_MEMORY_LAYER_EXPERIENCE,
		domain.MemoryLayerActivity:   model.MemoryLayer_MEMORY_LAYER_ACTIVITY,
	}[item.Layer]
	status := model.MemoryStatus_MEMORY_STATUS_CONFIRMED
	if item.Status == domain.MemoryStatusCandidate {
		status = model.MemoryStatus_MEMORY_STATUS_CANDIDATE
	} else if item.Status == domain.MemoryStatusRejected {
		status = model.MemoryStatus_MEMORY_STATUS_REJECTED
	}
	out := &model.MemoryItem{
		MemoryId: item.MemoryID, AgentId: item.AgentID, Target: item.Target, Layer: layer,
		Content: item.Content, SourceTurnId: item.SourceTurnID, SessionId: item.SessionID,
		Source: item.Source, Summary: item.Summary, Relevance: item.Relevance,
		AccessCount: int32(item.RetrievalCount), TrustScore: item.TrustScore,
		HelpfulCount: int32(item.HelpfulCount), HarmfulCount: int32(item.HarmfulCount),
		IsFrozen: item.IsFrozen, Status: status,
	}
	if !item.CreatedAt.IsZero() {
		out.CreatedAt = timestamppb.New(item.CreatedAt)
	}
	if !item.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(item.UpdatedAt)
	}
	if item.LastAccessedAt != nil && !item.LastAccessedAt.IsZero() {
		out.LastAccessedAt = timestamppb.New(*item.LastAccessedAt)
	}
	return out
}

// A fingerprint of observed original state, not a manufactured row revision.
// Retrieval/feedback may change this state too; callers must then read again.
func memoryObservedState(item *domain.MemoryItem) (string, error) {
	payload, err := protojson.Marshal(MemoryItemModel(item))
	if err != nil {
		return "", err
	}
	var canonical interface{}
	if err := json.Unmarshal(payload, &canonical); err != nil {
		return "", err
	}
	payload, err = json.Marshal(canonical)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:]), nil
}
