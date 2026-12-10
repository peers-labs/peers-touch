from __future__ import annotations

import json
import subprocess
import unittest
from unittest.mock import Mock, patch

from selenium.webdriver.remote.command import Command
from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.remote.webelement import WebElement

from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.drivers.native.base import NativeDesktopAdapter
from tooling.acceptance.drivers.native.element_click import NativeElementClick
from tooling.acceptance.drivers.tauri import TauriSession, _ElementClickWebDriver


class SeleniumNativeClickTests(unittest.TestCase):
    def test_original_element_click_uses_equipped_input_once(self) -> None:
        click = Mock()
        with patch.object(WebDriver, "__init__", return_value=None):
            driver = _ElementClickWebDriver(element_click=click)
        with patch.object(WebDriver, "execute") as remote:
            WebElement(driver, "original-element").click()
            click.assert_called_once_with(driver, "original-element")
            remote.assert_not_called()
            driver.execute(Command.GET_TITLE)
            remote.assert_called_once_with(Command.GET_TITLE, None)

    def test_unknown_native_outcome_is_not_replayed_or_synthesized(self) -> None:
        failure = DriverError("native action outcome unavailable")
        click = Mock(side_effect=failure)
        with patch.object(WebDriver, "__init__", return_value=None):
            driver = _ElementClickWebDriver(element_click=click)
        with patch.object(WebDriver, "execute") as remote:
            with self.assertRaises(DriverError) as raised:
                WebElement(driver, "original-element").click()
            self.assertIs(raised.exception, failure)
            click.assert_called_once()
            remote.assert_not_called()

    def test_session_requires_input_binding_before_launch_and_only_once(self) -> None:
        session = TauriSession(Mock())
        session.bind_element_click(Mock())
        with self.assertRaises(DriverError):
            session.bind_element_click(Mock())
        session = TauriSession(Mock())
        session._launcher_started = True
        with self.assertRaises(DriverError):
            session.bind_element_click(Mock())


class NativeElementTargetTests(unittest.TestCase):
    def setUp(self) -> None:
        self.adapter = Mock(spec=NativeDesktopAdapter)
        self.adapter.content_origin.return_value = (100, 200)
        self.adapter.window_stack_at_point.return_value.error = ""
        self.adapter.window_stack_at_point.return_value.point_owned_by.return_value = True
        self.driver = Mock(spec=WebDriver)
        self.driver.execute_script.return_value = {"x": 20, "y": 30, "dpr": 2}
        self.click = NativeElementClick(self.adapter, lambda: 712)

    def test_maps_viewport_to_owned_window_with_actual_pixel_ratio(self) -> None:
        self.click(self.driver, "original-element")
        self.adapter.activate_process.assert_called_once_with(712)
        self.adapter.window_stack_at_point.assert_called_once_with((140, 260))
        self.adapter.window_stack_at_point.return_value.point_owned_by.assert_called_once_with(712)
        self.assertEqual(self.adapter.post_mouse.call_args.args[1], (140, 260))
        self.assertEqual(
            [action.value for action in self.adapter.post_mouse.call_args.args[0]],
            ["move", "left-down", "left-up"],
        )

    def test_drop_reuses_original_geometry_without_clicking(self) -> None:
        self.assertEqual(self.click.target_point(self.driver, "original-element"), (140, 260))
        self.adapter.window_stack_at_point.assert_called_once_with((140, 260))
        self.adapter.post_mouse.assert_not_called()

    def test_layout_shift_during_window_probe_requalifies_before_one_native_click(self) -> None:
        original = {"x": 20, "y": 562, "dpr": 1}
        moved = {"x": 20, "y": 535, "dpr": 1}
        self.driver.execute_script.side_effect = [original, moved, moved]
        self.click(self.driver, "original-element")
        self.assertEqual(
            [call.args[0] for call in self.adapter.window_stack_at_point.call_args_list],
            [(120, 762), (120, 735)],
        )
        self.adapter.post_mouse.assert_called_once()
        self.assertEqual(self.adapter.post_mouse.call_args.args[1], (120, 735))
        self.adapter.activate_process.assert_called_once_with(712)
        self.assertEqual(
            [call.args[2] for call in self.driver.execute_script.call_args_list],
            [True, False, False],
        )

    def test_continuous_motion_or_lost_hit_never_receives_native_input(self) -> None:
        self.driver.execute_script.side_effect = [
            {"x": 20, "y": y, "dpr": 1} for y in (30, 31, 32, 33)
        ]
        with self.assertRaisesRegex(DriverError, "kept moving"):
            self.click(self.driver, "original-element")
        self.assertEqual(self.driver.execute_script.call_count, 4)
        self.adapter.post_mouse.assert_not_called()
        self.driver.execute_script.side_effect = [
            {"x": 20, "y": 30, "dpr": 1}, None,
        ]
        with self.assertRaisesRegex(DriverError, "no visible, enabled hit target"):
            self.click(self.driver, "original-element")
        self.adapter.post_mouse.assert_not_called()

    def test_semantic_mode_refusal_precedes_all_mutations(self) -> None:
        self.adapter.require_exclusive_input.side_effect = DriverError("semantic mode")
        with self.assertRaisesRegex(DriverError, "semantic mode"):
            self.click(self.driver, "original-element")
        self.adapter.activate_process.assert_not_called()
        self.driver.execute_script.assert_not_called()
        self.adapter.post_mouse.assert_not_called()

    def test_foreign_or_unreadable_window_never_receives_click(self) -> None:
        for error, owned in [("window probe failed", True), ("", False)]:
            with self.subTest(error=error, owned=owned):
                stack = self.adapter.window_stack_at_point.return_value
                stack.error = error
                stack.point_owned_by.return_value = owned
                stack.to_dict.return_value = {"windows": [], "error": error}
                with self.assertRaises(DriverError) as raised:
                    self.click(self.driver, "original-element")
                detail = json.loads(str(raised.exception).split(": ", 1)[1])
                self.assertEqual(detail["processId"], 712)
                self.assertEqual(detail["contentOrigin"], [100, 200])
                self.assertEqual(detail["screenPoint"], [140, 260])
                self.assertEqual(detail["windowStack"]["error"], error)
                self.adapter.post_mouse.assert_not_called()

    def test_missing_pid_or_invalid_geometry_never_receives_click(self) -> None:
        for pid in (None, 0, -1, True):
            with self.subTest(pid=pid), self.assertRaises(DriverError):
                NativeElementClick(self.adapter, lambda: pid)(self.driver, "element")
        for target in (None, {}, {"x": 1, "y": 2, "dpr": 0},
                       {"x": float("nan"), "y": 2, "dpr": 1},
                       {"x": True, "y": 2, "dpr": 1}):
            self.driver.execute_script.return_value = target
            with self.subTest(target=target), self.assertRaises(DriverError):
                self.click(self.driver, "element")
        self.adapter.post_mouse.assert_not_called()

    def test_actual_script_rejects_occlusion_and_qualifies_clipped_descendant(self) -> None:
        self.click(self.driver, "element")
        script = self.driver.execute_script.call_args.args[0]
        harness = r"""
        const fs = require('fs');
        const script = JSON.parse(fs.readFileSync(0, 'utf8')).script;
        global.innerWidth = 100; global.innerHeight = 80; global.devicePixelRatio = 2;
        global.window = global;
        global.getComputedStyle = () => ({visibility: 'visible', display: 'block'});
        const child = {}, foreign = {};
        let hit = child, disabled = false, scrolled = 0;
        const element = {
          isConnected: true,
          closest: () => null,
          matches: () => disabled,
          contains: candidate => candidate === child,
          getBoundingClientRect: () => ({left:-10, right:30, top:10, bottom:50}),
          scrollIntoView: () => { scrolled++; },
          click: () => { throw Error('synthetic click is forbidden'); },
          dispatchEvent: () => { throw Error('synthetic events are forbidden'); },
        };
        global.document = {visibilityState: 'visible', querySelectorAll: () => [], elementFromPoint: () => hit};
        const inspect = element => new Function(script)(element, true);
        const visible = inspect(element);
        hit = foreign; const covered = inspect(element);
        hit = child; disabled = true; const locked = inspect(element);
        disabled = false; element.isConnected = false; const detached = inspect(element);
        process.stdout.write(JSON.stringify({visible, covered, locked, detached, scrolled}));
        """
        result = subprocess.run(
            ["node", "-e", harness], input=json.dumps({"script": script}),
            text=True, capture_output=True, timeout=3, check=True,
        )
        self.assertEqual(json.loads(result.stdout), {
            "visible": {"x": 15, "y": 30, "dpr": 2},
            "covered": None, "locked": None, "detached": None, "scrolled": 0,
        })

    def test_actual_script_scrolls_ancestor_clipping_and_targets_visible_intersection(self) -> None:
        self.click(self.driver, "element")
        script = self.driver.execute_script.call_args.args[0]
        harness = r"""
        const fs = require('fs');
        const script = JSON.parse(fs.readFileSync(0, 'utf8')).script;
        global.innerWidth = 200; global.innerHeight = 160; global.devicePixelRatio = 1;
        global.window = global;
        const outer = {
          parentElement: null, clientLeft: 0, clientTop: 0,
          clientWidth: 60, clientHeight: 100,
          getBoundingClientRect: () => ({left:30, right:90, top:10, bottom:110}),
        };
        const pane = {
          parentElement: outer, clientLeft: 2, clientTop: 2,
          clientWidth: 100, clientHeight: 60,
          getBoundingClientRect: () => ({left:18, right:122, top:18, bottom:82}),
        };
        global.getComputedStyle = node => ({
          visibility: 'visible', display: 'block',
          overflowX: node === outer ? 'hidden' : 'visible',
          overflowY: node === pane ? 'auto' : 'visible',
        });
        let rect, scrolled = 0, canScroll = true, covered = false;
        const element = {
          parentElement: pane, isConnected: true, matches: () => false,
          closest: () => null,
          contains: candidate => candidate === element,
          getBoundingClientRect: () => rect,
          scrollIntoView: options => {
            if (options.behavior !== 'instant') throw Error('scroll must be immediate');
            scrolled++;
            if (canScroll) rect = {left:40, right:80, top:40, bottom:60};
          },
          click: () => { throw Error('synthetic click is forbidden'); },
          dispatchEvent: () => { throw Error('synthetic events are forbidden'); },
        };
        const foreign = {};
        global.document = {visibilityState: 'visible', querySelectorAll: () => [], elementFromPoint: (x, y) =>
          !covered && x >= 30 && x < 90 && y >= 20 && y < 80
            ? element : foreign};
        const inspect = element => new Function(script)(element, true);
        rect = {left:40, right:80, top:100, bottom:120};
        const revealed = inspect(element);
        const revealedScrolls = scrolled;
        rect = {left:0, right:80, top:0, bottom:60}; scrolled = 0;
        const partial = inspect(element);
        const partialScrolls = scrolled;
        rect = {left:40, right:80, top:100, bottom:120};
        scrolled = 0; canScroll = false;
        const stillClipped = inspect(element);
        const clippedScrolls = scrolled;
        rect = {left:40, right:80, top:40, bottom:60};
        scrolled = 0; covered = true;
        const occluded = inspect(element);
        process.stdout.write(JSON.stringify({
          revealed, revealedScrolls, partial, partialScrolls,
          stillClipped, clippedScrolls, occluded, occludedScrolls: scrolled,
        }));
        """
        result = subprocess.run(
            ["node", "-e", harness], input=json.dumps({"script": script}),
            text=True, capture_output=True, timeout=3, check=True,
        )
        self.assertEqual(json.loads(result.stdout), {
            "revealed": {"x": 60, "y": 50, "dpr": 1}, "revealedScrolls": 1,
            "partial": {"x": 55, "y": 40, "dpr": 1}, "partialScrolls": 0,
            "stillClipped": None, "clippedScrolls": 1,
            "occluded": None, "occludedScrolls": 0,
        })

    def test_final_geometry_read_cannot_scroll_a_target_that_became_clipped(self) -> None:
        self.click(self.driver, "element")
        script = self.driver.execute_script.call_args.args[0]
        harness = r"""
        const fs = require('fs');
        const script = JSON.parse(fs.readFileSync(0, 'utf8')).script;
        global.innerWidth = 100; global.innerHeight = 80; global.devicePixelRatio = 1;
        global.window = global;
        global.getComputedStyle = () => ({visibility: 'visible', display: 'block'});
        let scrolled = 0;
        const element = {
          isConnected: true, matches: () => false, contains: () => true,
          closest: () => null,
          getBoundingClientRect: () => ({left:10, right:40, top:90, bottom:110}),
          scrollIntoView: () => { scrolled++; },
        };
        global.document = {visibilityState: 'visible', querySelectorAll: () => [], elementFromPoint: () => element};
        const target = new Function(script)(element, false);
        process.stdout.write(JSON.stringify({target, scrolled}));
        """
        result = subprocess.run(
            ["node", "-e", harness], input=json.dumps({"script": script}),
            text=True, capture_output=True, timeout=3, check=True,
        )
        self.assertEqual(json.loads(result.stdout), {"target": None, "scrolled": 0})


if __name__ == "__main__":
    unittest.main()
