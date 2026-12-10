"""Original imported versions and real Mobile OS file output in the Turn Suite."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import subprocess
from pathlib import Path
from typing import Any

from tooling.acceptance.core import ArtifactSession, DriverError, REPO_ROOT, SuiteRuntimeAction
from tooling.acceptance.fixtures.chat_native_actors import ACTOR_PASSWORD
from tooling.acceptance.gates.chat.mobile_device_search import require
from tooling.acceptance.gates.mobile.simulator_e2e import _redacted_markup
from tooling.acceptance.provisioners.relay_attachment import relay_json_request

FIELD = 'textarea[aria-label="给 Agent 的请求"]'
PREVIEW = ".ptc-mobile-agent-artifact-preview"


def version_identity(row: dict, *, proto_names: bool = False) -> dict:
    """Compare the original wire identities, independent of JSON default emission."""
    names = {
        "versionId": "version_id", "artifactId": "artifact_id", "seq": "seq",
        "parentVersionId": "parent_version_id", "createdBy": "created_by",
        "origin": "origin", "sha256": "sha256", "size": "size", "contentType": "content_type",
    }
    require(isinstance(row, dict), "Original artifact version is unavailable")
    value = {name: row.get(wire if proto_names else name, "") for name, wire in names.items()}
    require(value["versionId"] and value["artifactId"] and value["createdBy"]
            and isinstance(value["seq"], int) and value["seq"] > 0
            and re.fullmatch(r"[0-9a-f]{64}", value["sha256"]) is not None,
            "Original artifact version has incomplete identity")
    value["size"] = str(value["size"])
    return value


class MobileAgentArtifactJourney:
    """Own only Suite fixture documents, their native actions and output copies."""

    def __init__(self, gate: Any) -> None:
        self.gate = gate
        self.fixtures: dict[str, dict[str, Any]] = {}
        self.outputs: list[tuple[Any, str]] = []
        self.sessions: dict[str, Any] = {}

    @staticmethod
    def device_command(argv: list[str]) -> bytes:
        result = subprocess.run(argv, capture_output=True, timeout=30, check=False)
        require(result.returncode == 0, f"Original native file command failed: {argv[0]}")
        return result.stdout

    @staticmethod
    def api(station: str, token: str, route: str, body: dict) -> dict:
        status, value = relay_json_request(
            station.rstrip("/") + route, method="POST", body=body, token=token,
        )
        require(status == 200 and value.get("ok") is not False,
                f"Original artifact fixture owner refused {route}: HTTP {status}")
        return value

    def prepare_suite(self, artifacts: ArtifactSession, sessions: dict[str, Any], actors: dict) -> None:
        """Prepare real owned imports before any Scenario; never seed model output."""
        gate = self.gate
        self.sessions = sessions
        provider, model = gate.model_selection()
        for client_id, session in sessions.items():
            actor = actors[client_id]
            account = actor.account_ref.removeprefix("station-account:")
            require(account in {"alice@p.t", "bob@p.t"}, "Artifact fixture actor is outside the original Suite")
            environment = dict(os.environ, PT_ACCESS_CLIENT_STATION=actor.station_url,
                               PT_ACCESS_CLIENT_EMAIL=account, PT_ACCESS_CLIENT_PASSWORD=ACTOR_PASSWORD)
            # The existing Access client obtains an original Fixture session.
            # No token is read from the installed app, persisted or exported.
            access = subprocess.run(
                ["go", "run", "./tests/access_client"], cwd=REPO_ROOT / "apps/station/app",
                env=environment, capture_output=True, timeout=120, check=False,
            )
            require(access.returncode == 0, "Original Access client could not prepare the artifact Fixture session")
            authenticated = json.loads(access.stdout)
            token = authenticated.get("token", "")
            require(token, "Original Access client returned no active Fixture session")
            try:
                require(authenticated.get("ptid") == actor.ptid,
                        "Original artifact Fixture session belongs to another Actor")
                gate.suite_runtime_ledger.record(SuiteRuntimeAction.LOGIN, resource_id=f"artifact-fixture:{client_id}")
                peer = [row for row in gate.snapshot(session)["agents"] if row.get("builtinKey") == "peer"]
                require(len(peer) == 1 and peer[0]["ownerActorPtid"] == actor.ptid,
                        "Artifact Fixture has no original owned Peer")
                suffix = secrets.token_hex(8)
                title, name = f"成果验收-{suffix}", f"agent-{suffix}.txt"
                conversation = self.api(actor.station_url, token, "/agent/conversation/create", {
                    "agent_id": peer[0]["agentId"], "title": title,
                    "provider_id": provider, "model_name": model,
                })["conversation"]
                conversation_id = conversation["conversation_id"]
                require(conversation.get("agent_id") == peer[0]["agentId"]
                        and conversation.get("ptid") == actor.ptid, "Artifact Fixture Conversation identity changed")
                bodies = [f"原成果第 {seq} 版\n{suffix}-version-{seq}\n" for seq in (1, 2)]
                artifact_id, base = "", ""
                versions = []
                for seq, body in enumerate(bodies, 1):
                    claimed = self.api(actor.station_url, token, "/agent/task/artifact/claim-version", {
                        "conversation_id": conversation_id, "artifact_id": artifact_id,
                        "kind": "LOGICAL_ARTIFACT_KIND_DOCUMENT", "name": name,
                        "expected_base_version_id": base, "origin": "ARTIFACT_VERSION_ORIGIN_IMPORT",
                        "body": body, "content_type": "text/plain", "client_idempotency_key": f"{suffix}-{seq}",
                    })
                    original = claimed["artifact"]
                    version = version_identity(claimed["version"], proto_names=True)
                    artifact_id = artifact_id or original["artifact_id"]
                    expected = body.encode("utf-8")
                    require(original["artifact_id"] == artifact_id and original["conversation_id"] == conversation_id
                            and original["current_version_id"] == version["versionId"] and original["current_seq"] == seq
                            and version["artifactId"] == artifact_id and version["seq"] == seq
                            and version.get("parentVersionId", "") == base and version["createdBy"] == actor.ptid
                            and version["origin"] == "ARTIFACT_VERSION_ORIGIN_IMPORT"
                            and version["sha256"] == hashlib.sha256(expected).hexdigest()
                            and int(version["size"]) == len(expected), "Original imported version differs from explicit Fixture bytes")
                    read = self.api(actor.station_url, token, "/agent/task/artifact/body/get", {
                        "version_id": version["versionId"],
                    })
                    require(version_identity(read["version"], proto_names=True) == version and read["body"].encode() == expected,
                            "Original version body readback changed its identity or bytes")
                    versions.append(version)
                    base = version["versionId"]
                self.fixtures[client_id] = {
                    "conversationId": conversation_id, "agentId": peer[0]["agentId"],
                    "title": title, "name": name, "artifactId": artifact_id,
                    "versions": versions, "bodies": bodies,
                }
                artifacts.write_json(f"{gate.evidence_namespace}/{client_id}/artifact-fixture.json",
                                     self.fixtures[client_id], role=f"mobile-agent-imported-artifact-fixture/{client_id}")
            finally:
                try:
                    self.api(actor.station_url, token, "/actor/logout", {})
                finally:
                    token = ""
                    authenticated.clear()

    def native_element(self, session: Any, xpath: str) -> str | None:
        try:
            return session.find_element("xpath", xpath)
        except DriverError:
            return None

    def native_click(self, session: Any, xpath: str, label: str) -> None:
        element = self.gate._wait_for_value(lambda: self.native_element(session, xpath), label)
        session.click_element(element)

    def capture(self, artifacts: ArtifactSession, session: Any, name: str) -> dict:
        base = f"{self.gate.evidence_namespace}/{session.client_id}/{name}"
        return {
            "ax": artifacts.write_bytes(f"{base}.xml", _redacted_markup(session.get_page_source()),
                                       media_type="application/xml", role=f"mobile-agent-native-file-panel/{name}").to_dict(),
            "image": artifacts.write_bytes(f"{base}.png", session.screenshot_bytes(), media_type="image/png",
                                          role=f"mobile-agent-native-file-panel-image/{name}").to_dict(),
        }

    def open(self, session: Any) -> dict:
        fixture = self.fixtures[session.client_id]
        gate = self.gate
        gate.click(session, '[data-route-id="tab:agent"]')
        gate.click(session, gate.control("segment.tasks"))
        gate._wait_for_value(lambda: any(row["conversationId"] == fixture["conversationId"]
                                        for row in gate.snapshot(session)["conversations"]),
                             "Original Fixture Conversation arrives through the directory runtime")
        gate.click(session, gate.control(f"agent.topic.{fixture['conversationId']}"))
        gate.wait(session, "return document.querySelector(arguments[0]) !== null;", "Original artifact Topic", FIELD)
        require(gate.ready(session)["selectedConversationId"] == fixture["conversationId"],
                "Artifact Journey opened another Conversation")
        gate._wait_for_value(lambda: (gate.snapshot(session).get("artifacts") or {}).get("versions"),
                             "Original imported version catalog is loaded")
        return fixture

    def open_outcome(self, session: Any, fixture: dict) -> None:
        # Imports have no Turn provenance. Use the existing account Outcomes
        # entry, rather than inventing a generated-answer association.
        self.gate.leave(session)
        self.gate.click(session, self.gate.control("agent.home.outcomes"))
        self.gate.click(session, self.gate.control(f"agent.outcome.{fixture['artifactId']}"))
        self.select_version(session, fixture, 2)

    def select_version(self, session: Any, fixture: dict, seq: int) -> None:
        self.gate.click(session, f'[aria-label="成果版本"] [data-action-id="segment.{seq}"]')
        self.gate.wait(session, """
return document.querySelector('[aria-label="成果版本"] [aria-pressed="true"]')?.textContent.trim() === arguments[0];
""", f"Original v{seq} selection", f"v{seq}")
        self.gate.wait(session, "return document.querySelector(arguments[0])?.innerText === arguments[1];",
                       f"Original immutable v{seq} bytes visibly read", PREVIEW, fixture["bodies"][seq - 1].rstrip())

    def ios_device_root(self, session: Any) -> Path:
        raw = self.device_command(["xcrun", "simctl", "getenv", session.device.identifier,
                                   "SIMULATOR_SHARED_RESOURCES_DIRECTORY"]).decode().strip()
        root = Path(raw)
        require(root.is_absolute() and root.is_dir(), "Original leased Simulator filesystem is unavailable")
        return root

    def exported(self, session: Any, name: str) -> list[tuple[str, bytes]]:
        require(re.fullmatch(r"agent-[0-9a-f]{16}\.txt", name) is not None, "Output filename is outside Suite scope")
        if session.platform == "android":
            path = f"/sdcard/Download/{name}"
            result = subprocess.run(["adb", "-s", session.device.identifier, "shell", "test", "-f", path],
                                    capture_output=True, timeout=15, check=False)
            if result.returncode == 1:
                return []
            require(result.returncode == 0, "Original Android export presence check failed")
            return [(path, self.device_command(["adb", "-s", session.device.identifier, "exec-out", "cat", path]))]
        root = self.ios_device_root(session)
        found = []
        # External Files providers belong to the same leased Simulator. The
        # application's disposable handoff/cache cannot count as a saved copy.
        for provider in (root / "Containers/Shared/AppGroup", root / "Library/Mobile Documents"):
            if provider.is_dir():
                for path in provider.rglob(name):
                    if path.is_file() and not path.is_symlink() and "peers-touch-file-handoff" not in path.parts:
                        require(path.stat().st_size <= 1 << 20, "Original saved Fixture file exceeds its bound")
                        found.append((str(path), path.read_bytes()))
        return found

    def save(self, artifacts: ArtifactSession, session: Any, fixture: dict, seq: int) -> dict:
        gate = self.gate
        require(not self.exported(session, fixture["name"]), "The output target already exists before native Save")
        gate.click(session, gate.control("agent.artifact.download"))
        session.switch_to_native()
        if session.platform == "android":
            owner = "(contains(@package,'documentsui') or contains(@resource-id,'documentsui:'))"
            gate._wait_for_value(lambda: self.native_element(session, f"//*[@displayed='true' and {owner}]"),
                                 "Original Android create-document panel")
            panel = self.capture(artifacts, session, f"artifact-v{seq}-save-panel")
            self.native_click(session, f"//*[@displayed='true' and {owner}"
                              " and (@content-desc='Show roots' or @content-desc='显示根目录')]",
                              "Original Android file destination drawer")
            self.native_click(session, f"//*[@displayed='true' and {owner}"
                              " and (@text='Downloads' or @text='下载')]", "Original Downloads destination")
            self.native_click(session, f"//*[@displayed='true' and @enabled='true' and {owner}"
                              " and (contains(@resource-id,':id/action_menu_save') or @text='Save' or @text='保存')]",
                              "Original Android Save")
        else:
            self.native_click(session, "//*[@type='XCUIElementTypeButton'"
                              " and (@name='Browse' or @name='浏览')]", "Original iOS Files locations")
            self.native_click(session, "//*[@name='On My iPhone' or @name='On My iPad' or @name='我的 iPhone'"
                              " or @name='我的 iPad']", "Original local Files destination")
            panel = self.capture(artifacts, session, f"artifact-v{seq}-save-panel")
            self.native_click(session, "//*[@type='XCUIElementTypeButton' and @enabled='true'"
                              " and (@name='Save' or @name='存储' or @name='保存')]", "Original iOS Files Save")
        session.switch_to_app_webview()
        gate.wait(session, "return !document.querySelector(arguments[0])?.disabled;",
                  "Native output callback releases the original control", gate.control("agent.artifact.download"))
        saved = gate._wait_for_value(lambda: self.exported(session, fixture["name"]) or None,
                                    "Actual native saved file", timeout_seconds=30)
        for path, _ in saved:
            self.outputs.append((session, path))
        require(len(saved) == 1 and saved[0][1] == fixture["bodies"][seq - 1].encode(),
                "Native Save did not write the exact selected original version")
        path, data = saved[0]
        reference = artifacts.write_bytes(
            f"{gate.evidence_namespace}/{session.client_id}/artifact-v{seq}-saved.txt", data,
            media_type="text/plain", role=f"mobile-agent-exact-native-saved-version/{session.client_id}/v{seq}",
        )
        self.remove_output(session, path)
        self.outputs.remove((session, path))
        return {"versionId": fixture["versions"][seq - 1]["versionId"], "sha256": hashlib.sha256(data).hexdigest(),
                "size": len(data), "saved": reference.to_dict(), "systemPanel": panel}

    def share_cancel(self, artifacts: ArtifactSession, session: Any, fixture: dict) -> dict:
        gate = self.gate
        gate.click(session, gate.control("agent.artifact.share"))
        session.switch_to_native()
        if session.platform == "android":
            xpath = "//*[@displayed='true' and (contains(@package,'intentresolver') or @package='android')" \
                    " and (@text='Sharing file' or @text='分享文件' or @text='Nearby Share'" \
                    " or @text='Quick Share' or contains(@resource-id,':id/chooser'))]"
        else:
            xpath = "//*[@type='XCUIElementTypeButton' and (@name='Copy' or @name='拷贝'" \
                    " or @name='Save to Files' or @name='存储到“文件”')]"
        gate._wait_for_value(lambda: self.native_element(session, xpath), "Original external system file share panel")
        require(fixture["name"] in session.get_page_source(), "System share panel names another file")
        panel = self.capture(artifacts, session, "artifact-share-panel")
        if session.platform == "android":
            session.execute_script("mobile: pressKey", {"keycode": 4})
        else:
            self.native_click(session, "//*[@type='XCUIElementTypeButton'"
                              " and (@name='Close' or @name='关闭')]", "Original system share cancellation")
        session.switch_to_app_webview()
        gate.wait(session, "return !document.querySelector(arguments[0])?.disabled;",
                  "Original share cancellation clears busy state", gate.control("agent.artifact.share"))
        require(not self.exported(session, fixture["name"]), "Share cancellation saved an unrequested copy")
        return {"systemPanel": panel, "scope": "Real share presentation and cancellation; external receiver bytes unproven"}

    def run(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        gate = self.gate
        fixture = self.open(session)
        gate.input(session, FIELD, f"未发送成果草稿 {token}")
        draft = gate.snapshot(session)["draft"]
        self.open_outcome(session, fixture)
        self.select_version(session, fixture, 1)
        first = self.save(artifacts, session, fixture, 1)
        self.select_version(session, fixture, 2)
        second = self.save(artifacts, session, fixture, 2)
        shared = self.share_cancel(artifacts, session, fixture)
        original = session.call_action("agent.station.readback", {
            "agentId": fixture["agentId"], "conversationId": fixture["conversationId"],
            "artifactId": fixture["artifactId"],
        })
        require(sorted([version_identity(row) for row in original["artifactVersions"]["versions"]],
                       key=lambda row: row["seq"]) == fixture["versions"]
                and not original["messages"].get("messages") and not original["queue"].get("entries"),
                "Reading or exporting a version mutated the original versions or submitted a Turn")
        gate.click(session, gate.control("agent.layer.close"))
        gate.click(session, '[aria-label="返回 Agent"]')
        gate.click(session, gate.control("segment.tasks"))
        gate.click(session, gate.control(f"agent.topic.{fixture['conversationId']}"))
        require(gate.snapshot(session)["draft"] == draft, "Native output changed the independent encrypted draft")
        gate.wait(session, "return document.querySelector(arguments[0])?.value === arguments[1];",
                  "Unsent draft survives original version and system output", FIELD, f"未发送成果草稿 {token}")
        result = {**gate.proof(artifacts, session, "artifact-versions", original),
                  "downloads": [first, second], "share": shared}
        gate.leave(session)
        return result

    def remove_output(self, session: Any, path: str) -> None:
        if session.platform == "android":
            require(re.fullmatch(r"/sdcard/Download/agent-[0-9a-f]{16}\.txt", path) is not None,
                    "Android output cleanup is outside this Suite")
            self.device_command(["adb", "-s", session.device.identifier, "shell", "rm", "-f", path])
        else:
            root, target = self.ios_device_root(session), Path(path)
            require(target.is_relative_to(root / "Containers/Shared/AppGroup")
                    or target.is_relative_to(root / "Library/Mobile Documents"), "iOS output cleanup is outside the leased Simulator")
            require(re.fullmatch(r"agent-[0-9a-f]{16}\.txt", target.name) is not None
                    and not target.is_symlink(), "iOS output cleanup is outside this Suite")
            target.unlink()

    def cleanup(self) -> None:
        # Include owned copies created just before a failed callback/assertion.
        # Only unique names recorded by this Suite's Fixture can be removed.
        for client_id, fixture in self.fixtures.items():
            session = self.sessions[client_id]
            for path, _ in self.exported(session, fixture["name"]):
                if (session, path) not in self.outputs:
                    self.outputs.append((session, path))
        for session, path in tuple(self.outputs):
            self.remove_output(session, path)
            self.outputs.remove((session, path))
