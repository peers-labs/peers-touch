"""One native startup Journey shared by development and formal Acceptance."""

from __future__ import annotations

import json
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

from selenium.webdriver.support.ui import WebDriverWait

from tooling.acceptance.core import AcceptanceGate, ActorRuntime, GateError, call_async_harness
from tooling.acceptance.drivers.native.runtime import NativeLaunchOptions
from tooling.acceptance.gates.chat.native_support import (
    DEV_ACCOUNT_PASSWORD,
    cleanup_preserving_primary_failure,
    selected_native_runtime,
)
from tooling.acceptance.gates.station_access.desktop_oauth_native_e2e import DesktopOAuthNativeGate


GATE_ID = "desktop-startup-motion-native-e2e"
READY = '[data-action-id="primary-nav.settings"]'
AUTH = '[data-ui-surface="auth"]'

# Observation only: no Store writes, event injection or production policy changes.
DOM_OBSERVER = Path(__file__).with_name("startup_observer.js").read_text()


def restore_observation_errors(rows: list[dict[str, Any]]) -> list[str]:
    errors = []
    if not rows or rows[0].get("ready"):
        errors.append("missing pre-ready document observation")
    if any(row.get("authVisible") for row in rows):
        errors.append("valid session painted an account gate")
    if not rows or any(not row.get("sameNode") or not row.get("sameRing")
                       or not row.get("sameLogo") or row.get("wordmark") for row in rows):
        errors.append("loading node, ring or original Logo replaced")
    painted = [row for row in rows if row.get("opacity", 0) > 0]
    if not painted or any(not row.get("logoLoaded") or row.get("logoSize") != [96, 96]
                          or not row.get("logoCenter")
                          or abs(row["logoCenter"][0] - row["width"] / 2) > 0.5
                          or abs(row["logoCenter"][1] - row["height"] / 2) > 0.5 for row in painted):
        errors.append("loading Logo not loaded and centered")
    released = [row for row in rows if row.get("opacity", 1) < 1]
    if not released or any(not row.get("ready") or row.get("readyFrames", 0) < 2 for row in released):
        errors.append("loading released before ready paint")
    return errors


class NativeFrameObservations:
    """Read Quartz outer frames before launch, including frames before WebDriver."""

    def __init__(self) -> None:
        self.phase = "initial"
        self.rows: list[dict[str, Any]] = []
        self.stop_event = threading.Event()
        self.error: str | None = None
        self.thread = threading.Thread(target=self._sample, daemon=True)

    def _sample(self) -> None:
        import Quartz

        started = time.monotonic()
        try:
            while not self.stop_event.is_set():
                for window in Quartz.CGWindowListCopyWindowInfo(
                    Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID,
                ) or []:
                    if window.get("kCGWindowLayer") == 0:
                        self.rows.append({
                            "t": time.monotonic() - started, "phase": self.phase,
                            "pid": window.get("kCGWindowOwnerPID"),
                            "bounds": dict(window.get("kCGWindowBounds") or {}),
                        })
                self.stop_event.wait(1 / 120)
        except Exception as error:
            self.error = str(error)

    def frames(self, phase: str, pid: int) -> list[dict[str, Any]]:
        if self.error:
            raise GateError(f"native frame observation failed: {self.error}")
        rows = [r for r in self.rows if r["phase"] == phase and r["pid"] == pid]
        if len(rows) < 3:
            raise GateError(f"native frame observation is missing: {phase}")
        return rows

    def stop(self) -> None:
        self.stop_event.set()
        self.thread.join(timeout=3)
        if self.thread.is_alive():
            raise GateError("native observation thread did not stop")


def center_error(rows: list[dict[str, Any]]) -> float:
    def center(row: dict[str, Any]) -> tuple[float, float]:
        b = row["bounds"]
        return b["X"] + b["Width"] / 2, b["Y"] + b["Height"] / 2

    anchor = center(rows[0])
    return max(max(abs(a-b) for a, b in zip(center(row), anchor)) for row in rows)


class StartupMotionGate(AcceptanceGate):
    gate_id = GATE_ID
    phase = "desktop-startup"
    bom = ("desktop-startup-motion",)
    spec = ("desktop-auth-anchored-startup",)

    def run(self) -> dict[str, Any]:
        selected = selected_native_runtime(self.gate_id)
        self.runtime_binding = selected.binding
        self.report.manifest = selected.manifest
        clients = selected.manifest.get("clients", [])
        if len(clients) != 1 or clients[0].get("id") != "alice":
            raise GateError("Startup Journey requires one isolated Alice native client")
        client = clients[0]
        frames = NativeFrameObservations()
        sessions = []
        results: dict[str, Any] = {}
        frames.thread.start()

        def wait_surface(session, selector: str) -> None:
            WebDriverWait(session.driver, 30, poll_frequency=0.05).until(
                lambda d: d.execute_script("""
                  return !!document.querySelector(arguments[0])
                    && Number(getComputedStyle(document.querySelector('#pt-boot-fallback')).opacity)<0.01;
                """, selector)
            )

        def geometry(session) -> dict[str, Any]:
            path = Path(session.storage_root) / "peers-touch/desktop/config/window/geometry.json"
            return json.loads(path.read_text())

        def refresh(session) -> None:
            # The embedded driver returns before navigation commits. Observe
            # document replacement before starting a script whose result lives
            # in that document; the marker changes no layout or product state.
            marker = str(time.monotonic_ns())
            session.execute_script(
                "document.documentElement.setAttribute('data-pt-observed-document', arguments[0])",
                marker,
            )
            session.driver.refresh()
            WebDriverWait(session.driver, 30, poll_frequency=0.05).until(
                lambda d: marker not in (source := d.page_source) and 'id="root"' in source
            )

        def save_json(name: str, value: Any) -> None:
            with tempfile.NamedTemporaryFile(suffix=".json", mode="w", delete=False) as file:
                json.dump(value, file)
                path = Path(file.name)
            try:
                self.report.add_evidence_file(name, path)
            finally:
                path.unlink(missing_ok=True)

        def record_motion(session, phase: str) -> list[dict[str, Any]]:
            rows = frames.frames(phase, session.process_id)
            error = center_error(rows)
            results[phase] = {"frames": len(rows), "centerErrorPoints": error}
            save_json(f"{phase}-native-frames", rows)
            scale = session.execute_script("return devicePixelRatio")
            self.assert_condition(f"{phase}_physical_center", error * scale <= 1.01,
                                  json.dumps(results[phase]))
            return rows

        def record_restore(session, phase: str) -> None:
            rows = session.execute_script("return window.__PT_WINDOW_OBSERVATIONS__ || []")
            save_json(f"{phase}-dom-frames", rows)
            errors = restore_observation_errors(rows)
            self.assert_condition(f"{phase}_loading_and_auth_paint", not errors, json.dumps(errors))

        def apply(session, surface: str, reduced: bool = False) -> None:
            session.invoke_app_result(
                f"native_window_apply_{surface}_surface",
                {"input": {"reducedMotion": reduced}},
            )

        def wait_native_size(session, width: float, height: float) -> None:
            start, phase = len(frames.rows), frames.phase
            WebDriverWait(session.driver, 5, poll_frequency=0.01).until(
                lambda _: any(
                    row["phase"] == phase and row["pid"] == session.process_id
                    and row["bounds"]["Width"] == width and row["bounds"]["Height"] == height
                    for row in frames.rows[start:]
                )
            )

        try:
            session = selected.binding.create_bound_session("alice")
            sessions.append(session)
            self.report.add_actor(ActorRuntime(
                name=client["actor"], runtime="native-tauri",
                port=session.port, gateway_port=session.gateway_port,
                profile=session.profile, storage_root=session.storage_root,
                pid=session.process_id,
            ))
            # The binding prepares the verified Station after launch. Reload
            # that fixture before the real first-use credential Journey starts.
            refresh(session)
            wait_surface(session, AUTH)
            frames.phase = "credential-submit"
            session.execute_script(DOM_OBSERVER)
            view = DesktopOAuthNativeGate.sign_in_with_password(
                session, "alice@p.t", DEV_ACCOUNT_PASSWORD,
                station_url=selected.manifest["services"]["station"]["endpoint"],
            )
            self.assert_condition("fresh_login_retains_pin_decision", view == "set-pin", view)
            wait_surface(session, '[data-ui-surface="auth"][data-view="set-pin"]')
            size = session.execute_script("return [innerWidth,innerHeight]")
            self.assert_condition("pin_decision_retains_compact_frame", size == [360, 640], str(size))
            self.save_screenshot(session, "pin-decision")
            frames.phase = "login-expand"
            session.execute_script(DOM_OBSERVER)
            session.semantic_click(session.find_element('[data-action-id="auth.skip-pin"]'))
            self.save_screenshot(session, "login-loading")
            wait_surface(session, READY)
            record_motion(session, "login-expand")
            dom = session.execute_script("return window.__PT_WINDOW_OBSERVATIONS__")
            save_json("login-dom-frames", dom)
            moving = [r for r in dom if r["width"] not in {360, 1200}]
            self.assert_condition("loading_covers_expansion",
                                  bool(moving) and all(r["opacity"] == 1 for r in moving))
            self.assert_condition("loading_node_and_ring_remain",
                                  all(r["sameNode"] and r["sameRing"] for r in dom))
            self.assert_condition("original_logo_remains_loaded_and_centered", bool(dom) and all(
                r["sameLogo"] and r["logoLoaded"] and not r["wordmark"]
                and r["logoSize"] == [96, 96] and r["logoCenter"]
                and abs(r["logoCenter"][0] - r["width"]/2) <= 0.5
                and abs(r["logoCenter"][1] - r["height"]/2) <= 0.5
                for r in dom
            ))
            times = [r["ringTime"] for r in dom if isinstance(r["ringTime"], (int, float))]
            self.assert_condition("loading_ring_phase_is_continuous",
                                  len(times) > 2 and max(times) > min(times)
                                  and all(b >= a for a, b in zip(times, times[1:])))
            offsets = [r["ringCenter"][1] - r["height"]/2 for r in dom if r["ringCenter"]]
            self.assert_condition("loading_layout_stays_centered",
                                  bool(offsets) and max(offsets)-min(offsets) <= 0.5
                                  and all(r["ringSize"] == [20, 20] for r in dom)
                                  and all(abs(offset - 74) <= 0.5 for offset in offsets)
                                  and all(abs(r["ringCenter"][0] - r["width"]/2) <= 0.5
                                          for r in dom if r["ringCenter"]))
            self.save_screenshot(session, "ready")

            # W3C window rect is physical on Retina. Derive scale from actual DOM.
            rect = session.driver.get_window_rect()
            size = session.execute_script("return [innerWidth,innerHeight]")
            ratio = rect["width"] / size[0]
            session.driver.set_window_rect(width=round(1100*ratio), height=round(760*ratio))
            WebDriverWait(
                session.driver, 5, poll_frequency=0.05,
                ignored_exceptions=(FileNotFoundError,),
            ).until(
                lambda _: geometry(session) == {"width": 1100.0, "height": 760.0}
            )
            remembered = geometry(session)
            self.assert_condition("user_size_is_remembered", remembered == {"width": 1100, "height": 760})
            session.stop(preserve_state=True)
            self.save_app_log(session, "first-login")
            frames.phase = "valid-session-cold"
            restored = selected.binding.create_bound_session(
                "alice", NativeLaunchOptions(restore_session=True),
            )
            sessions.append(restored)
            session = restored
            wait_surface(session, READY)
            rows = record_motion(session, "valid-session-cold")
            widths = [r["bounds"]["Width"] for r in rows]
            self.assert_condition("valid_session_restores_user_size",
                                  session.execute_script("return [innerWidth,innerHeight]") == [1100, 760])
            self.assert_condition("cold_restore_never_shrinks",
                                  all(b >= a-1 for a, b in zip(widths, widths[1:])))
            record_restore(session, "valid-session-cold")
            self.save_screenshot(session, "valid-session-cold")

            frames.phase = "renderer-reload"
            refresh(session)
            wait_surface(session, READY)
            rows = record_motion(session, "renderer-reload")
            self.assert_condition("reload_retains_ready_frame",
                                  all(r["bounds"]["Width"] == 1100 and r["bounds"]["Height"] == 760 for r in rows))
            record_restore(session, "renderer-reload")

            frames.phase = "repeated-retarget"
            session.driver.set_script_timeout(10)
            retarget = session.execute_async_script("""
              const done=arguments[arguments.length-1], invoke=window.__TAURI_INTERNALS__.invoke;
              const outcomes=[];
              let count=0;
              const timer=setInterval(()=>{
                const surface=count++ % 2 === 0 ? 'auth' : 'ready';
                outcomes.push(invoke('native_window_apply_'+surface+'_surface',
                  {input:{reducedMotion:false}}));
                if(count===20) {clearInterval(timer); Promise.all(outcomes).then(done);}
              },60);
            """)
            self.assert_condition("latest_retarget_settles", retarget[-1].get("ok") is True)
            record_motion(session, "repeated-retarget")
            self.assert_condition("retarget_keeps_user_memory", geometry(session) == remembered)

            frames.phase = "reduced-motion"
            wait_native_size(session, remembered["width"], remembered["height"])
            apply(session, "auth", True)
            wait_native_size(session, 360, 640)
            apply(session, "ready", True)
            wait_native_size(session, remembered["width"], remembered["height"])
            record_motion(session, "reduced-motion")
            self.assert_condition("reduced_motion_keeps_user_memory", geometry(session) == remembered)

            frames.phase = "logout"
            # Original public lifecycle entry: supporting setup for the auth return.
            call_async_harness(session, "sessionLogout", {}, namespace="chat")
            wait_surface(session, AUTH)
            record_motion(session, "logout")
            self.assert_condition("logout_returns_compact_gate",
                                  session.execute_script("return [innerWidth,innerHeight]") == [360, 640])
            self.assert_condition("logout_keeps_user_memory", geometry(session) == remembered)
            self.save_screenshot(session, "logout")
            self.save_dom(session, "logout")
            identity = selected.binding.binary_identity()
            self.assert_condition("native_runtime_is_source_bound",
                                  identity.get("sourceCommit") == selected.manifest["source"]["commit"])
        finally:
            def release() -> dict[str, Any]:
                errors = []
                try:
                    frames.stop()
                    if sessions:
                        self.save_app_log(sessions[-1], "startup-final")
                except Exception as error:
                    errors.append(str(error))
                for owned in reversed(sessions):
                    try:
                        owned.stop()
                    except Exception as error:
                        errors.append(str(error))
                cleanup = selected.binding.finalize_cleanup(sessions, {"alice": client})
                cleanup.setdefault("cleanupErrors", []).extend(errors)
                self.report.runtime["cleanup"] = cleanup
                self.assert_condition("native_runtime_cleanup",
                                      cleanup.get("portsReleased") is True
                                      and cleanup.get("processesReleased") is True
                                      and cleanup.get("storageReleased") is True
                                      and not cleanup.get("cleanupErrors"), json.dumps(cleanup))
                return cleanup

            cleanup_preserving_primary_failure(release, self.report, "startup Journey")
        return {"journey": "desktop-startup-continuity", "observations": results}


if __name__ == "__main__":
    raise SystemExit(StartupMotionGate().execute())
