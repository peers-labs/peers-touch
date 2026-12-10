"""Executable entry for the original dual-mobile Agent directory Journey."""
from tooling.acceptance.gates.agent.mobile_agent_journey import MobileAgentDirectoryGate


if __name__ == "__main__":
    raise SystemExit(MobileAgentDirectoryGate().execute())
