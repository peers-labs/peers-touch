package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func externalRuntimeResetPayloadHash(
	actorPTID string,
	request *model.ResetConversationRuntimeRequest,
) string {
	encoded, _ := json.Marshal(struct {
		ActorPTID            string `json:"actor_ptid"`
		ConversationID       string `json:"conversation_id"`
		ExpectedVersion      uint64 `json:"expected_version"`
		IdempotencyKey       string `json:"idempotency_key"`
		DestructiveConfirmed bool   `json:"destructive_confirmed"`
		NativeBindingKey     string `json:"native_binding_key,omitempty"`
	}{
		ActorPTID:            strings.TrimSpace(actorPTID),
		ConversationID:       strings.TrimSpace(request.GetConversationId()),
		ExpectedVersion:      request.GetExpectedConversationVersion(),
		IdempotencyKey:       strings.TrimSpace(request.GetClientIdempotencyKey()),
		DestructiveConfirmed: request.GetDestructiveConfirmed(),
		NativeBindingKey:     strings.TrimSpace(request.GetNativeBindingKey()),
	})
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:])
}

func encodeExternalRuntimeResetResult(
	result *ExternalRuntimeResetResult,
) (string, error) {
	response := &model.ResetConversationRuntimeResponse{
		Conversation:               ConversationToProto(result.Conversation),
		ClosedExternalSessionEpoch: result.ClosedEpoch,
	}
	encoded, err := protojson.Marshal(response)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

func decodeExternalRuntimeResetResult(
	value string,
) (*ExternalRuntimeResetResult, error) {
	response := &model.ResetConversationRuntimeResponse{}
	if err := protojson.Unmarshal([]byte(value), response); err != nil {
		return nil, errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"stored external runtime reset response is invalid",
			err,
		)
	}
	return &ExternalRuntimeResetResult{
		Conversation: externalRuntimeConversationFromProto(response.GetConversation()),
		ClosedEpoch:  response.GetClosedExternalSessionEpoch(),
	}, nil
}

func externalRuntimeConversationFromProto(
	conversation *model.Conversation,
) *domain.Conversation {
	if conversation == nil {
		return nil
	}
	result := &domain.Conversation{
		ConversationID:        conversation.GetConversationId(),
		AgentID:               conversation.GetAgentId(),
		ActorPTID:             conversation.GetActorPtid(),
		TaskID:                conversation.GetTaskId(),
		Title:                 conversation.GetTitle(),
		Description:           conversation.GetDescription(),
		ProviderID:            conversation.GetProviderId(),
		ModelName:             conversation.GetModelName(),
		Status:                domain.ConversationStatus(conversation.GetStatus()),
		ParentID:              conversation.GetParentId(),
		Meta:                  conversation.GetMeta(),
		ActiveBranchMessageID: conversation.GetActiveBranchMessageId(),
		QueuedTurnCount:       conversation.GetQueuedTurnCount(),
		Version:               conversation.GetVersion(),
		ConfigJSON:            []byte(conversation.GetConfigJson()),
	}
	if conversation.GetRuntimeBinding() != nil {
		result.RuntimeBinding = proto.Clone(
			conversation.GetRuntimeBinding(),
		).(*model.ConversationRuntimeBinding)
	}
	if conversation.GetExecutionSelection() != nil {
		result.ExecutionSelection = proto.Clone(
			conversation.GetExecutionSelection(),
		).(*model.ExecutionSelection)
	}
	if conversation.GetCreatedAt() != nil {
		result.CreatedAt = conversation.GetCreatedAt().AsTime()
	}
	if conversation.GetUpdatedAt() != nil {
		result.UpdatedAt = conversation.GetUpdatedAt().AsTime()
	}
	return result
}
