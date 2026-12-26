package hertzadapter

import (
	"context"
	"net/http"

	"github.com/cloudwego/hertz/pkg/app"

	"github.com/peers-labs/peers-touch/station/app/subserver/extensibility/gateway"
)

// OwnerBootstrap handles POST /api/v1/extensibility/gateway/owners/bootstrap.
//
// It implements the "first installed user is the owner" rule. The route is
// mounted behind Station RequireJWT in production, so the subject is the
// verified peers-touch identity. The claim succeeds only while the durable
// owner roster is empty; once any owner exists it is a no-op and never grants
// the caller ownership. This keeps the first-owner decision anchored to an
// authenticated installer rather than a caller-supplied role.
func (h *Handler) OwnerBootstrap(_ context.Context, c *app.RequestContext) {
	subject := h.Subject(c)
	if subject == "" {
		writeJSON(c, http.StatusUnauthorized, map[string]any{
			"allowed": false, "code": gateway.CodeTokenInvalid, "reason": "missing authenticated subject",
		})
		return
	}
	owners, ok := h.Service.Catalog.(gateway.OwnerDirectory)
	if !ok {
		writeJSON(c, http.StatusNotImplemented, map[string]any{
			"allowed": false, "code": "owner_directory_unavailable",
		})
		return
	}
	claimed, err := owners.BootstrapFirstOwner(subject)
	if err != nil {
		writeJSON(c, http.StatusInternalServerError, map[string]any{
			"allowed": false, "code": "owner_bootstrap_failed", "reason": err.Error(),
		})
		return
	}
	writeJSON(c, http.StatusOK, map[string]any{
		"allowed":     true,
		"claimed":     claimed,
		"ownerCount":  len(owners.ListOwners()),
		"subject":     subject,
	})
}
