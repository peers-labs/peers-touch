"""System editor ownership regressions for the original workspace Journey."""

import hashlib
import inspect
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, call, patch

from tooling.acceptance.core.errors import SuiteRuntimeError
from tooling.acceptance.core.suite_runtime import validate_suite_runtime_report
from tooling.acceptance.gates.agent import workspace_artifact_journey as journey
from tooling.acceptance.gates.agent.native_agent_runner import require


class WorkspaceArtifactSuiteTests(unittest.TestCase):
    def test_workspace_selection_reuses_client_and_waits_for_committed_root(self):
        runner = MagicMock()
        runner.client = {"id": "owned"}
        runner.station_readback = {}
        runner.screenshots = {}
        runner.runtime_binding.native_actor_root.return_value = Path("/native/owned")
        runner.driver.execute_script.return_value = {
            "count": 1, "animating": False, "hit": True,
        }
        selected = {"currentRoot": "/native/owned/workspace", "shellAccess": "standard"}
        runner.invoke_readback_command.side_effect = [
            {}, {}, selected, {"currentRoot": "/previous", "shellAccess": "standard"}, selected,
        ]

        def wait_until(check, label, **_):
            if label == "settled original workspace menu item":
                return check()
            self.assertIsNone(check())
            return check()

        result = journey.select_artifact_workspace(
            runner, Path("/native/owned/workspace"), wait_until, require,
        )
        self.assertEqual(result, selected)
        self.assertEqual(runner.station_readback["workspaceSelection"], selected)
        runner.wait_visible_element.assert_called_once_with(
            '[data-pt-agent-workspace-selector][title="/native/owned/workspace"]'
            '[aria-expanded="false"]:not(:has(.lucide-loader-circle))',
            "workspace selection committed",
        )
        runner.login.assert_not_called()
        runner.navigate_and_configure.assert_not_called()
        runner.step.assert_not_called()

    def test_workspace_menu_waits_for_animation_before_one_original_item_click(self):
        runner = MagicMock()
        runner.client = {"id": "owned"}
        runner.station_readback = {}
        runner.screenshots = {}
        runner.runtime_binding.native_actor_root.return_value = Path("/native/owned")
        selected = {"currentRoot": "/native/owned/workspace", "shellAccess": "standard"}
        runner.invoke_readback_command.side_effect = [{}, {}, selected, selected]
        runner.driver.execute_script.side_effect = [
            None,
            {"count": 1, "animating": True, "hit": True},
            {"count": 1, "animating": False, "hit": True},
            {"events": []},
        ]
        labels = []

        def wait_until(check, label, **_):
            labels.append(label)
            if label == "settled original workspace menu item":
                self.assertEqual(runner.click_visible.call_count, 1)
                self.assertIsNone(check())
                self.assertEqual(runner.click_visible.call_count, 1)
            return check()

        self.assertEqual(journey.select_artifact_workspace(
            runner, Path("/native/owned/workspace"), wait_until, require,
        ), selected)
        self.assertEqual(labels, [
            "settled original workspace menu item", "fixture workspace selected",
        ])
        self.assertEqual(runner.click_visible.call_args_list[-1].args, (
            '[role="menuitem"]:has([title="/native/owned/workspace"])',
            "select the fixture workspace",
        ))
        self.assertEqual(runner.click_visible.call_count, 2)
        self.assertEqual(runner.invoke_readback_command.call_args_list[:2], [
            call("agent_workspace_add_directory", {"path": "/native/owned/workspace"}),
            call("agent_workspace_activate", {"locator": None}),
        ])

    def test_original_menu_probe_rejects_hidden_ambiguous_moving_or_occluded_items(self):
        cases = [
            ({}, True), ({"count": 0}, False), ({"count": 2}, False),
            ({"visibility": "hidden"}, False), ({"disabled": True}, False),
            ({"animation": "running"}, False), ({"animation": "pending"}, False),
            ({"parentAnimation": "running"}, False), ({"hit": False}, False),
        ]
        for changes, ready in cases:
            with self.subTest(changes=changes):
                runner = MagicMock()
                runner.client = {"id": "owned"}
                runner.station_readback = {}
                runner.screenshots = {}
                runner.runtime_binding.native_actor_root.return_value = Path("/native/owned")
                selected = {"currentRoot": "/native/owned/workspace", "shellAccess": "standard"}
                runner.invoke_readback_command.side_effect = [{}, {}, selected, selected]
                fixture = {"count": 1, "visibility": "visible", "disabled": False,
                           "animation": "finished", "parentAnimation": "finished", "hit": True,
                           **changes}

                def execute(script, *arguments):
                    if "const rendered = node" not in script:
                        return {"events": []}
                    result = subprocess.run(
                        ["node", "-e", """
                        const fs = require('fs');
                        const f = JSON.parse(fs.readFileSync(0, 'utf8'));
                        const parent = {parentElement: null,
                          getAnimations: () => [{playState: f.parentAnimation}]};
                        const item = {parentElement: parent,
                          getClientRects: () => [{}],
                          getBoundingClientRect: () => ({left: 10, top: 20, width: 100, height: 40}),
                          getAttribute: () => f.disabled ? 'true' : 'false',
                          getAnimations: () => [{playState: f.animation}],
                          contains: node => node === item};
                        global.getComputedStyle = () => ({
                          display: 'block', visibility: f.visibility, opacity: '1'});
                        global.innerWidth = 800; global.innerHeight = 600;
                        global.document = {
                          querySelectorAll: () => Array(f.count).fill(item),
                          elementFromPoint: () => f.hit ? item : {}};
                        console.log(JSON.stringify(
                          new Function(f.script)(...f.arguments)));
                        """],
                        input=json.dumps({**fixture, "script": script, "arguments": list(arguments)}),
                        text=True, capture_output=True, check=True,
                    )
                    return json.loads(result.stdout)

                runner.driver.execute_script.side_effect = execute

                def wait_until(check, label, **_):
                    state = check()
                    if label == "settled original workspace menu item" and state is None:
                        raise RuntimeError("original menu is not ready")
                    return state

                if ready:
                    self.assertEqual(journey.select_artifact_workspace(
                        runner, Path("/native/owned/workspace"), wait_until, require,
                    ), selected)
                else:
                    with self.assertRaisesRegex(RuntimeError, "original menu is not ready"):
                        journey.select_artifact_workspace(
                            runner, Path("/native/owned/workspace"), wait_until, require,
                        )
                    self.assertNotIn("workspaceSelection", runner.station_readback)
                self.assertEqual(runner.click_visible.call_count, 2 if ready else 1)

    def test_rejected_workspace_click_retains_native_state_without_replacing_failure(self):
        for diagnostics_fail in (False, True):
            with self.subTest(diagnostics_fail=diagnostics_fail):
                runner = MagicMock()
                runner.client = {"id": "owned"}
                runner.station_readback = {}
                runner.runtime_binding.native_actor_root.return_value = Path("/native/owned")
                rejected = {"currentRoot": None, "shellAccess": "standard", "choices": []}
                runner.invoke_readback_command.side_effect = [
                    {}, {}, RuntimeError("readback unavailable") if diagnostics_fail else rejected,
                ]
                failure = RuntimeError("workspace selection committed timed out")
                runner.wait_visible_element.side_effect = failure
                runner.driver.execute_script.side_effect = [
                    None, {"count": 1, "animating": False, "hit": True},
                    RuntimeError("DOM unavailable") if diagnostics_fail else {"events": []},
                ]
                with self.assertRaises(RuntimeError) as caught:
                    journey.select_artifact_workspace(
                        runner, Path("/native/owned/workspace"), lambda check, *_, **__: check(), require,
                    )
                self.assertIs(caught.exception, failure)
                self.assertNotIn("workspaceSelection", runner.station_readback)
                attempt = runner.station_readback["workspaceSelectionAttempt"]
                if diagnostics_fail:
                    self.assertEqual([row["source"] for row in attempt["errors"]], ["native", "dom"])
                else:
                    self.assertEqual(attempt["native"], rejected)
                    self.assertEqual(attempt["dom"], {"events": []})
                self.assertEqual(runner.click_visible.call_count, 2)
                runner.login.assert_not_called()

    def test_live_artifact_fixture_preserves_original_disabled_thinking_default(self):
        with tempfile.TemporaryDirectory() as root:
            runner = SimpleNamespace(
                run_root=Path(root), provider_id="ark", model_id="live-model",
            )
            with patch.object(journey, "_stage_workspace", side_effect=lambda _, path: path), \
                    patch.object(journey, "prepare_artifact_workspace",
                                 side_effect=RuntimeError("preparation boundary")) as prepare:
                with self.assertRaisesRegex(RuntimeError, "preparation boundary"):
                    journey.run_workspace_artifact(runner, None, None)
            self.assertNotIn("thinking_mode", prepare.call_args.kwargs)
            self.assertEqual(
                inspect.signature(journey.prepare_artifact_workspace)
                .parameters["thinking_mode"].default,
                "disabled",
            )
            self.assertTrue(callable(prepare.call_args.kwargs["setup_model"]))

    def test_artifact_setup_reuses_original_model_and_prepared_dashboard(self):
        for key in ("fixture-live-credential", ""):
            with self.subTest(supplied=bool(key)), tempfile.TemporaryDirectory() as root:
                model = {"providerId": "ark", "modelId": "live-model"}
                runner = SimpleNamespace(
                    run_root=Path(root), provider_id="ark", model_id="live-model",
                    provider_key=key, provider_base_url="https://vendor.example/api/v3",
                    configure_provider=MagicMock(), workspace_artifact_suite=MagicMock(),
                    harness=MagicMock(return_value={
                        "authorityModels": [{**model, "enabled": True}],
                        "storeModels": [{**model, "enabled": True}],
                    }),
                )
                with patch.object(journey, "_stage_workspace", side_effect=lambda _, path: path), \
                        patch.object(journey, "prepare_artifact_workspace",
                                     side_effect=RuntimeError("preparation boundary")) as prepare, \
                        patch("tooling.acceptance.gates.agent.chat_dashboard_session"
                              ".ChatDashboardSession") as owner:
                    with self.assertRaisesRegex(RuntimeError, "preparation boundary"):
                        journey.run_workspace_artifact(runner, None, require)
                    result = prepare.call_args.kwargs["setup_model"]()
                    self.assertEqual(result, model)
                    owner.assert_called_once_with(runner)
                    dashboard = owner.return_value
                    self.assertIs(runner.dashboard, dashboard)
                    dashboard.start.assert_called_once_with()
                    dashboard.create_fixture.assert_not_called()
                    if key:
                        runner.configure_provider.assert_called_once_with()
                        dashboard.grant_existing_model.assert_not_called()
                    else:
                        runner.configure_provider.assert_not_called()
                        dashboard.grant_existing_model.assert_called_once_with("ark", "live-model")
                    runner.workspace_artifact_suite.record.assert_any_call(
                        "client-launch", resource_id=f"dashboard:{dashboard.process.pid}",
                    )
                    runner.workspace_artifact_suite.record.assert_any_call(
                        "login", resource_id="dashboard:peers",
                    )

    def runner(self):
        runner = SimpleNamespace(
            runtime_manifest={
                "runId": "original-runtime",
                "source": {"commit": "a" * 40},
                "actorManifest": {"sha256": "b" * 64},
            },
            client={"id": "actor"}, actor_ptid="ptid:actor",
            tauri_driver=SimpleNamespace(process_id=31), steps=[], screenshots={},
        )
        journey.prepare_workspace_artifact_suite(runner)
        journey.record_workspace_artifact_client(runner)
        runner.workspace_artifact_suite.record("login", resource_id=runner.actor_ptid)
        return runner

    def test_original_task_contract_bounds_actual_replacements(self):
        runner = self.runner()
        runner.workspace_artifact_suite.record("client-launch", resource_id="dashboard:32")
        for index, scenario_id in enumerate(
            journey.workspace_artifact_task_contract()["runtimeReuse"]["scenarioIds"],
        ):
            journey._begin_scenario(runner, scenario_id)
            if scenario_id == "immutable-file-versions":
                for process_id in (33, 34):
                    runner.workspace_artifact_suite.record(
                        "client-replacement", resource_id=f"actor:{process_id}",
                    )
            step, screen = f"actual-step-{index}", f"actual-screen-{index}"
            runner.steps.append({"step": step, "status": "passed"})
            runner.screenshots[screen] = b"captured-native-image"
            journey._complete_scenario(runner, action_step=step, screenshot=screen)
        report = journey.finish_workspace_artifact_suite(runner, {"status": "passed"})
        self.assertEqual(validate_suite_runtime_report(report)["result"], "PASS")
        self.assertEqual(report["sourceDigest"], "a" * 40)
        self.assertEqual(report["fixtureEpoch"], "b" * 64)
        self.assertEqual(report["metrics"]["provisioningRuns"], 1)
        self.assertEqual(report["metrics"]["clientLaunches"], 4)
        self.assertEqual(report["metrics"]["warmReuseRate"], 0.75)

    def test_failed_receiver_never_gets_action_or_receiver_proof(self):
        for passed_step, screenshot in ((False, True), (True, False)):
            with self.subTest(passed_step=passed_step, screenshot=screenshot):
                runner = self.runner()
                journey._begin_scenario(runner, "file-delivery")
                runner.steps.append({"step": "save", "status": "passed" if passed_step else "failed"})
                if screenshot:
                    runner.screenshots["receiver"] = b"captured-native-image"
                with self.assertRaises(RuntimeError):
                    journey._complete_scenario(runner, action_step="save", screenshot="receiver")
                report = journey.finish_workspace_artifact_suite(runner, {"status": "passed"})
                self.assertEqual(report["result"], "FAIL")
                self.assertFalse(any(row["action"] in {"ui-action", "receiver-assertion"}
                                     for row in report["events"]))

    def test_scenario_relogin_is_rejected_before_mutation(self):
        runner = self.runner()
        journey._begin_scenario(runner, "file-delivery")
        with self.assertRaises(SuiteRuntimeError) as caught:
            runner.workspace_artifact_suite.record("login", resource_id="replacement-login")
        self.assertEqual(caught.exception.code, "SCENARIO_OWNED_PROVISIONING")
        report = journey.finish_workspace_artifact_suite(runner, {"status": "failed"})
        self.assertEqual(report["result"], "FAIL")
        self.assertNotEqual(report["events"][-1]["action"], "cleanup-complete")

    def test_cold_restart_waits_for_same_actor_without_logging_in(self):
        runner = self.runner()
        runner.login = MagicMock(side_effect=AssertionError("second login forbidden"))

        def restart():
            runner.tauri_driver.process_id = 32
            return {"restarted": True}

        runner.restart_native_runtime = restart
        runner.runtime_snapshot = MagicMock(
            side_effect=[{"actorId": "ptid:other"}, {"actorId": runner.actor_ptid}],
        )

        def wait(predicate, *args, **kwargs):
            self.assertFalse(predicate())
            self.assertTrue(predicate())
            return True

        journey._begin_scenario(runner, "immutable-file-versions")
        self.assertEqual(journey._restart_version_client(runner, wait), {"restarted": True})
        runner.login.assert_not_called()
        self.assertEqual(runner.workspace_artifact_suite.report()["metrics"]["clientLaunches"], 2)


class WorkspaceArtifactOriginalReaderTests(unittest.TestCase):
    def runner(self, *, source=False, text="# 原件\n\n45.00\n"):
        runner = SimpleNamespace(
            wait_visible_element=MagicMock(return_value={"visible": True}),
            visible_element_state=MagicMock(side_effect=lambda selector: (
                None if not source and selector.endswith('[data-pt-artifact-text-reader="source"]')
                else {"visible": True}
            )),
            harness=MagicMock(), click_visible=MagicMock(),
            driver=MagicMock(), screenshots={},
        )
        runner.driver.execute_script.return_value = text
        runner.driver.get_screenshot_as_png.return_value = b"actual-native-capture"
        return runner

    def test_reads_visible_original_bytes_after_selecting_source(self):
        runner = self.runner()
        actual = journey._read_artifact_original(runner, "original-artifact")
        self.assertEqual(actual, "# 原件\n\n45.00\n".encode())
        self.assertIn('data-pt-agent-snapshot-feedback="original-artifact"',
                      runner.driver.execute_script.call_args.args[1])
        runner.click_visible.assert_called_once()
        self.assertEqual(runner.screenshots["original-from-result"], b"actual-native-capture")

    def test_existing_source_mode_does_not_toggle_back_to_preview(self):
        runner = self.runner(source=True)
        journey._read_artifact_original(runner, "original-artifact")
        runner.click_visible.assert_not_called()

    def test_native_original_uses_actual_portal_reader(self):
        runner = self.runner(source=True)
        actual = journey._read_artifact_original(runner, "native-artifact", native=True)
        self.assertEqual(actual, "# 原件\n\n45.00\n".encode())
        selector = runner.driver.execute_script.call_args.args[1]
        self.assertIn('[data-pt-agent-artifact-preview-state="ready"]', selector)
        self.assertNotIn("snapshot-feedback", selector)
        runner.click_visible.assert_not_called()

    def test_waits_for_async_original_then_scrolls_that_exact_reader(self):
        runner = self.runner(source=True)
        events = []
        runner.driver.execute_script.side_effect = lambda script, selector: (
            events.append(("scroll" if "scrollIntoView" in script else "read", selector))
            or "# 原件\n"
        )
        runner.wait_visible_element.side_effect = lambda selector, description: (
            events.append(("visible", selector)) or {"visible": True}
        )
        states = iter([None, {"visible": True}, {"visible": True}])
        runner.visible_element_state.side_effect = lambda selector: (
            events.append(("probe", selector)) or next(states)
        )
        journey._read_artifact_original(runner, "original-artifact")
        self.assertEqual([event[0] for event in events],
                         ["scroll", "probe", "scroll", "probe", "probe", "visible", "read"])
        self.assertEqual(events[0][1], events[1][1])
        self.assertIn('data-pt-agent-snapshot-feedback="original-artifact"', events[0][1])

    def test_missing_original_exhausts_one_bound_without_reading_another_source(self):
        runner = self.runner(source=True)
        runner.visible_element_state.return_value = None
        runner.visible_element_state.side_effect = None

        def wait(predicate, description, *, timeout):
            self.assertEqual(timeout, 20)
            for _ in range(3):
                self.assertIsNone(predicate())
            raise TimeoutError(description)

        with patch("tooling.acceptance.gates.agent.native_agent_runner.wait_until", side_effect=wait), \
                self.assertRaisesRegex(TimeoutError, "immutable original reader"):
            journey._read_artifact_original(runner, "original-artifact")
        self.assertEqual(runner.driver.execute_script.call_count, 3)
        self.assertTrue(all("scrollIntoView" in call.args[0]
                            for call in runner.driver.execute_script.call_args_list))
        runner.click_visible.assert_not_called()
        self.assertFalse(runner.screenshots)

    def test_invisible_original_cannot_be_replaced_with_workspace_bytes(self):
        runner = self.runner(source=True, text=None)
        with self.assertRaisesRegex(ValueError, "original code is no longer visible"):
            journey._read_artifact_original(runner, "original-artifact")
        self.assertFalse(runner.screenshots)


class WorkspaceArtifactPrivateCopyTests(unittest.TestCase):
    def setUp(self):
        self.artifact = {
            "artifactId": "original-artifact", "turnId": "original-turn",
            "toolCallId": "original-write", "sha256": "a" * 64, "size": 12,
            "toolSource": {"role": 5}, "locator": {"clientDeviceId": "actor-device"},
        }
        self.copied = {
            **self.artifact,
            "locator": {**self.artifact["locator"], "stationObjectRef": "private-original"},
        }
        self.runner = SimpleNamespace(
            owned_workspace_object_refs=set(), click_visible=MagicMock(),
            visible_element_state=MagicMock(return_value={"visible": True}),
        )

    def require(self, condition, message):
        if not condition:
            raise RuntimeError(message)

    def wait(self, predicate, description, **options):
        self.assertEqual(options["timeout"], 45)
        for _ in range(3):
            value = predicate()
            if value:
                return value
        raise RuntimeError(description)

    def run_copy(self, rows):
        with patch.object(journey, "_artifact_rows", side_effect=rows):
            return journey._ensure_artifact_station_copy(
                self.runner, {"turnId": "original-turn"}, self.artifact, self.wait, self.require,
            )

    def test_automatic_receipt_copy_needs_no_upload_button(self):
        self.assertEqual(self.run_copy([[self.copied]]), self.copied)
        self.runner.visible_element_state.assert_not_called()
        self.runner.click_visible.assert_not_called()
        self.assertEqual(self.runner.owned_workspace_object_refs, {"private-original"})

    def test_delayed_automatic_copy_waits_without_inventing_an_upload_action(self):
        self.runner.visible_element_state.return_value = None
        self.assertEqual(self.run_copy([[self.artifact], [self.copied]]), self.copied)
        self.runner.click_visible.assert_not_called()

    def test_visible_upload_is_requested_once_then_original_locator_is_observed(self):
        self.assertEqual(self.run_copy([[self.artifact], [self.artifact], [self.copied]]), self.copied)
        self.runner.click_visible.assert_called_once()

    def test_changed_blob_or_receipt_cannot_supply_delivery_proof(self):
        for field, value in (
            ("sha256", "b" * 64), ("size", 13), ("turnId", "foreign-turn"),
            ("toolCallId", "foreign-write"), ("toolSource", {"role": 4}),
        ):
            with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, "identity"):
                self.run_copy([[{**self.copied, field: value}]])
        self.assertFalse(self.runner.owned_workspace_object_refs)
        self.runner.click_visible.assert_not_called()

    def test_foreign_locator_and_duplicate_originals_fail_closed(self):
        self.runner.visible_element_state.return_value = None
        with self.assertRaisesRegex(RuntimeError, "private Station copy"):
            self.run_copy([[{**self.copied, "artifactId": "foreign-artifact"}]] * 3)
        with self.assertRaisesRegex(RuntimeError, "duplicate"):
            self.run_copy([[self.copied, self.copied]])
        self.assertFalse(self.runner.owned_workspace_object_refs)


class WorkspaceArtifactSaveTests(unittest.TestCase):
    def test_cli_delivery_closes_original_portal_after_reopen_and_propagates_close_failure(self):
        original = b"# CLI report\n\nTotal: 18\n"
        artifact = {
            "artifactId": "native-original", "name": "report.md",
            "sha256": journey._sha256(original), "size": len(original),
            "nativeSource": {"role": 5, "attemptId": "attempt", "nativeItemId": "item"},
        }
        execution = {"station": {"conversationId": "topic"}, "fixture": {"turnId": "turn"}}
        for close_fails in (False, True):
            with self.subTest(close_fails=close_fails):
                events = []
                runner = SimpleNamespace(
                    screenshots={}, driver=MagicMock(), click_visible=MagicMock(),
                    step=lambda _, operation: operation(),
                )

                def click(selector, _):
                    if selector == "[data-pt-agent-portal-close]":
                        events.append("close")
                        if close_fails:
                            raise RuntimeError("original portal close failed")

                def reopen(*args, **kwargs):
                    events.append("reopen")
                    return original

                runner.click_visible.side_effect = click
                with patch.object(journey, "_artifact_rows", return_value=[artifact]), \
                        patch.object(journey, "_read_artifact_original", return_value=original), \
                        patch.object(journey, "_ensure_artifact_station_copy", return_value=artifact), \
                        patch.object(journey, "_native_download_target", return_value=Path("/owned/report.md")), \
                        patch.object(journey, "_save_download", return_value=original), \
                        patch.object(journey, "_read_editor", side_effect=reopen):
                    run = lambda: journey.run_cli_workspace_artifact(
                        runner, lambda _: execution,
                        lambda predicate, *args, **kwargs: predicate(), require,
                    )
                    if close_fails:
                        with self.assertRaisesRegex(RuntimeError, "original portal close failed"):
                            run()
                    else:
                        result = run()
                        self.assertEqual(result["reopenedSha256"], artifact["sha256"])
                        self.assertEqual(result["downloadSha256"], artifact["sha256"])
                self.assertEqual(events, ["reopen", "close"])

    def test_save_uses_remote_dialog_and_actual_actor_storage_without_local_display(self):
        binding = MagicMock()
        adapter = binding.native_adapter
        adapter.save_file_dialog_present.side_effect = [False, True, False]
        binding.read_native_file.side_effect = [None, b"actual saved PNG"]
        runner = SimpleNamespace(
            runtime_binding=binding, client={"id": "actor"},
            tauri_driver=SimpleNamespace(process_id=31, storage_root="/remote/actor/storage"),
        )

        def wait(predicate, description, **options):
            result = predicate()
            self.assertTrue(result, description)
            return result

        with patch.dict("os.environ", {}, clear=True), \
                patch.object(journey, "_click_artifact_action") as trigger, \
                patch.object(journey, "_screen"), \
                patch("subprocess.run", side_effect=AssertionError("local input forbidden")):
            actual = journey._save_download(runner, Path("/remote/actor/first/u22.png"), "save", wait)
        self.assertEqual(actual, b"actual saved PNG")
        trigger.assert_called_once_with(runner, "download")
        adapter.select_save_file_path_to_process.assert_called_once_with(31, "/remote/actor/first/u22.png")
        self.assertTrue(all(
            call.args == ("actor", Path("/remote/actor/first/u22.png"))
            for call in binding.read_native_file.call_args_list
        ))

    def test_diagnostic_screenshot_cannot_replace_missing_dialog_failure(self):
        binding = MagicMock()
        binding.native_adapter.save_file_dialog_present.return_value = False
        binding.read_native_file.return_value = None
        runner = SimpleNamespace(
            runtime_binding=binding, client={"id": "actor"},
            tauri_driver=SimpleNamespace(process_id=31, storage_root="/remote/actor/storage"),
        )
        error = TimeoutError("native dialog did not open")
        with patch.object(journey, "_click_artifact_action"), \
                patch.object(journey, "_screen", side_effect=KeyError("DISPLAY")):
            with self.assertRaises(TimeoutError) as caught:
                journey._save_download(
                    runner, Path("/local/u22.png"), "save",
                    MagicMock(side_effect=error),
                )
        self.assertIs(caught.exception, error)


class WorkspaceArtifactEditorTests(unittest.TestCase):
    def test_revised_file_is_read_and_only_its_new_window_is_closed(self):
        windows = {"operator-window"}
        closed = []
        adapter = MagicMock()
        adapter.window_ids.side_effect = lambda **options: tuple(windows)
        adapter.copy_window_text.return_value = b"actual revised bytes"

        def close(window):
            closed.append(window)
            windows.discard(window)

        adapter.close_window.side_effect = close
        runner = SimpleNamespace(runtime_binding=SimpleNamespace(native_adapter=adapter))

        def wait(predicate, description, **options):
            result = predicate()
            self.assertTrue(result, description)
            return result

        with patch("subprocess.run", side_effect=AssertionError("local input forbidden")), \
                patch.object(journey, "_screen"), \
                patch.dict("os.environ", {}, clear=True):
            actual = journey._read_editor(
                runner, lambda: windows.add("revised-window"), "revised", wait,
                file_name="revised.v2.md",
            )
        self.assertEqual(actual, b"actual revised bytes")
        self.assertEqual(closed, ["revised-window"])
        self.assertEqual(windows, {"operator-window"})
        adapter.copy_window_text.assert_called_once_with("revised-window")
        self.assertTrue(all(call.kwargs == {"title": "revised.v2.md"}
                            for call in adapter.window_ids.call_args_list))

    def test_failed_window_selection_closes_new_editors_and_preserves_baseline(self):
        windows = {"operator-window"}
        closed = []
        adapter = MagicMock()
        adapter.window_ids.side_effect = lambda **options: tuple(windows)

        def close(window):
            closed.append(window)
            windows.discard(window)

        adapter.close_window.side_effect = close
        runner = SimpleNamespace(runtime_binding=SimpleNamespace(native_adapter=adapter))

        def wait(predicate, description, **options):
            if description.startswith("system editor opened"):
                raise TimeoutError("window selection failed")
            self.assertTrue(predicate(), description)
            return True

        with patch("subprocess.run", side_effect=AssertionError("local input forbidden")):
            with self.assertRaisesRegex(TimeoutError, "window selection failed"):
                journey._read_editor(
                    runner, lambda: windows.update({"editor-a", "editor-b"}), "failed", wait,
                )
        self.assertEqual(set(closed), {"editor-a", "editor-b"})
        self.assertEqual(windows, {"operator-window"})

    def test_failed_editor_capture_preserves_original_error_and_closes_owned_window(self):
        windows = {"operator-window"}
        adapter = MagicMock()
        adapter.window_ids.side_effect = lambda **options: tuple(windows)
        adapter.close_window.side_effect = windows.discard
        original = RuntimeError("actual editor copy failed")
        adapter.copy_window_text.side_effect = original
        runner = SimpleNamespace(runtime_binding=SimpleNamespace(native_adapter=adapter))

        def wait(predicate, description, **options):
            result = predicate()
            self.assertTrue(result, description)
            return result

        with patch.object(journey, "_screen", side_effect=RuntimeError("capture failed")) as capture:
            with self.assertRaises(RuntimeError) as caught:
                journey._read_editor(
                    runner, lambda: windows.add("owned-editor"), "actual-open", wait,
                )
        self.assertIs(caught.exception, original)
        capture.assert_called_once_with(runner, "actual-open-failed")
        adapter.close_window.assert_called_once_with("owned-editor")
        self.assertEqual(windows, {"operator-window"})


class NativeWorkspaceBoundaryTests(unittest.TestCase):
    def test_cli_recapture_preserves_native_text_bytes_and_original_source_oracles(self):
        entry = b'<link rel="stylesheet" href="theme.css"><p>CLI original</p>\n'
        for change, error in (
            ("original", None),
            ("entry", "Late recapture changed"),
            ("reader", "entry reader has different bytes"),
            ("replay", "rewrote the original failure evidence"),
            ("attempt", "Late recapture changed"),
            ("item", "Late recapture changed"),
        ):
            with self.subTest(change=change):
                original = {
                    "kind": "external_activity", "capturePending": True,
                    "itemId": "original-item", "attemptId": "original-attempt",
                }
                diagnostics = {
                    "reading": {"rows": [original]},
                    "replay": [{"sequence": 7, "payloadHash": "original-event-hash"}],
                }
                after = {"replay": [{
                    "sequence": 7,
                    "payloadHash": "changed" if change == "replay" else "original-event-hash",
                }]}
                artifact = {
                    "artifactId": "original-artifact", "name": "index.html", "turnId": "original-turn",
                    "sha256": hashlib.sha256(entry.rstrip(b"\n") if change == "entry" else entry).hexdigest(),
                    "nativeSource": {
                        "attemptId": "foreign" if change == "attempt" else "original-attempt",
                        "nativeItemId": "foreign" if change == "item" else "original-item",
                    },
                }
                execution = {
                    "station": {"conversationId": "original-topic"},
                    "fixture": {"turnId": "original-turn", "assistantMessageId": "original-message"},
                }
                runner = SimpleNamespace(
                    journey_evidence={}, screenshots={}, client={"id": "original-client"},
                    cli_provider_workspace=Path("/original/workspace"),
                    runtime_binding=MagicMock(), driver=MagicMock(),
                    step=lambda _name, action: action(),
                    harness=MagicMock(side_effect=[diagnostics, after]),
                    wait_visible_element=MagicMock(return_value={
                        "attributes": {"aria-expanded": "true"},
                    }),
                    click_visible=MagicMock(),
                    visible_element_state=MagicMock(side_effect=[
                        {"attributes": {"aria-expanded": "false"}},
                        {"visible": True}, None,
                    ]),
                )
                send = MagicMock(return_value=execution)
                reader_observed = False
                captures = 0

                def screenshot():
                    nonlocal captures
                    captures += 1
                    if captures == 2:
                        self.assertTrue(reader_observed, "recovery capture preceded the actual reader")
                    return b"actual-reader-capture"

                def read_original(*_args, **_options):
                    nonlocal reader_observed
                    reader_observed = True
                    return entry.rstrip(b"\n") if change == "reader" else entry

                runner.driver.get_screenshot_as_png.side_effect = screenshot

                def wait(predicate, _description, **_options):
                    if _description == "recovered native artifact reader closed":
                        self.assertFalse(predicate(), "the reader was still covering the composer")
                    return predicate()

                with patch.object(journey, "_artifact_rows", side_effect=[[], [artifact]]), \
                        patch.object(journey, "_read_artifact_original", side_effect=read_original):
                    if error:
                        with self.assertRaisesRegex(RuntimeError, error):
                            journey.run_cli_native_recapture(runner, send, wait, require)
                    else:
                        result = journey.run_cli_native_recapture(runner, send, wait, require)
                        self.assertIs(result["originalFailure"], diagnostics)
                        self.assertIs(result["after"], after)
                        self.assertIs(result["artifact"], artifact)
                        self.assertEqual(runner.screenshots["cli-capture-recovered"], b"actual-reader-capture")
                        runner.click_visible.assert_called_with(
                            "[data-pt-agent-portal-close]", "close the recovered native artifact reader",
                        )
                        self.assertEqual(runner.visible_element_state.call_count, 3)
                        runner.visible_element_state.assert_called_with(journey.ARTIFACT_VIEW)
                if error:
                    self.assertNotIn("cli-capture-recovered", runner.screenshots)
                    self.assertFalse(any(call.args[0] == "[data-pt-agent-portal-close]"
                                         for call in runner.click_visible.call_args_list))
                prompt = send.call_args.args[0]
                self.assertIn("```html\n" + entry.decode("utf-8") + "```", prompt)
                self.assertIn("one LF newline", prompt)
                self.assertIn("Do not create theme.css", prompt)
                runner.runtime_binding.create_native_fixture_file.assert_called_once_with(
                    "original-client", Path("/original/workspace/theme.css"), b"p{color:red}",
                )
                runner.click_visible.assert_any_call(
                    '[data-pt-agent-message-id="original-message"]'
                    ' [data-pt-native-activity="original-item"]'
                    ' [data-action-id="native-output.retry.original-item"]',
                    "retry the same native capture",
                )
                trigger = (
                    '[data-pt-agent-message-id="original-message"]'
                    ' [data-pt-native-activity="original-item"] button[aria-expanded]'
                )
                runner.driver.execute_script.assert_any_call(
                    "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})",
                    trigger,
                )
                runner.click_visible.assert_any_call(trigger, "show the original missing dependency")
                self.assertFalse(any(
                    "data-pt-agent-activity-toggle" in call.args[0]
                    for call in runner.wait_visible_element.call_args_list
                ), "the unrelated message diagnostics cannot gate original native capture")

    def test_failed_native_recapture_retains_original_diagnostics(self):
        for rows in ([], [
            {"kind": "external_activity", "capturePending": True, "itemId": "first"},
            {"kind": "external_activity", "capturePending": True, "itemId": "second"},
        ]):
            with self.subTest(pending_count=len(rows)):
                execution = {
                    "station": {"conversationId": "original-topic"},
                    "fixture": {"turnId": "original-turn"},
                }
                diagnostics = {
                    "reading": {"rows": rows},
                    "replay": [{"sequence": 7, "payloadHash": "original-hash"}],
                }
                runner = SimpleNamespace(
                    journey_evidence={},
                    step=lambda _name, action: action(),
                    harness=MagicMock(return_value=diagnostics),
                )
                with self.assertRaisesRegex(
                    RuntimeError, "no unique original capture failure",
                ):
                    journey.run_cli_native_recapture(
                        runner, MagicMock(return_value=execution), None, require,
                    )
                retained = runner.journey_evidence["cliNativeRecapture"]
                self.assertIs(retained["execution"], execution)
                self.assertIs(retained["originalFailure"], diagnostics)
                self.assertNotIn("artifact", retained)
                self.assertNotIn("after", retained)
                runner.harness.assert_called_once_with(
                    "getWorkspaceOrderReadingDiagnostics",
                    {"conversationId": "original-topic", "turnId": "original-turn"},
                )

    def test_failed_write_requires_its_own_visible_original_cause(self):
        driver = MagicMock()
        driver.find_element.return_value.get_attribute.return_value = "true"
        runner = SimpleNamespace(
            driver=driver, wait_visible_element=MagicMock(), click_visible=MagicMock(),
        )
        expected = "write parent is a file"

        def wait(predicate, description, **options):
            result = predicate()
            if not result:
                raise TimeoutError(description)
            return result

        for visible, text in ((True, expected), (False, expected), (True, "unrelated failure")):
            with self.subTest(visible=visible, text=text):
                driver.execute_script.side_effect = [None, None, {"visible": visible, "text": text}]
                if visible and text == expected:
                    self.assertEqual(journey._visible_write_failure(
                        runner, "owned-turn", "owned-call", expected, wait,
                    ), {"visible": True, "text": expected})
                else:
                    with self.assertRaises(TimeoutError):
                        journey._visible_write_failure(
                            runner, "owned-turn", "owned-call", expected, wait,
                        )
                self.assertEqual(driver.execute_script.call_args.args[1],
                                 '[data-pt-agent-tool-call-group="owned-turn"] '
                                 '[data-pt-agent-tool-call="owned-call"] [data-pt-agent-tool-error]')

    def test_produced_versions_exclude_before_without_discarding_receipt_artifacts(self):
        rows = [
            {"artifactId": "native-before", "nativeSource": {"role": 4}},
            {"artifactId": "before", "toolSource": {"role": "TOOL_ARTIFACT_ROLE_BEFORE"}},
            {"artifactId": "before-numeric", "toolSource": {"role": 4}},
            {"artifactId": "after", "toolSource": {"role": "TOOL_ARTIFACT_ROLE_AFTER"}},
            {"artifactId": "stderr", "toolSource": {"role": 3}},
            {"artifactId": "legacy"},
        ]
        runner = SimpleNamespace(harness=MagicMock(return_value={"artifacts": rows}))
        self.assertEqual(journey._artifact_rows(runner, {"conversationId": "topic", "turnId": "turn"}),
                         rows[3:])
        self.assertEqual(len(rows), 6)
    def test_same_name_downloads_keep_two_actual_directories(self):
        binding = MagicMock()
        binding.native_adapter.save_file_dialog_present.side_effect = [False, True, False] * 2
        binding.read_native_file.side_effect = [None, b"original", None, b"original"]
        runner = SimpleNamespace(runtime_binding=binding, client={"id": "owner"},
                                 tauri_driver=SimpleNamespace(process_id=31))
        targets = [Path("/remote/owner/first/summary.md"), Path("/remote/owner/repeat/summary.md")]
        with patch.object(journey, "_click_artifact_action"), patch.object(journey, "_screen"):
            for target in targets:
                self.assertEqual(journey._save_download(
                    runner, target, "save", lambda predicate, *args, **options: predicate(),
                ), b"original")
        self.assertEqual(
            [call.args[1] for call in binding.native_adapter.select_save_file_path_to_process.call_args_list],
            [str(path) for path in targets],
        )

    def test_authorization_rejects_an_orchestration_directory_before_login(self):
        binding = MagicMock()
        binding.native_actor_root.return_value = Path("/remote/owner")
        runner = SimpleNamespace(runtime_binding=binding, client={"id": "owner"}, step=MagicMock())

        def require(value, message):
            if not value:
                raise AssertionError(message)

        with self.assertRaisesRegex(AssertionError, "staged native actor directory"):
            journey.prepare_artifact_workspace(runner, Path("/orchestrator/input"), None, require)
        runner.step.assert_not_called()

    def test_file_presence_preserves_empty_file_and_missing_is_not_local(self):
        binding = MagicMock()
        binding.read_native_file.side_effect = [b"", None, None]
        runner = SimpleNamespace(runtime_binding=binding, client={"id": "owner"})
        self.assertTrue(journey._native_file_exists(runner, Path("/remote/owner/empty")))
        self.assertFalse(journey._native_file_exists(runner, Path("/remote/owner/missing")))
        with self.assertRaises(FileNotFoundError):
            journey._native_file_bytes(runner, Path("/remote/owner/missing"))
