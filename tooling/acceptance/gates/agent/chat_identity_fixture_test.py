"""Retained Agent identities reach native launch without changing trust roots."""

from __future__ import annotations

import hashlib
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.gates.agent.chat_identity_fixture import resolve_chat_identity_fixture
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


MODULE = "tooling.acceptance.gates.agent.chat_identity_fixture"
RUNNER = "tooling.acceptance.gates.agent.native_agent_runner"
PRIMARY = "ptid:v1:actor:peers:p:carol:test"
SECONDARY = "ptid:v1:actor:peers:p:alice:test"


def relative_key_path(actor_ptid: str) -> str:
    home = "actor_home_" + hashlib.sha256(actor_ptid.encode()).hexdigest()[:24]
    actor = re.sub(r"[^A-Za-z0-9_.-]", "_", actor_ptid)
    key = hashlib.sha256(f"{home}/{actor}".encode()).hexdigest()
    return f"peers-touch/desktop/data/secure-store/identity-keys/{key}"


class ChatIdentityFixtureTests(unittest.TestCase):
    def test_retained_directory_selects_only_the_exact_actor_and_checks_station(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / relative_key_path(PRIMARY)
            source.parent.mkdir(parents=True)
            seed = bytes(range(32))
            source.write_text(seed.hex())
            source.chmod(0o600)
            foreign = root / relative_key_path(SECONDARY)
            foreign.write_text("invalid-unrelated-seed")
            derived = subprocess.run(
                ["openssl", "pkey", "-inform", "DER", "-pubout", "-outform", "DER"],
                input=bytes.fromhex("302e020100300506032b657004220420") + seed,
                capture_output=True, check=True,
            )
            public = derived.stdout[-32:]
            transport = MagicMock()
            transport.run_argv.return_value.stdout = (
                public.hex() + "|" + hashlib.sha256(public).hexdigest()
            )
            deployment = {
                "PT_ACCEPTANCE_COMPOSE_PROJECT": "test-station",
                "PT_ACCEPTANCE_DISPOSABLE": "1",
            }
            with patch(f"{MODULE}.reviewed_remote_transport", return_value=(transport, deployment)):
                fixture = resolve_chat_identity_fixture(
                    {"PT_STATION_DEPLOY_ENV": "test"}, PRIMARY, identity_root=root,
                )
                self.assertEqual(fixture.source, source)
                self.assertEqual(fixture.relative_path, relative_key_path(PRIMARY))
                self.assertEqual(fixture.sha256, hashlib.sha256(source.read_bytes()).hexdigest())
                self.assertIn(PRIMARY, transport.run_argv.call_args.kwargs["input_text"])
                transport.run_argv.return_value.stdout = "foreign-authority"
                with self.assertRaises(DriverError):
                    resolve_chat_identity_fixture(
                        {"PT_STATION_DEPLOY_ENV": "test"}, PRIMARY, identity_root=root,
                    )

    def test_missing_or_linked_exact_actor_never_uses_another_seed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / relative_key_path(PRIMARY)
            source.parent.mkdir(parents=True)
            foreign = root / relative_key_path(SECONDARY)
            foreign.write_text(bytes(range(32)).hex())
            with patch(f"{MODULE}.reviewed_remote_transport") as transport:
                with self.assertRaises(DriverError):
                    resolve_chat_identity_fixture(
                        {"PT_STATION_DEPLOY_ENV": "test"}, PRIMARY, identity_root=root,
                    )
                source.symlink_to(foreign)
                with self.assertRaises(DriverError):
                    resolve_chat_identity_fixture(
                        {"PT_STATION_DEPLOY_ENV": "test"}, PRIMARY, identity_root=root,
                    )
                transport.assert_not_called()

    def runner(self, journey: str) -> AgentNativeJourney:
        runner = object.__new__(AgentNativeJourney)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        runner.run_root = Path(directory.name) / "run"
        runner.journey = journey
        runner.runtime_binding = MagicMock()
        runner.client = {"id": "desktop"}
        runner.profile_env = {"PT_STATION_DEPLOY_ENV": "test"}
        runner.actor_ptid = PRIMARY
        runner.secondary_actor = {"ptid": SECONDARY}
        runner.actor_identity_root = Path("/private/retained-actor-identity")
        runner.fresh_actor_fixture = False
        runner.runtime_sessions = []
        runner.proxy = None
        runner._restore_public_station_origin = MagicMock()
        return runner

    def test_reset_fixture_launch_registers_without_retained_seed_import(self):
        for journey in (
            "browser-screenshot-scope", "rate-limit-retry",
            "chat-models", "chat-layout",
        ):
            with self.subTest(journey=journey):
                runner = self.runner(journey)
                runner.fresh_actor_fixture = True
                with patch.dict(os.environ, {"PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native"}), patch(
                    f"{RUNNER}.resolve_chat_identity_fixture",
                    side_effect=DriverError("no retained seed after reset"),
                ) as resolve:
                    runner.start()
                    runner.start(require_initial_route=False)
                resolve.assert_not_called()
                launches = runner.runtime_binding.create_bound_session.call_args_list
                self.assertEqual(len(launches), 2)
                self.assertEqual(launches[0].args[1].storage_fixtures, ())
                self.assertFalse(launches[0].args[1].restore_session)
                self.assertEqual(launches[1].args[1].storage_fixtures, ())
                self.assertTrue(launches[1].args[1].restore_session)

    def test_reset_fixture_ignores_retained_directory_and_uses_run_owned_identity(self):
        runner = self.runner("browser-screenshot-scope")
        runner.run_root = Path("/private/current-acceptance-run")
        runner.client["actor_identity_root"] = "/private/previous-run"
        with patch.dict(os.environ, {"PT_U02_ACTOR_IDENTITY_ROOT": "/private/old-u02"}):
            runner._configure_actor_identity_root(
                {"reset": {"authorized": True, "targetVerified": True}},
            )
        self.assertTrue(runner.fresh_actor_fixture)
        self.assertEqual(runner.actor_identity_root, runner.run_root / "actor-identity")

    def test_reset_without_verified_target_cannot_select_fresh_identity(self):
        runner = self.runner("browser-screenshot-scope")
        runner.run_root = Path("/private/current-acceptance-run")
        with self.assertRaisesRegex(RuntimeError, "verified reset target"):
            runner._configure_actor_identity_root(
                {"reset": {"authorized": True, "targetVerified": False}},
            )

    def test_nonreset_fixture_still_requires_retained_private_directory(self):
        runner = self.runner("browser-screenshot-scope")
        runner.run_root = Path("/private/current-acceptance-run")
        with patch.dict(os.environ, {"PT_U02_ACTOR_IDENTITY_ROOT": ""}):
            with self.assertRaisesRegex(RuntimeError, "private retained device"):
                runner._configure_actor_identity_root(
                    {"reset": {"authorized": False, "targetVerified": True}},
                )

    def test_fresh_fixture_restart_preserves_session_without_import(self):
        runner = self.runner("browser-screenshot-scope")
        runner.fresh_actor_fixture = True
        with patch.dict(os.environ, {"PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native"}), patch(
            f"{RUNNER}.resolve_chat_identity_fixture",
        ) as resolve:
            runner.start(require_initial_route=False)
        resolve.assert_not_called()
        options = runner.runtime_binding.create_bound_session.call_args.args[1]
        self.assertEqual(options.storage_fixtures, ())
        self.assertTrue(options.restore_session)

    def test_actual_native_start_imports_both_declared_actors(self):
        runner = self.runner("browser-screenshot-scope")
        primary, secondary = MagicMock(), MagicMock()
        with patch.dict(os.environ, {"PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native"}), patch(
            f"{RUNNER}.resolve_chat_identity_fixture", side_effect=(primary, secondary),
        ) as resolve:
            runner.start()
        self.assertEqual(
            [call.args[1] for call in resolve.call_args_list], [PRIMARY, SECONDARY],
        )
        self.assertTrue(all(
            call.kwargs["identity_root"] == runner.actor_identity_root
            for call in resolve.call_args_list
        ))
        options = runner.runtime_binding.create_bound_session.call_args.args[1]
        self.assertEqual(options.storage_fixtures, (primary, secondary))
        self.assertFalse(options.restore_session)

    def test_missing_secondary_stops_before_client_launch(self):
        runner = self.runner("browser-screenshot-scope")
        with patch.dict(os.environ, {"PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native"}), patch(
            f"{RUNNER}.resolve_chat_identity_fixture",
            side_effect=(MagicMock(), DriverError("missing retained secondary actor")),
        ):
            with self.assertRaises(DriverError):
                runner.start()
        runner.runtime_binding.create_bound_session.assert_not_called()

    def test_preserved_restart_does_not_reimport_or_replace_identities(self):
        runner = self.runner("browser-screenshot-scope")
        with patch.dict(os.environ, {"PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native"}), patch(
            f"{RUNNER}.resolve_chat_identity_fixture",
        ) as resolve:
            runner.start(require_initial_route=False)
        resolve.assert_not_called()
        options = runner.runtime_binding.create_bound_session.call_args.args[1]
        self.assertEqual(options.storage_fixtures, ())
        self.assertTrue(options.restore_session)
