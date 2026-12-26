// Package dashboard provides the Station Dashboard backend SubServer.
// It offers admin authentication and management APIs for the Station node.
// The dashboard admin system is completely separate from the Peers actor system.
//
// Change History:
//   - 2026-04-10: Initial implementation — dashboard SubServer with auth,
//     overview, actor management, admin CRUD, audit logging, and embedded SPA.
//   - 2026-04-10: Refactored to DDD architecture with application/domain/infrastructure layers.
package dashboard

import (
	cfg "github.com/peers-labs/peers-touch/station/frame/core/config"
)

var dashboardConfig = DashboardConfig{}

func init() {
	cfg.RegisterOptions(&dashboardConfig)
}

// DashboardConfig holds all configuration for the dashboard SubServer.
// Nested struct tags follow the pconf convention for YAML auto-binding.
type DashboardConfig struct {
	Peers struct {
		Dashboard struct {
			Enable       bool     `pconf:"enable" json:"enable" yaml:"enable"`
			AllowedPTIDs []string `pconf:"allowed_ptids" json:"allowed_ptids" yaml:"allowed_ptids"`
			LocalOnly    bool     `pconf:"local_only" json:"local_only" yaml:"local_only"`
		} `pconf:"dashboard" json:"dashboard" yaml:"dashboard"`
	} `pconf:"peers" json:"peers" yaml:"peers"`
}

// GetConfig returns the singleton dashboard configuration.
func GetConfig() *DashboardConfig {
	return &dashboardConfig
}
