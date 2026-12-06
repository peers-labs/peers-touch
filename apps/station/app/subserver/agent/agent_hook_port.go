package agent

import "github.com/peers-labs/peers-touch/station/app/subserver/agent/service"

// Dashboard consumes Station policy through its existing administrator
// boundary. Actor management remains on the Agent handlers.
func (s *agentSubServer) AgentHookManagement() service.StationAgentHookManagement {
	return s.agentService
}
