package service

import (
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// ConversationToProto is the original resource projection used by handlers,
// immutable receipts and external-runtime reset recovery.
func ConversationToProto(conversation *domain.Conversation) *model.Conversation {
	if conversation == nil {
		return nil
	}
	result := &model.Conversation{
		ConversationId: conversation.ConversationID, AgentId: conversation.AgentID,
		ActorPtid: conversation.ActorPTID, TaskId: conversation.TaskID,
		Title: conversation.Title, Description: conversation.Description,
		ProviderId: conversation.ProviderID, ModelName: conversation.ModelName,
		Status: string(conversation.Status), ParentId: conversation.ParentID,
		ConfigJson: string(conversation.ConfigJSON), Meta: map[string]string{},
		ActiveBranchMessageId: conversation.ActiveBranchMessageID,
		QueuedTurnCount:       conversation.QueuedTurnCount, Version: conversation.Version,
	}
	for key, value := range conversation.Meta {
		result.Meta[key] = value
	}
	if !conversation.CreatedAt.IsZero() {
		result.CreatedAt = timestamppb.New(conversation.CreatedAt)
	}
	if !conversation.UpdatedAt.IsZero() {
		result.UpdatedAt = timestamppb.New(conversation.UpdatedAt)
	}
	if conversation.RuntimeBinding != nil {
		result.RuntimeBinding = proto.Clone(conversation.RuntimeBinding).(*model.ConversationRuntimeBinding)
	}
	// ExecutionSelection is the authorized runtime reference carried by the
	// merged Conversation contract; reset receipt replay and handler
	// projections must preserve it exactly (see revisionConversationToProto).
	if conversation.ExecutionSelection != nil {
		result.ExecutionSelection = proto.Clone(conversation.ExecutionSelection).(*model.ExecutionSelection)
	}
	return result
}
