"""Contract and boundary regressions for the Mobile Agent artifact Journey.

These tests exercise only deterministic identity mapping, output-path guards,
the cleanup chain and Suite Fixture fencing. They never launch a device or an
Appium session and therefore are SOURCE/STRUCTURAL checks, not native proof.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from tooling.acceptance.core import GateError, SuiteRuntimeAction
from tooling.acceptance.gates.agent.mobile_artifacts_native import (
    MobileAgentArtifactJourney,
    version_identity,
)

SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
NAME = "agent-0123456789abcdef.txt"


def version_row(*, proto_names: bool = False, **overrides: object) -> dict:
    """Build a well-formed artifact version in either wire naming."""
    if proto_names:
        row = {
            "version_id": "version-1",
            "artifact_id": "artifact-1",
            "seq": 1,
            "parent_version_id": "",
            "created_by": "ptid-alice",
            "origin": "ARTIFACT_VERSION_ORIGIN_IMPORT",
            "sha256": SHA,
            "size": 42,
            "content_type": "text/plain",
        }
        row.update(overrides)
        return row
    row = {
        "versionId": "version-1",
        "artifactId": "artifact-1",
        "seq": 1,
        "parentVersionId": "",
        "createdBy": "ptid-alice",
        "origin": "ARTIFACT_VERSION_ORIGIN_IMPORT",
        "sha256": SHA,
        "size": 42,
        "contentType": "text/plain",
    }
    row.update(overrides)
    return row


class VersionIdentityTests(unittest.TestCase):
    def test_camel_case_wire_is_mapped_and_size_is_stringified(self) -> None:
        identity = version_identity(version_row())
        self.assertEqual(identity["versionId"], "version-1")
        self.assertEqual(identity["artifactId"], "artifact-1")
        self.assertEqual(identity["seq"], 1)
        self.assertEqual(identity["createdBy"], "ptid-alice")
        self.assertEqual(identity["origin"], "ARTIFACT_VERSION_ORIGIN_IMPORT")
        self.assertEqual(identity["sha256"], SHA)
        self.assertEqual(identity["size"], "42")
        self.assertEqual(identity["contentType"], "text/plain")

    def test_proto_names_read_snake_case_wire(self) -> None:
        identity = version_identity(
            version_row(proto_names=True, seq=2, size=7), proto_names=True,
        )
        self.assertEqual(identity["versionId"], "version-1")
        self.assertEqual(identity["parentVersionId"], "")
        self.assertEqual(identity["seq"], 2)
        self.assertEqual(identity["size"], "7")

    def test_claim_and_body_shapes_compare_equal_after_canonicalization(self) -> None:
        claimed = version_identity(version_row(proto_names=True), proto_names=True)
        body_response = version_identity(version_row(proto_names=True), proto_names=True)
        self.assertEqual(claimed, body_response)

    def test_incomplete_or_invalid_identity_fails_closed(self) -> None:
        invalid_rows = [
            version_row(versionId=""),
            version_row(artifactId=""),
            version_row(createdBy=""),
            version_row(seq=0),
            version_row(seq="1"),
            version_row(sha256="not-a-sha256"),
            version_row(sha256=SHA.upper()),
            "not-a-dict",
        ]
        for row in invalid_rows:
            with self.subTest(row=row):
                with self.assertRaises(GateError):
                    version_identity(row)  # type: ignore[arg-type]


class OutputScopeGuardTests(unittest.TestCase):
    def setUp(self) -> None:
        self.journey = MobileAgentArtifactJourney(gate=object())
        self.android_session = SimpleNamespace(
            platform="android",
            client_id="alice",
            device=SimpleNamespace(identifier="emulator-5554"),
        )
        self.ios_session = SimpleNamespace(
            platform="ios",
            client_id="alice",
            device=SimpleNamespace(identifier="udid-1"),
        )
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.root = Path(self.tempdir.name) / "simulator-shared"
        self.root.mkdir()

    def _adb_run(self, *, present: int = 0, payload: bytes = b"exact version bytes\n",
                 record: list[list[str]] | None = None):
        def fake_run(argv, **kwargs):
            if record is not None:
                record.append(list(argv))
            if "test" in argv and "-f" in argv:
                return subprocess.CompletedProcess(argv, present, b"", b"")
            if "cat" in argv:
                return subprocess.CompletedProcess(argv, 0, payload, b"")
            return subprocess.CompletedProcess(argv, 0, b"", b"")

        return fake_run

    def test_android_exported_reads_only_the_bound_download_path(self) -> None:
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            side_effect=self._adb_run(payload=b"v1\n"),
        ):
            found = self.journey.exported(self.android_session, NAME)
        self.assertEqual(
            found, [("/sdcard/Download/" + NAME, b"v1\n")],
        )

    def test_android_exported_absent_returns_empty(self) -> None:
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            side_effect=self._adb_run(present=1),
        ):
            self.assertEqual(self.journey.exported(self.android_session, NAME), [])

    def test_android_exported_presence_check_failure_fails_closed(self) -> None:
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            side_effect=self._adb_run(present=2),
        ):
            with self.assertRaises(GateError):
                self.journey.exported(self.android_session, NAME)

    def test_output_name_must_match_suite_contract(self) -> None:
        bad_names = [
            "agent-0123456789abcde.txt",       # 15 hex
            "agent-0123456789abcdef.txtx",     # wrong suffix
            "agent-0123456789abcdef.bin",      # wrong extension
            "Agent-0123456789abcdef.txt",      # uppercase prefix
            "../agent-0123456789abcdef.txt",   # traversal
            "agent-0123456789ABCDEF.txt",      # uppercase hex
            "other-0123456789abcdef.txt",
        ]
        for name in bad_names:
            with self.subTest(name=name):
                with self.assertRaises(GateError):
                    self.journey.exported(self.android_session, name)

    def test_android_remove_output_is_confined_to_download_contract(self) -> None:
        commands: list[list[str]] = []
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            side_effect=self._adb_run(record=commands),
        ):
            self.journey.remove_output(self.android_session, "/sdcard/Download/" + NAME)
        self.assertEqual(
            commands,
            [["adb", "-s", "emulator-5554", "shell", "rm", "-f", "/sdcard/Download/" + NAME]],
        )
        for outside in (
            "/data/local/tmp/" + NAME,
            "/sdcard/Download/../Download/" + NAME,
            "/sdcard/Download/agent-0123456789ABCDEF.txt",
        ):
            with self.subTest(outside=outside):
                with patch(
                    "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
                    side_effect=self._adb_run(record=commands),
                ) as run_mock:
                    with self.assertRaises(GateError):
                        self.journey.remove_output(self.android_session, outside)
                    run_mock.assert_not_called()

    def test_ios_exported_reads_shared_providers_and_excludes_handoff_and_symlinks(self) -> None:
        app_group = self.root / "Containers" / "Shared" / "AppGroup" / "group-a"
        documents = self.root / "Library" / "Mobile Documents" / "iCloud"
        app_group.mkdir(parents=True)
        documents.mkdir(parents=True)
        saved = app_group / NAME
        saved.write_bytes(b"exact selected version\n")
        handoff = app_group / "peers-touch-file-handoff" / NAME
        handoff.parent.mkdir(parents=True)
        handoff.write_bytes(b"staged handoff copy must not count")
        link_target = self.root / "symlink-target.txt"
        link_target.write_bytes(b"symlink target")
        (documents / NAME).symlink_to(link_target)

        with patch.object(
            MobileAgentArtifactJourney, "ios_device_root", return_value=self.root,
        ):
            found = self.journey.exported(self.ios_session, NAME)

        self.assertEqual(len(found), 1)
        path, data = found[0]
        self.assertEqual(Path(path), saved)
        self.assertEqual(data, b"exact selected version\n")

    def test_ios_exported_rejects_files_above_one_mib_bound(self) -> None:
        provider = self.root / "Containers" / "Shared" / "AppGroup" / "group-b"
        provider.mkdir(parents=True)
        big_name = "agent-fedcba9876543210.txt"
        (provider / big_name).write_bytes(b"x" * ((1 << 20) + 1))
        with patch.object(
            MobileAgentArtifactJourney, "ios_device_root", return_value=self.root,
        ):
            with self.assertRaises(GateError):
                self.journey.exported(self.ios_session, big_name)

    def test_ios_remove_output_unlinks_only_owned_provider_file(self) -> None:
        documents = self.root / "Library" / "Mobile Documents" / "local"
        documents.mkdir(parents=True)
        target = documents / NAME
        target.write_bytes(b"to remove")
        with patch.object(
            MobileAgentArtifactJourney, "ios_device_root", return_value=self.root,
        ):
            self.journey.remove_output(self.ios_session, str(target))
            self.assertFalse(target.exists())
            outside = self.root / "Elsewhere" / NAME
            outside.parent.mkdir(parents=True)
            outside.write_bytes(b"outside providers")
            with self.assertRaises(GateError):
                self.journey.remove_output(self.ios_session, str(outside))
            self.assertTrue(outside.exists())

    def test_cleanup_discovers_unrecorded_outputs_and_removes_each_once(self) -> None:
        self.journey.fixtures = {"alice": {"name": NAME}}
        self.journey.sessions = {"alice": self.android_session}
        commands: list[list[str]] = []
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            side_effect=self._adb_run(payload=b"leftover bytes", record=commands),
        ):
            self.journey.cleanup()
        rm_commands = [argv for argv in commands if "rm" in argv]
        self.assertEqual(
            rm_commands,
            [["adb", "-s", "emulator-5554", "shell", "rm", "-f", "/sdcard/Download/" + NAME]],
        )
        self.assertEqual(self.journey.outputs, [])


class PrepareSuiteFixtureFenceTests(unittest.TestCase):
    def _gate(self) -> SimpleNamespace:
        return SimpleNamespace(
            evidence_namespace="evidence-ns",
            model_selection=MagicMock(return_value=("provider-1", "model-1")),
            snapshot=MagicMock(return_value={
                "agents": [{
                    "builtinKey": "peer",
                    "agentId": "agent-1",
                    "ownerActorPtid": "ptid-alice",
                }],
            }),
            suite_runtime_ledger=MagicMock(),
        )

    def _access_process(self, ptid: str = "ptid-alice", token: str = "fixture-token"):
        return subprocess.CompletedProcess(
            ["go", "run", "./tests/access_client"], 0,
            json.dumps({"token": token, "ptid": ptid, "deviceId": "device-1"}).encode(),
            b"",
        )

    def test_actor_outside_original_suite_is_rejected_before_any_session(self) -> None:
        journey = MobileAgentArtifactJourney(gate=self._gate())
        actors = {"mallory": SimpleNamespace(
            account_ref="station-account:mallory@p.t",
            station_url="http://station.example",
            ptid="ptid-mallory",
        )}
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
        ) as run_mock:
            with self.assertRaises(GateError):
                journey.prepare_suite(MagicMock(), {"mallory": object()}, actors)
        run_mock.assert_not_called()
        self.assertEqual(journey.fixtures, {})

    def test_ptid_mismatch_fails_closed_and_releases_fixture_session(self) -> None:
        gate = self._gate()
        journey = MobileAgentArtifactJourney(gate=gate)
        actors = {"alice": SimpleNamespace(
            account_ref="station-account:alice@p.t",
            station_url="http://station.example",
            ptid="ptid-alice",
        )}
        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            return_value=self._access_process(ptid="ptid-other"),
        ), patch.object(MobileAgentArtifactJourney, "api") as api_mock:
            with self.assertRaises(GateError):
                journey.prepare_suite(MagicMock(), {"alice": object()}, actors)
        logout_routes = [
            call.args[2] for call in api_mock.call_args_list if len(call.args) >= 3
        ]
        self.assertIn("/actor/logout", logout_routes)
        self.assertEqual(journey.fixtures, {})

    def test_prepare_imports_two_versions_and_never_persists_token(self) -> None:
        gate = self._gate()
        journey = MobileAgentArtifactJourney(gate=gate)
        artifacts = MagicMock()
        actors = {"alice": SimpleNamespace(
            account_ref="station-account:alice@p.t",
            station_url="http://station.example",
            ptid="ptid-alice",
        )}
        claim_bodies: dict[int, str] = {}
        version_rows_by_seq: dict[int, dict] = {}
        api_calls: list[tuple[str, str, str]] = []

        def fake_api(station: str, token: str, route: str, body: dict) -> dict:
            api_calls.append((route, token, body.get("version_id", "")))
            self.assertEqual(token, "fixture-token")
            if route.endswith("/actor/logout"):
                return {"ok": True}
            if route.endswith("/agent/conversation/create"):
                return {"conversation": {
                    "conversation_id": "conv-1",
                    "agent_id": "agent-1",
                    "ptid": "ptid-alice",
                }}
            if route.endswith("/agent/task/artifact/claim-version"):
                seq = len(claim_bodies) + 1
                claim_bodies[seq] = body["body"]
                payload = body["body"].encode("utf-8")
                version = {
                    "version_id": f"v{seq}-id",
                    "artifact_id": "art-1",
                    "seq": seq,
                    "parent_version_id": body["expected_base_version_id"],
                    "created_by": "ptid-alice",
                    "origin": "ARTIFACT_VERSION_ORIGIN_IMPORT",
                    "sha256": hashlib.sha256(payload).hexdigest(),
                    "size": len(payload),
                    "content_type": "text/plain",
                }
                version_rows_by_seq[seq] = version
                return {
                    "artifact": {
                        "artifact_id": "art-1",
                        "conversation_id": "conv-1",
                        "current_version_id": f"v{seq}-id",
                        "current_seq": seq,
                    },
                    "version": version,
                }
            if route.endswith("/agent/task/artifact/body/get"):
                seq = int(body["version_id"].removeprefix("v").removesuffix("-id"))
                return {"version": version_rows_by_seq[seq], "body": claim_bodies[seq]}
            raise AssertionError(f"unexpected route {route}")

        with patch(
            "tooling.acceptance.gates.agent.mobile_artifacts_native.subprocess.run",
            return_value=self._access_process(),
        ), patch.object(MobileAgentArtifactJourney, "api", side_effect=fake_api):
            journey.prepare_suite(artifacts, {"alice": object()}, actors)

        fixture = journey.fixtures["alice"]
        self.assertEqual(fixture["conversationId"], "conv-1")
        self.assertEqual(fixture["agentId"], "agent-1")
        self.assertEqual(fixture["artifactId"], "art-1")
        self.assertRegex(fixture["name"], r"^agent-[0-9a-f]{16}\.txt$")
        self.assertEqual([row["seq"] for row in fixture["versions"]], [1, 2])
        self.assertEqual(fixture["versions"][0]["size"], str(len(claim_bodies[1].encode())))
        self.assertEqual(fixture["versions"][1]["parentVersionId"], "v1-id")
        self.assertEqual(fixture["bodies"], [claim_bodies[1], claim_bodies[2]])

        written_path, written_payload = artifacts.write_json.call_args.args[:2]
        self.assertTrue(written_path.endswith("alice/artifact-fixture.json"))
        self.assertNotIn("fixture-token", json.dumps(written_payload, ensure_ascii=False))
        self.assertTrue(any(route.endswith("/actor/logout") for route, _, _ in api_calls))
        gate.suite_runtime_ledger.record.assert_any_call(
            SuiteRuntimeAction.LOGIN, resource_id="artifact-fixture:alice",
        )


if __name__ == "__main__":
    unittest.main()
