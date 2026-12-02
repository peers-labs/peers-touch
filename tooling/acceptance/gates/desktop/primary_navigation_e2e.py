#!/usr/bin/env python3
"""Prove Desktop navigation ownership in a Native Tauri process."""

from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path
from typing import Any

from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait

from tooling.acceptance.core import (
    AcceptanceGate,
    ArtifactRef,
    EvidenceStore,
    GateError,
    REPORTS_DIR,
    call_async_harness,
    load_runtime_manifest,
)
from tooling.acceptance.drivers.native import (
    MouseAction,
    NativeInputMode,
    NativeKey,
    resolve_native_desktop_runtime,
)
from tooling.acceptance.drivers.native.runtime import NativeLaunchOptions
from tooling.acceptance.drivers.tauri import TauriSession
from tooling.acceptance.gates.chat.native_support import DEV_ACCOUNT_PASSWORD
from tooling.acceptance.gates.desktop.settings_surface import observe_settings
from tooling.acceptance.gates.desktop.settings_effects import verify_account_settings
from tooling.acceptance.gates.desktop.settings_preferences import verify_local_preferences, verify_logs_page


REPO_ROOT = Path(__file__).resolve().parents[4]
GATE_ID = "desktop-primary-navigation-e2e"
CLIENT_ID = "alice"
ENVIRONMENT_ID = "desktop-primary-navigation-native"
REPORT_PATH = REPORTS_DIR / f"{GATE_ID}.json"
EVIDENCE_DIR = REPORTS_DIR / "evidence" / GATE_ID


class DesktopPrimaryNavigationGate(AcceptanceGate):
    gate_id = GATE_ID
    phase = "DPNC-J01"
    bom = ("DPNC-01-DESKTOP-CUTOVER",)
    spec = ("DPNC-D01", "DPNC-D02")
    report_path = REPORT_PATH
    evidence_dir = EVIDENCE_DIR

    def __init__(self) -> None:
        super().__init__()
        manifest_path = os.environ.get(
            "PT_ACCEPTANCE_RUNTIME_MANIFEST",
            "",
        ).strip()
        if not manifest_path:
            raise GateError("PT_ACCEPTANCE_RUNTIME_MANIFEST is required")
        self.manifest = load_runtime_manifest(
            Path(manifest_path),
            self.gate_id,
        )
        if self.manifest.get("environmentId") != ENVIRONMENT_ID:
            raise GateError(
                "Desktop navigation requires the native environment"
            )
        clients = self.manifest.get("clients")
        if (
            not isinstance(clients, list)
            or len(clients) != 1
            or clients[0].get("id") != CLIENT_ID
            or clients[0].get("runtime") != "native-tauri"
        ):
            raise GateError(
                "Desktop navigation requires one Native Tauri client"
            )
        source = self.manifest.get("source")
        if (
            not isinstance(source, dict)
            or source.get("workspaceDigest") != "clean"
            or not source.get("commit")
        ):
            raise GateError(
                "Desktop navigation native proof requires clean source"
            )
        cell_id = os.environ.get(
            "PT_ACCEPTANCE_RUNTIME_CELL",
            "",
        ).strip()
        if cell_id != "desktop-macos-native":
            raise GateError(
                "Desktop navigation requires desktop-macos-native"
            )
        self.client_spec = clients[0]
        self.runtime_binding = resolve_native_desktop_runtime(
            cell_id,
            gate_id=self.gate_id,
            source_commit=str(source["commit"]),
        )
        self.runtime_binding.set_runtime_manifest(self.manifest)
        self.input_mode = self.runtime_binding.input_mode
        self.actor = self._load_actor()
        self.report.manifest = self.manifest
        self.report.runtime["desktopInputMode"] = self.input_mode.value

    def _load_actor(self) -> dict[str, Any]:
        actor_ref = self.manifest.get("actorManifest")
        if not isinstance(actor_ref, dict):
            raise GateError(
                "Desktop navigation runtime omitted actorManifest"
            )
        actors = EvidenceStore.from_environment(
            repo_root=REPO_ROOT,
            worktree=REPO_ROOT,
        ).read_json(ArtifactRef.from_dict(actor_ref))
        for actor in actors.get("actors", []):
            if isinstance(actor, dict) and actor.get("role") == CLIENT_ID:
                return actor
        raise GateError(
            "Desktop navigation actor manifest omitted Alice"
        )

    @staticmethod
    def _wait(
        session: TauriSession,
        expression: str,
        description: str,
        timeout: float = 30,
    ) -> Any:
        try:
            return WebDriverWait(
                session.driver,
                timeout,
                poll_frequency=0.1,
            ).until(
                lambda driver: driver.execute_script(
                    f"return Boolean({expression})"
                )
            )
        except Exception as error:
            raise GateError(
                f"timed out waiting for {description}: {error}"
            ) from error

    @staticmethod
    def _click(session: TauriSession, selector: str) -> None:
        element = session.find_element(selector, 30)
        element.click()

    @staticmethod
    def _text_present(
        session: TauriSession,
        selector: str,
        expected: str,
    ) -> bool:
        return bool(
            session.execute_script(
                """
                return [...document.querySelectorAll(arguments[0])]
                  .some((element) => element.textContent?.trim() === arguments[1]);
                """,
                selector,
                expected,
            )
        )

    def _native_click(
        self,
        session: TauriSession,
        selector: str,
    ) -> dict[str, Any]:
        process_id = session.process_id
        if process_id is None:
            raise GateError(
                "Native Desktop process identity is unavailable"
            )
        element = session.find_element(selector, 30)
        if self.input_mode is NativeInputMode.SEMANTIC_NON_INTRUSIVE:
            session.semantic_click(element)
            return {
                "adapter": "embedded-webdriver",
                "dispatchMode": self.input_mode.value,
                "processId": process_id,
                "selector": selector,
            }
        self.runtime_binding.request_cooperative_activation(
            session,
            (session,),
        )
        self._wait(
            session,
            "document.hasFocus()",
            "Native Desktop focus",
        )
        geometry = session.execute_script(
            """
            const rect = arguments[0].getBoundingClientRect();
            return {
              element: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              },
              viewport: {
                width: window.innerWidth,
                height: window.innerHeight,
                devicePixelRatio: window.devicePixelRatio,
              },
            };
            """,
            element,
        )
        driver_window = session.driver.get_window_rect()
        ratio = float(geometry["viewport"]["devicePixelRatio"])
        native_window = {
            "left": float(driver_window["x"]) / ratio,
            "top": float(driver_window["y"]) / ratio,
            "width": float(driver_window["width"]) / ratio,
            "height": float(driver_window["height"]) / ratio,
        }
        origin = self.runtime_binding.native_adapter.content_origin(
            process_id
        )
        if origin is None:
            origin = (
                native_window["left"]
                + max(
                    0.0,
                    (
                        native_window["width"]
                        - float(geometry["viewport"]["width"])
                    )
                    / 2,
                ),
                native_window["top"]
                + max(
                    0.0,
                    native_window["height"]
                    - float(geometry["viewport"]["height"]),
                ),
            )
        point = (
            origin[0]
            + float(geometry["element"]["left"])
            + float(geometry["element"]["width"]) / 2,
            origin[1]
            + float(geometry["element"]["top"])
            + float(geometry["element"]["height"]) / 2,
        )
        adapter = self.runtime_binding.native_adapter
        adapter.post_mouse((MouseAction.LEFT_DOWN,), point)
        adapter.post_mouse((MouseAction.LEFT_UP,), point)
        return {
            "adapter": adapter.platform,
            "processId": process_id,
            "selector": selector,
            "point": {"x": point[0], "y": point[1]},
        }

    def _login(self, session: TauriSession) -> dict[str, Any]:
        account_ref = str(self.actor.get("accountRef") or "")
        account = account_ref.removeprefix("station-account:")
        if not account:
            raise GateError(
                "Desktop navigation actor account is unavailable"
            )
        login = call_async_harness(
            session,
            "loginWithPassword",
            {
                "account": account,
                "password": DEV_ACCOUNT_PASSWORD,
            },
            namespace="chat",
            script_timeout=30,
        )
        if not isinstance(login, dict) or login.get("authenticated") is not True:
            raise GateError(
                "Desktop navigation actor login did not authenticate"
            )
        self._wait(
            session,
            "document.querySelectorAll('[data-pt-primary-nav]').length > 0",
            "authenticated Native Desktop shell",
        )
        return login

    def _install_observer(self, session: TauriSession) -> None:
        installed = session.execute_script(
            """
            const internals = window.__TAURI_INTERNALS__;
            if (!internals || typeof internals.invoke !== 'function') {
              return false;
            }
            if (window.__PT_NATIVE_NAV_INVOCATIONS__) return true;
            const counts = Object.create(null);
            const original = internals.invoke.bind(internals);
            internals.invoke = (command, args, options) => {
              counts[command] = (counts[command] || 0) + 1;
              return original(command, args, options);
            };
            Object.defineProperty(window, '__PT_NATIVE_NAV_INVOCATIONS__', {
              configurable: false,
              value: counts,
              writable: false,
            });
            return true;
            """
        )
        if installed is not True:
            raise GateError(
                "Native Desktop invocation observer could not be installed"
            )

    @staticmethod
    def _invocation_count(
        session: TauriSession,
        command: str,
    ) -> int:
        return int(
            session.execute_script(
                """
                return Number(
                  window.__PT_NATIVE_NAV_INVOCATIONS__?.[arguments[0]] || 0
                );
                """,
                command,
            )
        )

    def _run_journey(
        self,
        session: TauriSession,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        assertions: dict[str, bool] = {}
        self._login(session)
        self._install_observer(session)

        session.execute_script(
            "location.hash = '#/notes/legacy-document'"
        )
        self._wait(
            session,
            "document.querySelector('[data-page=\"search\"]')",
            "legacy Notes route fallback",
        )
        primary_nav_ids = session.execute_script(
            """
            return [...document.querySelectorAll('[data-pt-primary-nav]')]
              .map((element) => element.getAttribute('data-pt-primary-nav'));
            """
        )
        self.assert_condition(
            "primary_navigation_has_exact_destinations",
            primary_nav_ids
            == ["search", "chat", "agent", "moments", "settings"],
            json.dumps(primary_nav_ids),
        )
        for entry in (
            "home",
            "project",
            "evaluation",
            "marketplace",
            "memory",
            "applets",
            "notes",
            "oss",
            "cron",
            "channels",
        ):
            self.assert_condition(
                f"primary_navigation_omits_{entry}",
                len(
                    session.find_elements(
                        f'[data-pt-primary-nav="{entry}"]'
                    )
                )
                == 0,
            )
        self.assert_condition(
            "primary_navigation_omits_command_palette",
            len(
                session.find_elements(
                    'button[title^="Command palette"]'
                )
            )
            == 0,
        )
        self.assert_condition(
            "primary_navigation_rejects_dynamic_injection",
            not any(
                isinstance(entry, str)
                and (
                    entry.startswith("agent:")
                    or entry.startswith("applet:")
                )
                for entry in primary_nav_ids
            ),
            json.dumps(primary_nav_ids),
        )
        assertions["primary_navigation_clean"] = True
        assertions["notes_route_falls_back_without_applet_redirect"] = True

        self._click(session, '[data-pt-primary-nav="agent"]')
        self._wait(
            session,
            "document.querySelector('[data-pt-agent-workbench]')",
            "Agent workbench",
        )
        # Atelier is no longer a top-level module: the Chat | Atelier
        # segmented switch must be gone from the Agent shell.
        self.assert_condition(
            "agent_module_nav_removed",
            len(
                session.find_elements(
                    "[data-pt-agent-module-nav]"
                )
            )
            == 0
            and len(
                session.find_elements(
                    "[data-pt-agent-module-item]"
                )
            )
            == 0,
        )
        assertions["agent_module_nav_removed"] = True

        # Atelier survives as a placeholder sub-surface reached from Agent
        # Profile -> Extensions; it must not instantiate the applet kernel.
        self._click(session, "[data-pt-agent-menu]")
        self._click(
            session,
            '[data-pt-agent-menu-action="edit"]',
        )
        self._wait(
            session,
            "document.querySelector('[data-pt-agent-profile]')",
            "Agent profile",
        )
        self._click(
            session,
            '[data-pt-agent-profile-section="extensions"]',
        )
        self._wait(
            session,
            "document.querySelector('[data-pt-agent-atelier-entry]')",
            "Atelier entry under Profile Extensions",
        )
        self._click(
            session,
            "[data-pt-agent-atelier-entry]",
        )
        self._wait(
            session,
            "document.querySelector('[data-pt-atelier-placeholder]')",
            "Atelier placeholder sub-surface",
        )
        self.assert_condition(
            "atelier_placeholder_stays_in_agent_surface",
            str(session.get_current_url()).endswith("#/agent")
            and len(
                session.find_elements(
                    '[data-applet-container-shell="peers.atelier"]'
                )
            )
            == 0,
            str(session.get_current_url()),
        )
        assertions["atelier_placeholder_subsurface"] = True
        self._click(session, "[data-pt-atelier-back]")
        self._wait(
            session,
            "document.querySelector('[data-pt-agent-chat-frame]')",
            "Chat frame after leaving Atelier placeholder",
        )
        assertions["atelier_placeholder_back_to_chat"] = True

        self._click(session, '[data-pt-primary-nav="moments"]')
        self._wait(
            session,
            "document.querySelector('[data-page=\"moments\"]')",
            "Moments primary page",
        )
        assertions["moments_primary_navigation_works"] = True

        session.execute_script(
            "location.hash = '#/applets'"
        )
        self._wait(
            session,
            "document.querySelector('[data-applet-open=\"peers.note\"]')",
            "official Note applet",
        )
        self._click(session, '[data-applet-open="peers.note"]')
        self._wait(
            session,
            "document.querySelector('[data-applet-container-shell=\"peers.note\"]')",
            "official Note applet shell",
        )
        self.assert_condition(
            "official_note_applet_launchable",
            str(session.get_current_url()).endswith(
                "#/applet:peers.note"
            ),
        )
        assertions["official_note_applet_launchable"] = True

        native_input = self._native_click(
            session,
            '[data-pt-primary-nav="settings"]',
        )
        self._wait(
            session,
            "document.querySelector('[data-page=\"settings\"]')",
            "Settings page",
        )
        self._click(session, '[data-pt-secondary-tab="ai"]')
        self._click(session, '[data-pt-section-item="discover"]')
        self._wait(
            session,
            "document.querySelector('[data-testid=\"marketplace-page\"]')",
            "Discover Settings section",
        )
        assertions["discover_owned_by_settings_ai"] = True

        settings_observation = observe_settings(session, self.evidence_dir / "settings")
        self.assert_condition(
            "all_settings_sections_share_native_geometry",
            settings_observation["geometryStatus"] == "OBSERVED",
            json.dumps(settings_observation, ensure_ascii=False),
        )
        for row in (*settings_observation["observations"], *settings_observation["overlays"]):
            for path in row["screenshots"]:
                shot = Path(path)
                self.report.add_evidence_file(f"settings-{shot.stem}", shot)
        observation_ref = self.report.add_evidence_file(
            "settings-observations", self.evidence_dir / "settings" / "observations.json")
        self.report.runtime["settingsSurfaceObservation"] = {
            "geometryStatus": settings_observation["geometryStatus"],
            "visualVerdict": settings_observation["visualVerdict"],
            "sections": settings_observation["sections"],
            "viewports": settings_observation["viewports"],
            "artifact": observation_ref,
        }
        self._click(session, '[data-pt-secondary-tab="ai"]')

        self._click(session, '[data-pt-section-item="memory"]')
        self._wait(
            session,
            "document.querySelector('[data-pt-memory-settings]')",
            "Memory Settings section",
        )
        assertions["memory_owned_by_settings_ai"] = True

        # Cron belongs to AI in the confirmed four-group Settings IA.
        self._click(session, '[data-pt-secondary-tab="ai"]')
        self._click(session, '[data-pt-section-item="cron"]')
        self._wait(
            session,
            "document.querySelector('[data-pt-section-host=\"cron\"]')",
            "Cron Settings section",
        )
        cron_host = '[data-pt-section-host="cron"]'
        self.assert_condition(
            "cron_jobs_controls_available_in_settings",
            self._text_present(session, f"{cron_host} button", "Refresh")
            and self._text_present(
                session,
                f"{cron_host} button",
                "New Job",
            ),
        )
        cron_count = self._invocation_count(
            session,
            "cron_list_jobs",
        )
        self.assert_condition(
            "cron_jobs_loaded_in_selected_section",
            cron_count >= 1,
        )
        assertions["cron_jobs_controls_available_in_settings"] = True

        # Command palette belongs to Advanced.
        self._click(
            session,
            '[data-pt-secondary-tab="advanced"]',
        )
        self._click(
            session,
            '[data-pt-section-item="command-menu"]',
        )
        self._wait(
            session,
            "document.querySelector('[data-pt-section-host=\"command-menu\"]')",
            "Command Palette Settings section",
        )
        self.assert_condition(
            "hidden_cron_section_unmounted",
            len(
                session.find_elements(
                    '[data-pt-section-host="cron"]'
                )
            )
            == 0,
        )
        time.sleep(15.5)
        self.assert_condition(
            "selected_only_stops_hidden_cron_polling",
            self._invocation_count(
                session,
                "cron_list_jobs",
            )
            == cron_count,
        )
        assertions["selected_only_stops_hidden_cron_polling"] = True

        self._click(
            session,
            "[data-pt-settings-command-palette-open]",
        )
        self._wait(
            session,
            "document.querySelector('.command-menu-modal')",
            "Command Palette overlay",
        )
        self.assert_condition(
            "command_palette_uses_one_global_overlay",
            len(session.find_elements(".command-menu-modal")) == 1,
        )
        if self.input_mode is NativeInputMode.SEMANTIC_NON_INTRUSIVE:
            active_element = session.driver.switch_to.active_element
            session.semantic_key_sequence(active_element, Keys.ESCAPE)
        else:
            self.runtime_binding.native_adapter.post_key_to_process(
                int(session.process_id or 0),
                NativeKey.ESCAPE,
                private_source=True,
            )
        self._wait(
            session,
            "!document.querySelector('.command-menu-modal')",
            "Command Palette dismissal",
        )
        assertions["command_palette_uses_one_global_overlay"] = True

        # Object storage (My Files) moved under the advanced group.
        self._click(session, '[data-pt-secondary-tab="advanced"]')
        self._click(session, '[data-pt-section-item="oss"]')
        self._wait(
            session,
            "document.querySelector('[data-pt-section-host=\"oss\"]')",
            "My Files Settings section",
        )
        files_host = '[data-pt-section-host="oss"]'
        self.assert_condition(
            "my_files_controls_available_in_settings",
            self._text_present(
                session,
                f"{files_host} button",
                "Upload",
            )
            and self._text_present(
                session,
                f"{files_host} button",
                "Refresh",
            ),
        )
        assertions["my_files_controls_available_in_settings"] = True

        self._click(
            session,
            '[data-pt-secondary-tab="channels"]',
        )
        self._wait(
            session,
            "document.querySelector('[data-pt-section-host=\"channels\"]')",
            "Channels Settings section",
        )
        channels_host = '[data-pt-section-host="channels"]'
        self.assert_condition(
            "channel_management_controls_available_in_settings",
            self._text_present(
                session,
                f"{channels_host} button",
                "Refresh",
            )
            and self._text_present(
                session,
                f"{channels_host} button",
                "Add Channel",
            ),
        )
        assertions["channel_management_controls_available_in_settings"] = True
        return assertions, native_input

    def run(self) -> dict[str, Any]:
        session: TauriSession | None = None
        cleanup: dict[str, Any] = {}
        evidence: dict[str, Any] = {}
        result: dict[str, Any] | None = None
        primary_error: BaseException | None = None
        try:
            session = self.runtime_binding.create_bound_session(
                CLIENT_ID,
                NativeLaunchOptions(),
            )
            assertions, native_input = self._run_journey(session)
            def restart_settings_process() -> tuple[TauriSession, dict[str, Any]]:
                old_pid = session.process_id
                session.stop(preserve_state=True)
                session.start()
                self._wait(session, "document.querySelector('[data-pt-primary-nav]')",
                           "authenticated shell after Settings process restart", 60)
                return session, {"scope": "process", "oldProcessId": old_pid, "newProcessId": session.process_id}

            settings_effects = verify_account_settings(
                session,
                lambda name: self.save_screenshot(session, name),
                restart_settings_process,
            )
            for name, passed in settings_effects["assertions"].items():
                self.assert_condition(name, passed)
                assertions[name] = passed
            evidence["settingsEffects"] = settings_effects
            local_preferences = verify_local_preferences(
                session,
                lambda name: self.save_screenshot(session, name),
                restart_settings_process,
                lambda account: self._login(session),
                first_account=str(self.actor["accountRef"]).removeprefix("station-account:"),
            )
            logs = verify_logs_page(session, lambda name: self.save_screenshot(session, name))
            for observation in (local_preferences, logs):
                for name, passed in observation["assertions"].items():
                    self.assert_condition(name, passed)
                    assertions[name] = passed
            evidence["localPreferences"] = local_preferences
            evidence["logsPage"] = logs
            evidence["rendererScreenshot"] = self.save_screenshot(
                session,
                "desktop-primary-navigation-renderer",
            )
            evidence["dom"] = self.save_dom(
                session,
                "desktop-primary-navigation",
            )
            with tempfile.NamedTemporaryFile(
                suffix=".png",
                delete=False,
            ) as native_file:
                native_path = Path(native_file.name)
            try:
                self.runtime_binding.native_adapter.capture_screenshot(
                    native_path
                )
                evidence["nativeScreenshot"] = (
                    self.report.add_evidence_file(
                        "desktop-primary-navigation-native-screenshot",
                        native_path,
                        destination_dir=self.evidence_dir,
                    )
                )
            finally:
                native_path.unlink(missing_ok=True)
            result = {
                "environment": ENVIRONMENT_ID,
                "journey": self.phase,
                "runtimeCell": self.runtime_binding.runtime_identity(),
                "nativeInput": native_input,
                "assertions": assertions,
                "evidence": evidence,
            }
        except BaseException as error:
            primary_error = error
        finally:
            log_path = session.log_path if session is not None else None
            if session is not None:
                try:
                    session.stop()
                except BaseException as error:
                    if primary_error is None:
                        primary_error = error
            if log_path is not None and log_path.is_file():
                evidence["appLog"] = self.report.add_evidence_file(
                    "desktop-primary-navigation-app-log",
                    log_path,
                    destination_dir=self.evidence_dir,
                )
            if session is not None:
                cleanup = self.runtime_binding.finalize_cleanup(
                    (session,),
                    {CLIENT_ID: self.client_spec},
                )
                cleanup_ok = (
                    cleanup.get("portsReleased") is True
                    and cleanup.get("processesReleased") is True
                    and cleanup.get("storageReleased") is True
                    and not cleanup.get("cleanupErrors")
                )
                self.assert_condition(
                    "native_runtime_cleanup",
                    cleanup_ok,
                    json.dumps(cleanup, sort_keys=True),
                )
        if primary_error is not None:
            raise primary_error
        if result is None:
            raise GateError(
                "Desktop navigation native journey produced no result"
            )
        result["cleanup"] = cleanup
        result["evidence"] = evidence
        return result


if __name__ == "__main__":
    raise SystemExit(DesktopPrimaryNavigationGate().execute())
