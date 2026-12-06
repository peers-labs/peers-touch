package handler

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func (h *AgentHandlers) HandleListAgentHooks(ctx context.Context, _ *model.ListAgentHooksRequest) (*model.ListAgentHooksResponse, error) {
	response, err := h.agentService.ListAgentHooks(ctx, subjectActorPTID(ctx))
	return response, toHandlerError(err)
}

func (h *AgentHandlers) HandlePutAgentHook(ctx context.Context, request *model.PutAgentHookRequest) (*model.PutAgentHookResponse, error) {
	response, err := h.agentService.PutAgentHook(ctx, subjectActorPTID(ctx), request)
	return response, toHandlerError(err)
}

func (h *AgentHandlers) HandleDeleteAgentHook(ctx context.Context, request *model.DeleteAgentHookRequest) (*model.DeleteAgentHookResponse, error) {
	response, err := h.agentService.DeleteAgentHook(ctx, subjectActorPTID(ctx), request)
	return response, toHandlerError(err)
}

func (h *AgentHandlers) HandleSetAgentHookSelection(ctx context.Context, request *model.SetAgentHookSelectionRequest) (*model.SetAgentHookSelectionResponse, error) {
	response, err := h.agentService.SetAgentHookSelection(ctx, subjectActorPTID(ctx), request)
	return response, toHandlerError(err)
}

func (h *AgentHandlers) HandleListAgentHookRuns(ctx context.Context, request *model.ListAgentHookRunsRequest) (*model.ListAgentHookRunsResponse, error) {
	response, err := h.agentService.ListAgentHookRuns(ctx, subjectActorPTID(ctx), request)
	return response, toHandlerError(err)
}
