from __future__ import annotations

import os
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

from tooling.acceptance.core.errors import BlockedError
from tooling.acceptance.core.lease import (
    ProfileLease,
    ProfileLeaseUnavailable,
    RemoteGitSourceLease,
    RemoteGitSourceLeaseUnavailable,
    _remote_git_source_lease_script,
)
from tooling.acceptance.core.provisioner import (
    EnvironmentProvisioner,
    resolve_deployment_environment_path,
)
from tooling.acceptance.core.provisioning import (
    EnvironmentContract,
    RuntimeManifest,
)


REPO_ROOT = Path(__file__).resolve().parents[3]


class NativeConsoleRecoveryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = tempfile.TemporaryDirectory()
        self.addCleanup(self.root.cleanup)
        self.path = Path(self.root.name) / "console.lock"
        patched = patch(
            "tooling.acceptance.core.lease.native_console_lease_path",
            return_value=self.path,
        )
        patched.start()
        self.addCleanup(patched.stop)

    def orphan(self, *, actors: bool = False, quarantine: bool = False) -> dict:
        script = (
            "import json,os,sys,time; from pathlib import Path; "
            "from tooling.acceptance.core.lease import NativeConsoleLease; "
            "lease=NativeConsoleLease('synthetic-orphan',time.time()+30); "
            "lease.path=Path(sys.argv[1]); lease.acquire(); "
            + ("lease.begin_actor(); " if actors else "")
            + ("lease.quarantine(); " if quarantine else "")
            + "print(json.dumps(lease.reference),flush=True); os._exit(0)"
        )
        result = subprocess.run(
            [sys.executable, "-c", script, str(self.path)],
            cwd=REPO_ROOT, check=True, capture_output=True, text=True, timeout=10,
        )
        return json.loads(result.stdout)

    def test_recovery_closes_dead_actorless_owner_and_allows_next_lease(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease
        for quarantine in (False, True):
            with self.subTest(quarantine=quarantine):
                reference = self.orphan(quarantine=quarantine)
                recovered = NativeConsoleLease.recover_orphaned(reference)
                self.assertEqual(recovered["reference"], reference)
                self.assertEqual(recovered["state"], "CLEANED")
                self.assertEqual(recovered["actors"], {})
                self.assertEqual(json.loads(self.path.read_text()), recovered)
                with NativeConsoleLease("next-owner", time.time() + 30):
                    pass

    def test_recovery_rejects_live_lock_and_live_owner_without_lock(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease, ProfileLease
        lease = NativeConsoleLease("live-owner", time.time() + 30)
        lease.acquire()
        self.addCleanup(lease.release)
        with self.assertRaisesRegex(ProfileLeaseUnavailable, "OS lock"):
            NativeConsoleLease.recover_orphaned(lease.reference)
        lease.quarantine()
        ProfileLease.release(lease)
        before = self.path.read_bytes()
        with self.assertRaisesRegex(ProfileLeaseUnavailable, "still alive"):
            NativeConsoleLease.recover_orphaned(lease.reference)
        self.assertEqual(self.path.read_bytes(), before)

    def test_recovery_preserves_unconfirmed_actor_even_after_owner_exit(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        reference = self.orphan(actors=True)
        before = self.path.read_bytes()
        with self.assertRaisesRegex(ProfileLeaseUnavailable, "cleanup is unconfirmed"):
            NativeConsoleLease.recover_orphaned(reference)
        self.assertEqual(self.path.read_bytes(), before)

    def test_recovery_closes_only_registered_exited_actors(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        reference = self.orphan()
        child = subprocess.run(
            [sys.executable, "-c", "import os; print(os.getpid())"],
            capture_output=True, text=True, check=True, timeout=10,
        )
        actor_pid = int(child.stdout)
        record = json.loads(self.path.read_text())
        actors = {"registered-child": {"pid": actor_pid}}
        self.path.write_text(json.dumps({**record, "actors": actors}))
        recovered = NativeConsoleLease.recover_orphaned(reference)
        self.assertEqual(recovered["actors"], {})
        self.assertEqual(recovered["recovery"]["exitedActors"], actors)
        NativeConsoleLease.require_cleaned(reference)

    def test_recovery_refuses_live_unknown_and_pending_bindings(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        reference = self.orphan()
        original = json.loads(self.path.read_text())
        for binding in (
            {"pid": os.getpid()}, {"pid": None}, {"pid": True},
            {"pid": -1}, {"pid": 1, "unknown": True}, None,
        ):
            with self.subTest(binding=binding):
                record = {**original, "actors": {"child": binding}}
                self.path.write_text(json.dumps(record))
                before = self.path.read_bytes()
                with self.assertRaises(ProfileLeaseUnavailable):
                    NativeConsoleLease.recover_orphaned(reference)
                self.assertEqual(self.path.read_bytes(), before)
                with self.assertRaises(ProfileLeaseUnavailable):
                    NativeConsoleLease.require_cleaned(reference)

    def test_cleaned_readback_refuses_changed_reference(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        reference = self.orphan()
        NativeConsoleLease.recover_orphaned(reference)
        with self.assertRaises(ProfileLeaseUnavailable):
            NativeConsoleLease.require_cleaned({**reference, "leaseId": "foreign"})

    def test_recovery_rejects_reference_drift_unknown_state_and_missing_actors(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        reference = self.orphan()
        before = self.path.read_bytes()
        for field, value in (("owner", "foreign"), ("leaseId", "foreign"), ("inode", -1)):
            with self.subTest(field=field), self.assertRaises(ProfileLeaseUnavailable):
                NativeConsoleLease.recover_orphaned({**reference, field: value})
            self.assertEqual(self.path.read_bytes(), before)
        for change in ({"state": "UNKNOWN"}, {"actors": None}):
            changed = {**json.loads(before), **change}
            self.path.write_text(json.dumps(changed))
            with self.assertRaises(ProfileLeaseUnavailable):
                NativeConsoleLease.recover_orphaned(reference)
            self.assertEqual(json.loads(self.path.read_text()), changed)
        for value in (None, {}, {**reference, "pid": True}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                NativeConsoleLease.recover_orphaned(value)

    def test_failed_durable_recovery_preserves_original_fence(self) -> None:
        from tooling.acceptance.core.lease import NativeConsoleLease
        reference = self.orphan()
        before = json.loads(self.path.read_text())
        with patch(
            "tooling.acceptance.core.lease.os.fsync",
            side_effect=[OSError("synthetic storage failure"), None],
        ), self.assertRaises(OSError):
            NativeConsoleLease.recover_orphaned(reference)
        self.assertEqual(json.loads(self.path.read_text()), before)
        with self.assertRaises(ProfileLeaseUnavailable):
            NativeConsoleLease("next", 1).acquire()


class DummyProvisioner(EnvironmentProvisioner):
    environment_id = "lease-test"

    def provision(self, gate_id: str) -> RuntimeManifest:
        return self._new_base_manifest(gate_id)


class ProfileLeaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.console_root = tempfile.TemporaryDirectory()
        self.console_path_patch = patch(
            "tooling.acceptance.core.lease.native_console_lease_path",
            side_effect=lambda resource: Path(self.console_root.name) / f"{resource}.lock",
        )
        self.console_path_patch.start()
        self.addCleanup(self.console_root.cleanup)
        self.addCleanup(self.console_path_patch.stop)

    def test_native_actor_requires_exact_typed_original_termination(self) -> None:
        import time
        from tooling.acceptance.core.drivers.launcher import ObservedNativeTermination
        from tooling.acceptance.core.lease import NativeConsoleLease
        lease = NativeConsoleLease("native-app", time.time() + 30)
        lease.acquire()
        actor = lease.begin_actor()
        lease.bind_actor(actor, 1234)
        foreign = Mock(pid=5678)
        with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
            lease.finish_actor(actor, foreign)
        foreign.poll.assert_not_called()
        child = Mock(pid=1234)
        for result in (None, True, {"process_id": 1234}, ObservedNativeTermination(5678)):
            child.poll.return_value = result
            with self.subTest(result=result), self.assertRaisesRegex(RuntimeError, "unconfirmed"):
                lease.finish_actor(actor, child)
            self.assertIn(actor, lease._actors)
        child.poll.return_value = ObservedNativeTermination(1234)
        lease.finish_actor(actor, child)
        lease.release()

    def test_native_cleanup_failure_retains_lock_and_original_child(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease, verify_native_console_lease
        lease = NativeConsoleLease("synthetic-cleanup", time.time() + 30)
        lease.acquire()
        actor = lease.begin_actor()
        child = Mock(pid=1234)
        child.poll.return_value = None
        lease.bind_actor(actor, child.pid)
        with self.assertRaisesRegex(RuntimeError, "unconfirmed original child"):
            lease.release()
        self.assertIsNotNone(lease._handle)
        with self.assertRaises(ProfileLeaseUnavailable):
            NativeConsoleLease("second", time.time() + 30).acquire()
        with self.assertRaises(RuntimeError):
            verify_native_console_lease(lease.reference)
        child.poll.return_value = 0
        lease.finish_actor(actor, child)
        lease.release()
        with NativeConsoleLease("second", time.time() + 30):
            pass

    def test_destructor_cannot_clear_actorless_quarantine(self) -> None:
        import json
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease
        lease = NativeConsoleLease("synthetic-storage-failure", time.time() + 30)
        lease.acquire()
        lease.quarantine()
        lease.__del__()
        self.assertEqual(json.loads(lease.path.read_text())["state"], "CLEANUP_FAILED")
        with self.assertRaises(ProfileLeaseUnavailable):
            NativeConsoleLease("next", time.time() + 30).acquire()

    def test_actor_completion_can_retry_after_failed_persistence(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease
        lease = NativeConsoleLease("synthetic-fsync-failure", time.time() + 30)
        lease.acquire()
        actor = lease.begin_actor()
        child = Mock(pid=1234)
        child.poll.return_value = 0
        lease.bind_actor(actor, child.pid)
        with patch("tooling.acceptance.core.lease.os.fsync", side_effect=OSError("temporary fsync")):
            with self.assertRaises(OSError):
                lease.finish_actor(actor, child)
        self.assertEqual(lease._actors[actor]["pid"], child.pid)
        lease.quarantine()
        lease.finish_actor(actor, child)
        lease.release()
        with NativeConsoleLease("next", time.time() + 30):
            pass

    def test_parent_exit_keeps_unfinished_console_fenced_without_os_lock(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease
        child_script = (
            "import sys,time; from pathlib import Path; "
            "from tooling.acceptance.core.lease import NativeConsoleLease; "
            "lease=NativeConsoleLease('synthetic-parent',time.time()+30); "
            "lease.path=Path(sys.argv[1]); lease.acquire(); lease.begin_actor()"
        )
        candidate = NativeConsoleLease("next", time.time() + 30)
        subprocess.run(
            [sys.executable, "-c", child_script, str(candidate.path)],
            cwd=REPO_ROOT, check=True, capture_output=True, timeout=10,
        )
        with self.assertRaisesRegex(ProfileLeaseUnavailable, "cleanup unconfirmed"):
            candidate.acquire()

    def test_native_console_requires_live_exact_ownership_and_expiry(self) -> None:
        import time
        from tooling.acceptance.core.lease import NativeConsoleLease, verify_native_console_lease
        with NativeConsoleLease("native-console-test", time.time() + 30) as lease:
            verify_native_console_lease(lease.reference)
            with self.assertRaises(ProfileLeaseUnavailable):
                NativeConsoleLease("other-worktree", time.time() + 30).acquire()
            for field, value in (("owner", "foreign"), ("inode", -1), ("expiresAt", 0)):
                with self.subTest(field=field), self.assertRaises(RuntimeError):
                    verify_native_console_lease({**lease.reference, field: value})
            reference = dict(lease.reference)
        with self.assertRaisesRegex(RuntimeError, "no longer held"):
            verify_native_console_lease(reference)
    def test_conflict_reports_current_owner_and_release_is_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            os.environ,
            {"PT_PROFILE_LEASE_DIR": directory},
        ):
            first = ProfileLease("station-three", "first-owner")
            second = ProfileLease("station-three", "second-owner")
            first.acquire()
            with self.assertRaisesRegex(
                ProfileLeaseUnavailable,
                "first-owner",
            ):
                second.acquire()
            first.release()
            first.release()
            second.acquire()
            second.release()

    def test_process_exit_releases_os_lease(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            environment = os.environ.copy()
            environment["PT_PROFILE_LEASE_DIR"] = directory
            environment["PYTHONPATH"] = str(REPO_ROOT)
            child = subprocess.Popen(
                [
                    sys.executable,
                    "-c",
                    (
                        "from tooling.acceptance.core.lease import ProfileLease;"
                        "import time;"
                        "lease=ProfileLease('station-three','child-owner');"
                        "lease.acquire();"
                        "print('ready',flush=True);"
                        "time.sleep(60)"
                    ),
                ],
                cwd=REPO_ROOT,
                env=environment,
                stdout=subprocess.PIPE,
                text=True,
            )
            try:
                self.assertEqual(child.stdout.readline().strip(), "ready")
                with patch.dict(
                    os.environ,
                    {"PT_PROFILE_LEASE_DIR": directory},
                ), self.assertRaises(ProfileLeaseUnavailable):
                    ProfileLease("station-three", "parent-owner").acquire()
            finally:
                child.terminate()
                child.wait(timeout=10)
                if child.stdout is not None:
                    child.stdout.close()

            with patch.dict(
                os.environ,
                {"PT_PROFILE_LEASE_DIR": directory},
            ):
                lease = ProfileLease("station-three", "parent-owner")
                lease.acquire()
                lease.release()

    def test_provisioner_maps_conflict_to_structured_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            os.environ,
            {"PT_PROFILE_LEASE_DIR": directory},
        ):
            held = ProfileLease("station-three", "deploy-owner")
            held.acquire()
            provisioner = DummyProvisioner(
                EnvironmentContract(id="lease-test")
            )
            try:
                with self.assertRaisesRegex(
                    BlockedError,
                    "deploy-owner",
                ) as caught:
                    provisioner.acquire_profile_lease(
                        "station-three",
                        "gate-owner",
                    )
                self.assertEqual(
                    caught.exception.resource,
                    "profile-lease:station-three",
                )
            finally:
                held.release()

    def test_deploy_script_uses_machine_station_lease_and_legacy_relay_lease(self) -> None:
        source = (
            REPO_ROOT / "tooling" / "scripts" / "deploy" / "deploy.sh"
        ).read_text(encoding="utf-8")
        self.assertIn('[[ "$PT_DEPLOY_ROLE" == "station" ]]', source)
        self.assertIn("machine-dev.mjs", source)
        self.assertIn("verify-held", source)
        self.assertIn("--resource-kind station.deploy", source)
        self.assertIn("PT_PROFILE_LEASE_HELD", source)
        self.assertIn("tooling.acceptance.core.lease", source)
        self.assertIn('--resource "$env_name"', source)
        station_source = (
            REPO_ROOT / "tooling" / "scripts" / "local-dev" / "station-dev.sh"
        ).read_text(encoding="utf-8")
        self.assertNotIn("--owner-action", station_source)
        self.assertIn("--resource-kind station.deploy", station_source)
        self.assertIn("verify-held", station_source)

    def test_deploy_script_forwards_only_valid_acceptance_runtime_environment(
        self,
    ) -> None:
        deploy_source = (
            REPO_ROOT / "tooling" / "scripts" / "deploy" / "deploy.sh"
        ).read_text(encoding="utf-8")
        compose_source = (
            REPO_ROOT / "tooling" / "docker" / "compose.yml"
        ).read_text(encoding="utf-8")

        self.assertIn("acceptance_runtime_env_prefix()", deploy_source)
        self.assertIn('[[ "$PT_DEPLOY_ROLE" != "station" ]]', deploy_source)
        self.assertIn('[[ "$environment" != "home-station" ]]', deploy_source)
        self.assertIn('[[ "$scenario_control" != "1" ]]', deploy_source)
        self.assertIn(
            '[[ ! "$run_id" =~ ^[0-9]{8}T[0-9]{12}Z-[0-9a-f]{32}$ ]]',
            deploy_source,
        )
        self.assertIn("external_runtime_env_prefix()", deploy_source)
        self.assertIn('[[ "$runtime_root" != /* ]]', deploy_source)
        self.assertIn(
            "PT_AGENT_EXTERNAL_RUNTIME_ROOT=%q "
            "PT_AGENT_EXTERNAL_START_ARGV_JSON=%q "
            "PT_AGENT_EXTERNAL_RESUME_ARGV_JSON=%q "
            "PT_AGENT_EXTERNAL_RESET_ARGV_JSON=%q",
            deploy_source,
        )
        self.assertIn(
            "${ACCEPTANCE_RUNTIME_ENV_PREFIX}"
            "${EXTERNAL_RUNTIME_ENV_PREFIX}"
            "${SOCIAL_ACCEPTANCE_ENV_PREFIX}"
            "${CLI_RUNTIME_ENV_PREFIX}"
            "${CONTEXT_WINDOW_ENV_PREFIX}"
            "${STATION_NAME_ENV_PREFIX}"
            "${PT_DEPLOY_RESTART_CMD}",
            deploy_source,
        )
        for variable in (
            "PT_ACCEPTANCE_ENVIRONMENT",
            "PT_AGENT_CAPABILITY_SCENARIO_CONTROL",
            "PT_ACCEPTANCE_RUN_ID",
            "PT_AGENT_EXTERNAL_RUNTIME_ROOT",
            "PT_AGENT_EXTERNAL_START_ARGV_JSON",
            "PT_AGENT_EXTERNAL_RESUME_ARGV_JSON",
            "PT_AGENT_EXTERNAL_RESET_ARGV_JSON",
        ):
            self.assertIn(f"{variable}: ${{{variable}:-}}", compose_source)


class RemoteGitSourceLeaseTests(unittest.TestCase):
    def test_remote_lease_decodes_non_utf8_diagnostics_lossily(self) -> None:
        lease = RemoteGitSourceLease(
            "sixwin-station",
            "gate-owner",
            host="windows.example",
            user="acceptance",
            deploy_path="station",
        )
        with patch(
            "tooling.acceptance.core.lease.subprocess.Popen",
            side_effect=OSError("unavailable"),
        ) as popen, self.assertRaises(RemoteGitSourceLeaseUnavailable):
            lease.acquire()

        self.assertEqual(popen.call_args.kwargs["encoding"], "utf-8")
        self.assertEqual(popen.call_args.kwargs["errors"], "replace")

    def test_deployment_environment_resolver_uses_reviewed_authority(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = root / "station-three.env.example"
            environment.write_text(
                "PT_DEPLOY_HOST=station.example\n",
                encoding="utf-8",
            )
            completed = subprocess.CompletedProcess(
                args=[],
                returncode=0,
                stdout=f"{environment}\n",
                stderr="",
            )
            with patch(
                "tooling.acceptance.core.provisioner.subprocess.run",
                return_value=completed,
            ) as run:
                resolved = resolve_deployment_environment_path(
                    "station-three",
                    repo_root=root,
                )

        self.assertEqual(resolved, environment.resolve())
        run.assert_called_once_with(
            [
                "/bin/bash",
                str(root / "tooling" / "scripts" / "deploy" / "deploy.sh"),
                "resolve",
                "station-three",
            ],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

    def test_deployment_environment_resolver_maps_authority_failure(self) -> None:
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=1,
            stdout="",
            stderr="[ERROR] reviewed environment topology is dirty\n",
        )
        with tempfile.TemporaryDirectory() as directory, patch(
            "tooling.acceptance.core.provisioner.subprocess.run",
            return_value=completed,
        ), self.assertRaisesRegex(
            BlockedError,
            "reviewed environment topology is dirty",
        ) as caught:
            resolve_deployment_environment_path(
                "station-three",
                repo_root=Path(directory),
            )

        self.assertEqual(
            caught.exception.resource,
            "deployment-environment:station-three",
        )

    def test_deployment_environment_resolver_rejects_relative_path(self) -> None:
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout="relative/station-three.env.example\n",
            stderr="",
        )
        with tempfile.TemporaryDirectory() as directory, patch(
            "tooling.acceptance.core.provisioner.subprocess.run",
            return_value=completed,
        ), self.assertRaisesRegex(
            BlockedError,
            "non-absolute path",
        ):
            resolve_deployment_environment_path(
                "station-three",
                repo_root=Path(directory),
            )

    def test_ssh_transport_imports_first_in_fresh_process(self) -> None:
        completed = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    "from tooling.acceptance.transports.ssh "
                    "import SshTarget, SshTransport;"
                    "from tooling.acceptance.core.attestation "
                    "import source_workspace_digest;"
                    "from tooling.acceptance.core.lease "
                    "import RemoteGitSourceLease"
                ),
            ],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

        self.assertEqual(completed.returncode, 0, completed.stderr)

    def test_remote_lease_uses_strict_shared_ssh_transport(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            known_hosts = Path(directory) / "known_hosts"
            known_hosts.write_text(
                "station.example ssh-ed25519 test-key\n",
                encoding="utf-8",
            )
            lease = RemoteGitSourceLease(
                "station-three",
                "gate-owner",
                host="station.example",
                user="acceptance",
                deploy_path="station-three",
                port=2222,
                known_hosts_file=str(known_hosts),
            )

        command = lease._command()
        self.assertIn("StrictHostKeyChecking=yes", command)
        self.assertNotIn("StrictHostKeyChecking=no", command)
        self.assertIn(f"UserKnownHostsFile={known_hosts}", command)
        self.assertIn("2222", command)

    def _start_lease(
        self,
        home: str,
        owner: str,
        resource: str = "station-three",
        deploy_path: str = "runtime/repo",
    ) -> subprocess.Popen[str]:
        environment = os.environ.copy()
        environment["HOME"] = home
        process = subprocess.Popen(
            [
                "/bin/sh",
                "-c",
                _remote_git_source_lease_script(resource, owner, deploy_path),
            ],
            env=environment,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.assertIsNotNone(process.stdout)
        self.assertEqual(process.stdout.readline().strip(), "READY")
        return process

    @staticmethod
    def _release_process(process: subprocess.Popen[str]) -> None:
        if process.stdin is not None and not process.stdin.closed:
            process.stdin.close()
        process.wait(timeout=10)
        if process.stdout is not None:
            process.stdout.close()
        if process.stderr is not None:
            process.stderr.close()

    def test_remote_script_blocks_competing_git_writer_and_releases(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            first = self._start_lease(directory, "first-owner")
            try:
                lease_paths = list((
                    Path(directory)
                    / ".cache"
                    / "peers-touch"
                    / "source-leases"
                ).glob("*.lock"))
                self.assertEqual(len(lease_paths), 1)
                competing = subprocess.run(
                    [
                        "/bin/sh",
                        "-c",
                        _remote_git_source_lease_script(
                            "different-environment",
                            "second-owner",
                            "runtime/repo",
                        ),
                    ],
                    env={**os.environ, "HOME": directory},
                    input="",
                    capture_output=True,
                    text=True,
                    timeout=10,
                    check=False,
                )
                self.assertEqual(competing.returncode, 73)
                self.assertIn(
                    "BLOCKED:lease-held:first-owner",
                    competing.stdout,
                )
            finally:
                self._release_process(first)

            replacement = self._start_lease(directory, "replacement-owner")
            self._release_process(replacement)

    def test_checkout_alias_contends_but_distinct_checkout_remains_independent(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            (home / "runtime/repo").mkdir(parents=True)
            (home / "alias").symlink_to(home / "runtime/repo", target_is_directory=True)
            first = self._start_lease(directory, "first-owner")
            try:
                blocked = subprocess.run(
                    ["/bin/sh", "-c", _remote_git_source_lease_script(
                        "different-environment", "alias-owner", "alias",
                    )],
                    env={**os.environ, "HOME": directory},
                    input="", capture_output=True, text=True, timeout=10,
                )
                self.assertEqual(blocked.returncode, 73, blocked.stderr)
                independent = self._start_lease(
                    directory, "independent-owner", deploy_path="runtime/other",
                )
                self._release_process(independent)
            finally:
                self._release_process(first)

    def test_remote_script_process_exit_releases_source_lease(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            process = self._start_lease(directory, "crash-owner")
            process.terminate()
            process.wait(timeout=10)
            if process.stdin is not None:
                process.stdin.close()
            if process.stdout is not None:
                process.stdout.close()
            if process.stderr is not None:
                process.stderr.close()

            replacement = self._start_lease(directory, "replacement-owner")
            self._release_process(replacement)

    def test_provisioner_registers_remote_source_cleanup(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = root / "station-three.env.example"
            environment.write_text(
                "\n".join(
                    (
                        "PT_DEPLOY_HOST=station.example",
                        "PT_DEPLOY_USER=acceptance",
                        "PT_DEPLOY_PATH=station-three",
                        "PT_DEPLOY_SSH_PORT=2222",
                        "PT_DEPLOY_KNOWN_HOSTS_FILE=/tmp/known-hosts",
                    )
                )
                + "\n",
                encoding="utf-8",
            )
            lease = MagicMock()
            lease.resource = "station-three"
            lease.connection_descriptor = None
            provisioner = DummyProvisioner(
                EnvironmentContract(id="lease-test")
            )
            with patch(
                "tooling.acceptance.core.provisioner.resolve_deployment_environment_path",
                return_value=environment,
            ) as resolve_environment, patch(
                "tooling.acceptance.core.provisioner.RemoteGitSourceLease",
                return_value=lease,
            ) as lease_type:
                provisioner.acquire_remote_git_source_lease(
                    "station-three",
                    "gate-owner",
                )
                completed = provisioner.cleanup()

        resolve_environment.assert_called_once_with("station-three")
        lease_type.assert_called_once_with(
            "station-three",
            "gate-owner",
            host="station.example",
            user="acceptance",
            deploy_path="station-three",
            port=2222,
            known_hosts_file="/tmp/known-hosts",
        )
        lease.acquire.assert_called_once_with()
        lease.release.assert_called_once_with()
        self.assertEqual(completed, ("source-lease:station-three",))

    def test_provisioner_maps_remote_conflict_to_structured_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = root / "station-three.env.example"
            environment.write_text(
                "\n".join(
                    (
                        "PT_DEPLOY_HOST=station.example",
                        "PT_DEPLOY_USER=acceptance",
                        "PT_DEPLOY_PATH=station-three",
                    )
                )
                + "\n",
                encoding="utf-8",
            )
            lease = MagicMock()
            lease.acquire.side_effect = RemoteGitSourceLeaseUnavailable(
                "station-three",
                "deployment worktree is held by deploy-owner",
            )
            provisioner = DummyProvisioner(
                EnvironmentContract(id="lease-test")
            )
            with patch(
                "tooling.acceptance.core.provisioner.resolve_deployment_environment_path",
                return_value=environment,
            ), patch(
                "tooling.acceptance.core.provisioner.RemoteGitSourceLease",
                return_value=lease,
            ), self.assertRaisesRegex(
                BlockedError,
                "deploy-owner",
            ) as caught:
                provisioner.acquire_remote_git_source_lease(
                    "station-three",
                    "gate-owner",
                )

        self.assertEqual(
            caught.exception.resource,
            "source-lease:station-three",
        )

    def test_provisioner_rejects_noncanonical_remote_resource(self) -> None:
        provisioner = DummyProvisioner(
            EnvironmentContract(id="lease-test")
        )
        with self.assertRaisesRegex(
            BlockedError,
            "not a canonical lease resource",
        ) as caught:
            provisioner.acquire_remote_git_source_lease(
                "../station-three",
                "gate-owner",
            )

        self.assertEqual(
            caught.exception.resource,
            "source-lease:invalid-resource",
        )


if __name__ == "__main__":
    unittest.main()
