package externalruntime

import (
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
)

// WorkspaceExecution is a transient projection of the original Turn
// capability authority. Device locators are deliberately absent: only the
// device's original ResourceRegistry can resolve its resource references.
// Sandbox paths come exclusively from the original allocation owner.
type WorkspaceExecution struct {
	Placement *model.ExecutionPlacement
	Bindings  []sandbox.ResolvedCapability
	Lease     *model.ClientCapabilityLease
	Resources []*model.ClientResourceRef
}
