package handler

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
)

type TurnDirectionHandlers struct{ dispatch *service.ToolDispatchService }

func NewTurnDirectionHandlers(dispatch *service.ToolDispatchService) *TurnDirectionHandlers {
	return &TurnDirectionHandlers{dispatch: dispatch}
}

func (h *TurnDirectionHandlers) HandleSubmit(ctx context.Context, req *model.SubmitTurnDirectionRequest) (*model.SubmitTurnDirectionResponse, error) {
	result, err := h.dispatch.SubmitTurnDirection(ctx, subjectActorID(ctx), req)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *TurnDirectionHandlers) HandleList(ctx context.Context, req *model.ListTurnDirectionsRequest) (*model.ListTurnDirectionsResponse, error) {
	result, err := h.dispatch.ListTurnDirections(ctx, subjectActorID(ctx), req)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}

func (h *TurnDirectionHandlers) HandleCancel(ctx context.Context, req *model.CancelTurnDirectionRequest) (*model.CancelTurnDirectionResponse, error) {
	result, err := h.dispatch.CancelTurnDirection(ctx, subjectActorID(ctx), req)
	if err != nil {
		return nil, toHandlerError(err)
	}
	return result, nil
}
