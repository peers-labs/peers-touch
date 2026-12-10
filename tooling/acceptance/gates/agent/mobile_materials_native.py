"""Suite-owned photo sources and real Mobile picker/upload/model consumption."""
from __future__ import annotations

import hashlib
import io
import re
import secrets
import subprocess
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from tooling.acceptance.core import ArtifactSession, DriverError
from tooling.acceptance.gates.chat.mobile_device_search import require
from tooling.acceptance.gates.mobile.simulator_e2e import _redacted_markup

ANDROID_PHOTO = (
    "(//*[@class='android.widget.ImageView' and @displayed='true'"
    " and (contains(@package,'providers.media') or contains(@package,'photopicker') or contains(@package,'documentsui'))"
    " and (contains(@resource-id,':id/icon_thumbnail') or contains(@resource-id,':id/thumbnail'))])[1]"
)


class MobileAgentMaterialJourney:
    def __init__(self, gate: Any) -> None:
        self.gate = gate
        self.sources: dict[str, dict[str, Any]] = {}
        self.android_copies: list[tuple[str, str]] = []

    @staticmethod
    def device_command(argv: list[str]) -> None:
        result = subprocess.run(argv, capture_output=True, timeout=30, check=False)
        require(result.returncode == 0, f"Original photo fixture command failed: {argv[0]}")

    def prepare_suite(self, artifacts: ArtifactSession, sessions: dict[str, Any]) -> None:
        """Seed each leased simulator once before the first Scenario."""
        provider, model = self.gate.model_selection()
        for session in sessions.values():
            selected = [row for row in self.gate.snapshot(session)["models"]
                        if row.get("providerId") == provider and row.get("id") == model]
            require(len(selected) == 1 and selected[0].get("enabled")
                    and selected[0].get("capabilities", {}).get("flags", {}).get("image-input") is True,
                    "The approved real model has no original image-input capability")
            code = f"{secrets.randbelow(100_000_000):08d}"
            image = Image.new("RGB", (1024, 320), "white")
            ImageDraw.Draw(image).text((512, 160), code, fill="black",
                                      font=ImageFont.load_default(size=96), anchor="mm")
            encoded = io.BytesIO()
            image.save(encoded, format="PNG")
            data = encoded.getvalue()
            reference = artifacts.write_bytes(
                f"{self.gate.evidence_namespace}/{session.client_id}/source-photo.png", data,
                media_type="image/png", role=f"mobile-agent-original-photo-source/{session.client_id}",
            )
            source = artifacts.store.resolve(reference)
            self.sources[session.client_id] = {
                "code": code, "size": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                "source": reference.to_dict(),
            }
            if session.platform == "ios":
                self.device_command(["xcrun", "simctl", "addmedia", session.device.identifier, str(source)])
            else:
                # The source name never reveals the image's random answer.
                suffix = hashlib.sha256(artifacts.run_id.encode()).hexdigest()[:16]
                remote = f"/sdcard/Pictures/PeersTouchAcceptance/agent-{suffix}.png"
                serial = session.device.identifier
                self.android_copies.append((serial, remote))
                self.device_command(["adb", "-s", serial, "shell", "mkdir", "-p",
                                     "/sdcard/Pictures/PeersTouchAcceptance"])
                self.device_command(["adb", "-s", serial, "push", str(source), remote])
                self.device_command(["adb", "-s", serial, "shell", "am", "broadcast", "-a",
                                     "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{remote}"])

    def cleanup(self) -> None:
        # iOS imported assets belong to the original disposable Simulator
        # lifecycle. Remove only this Suite's Android filesystem copies.
        for serial, path in tuple(self.android_copies):
            self.device_command(["adb", "-s", serial, "shell", "rm", "-f", path])
            self.android_copies.remove((serial, path))

    @staticmethod
    def android_element(session: Any, xpath: str) -> str | None:
        try:
            return session.find_element("xpath", xpath)
        except DriverError:
            return None

    def select_android_photo(self, session: Any) -> dict[str, Any]:
        owner = "(contains(@package,'providers.media') or contains(@package,'photopicker') or contains(@package,'documentsui'))"
        photo = self.gate._wait_for_value(
            lambda: self.android_element(session, ANDROID_PHOTO), "Original Android OS picker photo thumbnail",
        )
        session.click_element(photo)
        # The original Agent picker allows multiple images, so selection must
        # finish with the external picker confirmation control.
        confirm = self.gate._wait_for_value(lambda: self.android_element(session,
            f"//*[@class='android.widget.Button' and @displayed='true' and @enabled='true' and {owner}"
            " and (starts-with(@text,'Add') or starts-with(@text,'添加') or @text='Done' or @text='完成')]"
        ), "Original Android OS picker confirms its selected photo")
        session.click_element(confirm)
        return {"externalPickerThumbnail": True, "nativeConfirmation": True}

    def select_and_read(self, artifacts: ArtifactSession, session: Any, token: str) -> dict:
        gate = self.gate
        source = self.sources[session.client_id]
        conversation, agent = gate.new_conversation(session)
        prompt = "请只读取附件图片中唯一的八位数字，原样回答。不要调用工具；如果看不到图片，请明确说无法读取。"
        require(source["code"] not in prompt, "The image's answer leaked into the text request")
        gate.input(session, 'textarea[aria-label="给 Agent 的请求"]', prompt)
        gate.click(session, gate.control("agent.attach"))
        gate.click(session, gate.control("agent.picker.photo"))
        session.switch_to_native()
        gate._wait_for_value(
            lambda: gate._find_native_photo_cancel(session) if session.platform == "ios"
            else self.android_element(session, ANDROID_PHOTO),
            "Original OS photo picker before capture",
        )
        base = f"{gate.evidence_namespace}/{session.client_id}/material-selection"
        native = artifacts.write_bytes(
            f"{base}.xml", _redacted_markup(session.get_page_source()), media_type="application/xml",
            role=f"mobile-agent-original-photo-picker/{session.client_id}",
        )
        screenshot = artifacts.write_bytes(
            f"{base}.png", session.screenshot_bytes(), media_type="image/png",
            role=f"mobile-agent-original-photo-picker-image/{session.client_id}",
        )
        selection = gate._select_native_photo(session, confirm_selection=True) if session.platform == "ios" \
            else self.select_android_photo(session)
        session.switch_to_app_webview()

        def uploaded() -> dict | None:
            draft = gate.snapshot(session).get("draft") or {}
            rows = draft.get("materials") or []
            refs = draft.get("requestSnapshot", {}).get("attachments") or []
            require(len(rows) <= 1 and len(refs) <= 1, "One native photo produced duplicate draft sources")
            return refs[0] if len(rows) == 1 and rows[0].get("state") == "ready" and len(refs) == 1 else None

        attachment = gate._wait_for_value(uploaded, "Original photo upload receipt", timeout_seconds=90)
        require(attachment.get("checksum") == f"sha256:{source['sha256']}"
                and int(attachment.get("sizeBytes", 0)) == source["size"]
                and attachment.get("mimeType") == "image/png"
                and attachment.get("objectRef", "").startswith("oss:")
                and attachment.get("authorizationScope") == f"conversation:{conversation}",
                "Selected native bytes do not match the Suite's original photo")
        gate.wait(session, """
const action = [...document.querySelectorAll('[data-action-id]')]
  .find(row => row.dataset.actionId === 'agent.file.remove.' + arguments[0]);
return action?.parentElement?.querySelector('small')?.textContent === '就绪';
""", "Uploaded original photo visibly ready", attachment["attachmentId"])
        ready = gate.observe(artifacts, session, "material-ready")
        turn = gate.send(session, prompt)
        answer = gate.completed(session, turn)
        require(re.search(rf"(?<!\d){source['code']}(?!\d)", answer) is not None,
                "The real model did not read the digits available only in the selected photo")
        original = gate.readback(session, conversation, agent, turn)
        replay = original.get("turn", {}).get("replay") or {}
        require((replay.get("conversationId"), replay.get("agentId"), replay.get("turnId"))
                == (conversation, agent, turn) and replay.get("status") == "AGENT_TURN_STATUS_COMPLETED",
                "Photo model completion has no matching original Turn")
        messages = original.get("messages", {}).get("messages") or []
        users = [row for row in messages if row.get("turnId") == turn and row.get("role") == "MESSAGE_ROLE_USER"]
        assistants = [row for row in messages if row.get("turnId") == turn
                      and row.get("role") == "MESSAGE_ROLE_ASSISTANT"]
        require(len(users) == 1 and users[0].get("content") == prompt
                and users[0].get("attachments") == [attachment]
                and len(assistants) == 1 and source["code"] in assistants[0].get("content", ""),
                "Original message did not retain exactly the selected attachment and real image answer")
        provider, model = gate.model_selection()
        calls = replay.get("trace", {}).get("providerCalls") or []
        attempts = replay.get("attempts") or []
        require(calls and all(row.get("provider") == provider and row.get("model") for row in calls)
                and attempts and all(
                    (row.get("runtimeSnapshot") or {}).get("providerId") == provider
                    and (row.get("runtimeSnapshot") or {}).get("modelId") == model for row in attempts),
                "Photo reading omitted the approved original real-model invocation")
        gate.wait(session, """
const row = [...document.querySelectorAll('[data-mobile-agent-turn]')]
  .find(node => node.dataset.mobileAgentTurn === arguments[0]);
return row?.querySelector('.ptc-mobile-agent-answer')?.dataset.mobileAgentMessage === arguments[1]
  && row.querySelector('.ptc-mobile-agent-request')?.innerText.includes(arguments[2]);
""", "Original persisted image answer and selected filename visible", turn,
                  assistants[0]["messageId"], attachment["filename"])
        result = gate.proof(artifacts, session, "material-model", original)
        result.update({"sourcePhoto": source["source"], "selectedAttachment": attachment,
                       "nativePicker": {"accessibility": native.to_dict(), "screenshot": screenshot.to_dict(),
                                        "selection": selection}, "readyCapture": ready})
        gate.leave(session)
        return result
