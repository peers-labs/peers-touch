"""U03: generate a real workspace file and take it out through native Desktop."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from tooling.acceptance.core.suite_runtime import RuntimeReuseContract, SuiteRuntimeLedger
from tooling.acceptance.gates.agent.workspace_read_journey import (
    DESKTOP_OWNER, FAILED, READ_TOOL, SUCCEEDED, WORKSPACE,
    _has_file_bytes, _native_code_readback, _send_and_read, _workspace_ref,
)

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


WRITE_TOOL = "local_file_write"
DOCUMENT_NAME = "report.md"
ARTIFACT_VIEW = '[data-pt-agent-portal-view="artifactDetail"]'


def workspace_artifact_task_contract() -> dict[str, Any]:
    """The original Journey owns this declaration; it creates no new Plan."""
    return {
        "taskId": "agent-core-capability-parity-20261128",
        "runtimeReuse": {
            "scope": "suite",
            "entryCheckId": "agent-workspace-artifact-native-e2e",
            "scenarioIds": [
                "file-delivery", "immutable-file-versions",
                "new-parent-write", "file-parent-failure",
            ],
            "maxProvisioningRuns": 1,
            "maxClientLaunches": 4,  # Native, Dashboard, two required cold restarts.
            "minWarmReuseRate": 0.75,
            "requireAttachOnlyScenarios": True,
            "requireReceiverVisibleProof": True,
            "allowClientReplacement": True,
        },
        "checks": [{
            "id": "agent-workspace-artifact-native-e2e",
            "verificationClass": "FUNCTIONAL_CHECK",
        }],
    }


def prepare_workspace_artifact_suite(runner: AgentNativeJourney) -> None:
    manifest = runner.runtime_manifest
    runner.workspace_artifact_suite = SuiteRuntimeLedger(
        RuntimeReuseContract.from_dict(workspace_artifact_task_contract()["runtimeReuse"]),
        suite_runtime_id=manifest["runId"],
        source_digest=manifest["source"]["commit"],
        fixture_epoch=manifest["actorManifest"]["sha256"],
    )
    runner.workspace_artifact_suite.record("provision", resource_id=manifest["runId"])
    runner.workspace_artifact_scenario = ""


def record_workspace_artifact_client(runner: AgentNativeJourney) -> None:
    process_id = runner.tauri_driver.process_id
    if not process_id:
        raise RuntimeError("Artifact Suite has no live native process identity")
    runner.workspace_artifact_suite.record(
        "client-launch", resource_id=f'{runner.client["id"]}:{process_id}',
    )


def _begin_scenario(runner: AgentNativeJourney, scenario_id: str) -> None:
    runner.workspace_artifact_suite.record("scenario-start", scenario_id=scenario_id)
    runner.workspace_artifact_scenario = scenario_id
    runner.workspace_artifact_scenario_started = time.monotonic()


def _complete_scenario(
    runner: AgentNativeJourney, *, action_step: str, screenshot: str,
) -> None:
    scenario_id = runner.workspace_artifact_scenario
    if not any(step["step"] == action_step and step["status"] == "passed"
               for step in runner.steps):
        raise RuntimeError(f"Artifact scenario has no successful product Step: {action_step}")
    if not runner.screenshots.get(screenshot):
        raise RuntimeError(f"Artifact scenario has no receiver capture: {screenshot}")
    ledger = runner.workspace_artifact_suite
    ledger.record(
        "ui-action", scenario_id=scenario_id, resource_id=action_step,
        duration_seconds=time.monotonic() - runner.workspace_artifact_scenario_started,
    )
    ledger.record(
        "receiver-assertion", scenario_id=scenario_id,
        resource_id=f"screenshots/{screenshot}.png",
    )
    ledger.record("scenario-end", scenario_id=scenario_id)
    runner.workspace_artifact_scenario = ""


def finish_workspace_artifact_suite(
    runner: AgentNativeJourney, cleanup: dict[str, Any],
) -> dict[str, Any]:
    ledger = runner.workspace_artifact_suite
    if runner.workspace_artifact_scenario:
        # Preserve a failed scenario without manufacturing action/receiver proof.
        ledger.record("scenario-end", scenario_id=runner.workspace_artifact_scenario)
        runner.workspace_artifact_scenario = ""
    if cleanup.get("status") == "passed":
        ledger.record("cleanup-complete")
    return ledger.report()


def _restart_version_client(runner: AgentNativeJourney, wait_until: Any) -> dict[str, Any]:
    previous = runner.tauri_driver.process_id
    result = runner.restart_native_runtime()
    current = runner.tauri_driver.process_id
    if not current or current == previous:
        raise RuntimeError("Version recovery did not replace the original native process")
    runner.workspace_artifact_suite.record(
        "client-replacement", resource_id=f'{runner.client["id"]}:{current}',
    )
    wait_until(lambda: runner.runtime_snapshot().get("actorId") == runner.actor_ptid,
               "same Suite Actor restored without another login", timeout=45)
    return result


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _stage_workspace(runner: AgentNativeJourney, source: Path) -> Path:
    """Stage synthetic input in the actual Desktop actor's owned filesystem."""
    return runner.runtime_binding.stage_native_directory(runner.client["id"], source)


def _native_file_bytes(runner: AgentNativeJourney, path: Path) -> bytes:
    data = runner.runtime_binding.read_native_file(runner.client["id"], path)
    if data is None:
        raise FileNotFoundError(f"The bound native actor has no file at {path}")
    return data


def _native_file_exists(runner: AgentNativeJourney, path: Path) -> bool:
    return runner.runtime_binding.read_native_file(runner.client["id"], path) is not None


def _native_download_target(runner: AgentNativeJourney, name: str) -> Path:
    if Path(name).name != name or name in {"", ".", ".."}:
        raise ValueError("Native download requires a file name")
    with tempfile.TemporaryDirectory(prefix="native-save-") as directory:
        return _stage_workspace(runner, Path(directory)) / name


def _open_native_file(runner: AgentNativeJourney, path: Path) -> None:
    session = runner.tauri_driver
    if session is None or session.process_id is None:
        raise RuntimeError("Native file open requires the bound Desktop process")
    runner.runtime_binding.native_adapter.open_file_to_process(session.process_id, str(path))


def _screen(runner: AgentNativeJourney, name: str) -> None:
    with tempfile.TemporaryDirectory(prefix="native-screen-") as directory:
        png = Path(directory) / "screen.png"
        runner.runtime_binding.native_adapter.capture_screenshot(png)
        runner.screenshots[name] = png.read_bytes()


def _artifact_rows(runner: AgentNativeJourney, turn: dict[str, Any]) -> list[dict[str, Any]]:
    artifacts = runner.harness("getWorkspaceArtifactEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })["artifacts"]
    # BEFORE is retained inspection material, not a produced file version.
    return [row for row in artifacts
            if all((row.get(source) or {}).get("role") not in (4, "TOOL_ARTIFACT_ROLE_BEFORE")
                   for source in ("toolSource", "nativeSource"))]


def _visible_write_failure(
    runner: AgentNativeJourney, turn_id: str, call_id: str,
    expected_message: str, wait_until: Any,
) -> dict[str, Any]:
    group = f'[data-pt-agent-tool-call-group="{turn_id}"]'
    item = f'{group} [data-pt-agent-tool-call="{call_id}"]'
    for toggle in (
        f"{group} [data-pt-agent-tool-call-group-toggle]",
        f"{item} [data-pt-agent-tool-call-toggle]",
    ):
        element = runner.driver.find_element("css selector", toggle)
        runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", element)
        if element.get_attribute("aria-expanded") != "true":
            runner.click_visible(toggle, "open the original failed write")
    error = f"{item} [data-pt-agent-tool-error]"
    runner.wait_visible_element(error, "actual write failure reason")

    def visible_reason() -> dict[str, Any] | None:
        state = runner.driver.execute_script(
            """
            const error = document.querySelector(arguments[0]);
            return error ? {text: error.innerText,
              visible: Boolean(error.getClientRects().length)} : null;
            """,
            error,
        )
        return state if state and state["visible"] and expected_message in state["text"] else None

    return wait_until(visible_reason, "original parent-file cause visible on the matching tool")


def _reveal_artifact_element(
    runner: AgentNativeJourney, selector: str, description: str, *, timeout: float = 20,
) -> dict[str, Any]:
    """Wait for the original async control, then reveal that exact DOM node."""
    from tooling.acceptance.gates.agent.native_agent_runner import wait_until

    def visible() -> dict[str, Any] | None:
        runner.driver.execute_script(
            "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", selector,
        )
        return runner.visible_element_state(selector)

    return wait_until(visible, description, timeout=timeout)


def _click_artifact_action(runner: AgentNativeJourney, action: str) -> None:
    selector = f'{ARTIFACT_VIEW} [data-pt-agent-artifact-action="{action}"]:not([tabindex="-1"])'
    _reveal_artifact_element(runner, selector, f"artifact {action}")
    runner.click_visible(selector, f"artifact {action}")


def _ensure_artifact_station_copy(
    runner: AgentNativeJourney, turn: dict[str, Any], artifact: dict[str, Any],
    wait_until: Any, require: Any,
) -> dict[str, Any]:
    """Consume the receipt's private copy, or request the original visible upload once."""
    upload = f'{ARTIFACT_VIEW} [data-pt-agent-artifact-action="upload"]:not([tabindex="-1"])'
    requested = False

    def copied() -> dict[str, Any] | None:
        nonlocal requested
        rows = [row for row in _artifact_rows(runner, turn)
                if row["artifactId"] == artifact["artifactId"]]
        require(len(rows) <= 1, "The original artifact has duplicate private-copy records")
        if rows:
            row = rows[0]
            require(all(row.get(field) == artifact.get(field) for field in (
                "turnId", "toolCallId", "sha256", "size", "toolSource",
            )), "The private copy changed the original receipt or blob identity")
            object_ref = (row.get("locator") or {}).get("stationObjectRef")
            if object_ref:
                runner.owned_workspace_object_refs.add(object_ref)
                return row
        if not requested and runner.visible_element_state(upload):
            requested = True
            runner.click_visible(upload, "upload the original artifact to private Station storage")
        return None

    return wait_until(copied, "the original artifact's private Station copy", timeout=45)


def _read_artifact_original(
    runner: AgentNativeJourney, artifact_id: str, *, native: bool = False,
) -> bytes:
    """Read the displayed AFTER snapshot; opening a mutable path is forbidden."""
    wrapper = ('[data-pt-agent-artifact-preview-state="ready"]' if native
               else f'[data-pt-agent-snapshot-feedback="{artifact_id}"]')
    reader = f'{ARTIFACT_VIEW} {wrapper} [data-pt-artifact-text-reader]'
    _reveal_artifact_element(runner, reader, "the generated file's immutable original reader")
    from tooling.acceptance.gates.agent.native_agent_runner import REPO_ROOT

    labels = json.loads((REPO_ROOT / "packages/locales/en/chat.json").read_text())
    runner.harness("setFoundationLocale", {"locale": "en"})
    if runner.visible_element_state(f'{reader}[data-pt-artifact-text-reader="source"]') is None:
        runner.click_visible(
            f"{reader} .pt-segmented button", "show the generated file's original source",
            text=labels["chat.artifact.reader.source"],
        )
    original = _native_code_readback(
        runner, f"{reader} pre code", "generated file's immutable original bytes",
    )
    runner.screenshots["original-from-result"] = runner.driver.get_screenshot_as_png()
    return original["text"].encode("utf-8")


def run_cli_workspace_artifact(
    runner: AgentNativeJourney, send_native: Any, wait_until: Any, require: Any,
) -> dict[str, Any]:
    """Exercise native output through the existing artifact delivery owners."""
    expected = b"# CLI report\n\nTotal: 18\n"
    execution = runner.step("write_cli_workspace_file_native", lambda: send_native(
        "Read items.csv using your native file tool, then use your native Write tool "
        "to create report.md in the selected working directory. Its exact UTF-8 "
        "content must be '# CLI report\\n\\nTotal: 18\\n'. Reply with one short sentence. "
        "Do not write or edit any other file."
    ))
    turn = {
        "conversationId": execution["station"]["conversationId"],
        "turnId": execution["fixture"]["turnId"],
    }
    artifacts = wait_until(
        lambda: rows if (rows := [
            row for row in _artifact_rows(runner, turn)
            if row.get("nativeSource") and row.get("name") == "report.md"
        ]) else None,
        "original native file artifact persisted", timeout=45,
    )
    require(len(artifacts) == 1, "The native file has duplicate produced artifacts")
    artifact = artifacts[0]
    require(artifact["sha256"] == _sha256(expected) and int(artifact["size"]) == len(expected),
            "The native file artifact does not contain the requested complete bytes")
    source = artifact["nativeSource"]
    require(source.get("role") in (5, "TOOL_ARTIFACT_ROLE_AFTER")
            and bool(source.get("attemptId")) and bool(source.get("nativeItemId")),
            "The native file has no original AFTER/item/attempt identity")
    selector = f'[data-pt-agent-turn-artifact-open="{artifact["artifactId"]}"]'
    runner.step("open_cli_artifact_native", lambda: runner.click_visible(
        selector, "open the original native file artifact",
    ))
    runner.screenshots["cli-artifact-placement"] = runner.driver.get_screenshot_as_png()
    immutable = runner.step("read_cli_artifact_original", lambda: _read_artifact_original(
        runner, artifact["artifactId"], native=True,
    ))
    require(immutable == expected, "The visible native artifact reader changed the original bytes")
    copied = runner.step("retain_cli_artifact_station_copy", lambda: _ensure_artifact_station_copy(
        runner, turn, artifact, wait_until, require,
    ))
    target = _native_download_target(runner, DOCUMENT_NAME)
    downloaded = runner.step("download_cli_artifact_native", lambda: _save_download(
        runner, target, "cli-native-save-dialog", wait_until,
    ))
    require(downloaded == expected, "Native Save wrote different bytes")
    reopened = runner.step("reopen_cli_download_native", lambda: _read_editor(
        runner, lambda: _open_native_file(runner, target),
        "cli-reopened-download", wait_until, file_name=DOCUMENT_NAME,
    ))
    require(reopened == expected, "The system editor did not reopen the downloaded original")
    runner.step("close_cli_artifact_native", lambda: runner.click_visible(
        "[data-pt-agent-portal-close]", "close the original native artifact reader",
    ))
    return {"execution": execution, "artifact": copied, "downloadSha256": _sha256(downloaded),
            "reopenedSha256": _sha256(reopened), "originalReadSha256": _sha256(immutable)}


def run_cli_native_recapture(
    runner: AgentNativeJourney, send_native: Any, wait_until: Any, require: Any,
) -> dict[str, Any]:
    # The actual native patch tool writes LF-terminated text. A no-newline
    # request failed before any candidate existed, so it could not exercise
    # missing-dependency recovery. Keep the full original LF in every oracle.
    entry = b'<link rel="stylesheet" href="theme.css"><p>CLI original</p>\n'
    dependency = b"p{color:red}"
    execution = runner.step("write_cli_incomplete_bundle_native", lambda: send_native(
        "Use your native file-editing tool to create index.html in the selected working directory. "
        "The write must produce a native file-change activity; do not use a shell or command "
        "tool to write the file. Write this exact single line followed by one LF newline:\n"
        f"```html\n{entry.decode('utf-8')}```\n"
        "Do not create theme.css: its absence is intentional. Do not edit other files. "
        "Reply with one short sentence."
    ))
    evidence = {"execution": execution, "dependencySha256": _sha256(dependency)}
    runner.journey_evidence["cliNativeRecapture"] = evidence
    turn = {"conversationId": execution["station"]["conversationId"],
            "turnId": execution["fixture"]["turnId"]}
    diagnostics = runner.step("read_original_cli_capture_failure", lambda: runner.harness(
        "getWorkspaceOrderReadingDiagnostics", turn,
    ))
    evidence["originalFailure"] = diagnostics
    pending = [row for row in (diagnostics.get("reading") or {}).get("rows", [])
               if row["kind"] == "external_activity" and row.get("capturePending")]
    require(len(pending) == 1, "The missing dependency has no unique original capture failure")
    original = pending[0]
    require(not any(row.get("name") == "index.html" for row in _artifact_rows(runner, turn)),
            "An incomplete native bundle was published as a complete artifact")
    message = f'[data-pt-agent-message-id="{execution["fixture"]["assistantMessageId"]}"]'
    activity = f'{message} [data-pt-native-activity="{original["itemId"]}"]'
    trigger = f"{activity} button[aria-expanded]"

    def visible_activity() -> dict[str, Any] | None:
        # Ordered native items are independent of the message diagnostics
        # disclosure. Reveal this original item before its visibility wait.
        runner.driver.execute_script(
            "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})",
            trigger,
        )
        return runner.visible_element_state(trigger, attributes=("aria-expanded",))

    state = wait_until(visible_activity, "original native file activity")
    if state.get("attributes", {}).get("aria-expanded") != "true":
        runner.click_visible(trigger, "show the original missing dependency")
    retry = f'{activity} [data-action-id="native-output.retry.{original["itemId"]}"]'
    runner.wait_visible_element(retry, "original native capture retry")
    runner.screenshots["cli-capture-pending"] = runner.driver.get_screenshot_as_png()
    runner.step("restore_original_cli_bundle_dependency", lambda:
                runner.runtime_binding.create_native_fixture_file(
                    runner.client["id"], runner.cli_provider_workspace / "theme.css", dependency,
                ))
    runner.step("retry_original_cli_capture_native", lambda: runner.click_visible(
        retry, "retry the same native capture",
    ))
    artifact = wait_until(
        lambda: next((row for row in _artifact_rows(runner, turn)
                      if row.get("name") == "index.html" and row.get("nativeSource")), None),
        "same native artifact recovered", timeout=45,
    )
    evidence["artifact"] = artifact
    source = artifact["nativeSource"]
    require(source.get("attemptId") == original["attemptId"]
            and source.get("nativeItemId") == original["itemId"]
            and artifact["turnId"] == turn["turnId"] and artifact["sha256"] == _sha256(entry),
            "Late recapture changed the original Turn, item or entry bytes")
    after = runner.harness("getWorkspaceOrderReadingDiagnostics", turn)
    evidence["after"] = after
    before_events = {row["sequence"]: row["payloadHash"] for row in diagnostics["replay"]}
    after_events = {row["sequence"]: row["payloadHash"] for row in after["replay"]}
    require(all(after_events.get(seq) == digest for seq, digest in before_events.items()),
            "Late recapture rewrote the original failure evidence")
    runner.step("open_recaptured_cli_artifact_native", lambda: runner.click_visible(
        f'[data-pt-agent-turn-artifact-open="{artifact["artifactId"]}"]',
        "open the recovered original bundle",
    ))
    require(_read_artifact_original(runner, artifact["artifactId"], native=True) == entry,
            "The recovered native entry reader has different bytes")
    runner.screenshots["cli-capture-recovered"] = runner.driver.get_screenshot_as_png()
    runner.step("close_recaptured_cli_artifact_native", lambda: runner.click_visible(
        "[data-pt-agent-portal-close]", "close the recovered native artifact reader",
    ))
    wait_until(lambda: not runner.visible_element_state(ARTIFACT_VIEW),
               "recovered native artifact reader closed")
    return evidence


def _read_editor(
    runner: AgentNativeJourney, open_file: Any, name: str, wait_until: Any,
    *, file_name: str = "summary.md",
) -> bytes:
    adapter = runner.runtime_binding.native_adapter

    def windows() -> set[str]:
        return set(adapter.window_ids(title=file_name))

    before = windows()
    window = None
    try:
        open_file()
        window, = wait_until(lambda: windows() - before,
                            f"system editor opened {file_name}", timeout=25)
        data = adapter.copy_window_text(window)
        if not data:
            raise RuntimeError("The actual system editor returned no document bytes")
        _screen(runner, name)
        return data
    except Exception:
        try:
            _screen(runner, name + "-failed")
        except Exception:
            # Diagnostic capture cannot replace the original open/read failure.
            pass
        raise
    finally:
        owned = {window} if window is not None else windows() - before
        for editor in owned:
            adapter.close_window(editor)
            wait_until(lambda: editor not in windows(), "owned editor closed", timeout=12)


def _save_download(
    runner: AgentNativeJourney, target: Path, name: str, wait_until: Any,
) -> bytes:
    binding = runner.runtime_binding
    session = runner.tauri_driver
    if binding is None or session is None or session.process_id is None:
        raise RuntimeError("Native Save requires the bound Desktop runtime and process")
    adapter = binding.native_adapter
    actor = runner.client["id"]
    if adapter.save_file_dialog_present(session.process_id):
        raise RuntimeError("Native Save cannot begin with an existing dialog")
    if binding.read_native_file(actor, target) is not None:
        raise RuntimeError("Native Save destination already exists")
    _click_artifact_action(runner, "download")
    try:
        wait_until(
            lambda: adapter.save_file_dialog_present(session.process_id),
            "native Save dialog", timeout=30,
        )
    except Exception:
        try:
            _screen(runner, f"{name}-missing-dialog")
        except Exception:
            pass  # Screenshot failure must not replace the original Save failure.
        raise
    _screen(runner, name)
    adapter.select_save_file_path_to_process(session.process_id, str(target))
    wait_until(lambda: not adapter.save_file_dialog_present(session.process_id),
               "native Save dialog closed", timeout=30)
    return wait_until(
        lambda: binding.read_native_file(actor, target),
        "downloaded bytes written by native Save", timeout=35,
    )


def select_artifact_workspace(
    runner: AgentNativeJourney, workspace: Path, wait_until: Any, require: Any,
) -> dict[str, Any]:
    """Select a staged workspace on the existing Suite client and Agent."""
    require(runner.runtime_binding is not None, "Workspace artifacts require the bound native runtime")
    require(workspace.is_absolute() and workspace.is_relative_to(
        runner.runtime_binding.native_actor_root(runner.client["id"]),
    ), "Workspace authorization must use the staged native actor directory")
    runner.invoke_readback_command("agent_workspace_add_directory", {"path": str(workspace)})
    runner.invoke_readback_command("agent_workspace_activate", {"locator": None})
    observation: dict[str, Any] = {"workspace": str(workspace), "errors": []}
    runner.station_readback["workspaceSelectionAttempt"] = observation
    try:
        runner.driver.execute_script(
            """
            const path = arguments[0], events = [];
            const record = event => {
              if (events.length >= 30) return;
              const target = event.target instanceof Element ? event.target : null;
              const selector = target?.closest('[data-pt-agent-workspace-selector]');
              const titled = target?.closest('[title]');
              const item = target?.closest('[role="menuitem"]');
              events.push({type: event.type, trusted: event.isTrusted,
                tag: target?.tagName, role: target?.getAttribute('role'),
                menuRole: item?.getAttribute('role'),
                selector: Boolean(selector), fixture: titled?.title === path
                  || Array.from(item?.querySelectorAll('[title]') ?? [])
                    .some(node => node.title === path)});
            };
            for (const type of ['pointerdown', 'pointerup', 'click'])
              document.addEventListener(type, record, true);
            window.__ptWorkspaceSelectionObservation = {events, record};
            """,
            str(workspace),
        )
        observation["openClick"] = runner.click_visible(WORKSPACE, "open workspace selector")
        choice = f'[role="menuitem"]:has([title="{workspace}"])'

        def settled_choice() -> dict[str, Any] | None:
            state = runner.driver.execute_script(
                """
                const rendered = node => {
                  const style = getComputedStyle(node), box = node.getBoundingClientRect();
                  return node.getClientRects().length > 0 && box.width > 0 && box.height > 0
                    && style.display !== 'none' && style.visibility === 'visible'
                    && Number(style.opacity) > 0 && node.getAttribute('aria-disabled') !== 'true';
                };
                const items = [...document.querySelectorAll(arguments[0])].filter(rendered);
                if (items.length !== 1) return {count: items.length};
                const item = items[0];
                let animating = false;
                for (let node = item; node; node = node.parentElement) {
                  animating ||= node.getAnimations().some(animation =>
                    animation.playState === 'running' || animation.playState === 'pending');
                }
                const box = item.getBoundingClientRect();
                const x = box.left + box.width / 2, y = box.top + box.height / 2;
                return {count: 1, animating, hit: x >= 0 && x < innerWidth
                  && y >= 0 && y < innerHeight && item.contains(document.elementFromPoint(x, y))};
                """,
                choice,
            )
            observation["choiceReadiness"] = state
            return state if (isinstance(state, dict) and state.get("count") == 1
                             and state.get("animating") is False and state.get("hit") is True) else None

        # The menu's entering transform can move a text node between native
        # hit qualification and input. Observe the original menu lifecycle,
        # then click its owning item once through the same native driver.
        wait_until(settled_choice, "settled original workspace menu item", timeout=10)
        observation["choiceClick"] = runner.click_visible(
            choice, "select the fixture workspace",
        )
        # Readback can precede the worker's publication of its new grant.
        runner.wait_visible_element(
            f'{WORKSPACE}[title="{workspace}"][aria-expanded="false"]:not(:has(.lucide-loader-circle))',
            "workspace selection committed",
        )
    finally:
        # Retain the rejected original action before Suite cleanup. Diagnostics
        # cannot replace its exception or supply the selected-workspace proof.
        for name, read in (
            ("native", lambda: runner.invoke_readback_command("agent_workspace_list")),
            ("dom", lambda: runner.driver.execute_script(
                """
                const observation = window.__ptWorkspaceSelectionObservation;
                if (observation) {
                  for (const type of ['pointerdown', 'pointerup', 'click'])
                    document.removeEventListener(type, observation.record, true);
                  delete window.__ptWorkspaceSelectionObservation;
                }
                return {events: observation?.events ?? [],
                  selectors: Array.from(document.querySelectorAll(arguments[0])).map(node => ({
                    title: node.title, expanded: node.getAttribute('aria-expanded'),
                    loading: Boolean(node.querySelector('.lucide-loader-circle')),
                  })),
                  fixtureNodes: Array.from(document.querySelectorAll('[title]'))
                    .filter(node => node.title === arguments[1]).map(node => ({
                      tag: node.tagName, role: node.getAttribute('role'),
                      menuRole: node.closest('[role="menuitem"]')?.getAttribute('role'),
                      rects: node.getClientRects().length,
                    }))};
                """,
                WORKSPACE, str(workspace),
            )),
        ):
            try:
                observation[name] = read()
            except Exception as error:
                observation["errors"].append({"source": name, "error": str(error)})

    def selected_workspace() -> dict[str, Any] | None:
        state = runner.invoke_readback_command("agent_workspace_list")
        return state if state.get("currentRoot") == str(workspace) else None

    selected = wait_until(selected_workspace, "fixture workspace selected")
    require(selected["shellAccess"] == "standard", "Artifact fixtures use only a Standard workspace")
    runner.station_readback["workspaceSelection"] = selected
    runner.screenshots["selected-workspace"] = runner.driver.get_screenshot_as_png()
    return selected


def prepare_artifact_workspace(
    runner: AgentNativeJourney, workspace: Path, wait_until: Any, require: Any, *,
    include_edit: bool = False, include_command: bool = False,
    include_list: bool = False, include_write: bool = True, setup_model: Any = None,
    include_coding: bool = False,
    thinking_mode: str = "disabled",
) -> dict[str, Any]:
    require(runner.runtime_binding is not None, "Workspace artifacts require the bound native runtime")
    require(workspace.is_absolute() and workspace.is_relative_to(
        runner.runtime_binding.native_actor_root(runner.client["id"]),
    ), "Workspace authorization must use the staged native actor directory")
    ledger = getattr(runner, "workspace_artifact_suite", None)
    if ledger is not None:
        ledger.record("login", resource_id=runner.actor_ptid)
    runner.step("login", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    model = setup_model() if setup_model else {"providerId": runner.provider_id, "modelId": runner.model_id}
    device = runner.harness("getFoundationCapabilitySessions", timeout=195)["selectedStationSession"]
    require(device.get("ptid") == runner.actor_ptid and device.get("device_id"), "No registered Desktop device")
    before = {row["id"] for row in runner.station_agent_roster()["agents"]}
    runner.click_visible(runner.lifecycle_selector("create"), "create the fixture Agent")
    agent_id = wait_until(runner.selected_profile, "fixture Agent")["agentId"]
    require(agent_id not in before, "This run must own its fixture Agent")
    runner.lifecycle_fixture_ids.append(agent_id)
    thinking = runner.harness("setAgentThinkingMode", {
        "agentId": agent_id, "thinkingMode": thinking_mode,
    })
    require(thinking["agentId"] == agent_id and thinking["thinkingMode"] == thinking_mode,
            "This run may only configure the Agent it created")
    bindings = runner.harness("prepareWorkspaceArtifactFixture", {
        "agentId": agent_id, "includeEdit": include_edit, "includeCommand": include_command,
        "includeList": include_list, "includeWrite": include_write,
        "includeCoding": include_coding,
    })
    expected = {"filesystem.read": 3}
    if include_write:
        expected["filesystem.write"] = 3
    if include_list:
        expected["filesystem.list"] = 3
    if include_edit:
        expected["filesystem.edit"] = 3
    if include_command:
        expected["shell.allowlist"] = 1
    if include_coding:
        expected.update({name: 3 for name in ("filesystem.glob", "filesystem.search", "filesystem.patch")})
    require(
        {row["capabilityId"]: row["approvalPolicy"] for row in bindings} == expected
        and all(row["agentId"] == agent_id and row["enabled"] for row in bindings),
        "Fixture policy did not grant the intended tools",
    )
    runner.click_visible(runner.lifecycle_selector("profile_back"), "return to Agent chat")
    runner.click_visible("[data-pt-agent-session-start]", "new artifact fixture Topic")
    runner.click_visible("[data-pt-agent-model-picker]", "model picker")
    runner.click_visible(
        f'[data-pt-agent-model-provider="{model["providerId"]}"][data-pt-agent-model-id="{model["modelId"]}"]',
        "select configured model",
    )
    select_artifact_workspace(runner, workspace, wait_until, require)
    return device


def _verify_file_versions(
    runner: AgentNativeJourney, turn: dict[str, Any], original: dict[str, Any],
    original_bytes: bytes, workspace: Path, wait_until: Any, require: Any,
    model: dict[str, str],
) -> None:
    from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic

    topic_id = turn["conversationId"]
    require(bool(runner.lifecycle_fixture_ids), "The original file Agent is not owned by this Suite")
    agent_id = runner.lifecycle_fixture_ids[-1]
    panel = "[data-pt-artifact-panel]"
    revision_marker = f"REV-{secrets.token_hex(5).upper()}"

    def readback(attachment_topic: str | None = None) -> dict[str, Any]:
        return runner.harness("getWorkspaceVersionEvidence", {
            "conversationId": topic_id, "attachmentTopicId": attachment_topic,
        })

    def open_file(source: dict[str, Any], source_turn: dict[str, Any]) -> None:
        row = (f'[data-pt-agent-turn-artifacts="{source_turn["turnId"]}"] '
               f'[data-pt-agent-turn-artifact="{source["artifactId"]}"]')

        def visible() -> dict[str, Any] | None:
            runner.driver.execute_script(
                "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", row,
            )
            return runner.visible_element_state(row)

        wait_until(visible, "original source result visible", timeout=25)
        runner.click_visible(f'{row} [data-pt-agent-turn-artifact-open]', "open actual file result")
        runner.wait_visible_element(ARTIFACT_VIEW, "original file detail")

    def save_version() -> dict[str, Any]:
        runner.click_visible("[data-pt-agent-artifact-save-version]", "save original file as version")
        runner.wait_visible_element(panel, "original version panel")
        return readback()

    def close_views() -> None:
        runner.click_visible("[data-pt-artifact-close]", "close version panel")
        runner.click_visible("[data-pt-agent-portal-close]", "close original file detail")

    first = runner.step("save_actual_file_as_v1", save_version)
    [v1] = first["versions"]
    artifact_id = first["artifacts"][0]["artifactId"]
    require(v1["sourceTurnArtifactId"] == original["artifactId"]
            and v1["sha256"] == _sha256(original_bytes)
            and first["bodies"][0]["body"].encode("utf-8") == original_bytes,
            "v1 did not preserve the actual downloaded file and source")
    runner.wait_visible_element("[data-pt-artifact-body]", "v1 original document")
    runner.screenshots["version-v1-original"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-artifact-quote-selection]", "request feedback on original v1")
    runner.wait_visible_element("[data-pt-artifact-feedback-pending]", "pending original feedback")
    [feedback] = readback()["feedback"]
    require(feedback["baseVersionId"] == v1["versionId"] and not feedback.get("resultingVersionId"),
            "Feedback was not bound to the exact original base")
    close_views()

    old_pid = runner.tauri_driver.process_id
    runner.step("restart_with_unresolved_version_feedback",
                lambda: _restart_version_client(runner, wait_until))
    require(runner.tauri_driver.process_id != old_pid, "Version recovery needs a new native process")
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_id)
    open_file(original, turn)
    reopened = save_version()
    require(len(reopened["versions"]) == 1 and len(reopened["artifacts"]) == 1,
            "Reopening the original file created a duplicate version")
    runner.wait_visible_element("[data-pt-artifact-feedback-pending]", "recovered original feedback")
    runner.screenshots["version-feedback-after-restart"] = runner.driver.get_screenshot_as_png()
    close_views()
    revised = runner.step("produce_actual_file_for_feedback_v2", lambda: _send_and_read(
        runner,
        f"读取当前目录的 {original['name']}，保留采购批次、明细与合计。在文末新增一行"
        f"“复核标记：{revision_marker}”，然后用 local_file_write 覆写 {original['name']}。"
        f"只用 local_file_read 与 local_file_write；完成后只回复“已更新 {original['name']}”。",
        "version-feedback-revision", wait_until, require, terminal_timeout=360,
    ))
    require(revised["conversationId"] == topic_id and revised["state"] == "completed",
            "Feedback revision did not execute in its original Topic")
    actual_v2 = _native_file_bytes(runner, workspace / original["name"])
    require(revision_marker.encode() in actual_v2 and actual_v2 != original_bytes,
            "The actual revised file did not implement the feedback")
    [source_v2] = wait_until(lambda: _artifact_rows(runner, revised), "settled revised source")
    open_file(source_v2, revised)
    runner.click_visible("[data-pt-agent-artifact-revise-menu]", "select the original revision target")
    target = f'[data-pt-agent-artifact-revise-target="{artifact_id}"]'
    runner.wait_visible_element(target, "explicit original revision target")
    runner.click_visible(target, "save v2 into the original logical artifact")
    runner.wait_visible_element(panel, "feedback v2 version panel")
    second = readback()
    [uploaded_v2] = _artifact_rows(runner, revised)
    runner.owned_workspace_object_refs.add(uploaded_v2["locator"]["stationObjectRef"])
    require(len(second["artifacts"]) == 1 and len(second["versions"]) == 2,
            "Feedback produced a duplicate artifact instead of one immutable revision")
    v2 = second["versions"][1]
    require(v2["parentVersionId"] == v1["versionId"]
            and v2["feedbackId"] == feedback["feedbackId"]
            and v2["sourceTurnArtifactId"] == source_v2["artifactId"]
            and v2["sha256"] == _sha256(actual_v2)
            and second["bodies"][1]["body"].encode() == actual_v2
            and second["bodies"][0]["body"].encode() == original_bytes,
            "v2 lineage, real bytes, feedback or immutable v1 was lost")
    # The existing checks and adoption controls bind the actual v2.
    runner.click_visible("[data-pt-artifact-check-structural]", "check the exact v2 structure")
    wait_until(lambda: len(readback()["checks"]) == 1, "v2 structural check persisted")
    runner.click_visible("[data-pt-artifact-check-human-pass]", "record review of the exact v2")
    wait_until(lambda: len(readback()["checks"]) == 2, "v2 human review persisted")
    runner.click_visible("[data-pt-artifact-accept]", "adopt the exact current v2")
    runner.wait_visible_element("[data-pt-artifact-accepted]", "v2 adopted")
    runner.screenshots["version-v2-adopted"] = runner.driver.get_screenshot_as_png()
    close_views()
    runner.step("restart_with_adopted_v2", lambda: _restart_version_client(runner, wait_until))
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, topic_id)
    # Reuse this required version restart. The old read receipt must open the
    # current v2 bytes, while its original read result and write receipt stay intact.
    from tooling.acceptance.gates.agent.workspace_read_journey import (
        _open_original_read_location, _read_receipts, _read_result,
    )

    read_locator = next(
        _read_result(receipt.get("result"))["path"] for receipt in _read_receipts(revised)
        if _read_result(receipt.get("result")).get("path", "").endswith(f"/{original['name']}")
    )
    runner.dom_evidence["readLocationAfterVersionRestart"] = runner.step(
        "open_original_read_location_after_version_restart",
        lambda: _open_original_read_location(
            runner, revised, read_locator, actual_v2.decode("utf-8"), wait_until, require,
            phase="read-tool-current-v2-after-restart",
        ),
    )
    runner.assertions.append({"id": "G10-original-read-location-after-cold-restart", "status": "pass"})
    open_file(source_v2, revised)
    restored = save_version()
    runner.wait_visible_element("[data-pt-artifact-accepted]", "adopted v2 recovered")
    require(len(restored["versions"]) == 2 and any(
        row["current"] and row["versionId"] == v2["versionId"] for row in restored["acceptances"]
    ), "Reopening did not retain the original adopted v2")
    runner.screenshots["version-v2-adopted-after-restart"] = runner.driver.get_screenshot_as_png()
    close_views()

    runner.click_visible("[data-pt-agent-session-start]", "create the version-consumption Topic")
    runner.click_visible("[data-pt-agent-model-picker]", "choose the original live model")
    runner.click_visible(
        f'[data-pt-agent-model-provider="{model["providerId"]}"][data-pt-agent-model-id="{model["modelId"]}"]',
        "use the configured actual model",
    )
    target_turn = _send_and_read(runner, "只回复 Ready。", "version-target-ready", wait_until, require)
    target_topic = target_turn["conversationId"]
    require(target_topic != topic_id, "Version consumer must have a distinct real Topic")
    select_topic(runner, topic_id)
    open_file(source_v2, revised)
    save_version()
    runner.click_visible(
        "[data-pt-artifact-version-select]", "select immutable historical v1", pointer_sequence=True,
    )
    runner.click_visible(f'[data-pt-artifact-version-option="{v1["versionId"]}"]', "read original v1")
    runner.wait_visible_element("[data-pt-artifact-historical]", "immutable original version selected")
    runner.click_visible(
        "[data-pt-artifact-target-topic]", "choose the distinct target Topic", pointer_sequence=True,
    )
    runner.click_visible(f'[data-pt-artifact-topic-option="{target_topic}"]', "explicit version target")
    runner.click_visible("[data-pt-artifact-attach-version]", "attach selected v1 actual bytes")
    runner.wait_visible_element("[data-pt-artifact-attached-topic]", "selected version attached")
    attached = readback(target_topic)
    [attachment] = attached["attachments"]
    runner.owned_workspace_object_refs.add(attachment["object_ref"])
    [resolution] = attached["attachmentResolutions"]
    resolved = resolution["resolved"]
    require(resolution["attachmentId"] == attachment["attachment_id"]
            and resolved["key"] == attachment["object_ref"].removeprefix("oss:")
            and resolved.get("local_path"),
            "The selected attachment has no original authorized native cache")
    selected_bytes = _native_file_bytes(runner, Path(resolved["local_path"]))
    require(selected_bytes == original_bytes and _sha256(selected_bytes) == v1["sha256"]
            and attachment["checksum"] == f'sha256:{v1["sha256"]}',
            "The selected historical version attachment did not contain exact v1 bytes")
    runner.workspace_downloads["selected-version.txt"] = selected_bytes
    runner.screenshots["version-v1-attached-to-another-topic"] = runner.driver.get_screenshot_as_png()
    close_views()
    select_topic(runner, target_topic)
    consumed = _send_and_read(
        runner, "仅依据已附上的文件回答采购批次和合计，不读取工作目录、不调用工具。",
        "version-selected-bytes-consumed", wait_until, require,
    )
    batch = re.search(r"PO-[0-9A-F]{8}", original_bytes.decode())
    require(batch is not None and batch.group() in consumed["finalResponse"]
            and "45.00" in consumed["finalResponse"] and revision_marker not in consumed["finalResponse"]
            and not consumed["readback"]["diagnostics"]["replay"]["toolCalls"],
            "The real model did not consume the selected original attachment")
    ledgers = consumed["readback"]["diagnostics"]["replay"].get("contextLedgers", [])
    require(any(
        int(segment["type"]) == 11
        and f'attachment:{attachment["attachment_id"]}' in segment.get("sourceRefs", [])
        and not segment.get("decisionReason")
        for ledger in ledgers for segment in ledger.get("segments", [])
    ), "Selected-version bytes were not admitted to the real model input")
    runner.screenshots["version-consumed-by-real-model"] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence["fileVersions"] = {
        "artifactId": artifact_id, "v1": v1, "v2": v2,
        "feedbackId": feedback["feedbackId"], "targetTopicId": target_topic,
        "attachment": attachment, "consumingTurnId": consumed["turnId"],
    }
    runner.assertions.extend({"id": name, "status": "pass"} for name in (
        "U17-original-v1", "U17-feedback-v2", "U17-adopted-reopen", "U17-explicit-selected-bytes",
    ))
    select_topic(runner, topic_id)
    open_file(original, turn)


def run_workspace_artifact(runner: AgentNativeJourney, wait_until: Any, require: Any) -> None:
    from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession

    workspace = runner.run_root / "u03-purchase"
    workspace.mkdir()
    marker = f"PO-{secrets.token_hex(4).upper()}"
    inputs = {
        "brief.md": f"# 采购核对\n批次：{marker}\n逐项计算小计和合计。\n",
        "items.csv": "品名,数量,单价\n纸张,2,12.50\n笔,3,4.00\n文件夹,1,8.00\n",
    }
    for name, contents in inputs.items():
        (workspace / name).write_text(contents, encoding="utf-8")
    workspace = _stage_workspace(runner, workspace)
    missing = workspace / "missing-folder" / "summary.md"
    model = {"providerId": runner.provider_id, "modelId": runner.model_id}

    def setup_model() -> dict[str, str]:
        runner.dashboard = ChatDashboardSession(runner)
        runner.dashboard.start()
        runner.workspace_artifact_suite.record(
            "client-launch", resource_id=f"dashboard:{runner.dashboard.process.pid}",
        )
        runner.workspace_artifact_suite.record("login", resource_id="dashboard:peers")
        if runner.provider_key:
            runner.configure_provider()
        else:
            runner.dashboard.grant_existing_model(model["providerId"], model["modelId"])
        projection = runner.harness("reconcileChatSuiteModelProjection")
        require(all(
            {**model, "enabled": True} in projection[key]
            for key in ("authorityModels", "storeModels")
        ), "The actual actor's live model is not selectable")
        return model

    device = prepare_artifact_workspace(
        runner, workspace, wait_until, require, setup_model=setup_model,
    )
    _begin_scenario(runner, "file-delivery")
    turn = runner.step(
        "generate_named_document_in_native_workspace",
        lambda: _send_and_read(
            runner,
            "在当前授权目录用 local_file_read 读取 brief.md 和 items.csv，"
            f"根据真实输入计算采购明细，再用 local_file_write 写入 {DOCUMENT_NAME}。"
            "文件用 Markdown，含采购批次、三项明细（每项一行：品名、数量、单价、小计，不加编号），"
            f"末行写合计，所有金额按两位小数。成功后仅用纯文本回复“已生成 {DOCUMENT_NAME}”。"
            "不要写其他文件，也不要使用其他工具。",
            "generated-summary", wait_until, require, terminal_timeout=360,
        ),
    )
    require(turn["state"] == "completed", "File-generating turn did not complete")
    output = workspace / DOCUMENT_NAME
    actual = _native_file_bytes(runner, output)
    text = actual.decode("utf-8")
    require(marker in text, "Summary does not preserve the batch from brief.md")
    detail, total = re.split(r"(?:总计|合计)", text, maxsplit=1)
    require(bool(re.search(r"(?<![\d.])45\.00(?![\d.])", total)), "Incorrect procurement total")
    # Markdown section headings may contain an item ordinal unrelated to the amounts.
    detail = re.sub(r"(?m)^[ \t]*#{1,6}[ \t]+明细项[ \t]*\d+[ \t]*$", "", detail)
    sections = re.split(r"(纸张|笔|文件夹)", detail)[1:]
    require(
        len(sections) == 6
        and {
            item: re.findall(r"(?<![\d.])\d+(?:\.\d+)?(?![\d.])", body)
            for item, body in zip(sections[::2], sections[1::2], strict=True)
        } == {"纸张": ["2", "12.50", "25.00"], "笔": ["3", "4.00", "12.00"], "文件夹": ["1", "8.00", "8.00"]},
        "Procurement details do not match all three fixture items",
    )
    replay = turn["readback"]["diagnostics"]["replay"]["toolCalls"]
    ref = _workspace_ref(workspace, runner.actor_ptid, device["device_id"])
    require(
        all(row["toolName"] in {READ_TOOL, WRITE_TOOL} and row["status"] == SUCCEEDED
            and row["executionOwner"] == DESKTOP_OWNER and row["targetDeviceId"] == device["device_id"]
            for row in replay)
        and all(_has_file_bytes(turn, f"{ref}/{name}", contents) for name, contents in inputs.items()),
        "Successful Desktop input receipts did not match the fixture",
    )
    [write] = [row for row in replay if row["toolName"] == WRITE_TOOL]
    require(write["status"] == SUCCEEDED and write["executionOwner"] == DESKTOP_OWNER
            and write["targetDeviceId"] == device["device_id"] and write["sideEffectReceiptId"],
            "No successful write receipt on this Desktop")
    write_output = json.loads(write["result"])["output"]
    require(write_output["path"].endswith("/" + DOCUMENT_NAME) and write_output["after_hash"] == _sha256(actual),
            "Desktop write receipt does not match the original file hash")
    artifacts = wait_until(lambda: _artifact_rows(runner, turn), "persisted TurnArtifact")
    require(len(artifacts) == 1, "Only the generated file should become a TurnArtifact")
    artifact = artifacts[0]
    artifact_id = artifact["artifactId"]
    require(
        artifact["turnId"] == turn["turnId"] and artifact["toolCallId"] == write["toolCallId"]
        and artifact["name"] == DOCUMENT_NAME and artifact["sha256"] == _sha256(actual)
        and int(artifact["size"]) == len(actual)
        and artifact["locator"]["clientDeviceId"] == device["device_id"],
        "TurnArtifact does not match the write receipt, device, or workspace bytes",
    )
    row = f'[data-pt-agent-turn-artifacts="{turn["turnId"]}"] [data-pt-agent-turn-artifact="{artifact_id}"]'
    open_button = f'{row} [data-pt-agent-turn-artifact-open="{artifact_id}"]'
    def scroll_to_artifact() -> dict[str, Any] | None:
        runner.driver.execute_script(
            "document.querySelector(arguments[0])?.scrollIntoView({block: 'center'})", row,
        )
        return runner.visible_element_state(row)

    wait_until(scroll_to_artifact, f"{DOCUMENT_NAME} inline result", timeout=22)
    runner.screenshots["summary-artifact"] = runner.driver.get_screenshot_as_png()
    runner.click_visible(open_button, f"open inline {DOCUMENT_NAME} artifact")
    runner.wait_visible_element(ARTIFACT_VIEW, "artifact detail opened from the turn")
    from_result = runner.step(
        "read_original_summary_from_turn_result",
        lambda: _read_artifact_original(runner, artifact_id),
    )
    require(from_result == actual, "The result's original reader did not yield the complete workspace bytes")
    published = _ensure_artifact_station_copy(runner, turn, artifact, wait_until, require)
    require(published["sha256"] == artifact["sha256"], "Uploading changed the advertised blob identity")
    _reveal_artifact_element(
        runner, f'{ARTIFACT_VIEW} [data-pt-agent-artifact-action="download"]:not([tabindex="-1"])',
        "download button for Station copy",
    )
    runner.screenshots["download-action"] = runner.driver.get_screenshot_as_png()
    saves = [_native_download_target(runner, DOCUMENT_NAME) for _ in range(2)]
    downloaded = runner.step(
        "download_summary_through_native_save_dialog",
        lambda: _save_download(runner, saves[0], "download-dialog", wait_until),
    )
    require(downloaded == actual, "The native Save wrote different bytes from the workspace")
    runner.workspace_downloads[DOCUMENT_NAME] = downloaded
    delivery = {
        "batch": marker, "bytes": len(downloaded), "total": "45.00",
        "artifactId": artifact_id, "turnId": turn["turnId"], "toolCallId": write["toolCallId"],
        "workspaceSha256": _sha256(actual), "resultOriginalSha256": _sha256(from_result),
        "downloadSha256": _sha256(downloaded),
    }
    runner.journey_evidence["delivery"] = delivery
    runner.assertions.append({"id": "U03-download", "status": "pass"})
    opened_download = runner.step(
        "open_downloaded_summary_in_system_editor",
        lambda: _read_editor(
            runner, lambda: _open_native_file(runner, saves[0]), "downloaded-file-open", wait_until,
            file_name=DOCUMENT_NAME,
        ),
    )
    require(opened_download == downloaded, "The system editor did not open the actual downloaded file")
    delivery["downloadOpenSha256"] = _sha256(opened_download)
    runner.assertions.append({"id": "U03-deliver", "status": "pass"})
    again = _save_download(runner, saves[1], "repeat-download-dialog", wait_until)
    repeated = runner.harness("getFoundationTurnEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })["diagnostics"]["replay"]["toolCalls"]
    require(again == downloaded and _native_file_bytes(runner, output) == actual and repeated == replay,
            "Second download changed file bytes or dispatched another tool")
    delivery["repeatDownloadSha256"] = _sha256(again)
    _complete_scenario(runner, action_step="download_summary_through_native_save_dialog",
                       screenshot="downloaded-file-open")
    _begin_scenario(runner, "immutable-file-versions")
    _verify_file_versions(runner, turn, artifact, actual, workspace, wait_until, require, model)
    _complete_scenario(runner, action_step="save_actual_file_as_v1",
                       screenshot="version-consumed-by-real-model")
    runner.click_visible("[data-pt-agent-portal-close]", "close artifact view")
    _begin_scenario(runner, "new-parent-write")
    created = runner.step(
        "write_inside_new_parent_directory",
        lambda: _send_and_read(
            runner,
            "只用 local_file_write 把普通文本“测试”写到当前工作目录内的 "
            "missing-folder/summary.md。不要调用其他工具、不要改路径或重试。",
            "new-directory-write", wait_until, require, terminal_timeout=240,
        ),
    )
    [created_call] = created["readback"]["diagnostics"]["replay"]["toolCalls"]
    created_bytes = _native_file_bytes(runner, missing)
    [created_artifact] = _artifact_rows(runner, created)
    require(created["conversationId"] == turn["conversationId"]
            and created_call["toolName"] == WRITE_TOOL and created_call["status"] == SUCCEEDED
            and created_call["targetDeviceId"] == device["device_id"]
            and created_bytes == "测试".encode()
            and created_artifact["toolCallId"] == created_call["toolCallId"]
            and created_artifact["sha256"] == _sha256(created_bytes),
            "A new parent directory did not produce exact receipt-backed file bytes")
    runner.screenshots["new-directory-write"] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence["newDirectoryWrite"] = {
        "turnId": created["turnId"], "artifactId": created_artifact["artifactId"],
        "sha256": _sha256(created_bytes),
    }
    runner.assertions.append({"id": "G06-new-directory-write", "status": "pass"})
    _complete_scenario(runner, action_step="write_inside_new_parent_directory",
                       screenshot="new-directory-write")
    _begin_scenario(runner, "file-parent-failure")
    failed = runner.step(
        "verify_failed_write_does_not_publish_artifact",
        lambda: _send_and_read(
            runner,
            "只用 local_file_write 尝试把普通文本“测试”写到当前工作目录内的 "
            "items.csv/summary.md。items.csv 是原输入文件，不允许覆盖它；"
            "不要改路径、不要调用其他工具或重试。",
            "failed-write", wait_until, require, terminal_timeout=240,
        ),
    )
    [failed_call] = failed["readback"]["diagnostics"]["replay"]["toolCalls"]
    require(
        failed["conversationId"] == turn["conversationId"]
        and _native_file_bytes(runner, workspace / "items.csv") == inputs["items.csv"].encode()
        and failed_call["toolName"] == WRITE_TOOL and failed_call["status"] == FAILED
        and failed_call["targetDeviceId"] == device["device_id"] and not _artifact_rows(runner, failed)
        and runner.visible_element_state(f'[data-pt-agent-turn-artifacts="{failed["turnId"]}"]') is None,
        "The failed write did not stay out of the successful artifact collection",
    )
    failure_text = json.loads(failed_call["result"])["failure"]["message"]
    require("parent" in failure_text and "file" in failure_text,
            "A file-parent failure did not preserve the actionable original cause")
    visible_failure = _visible_write_failure(
        runner, failed["turnId"], failed_call["toolCallId"], failure_text, wait_until,
    )
    runner.dom_evidence["fileParentFailure"] = visible_failure
    runner.journey_evidence["failedWrite"] = {
        "turnId": failed["turnId"], "errorCode": failed_call["errorCode"],
        "reason": failure_text, "artifactCount": 0,
    }
    runner.screenshots["file-parent-failure"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "U03-truth", "status": "pass"})
    _complete_scenario(runner, action_step="verify_failed_write_does_not_publish_artifact",
                       screenshot="file-parent-failure")
