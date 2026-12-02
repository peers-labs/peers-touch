"""Product diagnostics Journey, shared by development and formal Native gates."""
from __future__ import annotations

import json
import hashlib
import os
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any, Callable

from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

from tooling.acceptance.core import AcceptanceGate, GateError, load_runtime_manifest
from tooling.acceptance.drivers.native import resolve_native_desktop_runtime
from tooling.acceptance.drivers.native.runtime import NativeLaunchOptions


def export_bound_diagnostics(
    session: Any,
    binding: Any,
    source: Path,
    destination: Path,
    worktree: Path,
) -> dict[str, Any]:
    """Execute the product's short-lived export action using the bound image."""
    identity = binding.binary_identity()
    instances = json.loads(identity["instances"]) if "instances" in identity else [
        {"path": identity["path"], "sha256": identity["sha256"]}
    ]
    if len(instances) != 1:
        raise GateError("diagnostic export requires exactly one bound native image")
    image = Path(instances[0]["path"])
    if not image.is_absolute() or not image.resolve().is_relative_to(worktree.resolve()):
        raise GateError("diagnostic export image is outside the selected worktree")
    if hashlib.sha256(image.read_bytes()).hexdigest() != instances[0]["sha256"]:
        raise GateError("diagnostic export image changed")
    manifest = json.loads((source / "manifest.json").read_text())
    if manifest.get("pid") != session.process_id:
        raise GateError("saved diagnostic run belongs to another process")
    before = identity
    completed = subprocess.run(
        [str(image), "--diagnostics-export", str(source), str(destination)],
        cwd=worktree,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    process_completed_at = time.monotonic()
    if completed.returncode != 0:
        raise GateError(f"same-image offline export failed: {completed.stderr[:1000]}")
    if binding.binary_identity() != before:
        raise GateError("source/image identity changed during diagnostic export")
    if hashlib.sha256(image.read_bytes()).hexdigest() != instances[0]["sha256"]:
        raise GateError("diagnostic export image bytes changed during export")
    result = json.loads(completed.stdout)
    records = []
    for path in destination.glob("timeline-*.jsonl"):
        # A live writer can leave a final incomplete line; preserve it as an
        # explicit export limitation rather than inventing a missing event.
        for line in path.read_text().splitlines():
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                result.setdefault("readGaps", []).append({"file": path.name, "reason": "partial_line"})
    records.sort(key=lambda row: row.get("monotonicMs", 0))
    native_samples = {path.name: path.read_text() for path in destination.glob("native-stack-*.txt")}
    return {"manifest": result, "records": records, "nativeSamples": native_samples, "sameExecutable": True,
            "binary": instances[0], "exportProcessExited": True,
            "exportProcessCompletedMonotonic": process_completed_at}


def verify_runtime_diagnostics(
    session: Any,
    capture: Callable[[str], Any],
    offline_export: Callable[[Path], dict[str, Any]],
) -> dict[str, Any]:
    """Attach only. The runtime owner supplies same-executable offline export."""
    driver = session.driver
    driver.set_script_timeout(15)

    def invoke(command: str, args: dict[str, Any] | None = None) -> Any:
        result = session.execute_async_script(
            """const done=arguments[arguments.length-1];
            window.__TAURI_INTERNALS__.invoke(arguments[0],arguments[1]||{})
              .then(value=>done({ok:true,value}),error=>done({ok:false,error:String(error)}));""",
            command, args,
        )
        if result.get("ok") is not True:
            raise GateError(f"diagnostic command failed: {command}: {result}")
        return result["value"]

    def require(condition: bool, message: str) -> None:
        if not condition:
            raise GateError(message)

    initial = invoke("runtime_diagnostics_status")
    require(initial["state"] == "ACTIVE", f"collector unavailable: {initial}")
    original_mode = initial["mode"]
    try:
        invoke("runtime_diagnostics_set_mode", {"detailed": True})
        WebDriverWait(driver, 15).until(
            lambda d: d.find_elements(By.CSS_SELECTOR, 'button[aria-label="Language"]')
        )
        button = driver.find_element(By.CSS_SELECTOR, 'button[aria-label="Language"]')
        ActionChains(driver, duration=0).move_to_element(button).click().perform()
        visible_before = capture("diagnostics-before-fault")
        # Malformed discovery exercises a real control and typed command without
        # modifying a Station or account. The input must never enter diagnostics.
        button.click()
        setup_opened = not driver.find_elements(By.CSS_SELECTOR, '[data-pt-station-setup] input')
        if setup_opened:
            session.semantic_click(session.find_element('[data-action-id="auth.station.open"]', 15))
        field = WebDriverWait(driver, 15).until(
            lambda d: next((item for item in d.find_elements(
                By.CSS_SELECTOR, '[data-pt-station-setup] input') if item.is_displayed()), None)
        )
        field.send_keys("diagnostic-private-input")
        driver.find_element(By.CSS_SELECTOR, '[data-action-id="auth.station.add"]').click()
        if setup_opened:
            session.semantic_click(session.find_element('[data-action-id="auth.station.back"]', 15))
        def ready_for_fault(_: Any) -> dict[str, Any] | bool:
            observation = invoke("runtime_diagnostics_status")["observation"]
            return observation if (
                observation["jsVisible"] and observation["jsAckAgeMs"] < 1500
                and observation["mainAckAgeMs"] < 1500
            ) else False

        before_fault = WebDriverWait(driver, 15).until(ready_for_fault)
        # A single source-bound instance is deliberately blocked. The product
        # observer and platform sampler remain outside the blocked main queue.
        # Keep the fault active beyond the 3s detector threshold plus macOS
        # sample startup/sampling. The application-stack oracle stays strict.
        probe = invoke("acceptance_runtime_diagnostics_probe", {"kind": "main", "delayMs": 8000})
        require(probe.get("completed") is True, f"native fault did not recover: {probe}")
        after_fault = invoke("runtime_diagnostics_status")["observation"]
        WebDriverWait(driver, 5).until(
            lambda _: invoke("runtime_diagnostics_status")["observation"]["mainAckAgeMs"] < 1_500
        )
        WebDriverWait(driver, 12).until(
            lambda _: not invoke("runtime_diagnostics_status")["observation"]["nativeSamplingPending"]
        )
        def recorded_main_recovery(_: Any) -> bool:
            # Fresh acknowledgements can precede the observer's next tick.
            # Wait for its persisted transition for this declared fault.
            invoke("runtime_diagnostics_flush")
            timeline = []
            for path in Path(initial["directory"]).glob("timeline-*.jsonl"):
                for line in path.read_text().splitlines():
                    try:
                        timeline.append(json.loads(line))
                    except json.JSONDecodeError:
                        continue  # A live writer may have an incomplete final line.
            faults = [row["monotonicMs"] for row in timeline
                      if row.get("kind") == "acceptance_fault"
                      and row.get("fields", {}).get("kind") == "main_queue"]
            return bool(faults) and any(
                row.get("kind") == "response_recovered"
                and row.get("monotonicMs", 0) > max(faults)
                and row.get("fields", {}).get("mainAckAgeMs", 9999) < 1500
                and row.get("fields", {}).get("jsAckAgeMs", 9999) < 1500
                for row in timeline)

        WebDriverWait(driver, 5).until(
            recorded_main_recovery, "observer did not persist this main-queue fault's recovery")
        invoke("acceptance_runtime_diagnostics_probe", {"kind": "panic", "delayMs": 0})
        invoke("runtime_diagnostics_flush")
        exported = offline_export(Path(initial["directory"]))
        records = exported.get("records", [])
        stalls = [row for row in records if row.get("kind") == "suspected_stall"]
        captures = [row for row in records if row.get("kind") == "native_stack_capture"]
        require(bool(stalls), f"independent observer missed main stall: before={before_fault}, after={after_fault}")
        require(any(row["fields"].get("state") == "CAPTURED" for row in captures),
                f"native stack capture missing or failed: {captures}")
        require(any("acceptance_runtime_diagnostics_probe" in text
                    for text in exported["nativeSamples"].values()),
                "native sample did not retain the fault's application stack")
        require(any(row.get("kind") == "sdk_error" and row["fields"].get("source") == "panic"
                    and row["fields"].get("level") == "Fatal" for row in records),
                "caught panic produced no local SDK record")
        require(any(row.get("kind") == "interaction"
                    and row["fields"].get("action") == "language.switch" for row in records),
                "real menu action produced no persisted interaction")
        require(any(row.get("kind") == "response_recovered" for row in records),
                "observer did not record recovered response")
        operations = {row["fields"].get("operationId") for row in records
                      if row.get("kind") == "interaction"
                      and row["fields"].get("action") == "auth.station.add"}
        commands = [row for row in records if row.get("kind") == "command_started"
                    and row["fields"].get("command") == "station_add"
                    and row["fields"].get("operationId") in operations]
        require(bool(commands), "native Station-add action was not linked to its typed command")
        command = commands[-1]["fields"]
        for kind in ("native_command_admitted", "command_completed"):
            require(any(row.get("kind") == kind
                        and row["fields"].get("commandId") == command["commandId"]
                        and row["fields"].get("operationId") == command["operationId"] for row in records),
                    f"original operation lost its {kind} correlation")
        require(exported.get("sameExecutable") is True, "offline export source identity missing")
        require("acceptance-diagnostic-private-value" not in json.dumps(exported)
                and "diagnostic-private-input" not in json.dumps(exported),
                "SDK diagnostic leaked panic message")
        # Native input is exercised again after recovery.
        button = driver.find_element(By.CSS_SELECTOR, 'button[aria-label="Language"]')
        ActionChains(driver, duration=0).move_to_element(button).click().perform()
        visible_after = capture("diagnostics-after-recovery")
        # A JS long task executes in the owned content process. The exporter
        # reads already-saved native records while no WebView script can run.
        invoke("acceptance_runtime_diagnostics_probe", {"kind": "js", "delayMs": 0})
        fault_scheduled_at = time.monotonic()
        session.execute_script("""
            window.__diagnosticFaultFinished = false;
            setTimeout(() => {
              const until = performance.now() + 5000;
              while (performance.now() < until) {}
              window.__diagnosticFaultFinished = true;
            }, 100);
        """)
        time.sleep(3.8)
        during_js_fault = offline_export(Path(initial["directory"]))
        export_completed_ms = (during_js_fault["exportProcessCompletedMonotonic"] - fault_scheduled_at) * 1000
        require(export_completed_ms < 5000,
                f"offline export completed after the bounded JS stall window: {export_completed_ms}ms")
        during_js_fault["completedWithinFaultMs"] = export_completed_ms
        js_stalls = [row for row in during_js_fault["records"]
                     if row.get("kind") == "suspected_stall"
                     and row["monotonicMs"] > stalls[-1]["monotonicMs"]]
        require(any(row["fields"].get("jsAckAgeMs", 0) > 3000
                    and row["fields"].get("mainAckAgeMs", 9999) < 1500 for row in js_stalls),
                "offline export during JS stall did not preserve independent native observation")
        require(session.execute_script("return window.__diagnosticFaultFinished") is True,
                "bounded JS fault did not recover")
        invoke("runtime_diagnostics_flush")
        invoke("acceptance_runtime_diagnostics_probe", {"kind": "resume", "delayMs": 0})
        final = invoke("runtime_diagnostics_status")
        require(final["cloudUpload"] is False and final["minidump"] == "DISABLED",
                "diagnostic policy did not retain local-only defaults")
        require(final["observation"]["mainAckAgeMs"] < 1_500
                and final["observation"]["resumeGraceMs"] == 8_000,
                "resume did not reset the observation window")
        return {"initial": initial, "final": final, "export": exported,
                "jsFaultExport": during_js_fault, "commandCorrelation": command,
                "before": visible_before, "after": visible_after,
                "limits": ["WebView-internal-stack-unavailable", "not-physical-input-proof"]}
    finally:
        invoke("runtime_diagnostics_set_mode", {"detailed": original_mode == "detailed"})


class RuntimeDiagnosticsGate(AcceptanceGate):
    gate_id = "desktop-runtime-diagnostics-native-e2e"
    phase = "desktop-runtime-diagnostics"
    spec = ("local-runtime-diagnostics",)

    def run(self) -> dict[str, Any]:
        raw_manifest = os.environ.get("PT_ACCEPTANCE_RUNTIME_MANIFEST", "")
        cell_id = os.environ.get("PT_ACCEPTANCE_RUNTIME_CELL", "")
        if not raw_manifest or cell_id != "desktop-macos-native":
            raise GateError("diagnostics proof requires an owned Native runtime cell")
        manifest = load_runtime_manifest(Path(raw_manifest), self.gate_id)
        if manifest.get("environmentId") != "desktop-runtime-diagnostics-native":
            raise GateError("diagnostics requires its unauthenticated native environment")
        clients = manifest.get("clients", [])
        if len(clients) != 1 or clients[0].get("id") != "alice":
            raise GateError("diagnostics requires one owned Native Desktop client")
        source = manifest.get("source", {})
        if not source.get("commit"):
            raise GateError("diagnostics source commit is missing")
        binding = resolve_native_desktop_runtime(cell_id, gate_id=self.gate_id,
                                                source_commit=source["commit"])
        binding.set_runtime_manifest(manifest)
        self.report.manifest = manifest
        self.runtime_binding = binding
        session = binding.create_bound_session(
            "alice", NativeLaunchOptions(window_slot=0, window_count=1)
        )
        try:
            with tempfile.TemporaryDirectory(prefix="peers-diagnostics-evidence-") as temporary:
                export_index = 0

                def export(source: Path) -> dict[str, Any]:
                    nonlocal export_index
                    export_index += 1
                    destination = Path(temporary) / f"export-{export_index}"
                    result = export_bound_diagnostics(
                        session, binding, source, destination,
                        Path(clients[0]["worktree"]),
                    )
                    result["artifacts"] = {
                        path.name: self.report.add_evidence_file(
                            f"diagnostics-{export_index}-{path.stem}", path,
                            destination_dir=self.evidence_dir,
                        )
                        for path in destination.iterdir() if path.is_file()
                    }
                    return result

                result = verify_runtime_diagnostics(
                    session, lambda name: self.save_screenshot(session, name), export,
                )
                self.assert_condition("independent_stall_observation", True)
                self.assert_condition("local_sdk_panic_capture", True)
                self.assert_condition("bounded_same_image_export", result["export"]["exportProcessExited"])
                result["runtimeCell"] = binding.runtime_identity()
                return result
        finally:
            session.stop()
            cleanup = binding.finalize_cleanup((session,), {"alice": clients[0]})
            self.assert_condition(
                "native_runtime_cleanup",
                cleanup.get("portsReleased") is True
                and cleanup.get("processesReleased") is True
                and cleanup.get("storageReleased") is True
                and not cleanup.get("cleanupErrors"),
                json.dumps(cleanup, sort_keys=True),
            )


if __name__ == "__main__":
    raise SystemExit(RuntimeDiagnosticsGate().execute())
