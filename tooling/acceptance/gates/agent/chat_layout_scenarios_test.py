"""Failure-path regression for the original Native layout setting owner."""
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.gates.agent.chat_layout_scenarios import reduced_motion
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError


class ReducedMotionCleanupTests(unittest.TestCase):
    def verify_restoration(self, *, before_webkit: bool) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            state = Path(temporary) / "cell.json"
            state.write_text(json.dumps({
                "sourceCommit": "current-source", "containerName": "original-cell",
            }))
            transport = Mock()
            transport.run_argv.side_effect = [
                SimpleNamespace(stdout=value) for value in ("1", "0", "1")
            ]
            runner = SimpleNamespace(
                runtime_binding=SimpleNamespace(cell_id="desktop-linux-native"),
                runtime_manifest={"source": {"commit": "current-source"}},
                dom_evidence={}, harness=Mock(return_value={"agent": {"id": "original-agent"}}),
            )
            cell = SimpleNamespace(state_path=state, transport=transport)
            wait = Mock(side_effect=JourneyError("preference timeout")) if before_webkit else Mock()
            with (
                patch("tooling.acceptance.provisioners.native_desktop_linux.NativeDesktopLinuxProvisioner",
                      return_value=cell),
                patch("tooling.acceptance.gates.agent.chat_layout_scenarios.wait_until", wait),
                patch("tooling.acceptance.gates.agent.chat_layout_scenarios.resize"),
                patch("tooling.acceptance.gates.agent.chat_conversation_scenarios.send_stop",
                      side_effect=JourneyError("turn failure")),
                self.assertRaises(JourneyError),
            ):
                reduced_motion(runner, {})
            calls = [call.args[0] for call in transport.run_argv.call_args_list]
            self.assertEqual([argv[1:3] for argv in calls], [("exec", "original-cell")] * 3)
            self.assertEqual([argv[6:] for argv in calls], [("get",), ("set", "0"), ("set", "1")])
            compile(calls[0][5], "original-xsettings-command", "exec")
            self.assertEqual(runner.dom_evidence["reducedMotionPreference"]["restored"], "1")

    def test_timeout_restores_the_original_os_preference(self) -> None:
        self.verify_restoration(before_webkit=True)

    def test_turn_failure_also_restores_the_original_os_preference(self) -> None:
        self.verify_restoration(before_webkit=False)


if __name__ == "__main__":
    unittest.main()
