from __future__ import annotations

import json
import os
from pathlib import Path
import shlex
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.core.errors import BlockedError
from tooling.acceptance.core.lease import (
    source_lease_guarded_argv, _remote_git_source_lease_script,
)
from tooling.acceptance.core.provisioner import EnvironmentProvisioner
from tooling.acceptance.core.provisioning import EnvironmentContract
from tooling.acceptance.transports.ssh import (
    SSH_CONNECTIONS_ENV, SshTarget, SshTransport, ssh_target_identity,
)


@unittest.skipUnless(os.name == "posix", "owned OpenSSH sockets require POSIX")
class SourceConnectionTests(unittest.TestCase):
    def test_owner_projects_new_connections_and_restores_context_on_failure(self) -> None:
        class Owner(EnvironmentProvisioner):
            environment_id = "source-context-test"

            def provision(self, gate_id: str):
                raise NotImplementedError

        owner = Owner(EnvironmentContract(id="source-context-test"))
        descriptor = {
            "target": ssh_target_identity(SshTarget("host.example", "runner")),
            "pid": 123, "controlPath": "/tmp/private-owner/control",
            "resource": "test-source", "owner": "test-owner",
            "deployPath": "station",
        }
        lease = Mock(resource="test-source", connection_descriptor=descriptor)
        environment = {
            "PT_DEPLOY_HOST": "host.example", "PT_DEPLOY_USER": "runner",
            "PT_DEPLOY_PATH": "station",
        }
        with (
            patch.dict(os.environ, {SSH_CONNECTIONS_ENV: "previous-context"}),
            patch("tooling.acceptance.core.provisioner.resolve_deployment_environment_path"),
            patch("tooling.acceptance.core.provisioner.load_env_file", return_value=environment),
            patch("tooling.acceptance.core.provisioner.RemoteGitSourceLease", return_value=lease) as factory,
        ):
            with self.assertRaisesRegex(RuntimeError, "after-acquisition"):
                with owner.remote_source_context():
                    self.assertNotIn(SSH_CONNECTIONS_ENV, os.environ)
                    owner.acquire_remote_git_source_lease("test-source", "test-owner")
                    self.assertEqual(json.loads(os.environ[SSH_CONNECTIONS_ENV]), [descriptor])
                    self.assertEqual(owner.remote_source_environment[SSH_CONNECTIONS_ENV], os.environ[SSH_CONNECTIONS_ENV])
                    raise RuntimeError("after-acquisition")
            self.assertEqual(os.environ[SSH_CONNECTIONS_ENV], "previous-context")
            self.assertTrue(factory.call_args.kwargs["reuse_connection"])
            self.assertEqual(owner.cleanup(), ("source-lease:test-source",))
            self.assertEqual(owner.remote_source_environment, {})
            lease.release.assert_called_once_with()

    def test_cleanup_children_borrow_only_connections_not_yet_released(self) -> None:
        class Owner(EnvironmentProvisioner):
            environment_id = "source-context-test"

            def provision(self, gate_id: str):
                raise NotImplementedError

        owner = Owner(EnvironmentContract(id="source-context-test"))
        descriptor = {
            "target": ssh_target_identity(SshTarget("host.example", "runner")),
            "pid": 123, "controlPath": "/tmp/private-owner/control",
            "resource": "test-source", "owner": "test-owner",
            "deployPath": "station",
        }
        lease = Mock(resource="test-source", connection_descriptor=descriptor)
        lease.release.side_effect = lambda: setattr(lease, "connection_descriptor", None)
        observed = []

        def child_observation():
            completed = subprocess.run(
                [sys.executable, "-c",
                 "import json,os; print(json.dumps(os.environ.get("
                 "'PT_ACCEPTANCE_SSH_CONNECTIONS')))"],
                capture_output=True, text=True, check=True, timeout=5,
            )
            observed.append(json.loads(completed.stdout))

        inherited = json.dumps([descriptor])
        with patch.dict(os.environ, {SSH_CONNECTIONS_ENV: inherited}):
            owner.register_cleanup("ordinary-runtime", child_observation)
            owner._source_leases.append(lease)
            owner.register_cleanup("source-lease:test-source", lease.release)
            owner.register_cleanup("borrower", child_observation)
            completed = owner.cleanup()
            self.assertEqual(os.environ[SSH_CONNECTIONS_ENV], inherited)

        self.assertEqual(completed, (
            "borrower", "source-lease:test-source", "ordinary-runtime",
        ))
        self.assertEqual(json.loads(observed[0]), [descriptor])
        self.assertIsNone(observed[1])
        self.assertEqual(owner.remote_source_environment, {})
        lease.release.assert_called_once_with()

    def test_forward_probe_rejection_terminates_owned_process(self) -> None:
        process = subprocess.Popen(
            [sys.executable, "-c", "import time;time.sleep(30)"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE, start_new_session=True,
        )
        transport = SshTransport(SshTarget("127.0.0.1", "acceptance", 9))
        try:
            with (
                patch("tooling.acceptance.transports.ssh.subprocess.Popen", return_value=process),
                patch.object(
                    transport, "remote_loopback_port_listening",
                    side_effect=BlockedError("source lease was released"),
                ),
                self.assertRaises(BlockedError),
            ):
                transport.start_reverse_forward(local_port=4101, remote_port=4102, timeout=1)
            self.assertIsNotNone(process.poll())
            self.assertTrue(process.stderr.closed)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
            if not process.stderr.closed:
                process.stderr.close()

    def test_dead_socket_and_mismatched_target_fail_before_remote_command(self) -> None:
        target = SshTarget("127.0.0.1", "acceptance", 9)
        with tempfile.TemporaryDirectory(prefix="pt-ssh-", dir="/tmp") as directory:
            control = Path(directory) / "control"
            descriptor = {
                "target": ssh_target_identity(target), "pid": os.getpid(),
                "controlPath": str(control), "resource": "test-source", "owner": "test-owner",
                "deployPath": "station",
            }
            environment = {SSH_CONNECTIONS_ENV: json.dumps([descriptor])}
            transport = SshTransport(target, connection_environment=environment)
            with self.assertRaises(BlockedError) as absent:
                transport.run_argv(("false",), timeout=1)
            self.assertEqual(absent.exception.diagnostic.to_dict()["owner"], "tooling.acceptance.transports.ssh:SshTransport")
            listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            try:
                listener.bind(str(control))
                with self.assertRaises(BlockedError) as dead:
                    transport.run_argv(("false",), timeout=1)
                self.assertEqual(dead.exception.diagnostic.to_dict()["resourceChecks"][0]["observed"]["checkExitCode"], 255)
                mismatch = SshTransport(
                    SshTarget("127.0.0.1", "acceptance", 10),
                    connection_environment=environment,
                )
                with self.assertRaises(BlockedError):
                    mismatch.run_argv(("false",), timeout=1)
            finally:
                listener.close()

    def test_remote_guard_rechecks_real_lock_and_exact_owner_each_operation(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            environment = {**os.environ, "HOME": directory}
            resource = "guard-test"
            holder = subprocess.Popen(
                ["/bin/sh", "-c", _remote_git_source_lease_script(
                    resource, "actual-owner", "runtime/repo",
                )], env=environment, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            )

            def invoke(owner: str, selected_resource=resource, deploy_path="runtime/repo"):
                argv = source_lease_guarded_argv(
                    selected_resource, owner, deploy_path,
                    (sys.executable, "-c", "print('executed')"),
                )
                return subprocess.run(
                    [sys.executable, *argv[1:]], env=environment,
                    capture_output=True, text=True, timeout=5, check=False,
                )

            try:
                self.assertEqual(holder.stdout.readline().strip(), "READY")
                accepted = invoke("actual-owner")
                self.assertEqual(accepted.returncode, 0, accepted.stderr)
                self.assertEqual(accepted.stdout.strip(), "executed")
                mismatch = invoke("other-owner")
                self.assertEqual(mismatch.returncode, 74)
                self.assertEqual(mismatch.stdout, "")
                self.assertEqual(invoke("actual-owner", "sibling-environment").returncode, 74)
                self.assertEqual(invoke("actual-owner", deploy_path="runtime/other").returncode, 74)
                holder.stdin.close()
                holder.wait(timeout=5)
                released = invoke("actual-owner")
                self.assertEqual(released.returncode, 74)
                self.assertEqual(released.stdout, "")
            finally:
                if holder.poll() is None:
                    holder.terminate()
                    holder.wait(timeout=5)
                for stream in (holder.stdin, holder.stdout, holder.stderr):
                    if stream is not None and not stream.closed:
                        stream.close()

    def test_same_host_connections_require_exact_deployment_resource(self) -> None:
        target = SshTarget("host.example", "runner")
        with tempfile.TemporaryDirectory(prefix="pt-ssh-", dir="/tmp") as directory:
            descriptors = []
            listeners = []
            try:
                for index, resource in enumerate(("source-one", "source-two"), 1):
                    root = Path(directory) / resource
                    root.mkdir(mode=0o700)
                    control = root / "control"
                    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                    listeners.append(listener)
                    listener.bind(str(control))
                    descriptors.append({
                        "target": ssh_target_identity(target),
                        "pid": 1000 + index,
                        "controlPath": str(control),
                        "resource": resource,
                        "owner": f"owner-{index}",
                        "deployPath": f"runtime/{resource}",
                    })

                scenarios = (
                    ("first", "source-one", descriptors, 0, True),
                    ("second", "source-two", descriptors, 1, True),
                    ("missing", "other-source", descriptors, 0, False),
                    ("ambiguous", None, descriptors, 0, False),
                    ("duplicate", "source-one", [descriptors[0]] * 2, 0, False),
                    ("wrong-resource", "source-two", [descriptors[0]], 0, False),
                    ("wrong-pid", "source-one", [descriptors[0]], 1, False),
                )
                for name, resource, entries, index, accepted in scenarios:
                    with self.subTest(scenario=name):
                        expected = descriptors[index]
                        environment = {SSH_CONNECTIONS_ENV: json.dumps(entries)}
                        transport = SshTransport(
                            target, connection_environment=environment,
                            connection_resource=resource,
                        )
                        check = subprocess.CompletedProcess(
                            [], 0, "", f"Master running (pid={expected['pid']})",
                        )
                        completed = subprocess.CompletedProcess([], 0, "executed", "")
                        with patch(
                            "tooling.acceptance.transports.ssh.subprocess.run",
                            side_effect=(check, completed),
                        ) as run:
                            if not accepted:
                                with self.assertRaises(BlockedError):
                                    transport.run_argv(("printf", "executed"), timeout=2)
                                self.assertLessEqual(run.call_count, 1)
                                continue
                            result = transport.run_argv(("printf", "executed"), timeout=2)
                        self.assertEqual(result.stdout, "executed")
                        calls = run.call_args_list
                        self.assertEqual(calls[0].args[0], [
                            "ssh", "-S", expected["controlPath"],
                            "-O", "check", target.destination,
                        ])
                        command = calls[1].args[0]
                        self.assertEqual(command[command.index("-S") + 1], expected["controlPath"])
                        self.assertIn("ProxyCommand=false", command)
                        self.assertEqual(
                            shlex.split(command[-1])[3:6],
                            [expected["resource"], expected["owner"], expected["deployPath"]],
                        )
            finally:
                for listener in listeners:
                    listener.close()


if __name__ == "__main__":
    unittest.main()
