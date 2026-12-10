package service

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
)

// PluginActivator adapts the private validated ProviderPlugin probe to the
// providerplugin.Manager Activator port. probeProviderPlugin performs
// transport start, initialize, Describe/SDK validation, identity comparison
// and prepares adapter/catalog projections without publishing them; the
// Manager owns publication, lifecycle, supervision and the Exited subscription.
type PluginActivator struct {
	tokens *providerplugin.TokenService
}

// NewPluginActivator constructs the production activator. tokens may be nil in
// legacy/test wiring; a required generation then fails closed during probe.
func NewPluginActivator(tokens *providerplugin.TokenService) *PluginActivator {
	return &PluginActivator{tokens: tokens}
}

// Start implements providerplugin.Activator.
func (a *PluginActivator) Start(ctx context.Context, spec providerplugin.ActivationSpec) (providerplugin.Handle, error) {
	var verifier enrollmentVerifier
	if a != nil && a.tokens != nil {
		verifier = a.tokens
	}
	plugin, err := probeProviderPlugin(ctx, ProviderPluginConfig{
		Kind:               spec.Kind,
		PluginID:           spec.PluginID,
		Version:            spec.Version,
		ExecPath:           spec.ExecPath,
		Args:               spec.Args,
		EnrollmentToken:    spec.Token,
		EnrollmentRequired: spec.EnrollmentRequired,
		EnrollmentVerifier: verifier,
	})
	if err != nil {
		return nil, err
	}
	return plugin, nil
}

// Compile-time assertion that *ProviderPlugin satisfies the Manager Handle.
var _ providerplugin.Handle = (*ProviderPlugin)(nil)
