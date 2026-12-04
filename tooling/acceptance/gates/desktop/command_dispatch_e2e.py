"""Native application IPC responsiveness; shared by development and Acceptance."""

from __future__ import annotations

import json
import time
from typing import Any, Callable

from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

from tooling.acceptance.core import AcceptanceGate, GateError
from tooling.acceptance.drivers.native.runtime import NativeLaunchOptions
from tooling.acceptance.gates.chat.native_support import selected_native_runtime


GATE_ID = "desktop-command-dispatch-native-e2e"
LANGUAGE_BUTTON = 'button[aria-label="Language"]'


def verify_command_dispatch(
    session: Any,
    capture_pending: Callable[[], Any],
) -> dict[str, Any]:
    """Attach to an already owned native session; never build, launch or log in."""
    driver = session.driver
    driver.set_script_timeout(8)
    result: dict[str, Any] = {}

    def invoke(command: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
        return session.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1] || {})
              .then(value => done({ok:true,value}),
                    error => done({ok:false,error:String(error)}));
            """,
            command,
            args,
        )

    def require(condition: bool, message: str) -> None:
        if not condition:
            raise GateError(message)

    def click_language() -> None:
        element = driver.find_element(By.CSS_SELECTOR, LANGUAGE_BUTTON)
        ActionChains(driver, duration=0).move_to_element(element).click().perform()

    WebDriverWait(driver, 15).until(
        lambda d: d.find_elements(By.CSS_SELECTOR, LANGUAGE_BUTTON)
    )
    if driver.find_element(By.CSS_SELECTOR, LANGUAGE_BUTTON).get_attribute("aria-expanded") == "true":
        click_language()
    try:
        started = time.monotonic()
        session.execute_script(
            """
            window.__PT_DISPATCH_WAIT__ = {settled:false};
            window.__TAURI_INTERNALS__.invoke('acceptance_command_dispatch_probe',{delayMs:3000})
              .then(value => Object.assign(window.__PT_DISPATCH_WAIT__,{settled:true,value}),
                    error => Object.assign(window.__PT_DISPATCH_WAIT__,{settled:true,error:String(error)}));
            """
        )
        independent = invoke("meta_contract_version")
        result["independentCommandMs"] = round((time.monotonic() - started) * 1000)
        require(independent.get("ok") is True and result["independentCommandMs"] < 1000,
                f"independent IPC waited behind slow work: {independent}")
        require(session.execute_script("return !window.__PT_DISPATCH_WAIT__.settled"),
                "slow command was not pending during independent IPC")
        clicked = time.monotonic()
        click_language()
        WebDriverWait(driver, 1, poll_frequency=0.05).until(
            lambda d: d.execute_script(
                "return document.querySelector('button[aria-label=Language]').getAttribute('aria-expanded')==='true' && document.body.innerText.includes('简体中文')"
            )
        )
        result["uiMenuResponseMs"] = round((time.monotonic() - clicked) * 1000)
        require(session.execute_script("return !window.__PT_DISPATCH_WAIT__.settled"),
                "UI interaction did not finish while the slow command was pending")
        result["pendingScreenshot"] = capture_pending()
        slow = WebDriverWait(driver, 5, poll_frequency=0.05).until(
            lambda d: d.execute_script(
                "return window.__PT_DISPATCH_WAIT__.settled ? window.__PT_DISPATCH_WAIT__ : null"
            )
        )
        require(slow.get("value") == {"completed": True, "onMainThread": False},
                f"synchronous wait ran on the native main thread or failed: {slow}")
        result["backgroundExecution"] = True
        geometry = invoke("native_window_apply_auth_surface", {"input": {"reducedMotion": False}})
        require(geometry.get("ok") is True and geometry.get("value", {}).get("ok") is True,
                f"native geometry failed after background dispatch: {geometry}")
        result["nativeGeometry"] = geometry["value"]
        unknown = invoke("acceptance_nonexistent_dispatch_command")
        require(unknown == {
            "ok": False, "error": "Command acceptance_nonexistent_dispatch_command not found"
        }, f"unknown command did not retain its terminal rejection: {unknown}")
        invalid = invoke("acceptance_command_dispatch_probe", {"delayMs": "invalid"})
        require(invalid.get("ok") is False, "malformed argument was not rejected")
        bounded = invoke("acceptance_command_dispatch_probe", {"delayMs": 3001})
        require(bounded.get("ok") is False, "probe admitted an unbounded wait")
        result["terminalErrors"] = True
        return result
    finally:
        session.execute_script("delete window.__PT_DISPATCH_WAIT__")
        if driver.find_element(By.CSS_SELECTOR, LANGUAGE_BUTTON).get_attribute("aria-expanded") == "true":
            click_language()


class CommandDispatchGate(AcceptanceGate):
    gate_id = GATE_ID
    phase = "desktop-command-dispatch"
    spec = ("desktop-ipc-background-execution",)

    def run(self) -> dict[str, Any]:
        selected = selected_native_runtime(self.gate_id)
        if selected is None:
            raise GateError("command dispatch proof requires an owned Native runtime cell")
        clients = selected.manifest.get("clients", [])
        if len(clients) != 1 or clients[0].get("id") != "alice":
            raise GateError("command dispatch proof requires one Native Desktop client")
        self.report.manifest = selected.manifest
        session = selected.binding.create_bound_session(
            "alice", NativeLaunchOptions(window_slot=0, window_count=1)
        )
        try:
            result = verify_command_dispatch(
                session, lambda: self.save_screenshot(session, "command-dispatch-pending")
            )
            result["dom"] = self.save_dom(session, "command-dispatch")
            result["runtimeCell"] = selected.binding.runtime_identity()
            self.assert_condition("background_command_execution", result["backgroundExecution"])
            self.assert_condition("independent_ipc_response", result["independentCommandMs"] < 1000)
            self.assert_condition("ui_response_while_ipc_pending", result["uiMenuResponseMs"] < 1000)
            self.assert_condition("terminal_ipc_errors", result["terminalErrors"])
            return result
        finally:
            session.stop()
            cleanup = selected.binding.finalize_cleanup((session,), {"alice": clients[0]})
            self.assert_condition(
                "native_runtime_cleanup",
                cleanup.get("portsReleased") is True
                and cleanup.get("processesReleased") is True
                and cleanup.get("storageReleased") is True
                and not cleanup.get("cleanupErrors"),
                json.dumps(cleanup, sort_keys=True),
            )


if __name__ == "__main__":
    raise SystemExit(CommandDispatchGate().execute())
