#!/usr/bin/env python3

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parent / "deploy.sh"


class DeployOrchestrationTest(unittest.TestCase):
    def test_context_window_setting_reaches_remote_restart_as_a_boolean(self) -> None:
        source = SCRIPT.read_text()
        function = source.split("context_window_env_prefix() {", 1)[1].split("\n}\n", 1)[0]
        script = "context_window_env_prefix() {" + function + "\n}\ncontext_window_env_prefix\n"
        for role, value, expected in (
            ("station", "true", "PT_AGENT_CONTEXT_WINDOWS=true "),
            ("station", "false", "PT_AGENT_CONTEXT_WINDOWS=false "),
            ("station", "", ""),
            ("relay", "true", None),
            ("station", "$(false)", None),
        ):
            with self.subTest(role=role, value=value):
                result = subprocess.run(
                    ["/bin/bash", "-c", script],
                    env={**os.environ, "PT_DEPLOY_ROLE": role, "PT_AGENT_CONTEXT_WINDOWS": value},
                    capture_output=True, text=True, timeout=5,
                )
                self.assertEqual(result.returncode == 0, expected is not None)
                if expected is not None:
                    self.assertEqual(result.stdout, expected)
        restart = next(line for line in source.splitlines()
                       if line.strip().startswith('ssh_run "') and "${PT_DEPLOY_RESTART_CMD}" in line)
        self.assertIn("${CONTEXT_WINDOW_ENV_PREFIX}", restart)

    def test_social_control_prefix_fences_scope_and_clears_ordinary_runtime(self) -> None:
        source = SCRIPT.read_text()
        function = source.split("social_acceptance_env_prefix() {", 1)[1].split(
            "\n}\n", 1,
        )[0]
        script = "social_acceptance_env_prefix() {" + function + "\n}\nsocial_acceptance_env_prefix\n"
        run_id = "a" * 16
        valid = {
            "PT_DEPLOY_ROLE": "station", "PT_DEPLOY_BUILD_CMD": "compose build station",
            "PT_DEPLOY_RESTART_CMD": "compose up station", "env_name": "four",
            "PT_SOCIAL_ACCEPTANCE_BUILD": "1", "PT_SOCIAL_ACCEPTANCE_PROFILE": "four",
            "PT_SOCIAL_ACCEPTANCE_RUN_ID": run_id,
        }
        for replacement, accepted in (
            ({}, True), ({"PT_DEPLOY_ROLE": "relay"}, False),
            ({"PT_SOCIAL_ACCEPTANCE_PROFILE": "corpstable"}, False),
            ({"env_name": "corpstable"}, False),
            ({"PT_SOCIAL_ACCEPTANCE_RUN_ID": "foreign"}, False),
            ({"PT_SOCIAL_ACCEPTANCE_RUN_ID": "20261108T173415871632Z-" + "a" * 32}, False),
            ({"PT_SOCIAL_ACCEPTANCE_RUN_ID": "A" * 16}, False),
            ({"PT_DEPLOY_RESTART_CMD": ""}, False),
            ({"PT_SOCIAL_ACCEPTANCE_BUILD": "0", "PT_SOCIAL_ACCEPTANCE_PROFILE": "",
              "PT_SOCIAL_ACCEPTANCE_RUN_ID": ""}, True),
        ):
            with self.subTest(replacement=replacement):
                result = subprocess.run(
                    ["/bin/bash", "-c", script], env={**os.environ, **valid, **replacement},
                    capture_output=True, text=True, timeout=5,
                )
                self.assertEqual(result.returncode == 0, accepted)
                if accepted and replacement:
                    self.assertEqual(result.stdout,
                        "PT_SOCIAL_ACCEPTANCE_BUILD=0 PT_SOCIAL_ACCEPTANCE_RUN_ID= PT_SOCIAL_ACCEPTANCE_PROFILE= ")

    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        workspace = Path(self.temporary_directory.name)
        self.project_root = workspace / "project"
        self.env_root = workspace / "env"
        self.bin_root = workspace / "bin"
        self.trace = workspace / "ssh.trace"

        script_root = self.project_root / "tooling" / "scripts" / "deploy"
        script_root.mkdir(parents=True)
        shutil.copy2(SCRIPT, script_root / "deploy.sh")
        self.script = script_root / "deploy.sh"

        definition_root = self.env_root / "peers-touch" / "test" / "deploy"
        definition_root.mkdir(parents=True)
        # Second service in the same environment: verifies ENV+SRV composes
        # the "<env>-<srv>" instance name independently of positional args.
        (definition_root / "corpstable-xconfig.env.example").write_text(
            "\n".join(
                (
                    "PT_DEPLOY_HOST=xconfig.example",
                    "PT_DEPLOY_USER=developer",
                    "PT_DEPLOY_PATH=peers-touch/repo",
                    "PT_DEPLOY_ROLE=xconfig",
                    "PT_DEPLOY_BUILD_CMD='go build -o xconfig ./cmd/server'",
                    "PT_DEPLOY_RESTART_CMD='compose up -d xconfig'",
                    "PT_DEPLOY_HEALTH_URL=http://xconfig.example/healthz",
                    "",
                )
            ),
            encoding="utf-8",
        )
        self.definition = definition_root / "station-test.env.example"
        self.definition.write_text(
            "\n".join(
                (
                    "PT_DEPLOY_HOST=station.example",
                    "PT_DEPLOY_USER=developer",
                    "PT_DEPLOY_PATH=peers-touch/repo",
                    "PT_DEPLOY_ROLE=test",
                    "PT_DEPLOY_DEPENDENCIES_CMD='compose up -d postgres livekit'",
                    "PT_DEPLOY_BUILD_CMD='compose build station'",
                    "PT_DEPLOY_RESTART_CMD='compose up -d --no-deps station'",
                    "",
                )
            ),
            encoding="utf-8",
        )
        subprocess.run(["git", "init", "-q"], cwd=self.env_root, check=True)
        subprocess.run(
            ["git", "config", "user.name", "Deploy Test"],
            cwd=self.env_root,
            check=True,
        )
        subprocess.run(
            ["git", "config", "user.email", "deploy-test@example.invalid"],
            cwd=self.env_root,
            check=True,
        )
        subprocess.run(["git", "add", "."], cwd=self.env_root, check=True)
        subprocess.run(
            ["git", "commit", "-qm", "test: add deploy env"],
            cwd=self.env_root,
            check=True,
        )

        self.bin_root.mkdir()
        ssh = self.bin_root / "ssh"
        ssh.write_text(
            "#!/usr/bin/env bash\nprintf '%s\\n' \"${!#}\" >> \"$DEPLOY_TEST_TRACE\"\n",
            encoding="utf-8",
        )
        ssh.chmod(0o755)

    def tearDown(self) -> None:
        path = Path(self.temporary_directory.name)
        self.temporary_directory._finalizer.detach()
        for attempt in range(5):
            try:
                shutil.rmtree(path)
                return
            except FileNotFoundError:
                return
            except OSError:
                if attempt == 4:
                    raise
                time.sleep(0.05)

    def test_prepares_dependencies_before_build_and_restarts_service_without_deps(
        self,
    ) -> None:
        environment = os.environ.copy()
        environment.update(
            {
                "PATH": f"{self.bin_root}:{environment['PATH']}",
                "PT_ENV_REPO": str(self.env_root),
                "PT_PROFILE_LEASE_HELD": "1",
                "PT_SOURCE_LEASE_HELD": "1",
                "DEPLOY_TEST_TRACE": str(self.trace),
            }
        )

        result = subprocess.run(
            ["/bin/bash", str(self.script), "station-test"],
            cwd=self.project_root,
            env=environment,
            capture_output=True,
            text=True,
            check=False,
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        commands = self.trace.read_text(encoding="utf-8").splitlines()
        dependencies = next(
            index
            for index, command in enumerate(commands)
            if "compose up -d postgres livekit" in command
        )
        build = next(
            index
            for index, command in enumerate(commands)
            if "compose build station" in command
        )
        restart = next(
            index
            for index, command in enumerate(commands)
            if "compose up -d --no-deps station" in command
        )
        self.assertLess(dependencies, build)
        self.assertLess(build, restart)

    def test_srv_and_env_compose_instance_name_without_positional_arg(
        self,
    ) -> None:
        environment = os.environ.copy()
        environment.update(
            {
                "PATH": f"{self.bin_root}:{environment['PATH']}",
                "PT_ENV_REPO": str(self.env_root),
                "PT_PROFILE_LEASE_HELD": "1",
                "PT_SOURCE_LEASE_HELD": "1",
                "DEPLOY_TEST_TRACE": str(self.trace),
                "ENV": "corpstable",
                "SRV": "xconfig",
            }
        )

        self.trace.unlink(missing_ok=True)
        result = subprocess.run(
            ["/bin/bash", str(self.script)],
            cwd=self.project_root,
            env=environment,
            capture_output=True,
            text=True,
            check=False,
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        commands = self.trace.read_text(encoding="utf-8").splitlines()
        self.assertTrue(
            any("go build -o xconfig ./cmd/server" in command for command in commands),
            commands,
        )
        self.assertTrue(
            any("compose up -d xconfig" in command for command in commands),
            commands,
        )
        # The station service definition in the same environment must not
        # be touched by an SRV-scoped deploy.
        self.assertFalse(
            any("compose build station" in command for command in commands),
            commands,
        )

    def test_srv_appends_to_positional_environment_name(self) -> None:
        environment = os.environ.copy()
        environment.update(
            {
                "PATH": f"{self.bin_root}:{environment['PATH']}",
                "PT_ENV_REPO": str(self.env_root),
                "PT_PROFILE_LEASE_HELD": "1",
                "PT_SOURCE_LEASE_HELD": "1",
                "DEPLOY_TEST_TRACE": str(self.trace),
                "SRV": "xconfig",
            }
        )

        self.trace.unlink(missing_ok=True)
        result = subprocess.run(
            ["/bin/bash", str(self.script), "corpstable"],
            cwd=self.project_root,
            env=environment,
            capture_output=True,
            text=True,
            check=False,
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        commands = self.trace.read_text(encoding="utf-8").splitlines()
        self.assertTrue(
            any("go build -o xconfig ./cmd/server" in command for command in commands),
            commands,
        )


if __name__ == "__main__":
    unittest.main()
