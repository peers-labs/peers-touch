#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core import (  # noqa: E402
    AcceptanceGate, ArtifactRef, BlockedError, EvidenceStore, GateError,
    call_async_harness, load_runtime_manifest,
)
from tooling.acceptance.drivers.native import resolve_native_desktop_runtime  # noqa: E402
from tooling.acceptance.drivers.native.runtime import NativeLaunchOptions  # noqa: E402
from tooling.acceptance.gates.chat.native_support import (  # noqa: E402
    DEV_ACCOUNT_PASSWORD, NativeClientLifecycleLedger,
    native_runtime_source_identity, read_station_version,
)


class AppletLifecycleSmoothnessGate(AcceptanceGate):
    gate_id = "applet-desktop-lifecycle-smoothness"

    def run(self) -> dict[str, Any]:
        with tempfile.TemporaryDirectory(prefix="peers-applet-lifecycle-") as output:
            return self.run_source_gate(Path(output))

    def run_source_gate(self, output: Path) -> dict[str, Any]:
        completed = subprocess.run(
            ["pnpm", "applet:desktop-lifecycle-smoothness-gate"],
            cwd=REPO_ROOT,
            env={**os.environ, "PT_APPLET_LIFECYCLE_EVIDENCE_DIR": str(output)},
            text=True,
            capture_output=True,
            timeout=600,
        )
        log = output / "source-command.log"
        log.write_text(completed.stdout + completed.stderr, encoding="utf-8")
        self.report.add_evidence_file("source-command-log", log)
        if completed.returncode != 0:
            detail = (completed.stdout + completed.stderr)[-4000:]
            raise GateError(f"Applet MJS lifecycle gate failed: {detail}")
        source_json = output / "lifecycle-smoothness-gate.json"
        source_markdown = output / "lifecycle-smoothness-gate.md"
        if not source_json.exists():
            raise GateError(f"Applet MJS gate did not emit source evidence: {source_json}")

        source = json.loads(source_json.read_text(encoding="utf-8"))
        if source.get("status") != "PASS":
            raise GateError(f"Applet source evidence is not PASS: {source.get('status')}")

        checks = source.get("checks")
        self.assert_condition("source-checks-present", isinstance(checks, list) and bool(checks))
        for check in checks:
            name = str(check.get("id") or "unnamed-check")
            passed = check.get("status") == "PASS"
            self.assert_condition(name, passed, str(check.get("message") or ""))

        self.report.add_evidence_file("source-json", source_json)
        if source_markdown.exists():
            self.report.add_evidence_file("source-markdown", source_markdown)

        return {
            "evidence_class": source.get("evidenceClass"),
            "source_gate": source.get("gate"),
            "source_commands": source.get("commands", []),
            "proven_scope": source.get("provenScope", []),
            "unproven_scope": source.get("unprovenScope", []),
        }


class NativeAppletLifecycleSmoothnessGate(AcceptanceGate):
    """Observe the existing lifecycle Feature in the real development shell."""

    gate_id = "applet-desktop-lifecycle-native-e2e"

    def wait(self, probe, label: str, timeout: float = 30):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            value = probe()
            if value:
                return value
            time.sleep(0.1)
        raise GateError(f"Timed out waiting for {label}")

    def observe(self, session, applet_id: str) -> dict[str, Any]:
        result = session.driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            import('/src/applet/lifecycleObservation.ts')
              .then(module => module.observeAppletLifecycle(arguments[0]))
              .then(done, error => done({error: String(error)}));
            """,
            applet_id,
        )
        if not isinstance(result, dict) or result.get("error"):
            raise GateError(f"Original Applet runtime observation failed: {result}")
        return result

    def window_visibility(self, session, action: str) -> bool:
        if action not in {"hide", "show", "is_visible"}:
            raise GateError("Unsupported native window visibility operation")
        result = session.driver.execute_async_script(
            """
            const action = arguments[0], done = arguments[arguments.length - 1];
            const owner = window.__TAURI_INTERNALS__;
            const label = owner.metadata.currentWindow.label;
            owner.invoke('plugin:window|' + action, {label})
              .then(() => owner.invoke('plugin:window|is_visible', {label}))
              .then(visible => done({visible}), error => done({error: String(error)}));
            """,
            action,
        )
        if not isinstance(result, dict) or result.get("error") or not isinstance(result.get("visible"), bool):
            raise GateError(f"Native window owner failed {action}: {result}")
        return result["visible"]

    def journey(self, session, binding) -> dict[str, Any]:
        primary, secondary = "hello-lynx", "peers.note"
        session.execute_script("location.hash = '#/applets'")
        self.wait(lambda: session.find_elements(f'[data-applet-open="{primary}"]'), "two installed applets")
        self.assert_condition("two_non_ai_launch_targets", bool(session.find_elements(f'[data-applet-open="{secondary}"]')))
        session.find_element(f'[data-applet-open="{primary}"]', 30).click()
        opened = self.wait(
            lambda: (state if (state := self.observe(session, primary))["hostVisible"] and state["rendered"] and state["loaded"] else None),
            "rendered A capability session",
        )
        self.save_screenshot(session, "applet-A-rendered")
        session.execute_script("location.hash = '#/applets'")
        self.wait(lambda: session.find_elements(f'[data-applet-open="{secondary}"]'), "current B launcher tile")
        session.find_element(f'[data-applet-open="{secondary}"]', 30).click()
        second = self.wait(
            lambda: (state if (state := self.observe(session, secondary))["hostVisible"] and state["rendered"] and state["loaded"] else None),
            "rendered B capability session",
        )
        hidden = self.observe(session, primary)
        self.assert_condition(
            "A_retained_while_B_visible",
            hidden["state"] == "hidden-warm" and hidden["loaded"] and hidden["hostPresent"]
            and not hidden["hostVisible"] and bool(opened["sessionFingerprint"])
            and hidden["sessionFingerprint"] == opened["sessionFingerprint"],
        )
        self.save_screenshot(session, "applet-B-A-retained")
        buttons = session.find_elements(f'[data-applet-runtime="{secondary}"] button')
        close = next((button for button in buttons if "close" in button.text.lower() or "关闭" in button.text), None)
        if close is None:
            raise GateError("B's visible shell has no close control")
        close.click()
        self.wait(lambda: str(session.get_current_url()).endswith("#/applets"), "close-to-launcher")
        closed = self.wait(
            lambda: (state if not (state := self.observe(session, secondary))["state"] and not state["loaded"] and not state["hostPresent"] and not state["sessionFingerprint"] else None),
            "B registry, capability session and surface release",
        )
        self.assert_condition("B_released_after_close", not closed["loaded"] and not closed["hostPresent"])
        self.save_screenshot(session, "applet-close-to-launcher")
        # Hide/show the selected native window through Tauri's original owner.
        # This changes real visibility without synthetic DOM events or focus.
        self.assert_condition("native_window_visible_before_wakeup", self.window_visibility(session, "is_visible"))
        session.execute_script("""
            window.__PT_APPLET_VISIBILITY_EVENTS__ = [];
            document.addEventListener('visibilitychange', () => {
              window.__PT_APPLET_VISIBILITY_EVENTS__.push(document.visibilityState);
            });
        """)
        self.assert_condition("native_window_hidden", self.window_visibility(session, "hide") is False)
        self.wait(lambda: session.execute_script("return document.visibilityState === 'hidden'"), "native hidden event")
        self.assert_condition("native_window_shown", self.window_visibility(session, "show") is True)
        self.wait(lambda: session.execute_script("return document.visibilityState === 'visible'"), "native wakeup event")
        self.wait(lambda: session.find_elements(f'[data-applet-open="{secondary}"]'), "launcher after native wakeup")
        retained = self.observe(session, primary)
        visibility_events = session.execute_script("return window.__PT_APPLET_VISIBILITY_EVENTS__")
        self.assert_condition("real_native_wakeup_observed", isinstance(visibility_events, list)
                              and "hidden" in visibility_events and visibility_events[-1] == "visible")
        tiles = session.find_elements("[data-applet-open]")
        self.assert_condition("wakeup_retains_A_session", retained["loaded"] and retained["sessionFingerprint"] == opened["sessionFingerprint"])
        self.assert_condition("wakeup_keeps_launcher_content", len(tiles) >= 2 and not bool(session.execute_script(
            "return Boolean(document.querySelector('.ant-spin-spinning')) && !document.querySelector('[data-applet-open]')"
        )))
        self.save_screenshot(session, "applet-native-wakeup")
        return {"primaryOpened": opened, "primaryHidden": hidden, "secondaryOpened": second,
                "secondaryClosed": closed, "primaryRetained": retained, "nativeVisibilityEvents": visibility_events}

    def run(self) -> dict[str, Any]:
        manifest = load_runtime_manifest(Path(os.environ["PT_ACCEPTANCE_RUNTIME_MANIFEST"]), self.gate_id)
        source = manifest["source"]
        if os.environ.get("PT_ACCEPTANCE_NATIVE_DEV") != "1":
            raise BlockedError(reason="This Feature requires the original make desktop development shell",
                               resource="applet-lifecycle:development-shell")
        binding = resolve_native_desktop_runtime(
            os.environ["PT_ACCEPTANCE_RUNTIME_CELL"], gate_id=self.gate_id,
            source_commit=source["commit"],
        )
        binding.set_runtime_manifest(manifest)
        self.report.manifest = manifest
        actors = EvidenceStore.from_environment(repo_root=REPO_ROOT, worktree=REPO_ROOT).read_json(
            ArtifactRef.from_dict(manifest["actorManifest"]),
        )
        actor = next(item for item in actors["actors"] if item["role"] == "alice")
        client_spec = next(item for item in manifest["clients"] if item["id"] == "alice")
        ledger = NativeClientLifecycleLedger()
        session = None
        try:
            session = binding.create_bound_session("alice", NativeLaunchOptions(window_slot=0, window_count=1))
            ledger.register(session, actor["ptid"])
            ledger.mark_live(session)
            login = call_async_harness(session, "loginWithPassword", {
                "account": actor["accountRef"].removeprefix("station-account:"),
                "password": DEV_ACCOUNT_PASSWORD,
            }, namespace="chat", script_timeout=30)
            self.assert_condition("native_actor_authenticated", isinstance(login, dict) and login.get("authenticated") is True)
            ledger.mark_authenticated(session)
            self.wait(lambda: session.find_elements("[data-pt-primary-nav]"), "authenticated Desktop shell")
            station = manifest["services"][client_spec["service_bindings"]["station"]["service_id"]]
            identity = native_runtime_source_identity(
                gate_id=self.gate_id, manifest=manifest, runtime_binding=binding,
                station_live=read_station_version(station["endpoint"]),
            )
            return {"environment": manifest["environmentId"], "sourceIdentity": identity,
                    "journey": self.journey(session, binding)}
        finally:
            errors = ledger.release_all()
            if session is not None:
                cleanup = binding.finalize_cleanup((session,), {"alice": client_spec})
                self.assert_condition("owned_runtime_released", not errors and cleanup.get("portsReleased") is True
                                      and cleanup.get("processesReleased") is True and cleanup.get("storageReleased") is True
                                      and not cleanup.get("cleanupErrors"), json.dumps(cleanup))


def main() -> int:
    gate = NativeAppletLifecycleSmoothnessGate if "--native" in sys.argv else AppletLifecycleSmoothnessGate
    return gate().execute()


if __name__ == "__main__":
    raise SystemExit(main())
