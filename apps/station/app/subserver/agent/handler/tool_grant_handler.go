package handler

import (
	"context"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	serverwrapper "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/server/wrapper"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

// ToolGrantHandlers serves remembered-grant management endpoints. Actor
// identity always comes from the coreauth subject; device identity comes from
// the X-Device-ID wrapper (with the request body device_id accepted only as a
// fallback and rejected on mismatch).
type ToolGrantHandlers struct {
	grants *service.ToolGrantService
}

// NewToolGrantHandlers builds the grant management handlers.
func NewToolGrantHandlers(grants *service.ToolGrantService) *ToolGrantHandlers {
	return &ToolGrantHandlers{grants: grants}
}

// HandleListToolGrants returns the authenticated actor's device-scoped grants.
func (h *ToolGrantHandlers) HandleListToolGrants(
	ctx context.Context,
	request *model.ListToolGrantsRequest,
) (*model.ListToolGrantsResponse, error) {
	subject := coreauth.GetSubject(ctx)
	if subject == nil {
		return nil, server.Unauthorized("authentication required")
	}
	deviceID := strings.TrimSpace(serverwrapper.GetDeviceID(ctx))
	bodyDeviceID := ""
	if request != nil {
		bodyDeviceID = strings.TrimSpace(request.GetDeviceId())
	}
	if deviceID == "" {
		deviceID = bodyDeviceID
	}
	if deviceID == "" {
		return nil, server.NewHandlerError(http.StatusBadRequest, "X-Device-ID is required")
	}
	if bodyDeviceID != "" && bodyDeviceID != deviceID {
		return nil, server.NewHandlerError(http.StatusBadRequest, "device_id does not match X-Device-ID")
	}
	response, err := h.grants.ListToolGrants(ctx, subject.ID, deviceID, request)
	if err != nil {
		return nil, toolHandlerError(err)
	}
	return response, nil
}

// HandleRevokeToolGrant revokes one grant owned by the authenticated actor.
func (h *ToolGrantHandlers) HandleRevokeToolGrant(
	ctx context.Context,
	request *model.RevokeToolGrantRequest,
) (*model.RevokeToolGrantResponse, error) {
	subject := coreauth.GetSubject(ctx)
	if subject == nil {
		return nil, server.Unauthorized("authentication required")
	}
	response, err := h.grants.RevokeToolGrant(ctx, subject.ID, request.GetGrantId())
	if err != nil {
		return nil, toolHandlerError(err)
	}
	return response, nil
}
