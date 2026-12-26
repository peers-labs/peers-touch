package handler

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

// UnifiedWorkHandlers exposes the cross-agent unified work rail feed (D2-B).
type UnifiedWorkHandlers struct {
	svc *service.UnifiedWorkService
}

func NewUnifiedWorkHandlers(svc *service.UnifiedWorkService) *UnifiedWorkHandlers {
	return &UnifiedWorkHandlers{svc: svc}
}

// HandleListUnifiedWorkItems returns merged tasks + conversations across all
// of the authenticated actor's agents. The actor is derived from context.
func (h *UnifiedWorkHandlers) HandleListUnifiedWorkItems(ctx context.Context, req server.Request, resp server.Response) error {
	var input struct {
		IncludeArchived           bool `json:"include_archived"`
		ConversationLimitPerAgent int  `json:"conversation_limit_per_agent"`
	}
	_ = json.Unmarshal(req.Body(), &input)
	items, err := h.svc.ListUnifiedWorkItems(
		ctx,
		subjectActorID(ctx),
		input.IncludeArchived,
		input.ConversationLimitPerAgent,
	)
	if err != nil {
		writeJSON(resp, http.StatusInternalServerError, map[string]any{"ok": false, "error": err.Error()})
		return nil
	}
	writeJSON(resp, http.StatusOK, map[string]any{"ok": true, "items": items})
	return nil
}
