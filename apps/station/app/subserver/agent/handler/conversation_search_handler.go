package handler

import (
	"context"

	search "github.com/peers-labs/peers-touch/station/app/model/search"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func (h *ConversationHandlers) HandleSearchSourceQuery(ctx context.Context, request *search.QueryIntent) (*search.SourcePage, error) {
	result, err := h.convService.QuerySearchSource(ctx, subjectActorID(ctx), request)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *ConversationHandlers) HandleSearchSourceHydrate(ctx context.Context, request *search.HydrationRequest) (*search.HydrationReply, error) {
	result, err := h.convService.HydrateSearchSource(ctx, subjectActorID(ctx), request)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *ConversationHandlers) HandleSearchSourceResolve(ctx context.Context, request *search.ResolveRequest) (*search.ResolvedResource, error) {
	result, err := h.convService.ResolveSearchSource(ctx, subjectActorID(ctx), request)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *ConversationHandlers) HandleSearchHistory(ctx context.Context, request *model.SearchAgentHistoryRequest) (*model.SearchAgentHistoryResponse, error) {
	result, err := h.convService.SearchHistory(ctx, subjectActorID(ctx), request)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *ConversationHandlers) HandleResolveSearchHit(ctx context.Context, request *model.ResolveAgentSearchHitRequest) (*model.ResolveAgentSearchHitResponse, error) {
	result, err := h.convService.ResolveSearchHit(ctx, subjectActorID(ctx), request)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}
