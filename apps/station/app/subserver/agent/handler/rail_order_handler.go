package handler

import (
	"context"
	"net/http"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func (h *ProviderHandlers) HandleGetRailOrder(
	ctx context.Context,
	_ *model.GetRailOrderRequest,
) (*model.GetRailOrderResponse, error) {
	row, found, err := h.railOrders.GetRailOrder(ctx, subjectActorID(ctx))
	if err != nil {
		return nil, toHandlerError(err)
	}
	resp := &model.GetRailOrderResponse{}
	if found {
		taskKeys, agentIDs, err := decodeRailOrderRow(row)
		if err != nil {
			return nil, toHandlerError(errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
				"stored rail order is invalid", err))
		}
		resp.RailOrder = &model.RailOrder{
			TaskKeys: taskKeys,
			AgentIds: agentIDs,
			Revision: row.Revision,
		}
	}
	return resp, nil
}

func (h *ProviderHandlers) HandleSetRailOrder(
	ctx context.Context,
	req *model.SetRailOrderRequest,
) (*model.SetRailOrderResponse, error) {
	row, err := h.railOrders.SetRailOrder(
		ctx,
		subjectActorID(ctx),
		req.GetTaskKeys(),
		req.GetAgentIds(),
		req.GetExpectedRevision(),
	)
	if err != nil {
		return nil, toHandlerError(err)
	}
	taskKeys, agentIDs, err := decodeRailOrderRow(row)
	if err != nil {
		return nil, toHandlerError(errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict,
			"stored rail order is invalid", err))
	}
	return &model.SetRailOrderResponse{
		RailOrder: &model.RailOrder{
			TaskKeys: taskKeys,
			AgentIds: agentIDs,
			Revision: row.Revision,
		},
	}, nil
}

func decodeRailOrderRow(row *persistence.AgentRailOrder) ([]string, []string, error) {
	taskKeys, err := persistence.UnmarshalStringList(row.TaskKeys)
	if err != nil {
		return nil, nil, err
	}
	agentIDs, err := persistence.UnmarshalStringList(row.AgentIDs)
	if err != nil {
		return nil, nil, err
	}
	return taskKeys, agentIDs, nil
}
