"""Independent process-boundary checks for Profile Station equipment."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.core.errors import BlockedError, EphemeralLaunchCleanupFailed
from tooling.acceptance.core import ENVIRONMENTS_DIR, EnvironmentContract
from tooling.acceptance.core.provisioning import new_manifest
from tooling.acceptance.core.evidence_store import EvidenceStore, write_current_artifact
from tooling.acceptance.fixtures.social_feed_notification import SocialFeedNotificationHandler
from tooling.acceptance.provisioners.native_tauri_embedded_webdriver import CrossStationSocialNativeProvisioner
from tooling.acceptance.provisioners.station_equipment import equip_station_profile
from tooling.acceptance.transports.ssh import SshTransport


class StationEquipmentTests(unittest.TestCase):
    def test_same_run_preparation_and_restore_keep_distinct_immutable_logs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "repo"
            entry = root / "tooling/devctl/index.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text(
                "process.stdout.write(process.env.PT_SOCIAL_ACCEPTANCE_BUILD === '1'"
                " ? 'notification runtime prepared' : 'ordinary runtime restored');",
            )
            store = EvidenceStore(Path(directory) / "artifacts", worktree=root)
            run = store.begin_run("equipment-lifecycle", source={"commit": "a" * 40})
            try:
                with patch.dict(os.environ, run.subprocess_environment()):
                    equip_station_profile(
                        "four", "a" * 40, repo_root=root, timeout_seconds=5,
                        social_notification_run_id="b" * 16,
                    )
                    equip_station_profile(
                        "four", "a" * 40, repo_root=root, timeout_seconds=5,
                        recreate_runtime=True,
                    )
                    logs = sorted((run.run_dir / "runtime/station-equipment/four").glob("*.log"))
                    self.assertEqual(len(logs), 2)
                    self.assertEqual({log.read_bytes() for log in logs}, {
                        b"notification runtime prepared", b"ordinary runtime restored",
                    })
                    for log in logs:
                        self.assertRegex(log.name, r"^[0-9a-f]{32}\.log$")
                    # Each completed process still has one immutable writer.
                    from tooling.acceptance.core.errors import EvidenceConflict
                    with self.assertRaises(EvidenceConflict):
                        write_current_artifact(
                            str(logs[0].relative_to(run.run_dir)), b"replacement",
                            repo_root=root,
                        )
            finally:
                run.close()

    def test_notification_equipment_and_parent_use_original_manifest_epoch(self):
        root = Path(__file__).resolve().parents[3]
        manifest = new_manifest(
            "cross-station-social-native", "social-public-feed-native-e2e",
            "four", "four", 0, "a" * 40, str(root), "clean",
        )
        evidence_run = "20261108T173415871632Z-" + "b" * 32
        self.assertNotEqual(manifest.run_id, evidence_run)
        provisioner = CrossStationSocialNativeProvisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "cross-station-social-native.yaml"),
            station_profiles={"station-four": "fiveArm", "station-five-arm": "four"},
        )
        with patch.object(provisioner, "register_cleanup") as cleanup:
            self.assertEqual(provisioner._station_equipment_options(
                manifest, "station-four", "fiveArm",
            ), {})
            cleanup.assert_not_called()
            options = provisioner._station_equipment_options(
                manifest, "station-five-arm", "four",
            )
            cleanup.assert_called_once()
        with patch(
            "tooling.acceptance.provisioners.station_equipment.GateProcessLauncher",
            autospec=True,
        ) as launcher, patch.dict(os.environ, {"PT_ACCEPTANCE_RUN_ID": evidence_run}):
            launcher.return_value.run.return_value = subprocess.CompletedProcess([], 0)
            equip_station_profile("four", manifest.source_commit, repo_root=root, **options)
        environment = launcher.call_args.kwargs["environment"]
        self.assertEqual(environment["PT_SOCIAL_ACCEPTANCE_RUN_ID"], manifest.run_id)
        self.assertEqual(environment["PT_SOCIAL_ACCEPTANCE_PROFILE"], "four")
        self.assertEqual(environment["PT_STATION_RECREATE_RUNTIME"], "true")
        self.assertNotIn("PT_ACCEPTANCE_RUN_ID", environment)
        owner = SocialFeedNotificationHandler(
            transport=Mock(spec=SshTransport),
            deployment={
                "PT_DEPLOY_ROLE": "station",
                "PT_DEPLOY_BUILD_CMD": "docker compose -p pt-fixture build station",
            },
            run_id=manifest.run_id, profile="four", commit=manifest.source_commit,
            station="receiver", source_station="sender",
        )
        self.assertEqual(owner._scope["runId"], environment["PT_SOCIAL_ACCEPTANCE_RUN_ID"])
        self.assertTrue(owner.close().closed)

    def test_notification_equipment_rejects_evidence_run_before_launch(self):
        with patch(
            "tooling.acceptance.provisioners.station_equipment.GateProcessLauncher",
        ) as launcher, self.assertRaises(ValueError):
            equip_station_profile(
                "four", "a" * 40, repo_root=Path("/synthetic"),
                social_notification_run_id="20261108T173415871632Z-" + "b" * 32,
            )
        launcher.assert_not_called()

    def test_equipment_preserves_failed_process_cleanup(self):
        error = EphemeralLaunchCleanupFailed(
            "equipment descendant did not stop", operation="gate_process",
            result={"retained": "equipment"},
        )
        with patch(
            "tooling.acceptance.provisioners.station_equipment.GateProcessLauncher.run",
            side_effect=error,
        ), self.assertRaises(EphemeralLaunchCleanupFailed) as caught:
            equip_station_profile("four", "a" * 40, repo_root=Path("/synthetic"))
        self.assertIs(caught.exception, error)
        self.assertEqual(caught.exception.result, {"retained": "equipment"})

    def test_target_is_projected_without_inheriting_a_runtime_profile_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            entry = root / "tooling/devctl/index.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text(
                "import fs from 'node:fs';"
                "fs.writeFileSync('observation.json', JSON.stringify({"
                "target:process.env.PT_DEV_TARGET_PROFILE,"
                "source:process.env.PT_BUILD_SOURCE_COMMIT,"
                "override:process.env.PT_DEV_PROFILE_FILE ?? null,"
                "args:process.argv.slice(2)}));",
            )
            with patch.dict(os.environ, {
                "PT_DEV_PROFILE_FILE": "/foreign/runtime.env",
                "PT_DEV_PROFILE_FILE_AUTHORITY": "acceptance-runtime-manifest",
                "PT_ACCEPTANCE_RUNTIME_PROFILE_ROOT": "/foreign",
                "PT_ACCEPTANCE_RUN_ID": "",
            }):
                equip_station_profile("fiveArm", "a" * 40, repo_root=root, timeout_seconds=5)
            observed = json.loads((root / "observation.json").read_text())
        self.assertEqual(observed["target"], "fiveArm")
        self.assertEqual(observed["source"], "a" * 40)
        self.assertIsNone(observed["override"])
        self.assertEqual(observed["args"], [
            "station", "start", "--target-profile", "fiveArm", "--json",
        ])

    def test_equipment_keeps_evidence_context_out_of_deployment_environment(self):
        run_id = "20261025T000000000000Z-" + "a" * 32
        runtime_fields = {
            "PT_ACCEPTANCE_RUN_ID": run_id,
            "PT_AGENT_CAPABILITY_SCENARIO_CONTROL": "1",
            "PT_AGENT_EXTERNAL_RUNTIME_ROOT": "/foreign/agent-runtime",
            "PT_AGENT_EXTERNAL_START_ARGV_JSON": '["start"]',
            "PT_AGENT_EXTERNAL_RESUME_ARGV_JSON": '["resume"]',
            "PT_AGENT_EXTERNAL_RESET_ARGV_JSON": '["reset"]',
        }
        for environment_id in ("native-tauri-embedded-webdriver", "mobile-simulator"):
            with self.subTest(environment=environment_id), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                entry = root / "tooling/devctl/index.mjs"
                entry.parent.mkdir(parents=True)
                fields = ["PT_ACCEPTANCE_ENVIRONMENT", *runtime_fields]
                entry.write_text(
                    "import fs from 'node:fs';"
                    f"const fields = {json.dumps(fields)};"
                    "fs.writeFileSync('observation.json', JSON.stringify({"
                    "runtime:Object.fromEntries(fields.map(key => [key, process.env[key] ?? null])),"
                    "target:process.env.PT_DEV_TARGET_PROFILE,"
                    "source:process.env.PT_BUILD_SOURCE_COMMIT}));"
                    "process.stdout.write('original deployment output');"
                    "process.stderr.write(JSON.stringify({error:{code:'TARGET_DEPLOY_FAILED'}}));"
                    "process.exitCode = 2;",
                )
                with (
                    patch.dict(os.environ, {
                        **runtime_fields, "PT_ACCEPTANCE_ENVIRONMENT": environment_id,
                    }),
                    patch(
                        "tooling.acceptance.provisioners.station_equipment.write_current_artifact",
                        autospec=True,
                    ) as write_artifact,
                    patch(
                        "tooling.acceptance.provisioners.station_equipment.current_artifact_ref",
                        autospec=True,
                    ) as artifact_ref,
                    self.assertRaises(BlockedError) as caught,
                ):
                    artifact_ref.return_value.to_dict.return_value = {
                        "artifactKind": "acceptance-artifact-ref",
                        "workspaceId": "synthetic", "gateId": "equipment",
                        "runId": run_id, "path": "runtime/station-equipment/four/operation.log",
                        "sha256": "b" * 64, "mediaType": "text/plain",
                    }
                    equip_station_profile("four", "a" * 40, repo_root=root, timeout_seconds=5)
                observed = json.loads((root / "observation.json").read_text())
                diagnostic = caught.exception.diagnostic.to_dict()["resourceChecks"][0]["observed"]
                write_artifact.assert_called_once()
                artifact_ref.assert_called_once()
                self.assertRegex(
                    write_artifact.call_args.args[0],
                    r"^runtime/station-equipment/four/[0-9a-f]{32}\.log$",
                )
                self.assertEqual(write_artifact.call_args.args[1],
                    b'original deployment output{"error":{"code":"TARGET_DEPLOY_FAILED"}}')
                self.assertEqual(artifact_ref.call_args.args[0], write_artifact.call_args.args[0])
                self.assertEqual(write_artifact.call_args.kwargs["environment"]["PT_ACCEPTANCE_RUN_ID"], run_id)
                self.assertEqual(artifact_ref.call_args.kwargs["environment"]["PT_ACCEPTANCE_RUN_ID"], run_id)
                self.assertEqual(diagnostic["exitCode"], 2)
                self.assertEqual(diagnostic["machineCode"], "TARGET_DEPLOY_FAILED")
                self.assertEqual(diagnostic["log"]["runId"], run_id)
                self.assertEqual(observed["target"], "four")
                self.assertEqual(observed["source"], "a" * 40)
                self.assertEqual(observed["runtime"], dict.fromkeys(fields))

    def test_equipment_timeout_reaps_the_owned_process_and_retains_diagnostic(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            entry = root / "tooling/devctl/index.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text(
                "import fs from 'node:fs';"
                "fs.writeFileSync('pid', String(process.pid));"
                "setInterval(() => {}, 100);",
            )
            with patch.dict(os.environ, {"PT_ACCEPTANCE_RUN_ID": ""}):
                with self.assertRaises(BlockedError) as caught:
                    equip_station_profile("four", "a" * 40, repo_root=root, timeout_seconds=1)
            pid = int((root / "pid").read_text())
            with self.assertRaises(ProcessLookupError):
                os.kill(pid, 0)
        diagnostic = caught.exception.diagnostic.to_dict()
        self.assertEqual(diagnostic["owner"], "tooling/acceptance/provisioners/station_equipment.py")
        self.assertEqual(
            diagnostic["resourceChecks"][0]["observed"]["errorType"],
            "EphemeralLaunchTimeout",
        )

    def test_equipment_timeout_persists_captured_child_output(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "repo"
            entry = root / "tooling/devctl/index.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text(
                "for (let i = 0; i < 40; i += 1) {"
                "process.stdout.write('deploy-line-' + i + '\\n'); }"
                "setInterval(() => {}, 100);",
            )
            store = EvidenceStore(base / "artifacts", worktree=root)
            run = store.begin_run("equipment-timeout-output", source={"commit": "a" * 40})
            try:
                with patch.dict(os.environ, run.subprocess_environment()):
                    with self.assertRaises(BlockedError):
                        equip_station_profile(
                            "four", "a" * 40, repo_root=root, timeout_seconds=1,
                        )
                logs = list((run.run_dir / "runtime/station-equipment/four").glob("*.log"))
                self.assertEqual(len(logs), 1)
                content = logs[0].read_bytes()
                self.assertIn(b"deploy-line-0", content)
                self.assertIn(b"deploy-line-39", content)
            finally:
                run.close()

    def test_equipment_timeout_silent_child_writes_actionable_diagnostic_log(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "repo"
            entry = root / "tooling/devctl/index.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text("setInterval(() => {}, 100);")
            store = EvidenceStore(base / "artifacts", worktree=root)
            run = store.begin_run("equipment-timeout-silent", source={"commit": "a" * 40})
            try:
                with patch.dict(os.environ, run.subprocess_environment()):
                    with self.assertRaises(BlockedError) as caught:
                        equip_station_profile(
                            "chat-native-disposable", "550424f" + "a" * 33,
                            repo_root=root, timeout_seconds=1,
                        )
                logs = list(
                    (run.run_dir / "runtime/station-equipment/chat-native-disposable").glob("*.log")
                )
                self.assertEqual(len(logs), 1)
                content = logs[0].read_text()
                # The silent timeout must not leave an unexplained 0-byte log.
                self.assertGreater(len(content), 0)
                self.assertIn("no child stdout/stderr", content)
                self.assertIn("chat-native-disposable", content)
                self.assertIn("budgetSeconds=1", content)
                observed = caught.exception.diagnostic.to_dict()["resourceChecks"][0]["observed"]
                self.assertEqual(observed["capturedBytes"], 0)
                self.assertTrue(observed["log"]["sha256"])
            finally:
                run.close()

    def test_deployment_child_cannot_borrow_parent_reset_lease_metadata_or_descriptor(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            entry = root / "tooling/devctl/index.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text(
                "import fs from 'node:fs';"
                "const inherited = Object.fromEntries(Object.entries(process.env)"
                ".filter(([key]) => key.startsWith('PT_MACHINE_LEASE_')));"
                "fs.writeFileSync('observation.json', JSON.stringify(inherited));"
                "if (Object.keys(inherited).length) process.exitCode = 2;",
            )
            with (root / "parent-reset-lock").open("w") as parent_lock:
                descriptor = parent_lock.fileno()
                fields = {
                    "PT_ACCEPTANCE_RUN_ID": "",
                    "PT_MACHINE_LEASE_FD": str(descriptor),
                    "PT_MACHINE_LEASE_ID": "parent-reset-lease",
                    "PT_MACHINE_LEASE_KIND": "station.reset",
                    "PT_MACHINE_LEASE_RESOURCE_ID": "fixture:original",
                    "PT_MACHINE_LEASE_RESET_SCOPE": "fixture:original",
                    "PT_MACHINE_LEASE_STACK_JSON": json.dumps([{
                        "fd": descriptor, "leaseId": "parent-reset-lease",
                        "kind": "station.reset", "resourceId": "fixture:original",
                    }]),
                }
                with patch.dict(os.environ, fields):
                    equip_station_profile("fiveArm", "a" * 40, repo_root=root, timeout_seconds=5)
                    self.assertEqual(os.environ["PT_MACHINE_LEASE_FD"], str(descriptor))
                    self.assertEqual(os.environ["PT_MACHINE_LEASE_STACK_JSON"], fields["PT_MACHINE_LEASE_STACK_JSON"])
                    os.fstat(descriptor)
                self.assertEqual(json.loads((root / "observation.json").read_text()), {})


if __name__ == "__main__":
    unittest.main()
