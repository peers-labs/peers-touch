package service

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
)

// PluginActivator adapts the existing validated LoadProviderPlugin activation
// primitive to the providerplugin.Manager Activator port. LoadProviderPlugin
// performs transport start, initialize, Describe/SDK validation, identity
// comparison and adapter/catalog registration; the Manager owns lifecycle,
// supervision and the Exited subscription.
type PluginActivator struct{}

// NewPluginActivator constructs the production activator.
func NewPluginActivator() *PluginActivator { return &PluginActivator{} }

// Start implements providerplugin.Activator.
func (a *PluginActivator) Start(ctx context.Context, spec providerplugin.ActivationSpec) (providerplugin.Handle, error) {
	plugin, err := LoadProviderPlugin(ctx, ProviderPluginConfig{
		Kind:     spec.Kind,
		PluginID: spec.PluginID,
		Version:  spec.Version,
		ExecPath: spec.ExecPath,
		Args:     spec.Args,
	})
	if err != nil {
		return nil, err
	}
	return plugin, nil
}

// Compile-time assertion that *ProviderPlugin satisfies the Manager Handle.
var _ providerplugin.Handle = (*ProviderPlugin)(nil)
