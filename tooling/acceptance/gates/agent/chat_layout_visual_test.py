"""Guard the original layout oracle's pointer and keyboard focus contract."""
from contextlib import nullcontext
import json
import unittest
from unittest import mock

from tooling.acceptance.drivers.native import NativeKey
from tooling.acceptance.gates.agent.chat_layout_visual import history_visuals, native_theme, validate_palette
from tooling.acceptance.gates.agent.chat_layout_history import (
    LIST, RAIL, keyboard_list_selection, validate_destination,
)


class HistoryKeyboardEntryTest(unittest.TestCase):
    def exercise(self, focused, runner=None):
        runner = runner if runner is not None else mock.MagicMock()

        def execute(script, *args):
            if ".focus()" in script:
                self.assertEqual(args, (RAIL,), "Acceptance must not repair list focus")
                return None
            if "document.activeElement===list" in script:
                self.assertEqual(args, (LIST,))
                return focused
            return {"text": "Task 1: original request", "count": 9, "focused": focused}

        def observe(predicate, message, **_):
            if not predicate():
                raise RuntimeError(message)
            return True

        runner.driver.execute_script.side_effect = execute
        with mock.patch("tooling.acceptance.gates.agent.chat_layout_history.wait_until",
                        side_effect=observe):
            selected = keyboard_list_selection(runner)
        return selected, runner

    def test_keyboard_entry_uses_product_focus_before_home_selection(self):
        selected, runner = self.exercise(True)
        self.assertEqual(selected["text"], "Task 1: original request")
        self.assertEqual(runner.press_native_key.call_args_list, [
            mock.call(NativeKey.ARROW_DOWN), mock.call(NativeKey.HOME),
        ])

    def test_visible_list_without_product_focus_is_rejected(self):
        runner = mock.MagicMock()
        with self.assertRaisesRegex(RuntimeError, "product-owned focus"):
            self.exercise(False, runner)
        self.assertEqual(runner.press_native_key.call_args_list, [
            mock.call(NativeKey.ARROW_DOWN),
        ])


class HistoryDestinationBoundTest(unittest.TestCase):
    def test_original_middle_and_endpoints_require_focus_and_bounded_mounts(self):
        validate_destination({"focused": True, "mountedRows": 39})
        for found in (
            {"focused": True, "mountedRows": 40},
            {"focused": True, "mountedRows": 200},
            {"focused": False, "mountedRows": 9},
        ):
            with self.subTest(found=found), self.assertRaisesRegex(RuntimeError, "destination focus"):
                validate_destination(found)


class NativeThemeProtocolTest(unittest.TestCase):
    def test_uses_gtk_xsettings_theme_key_and_restores_original_preferences(self):
        runner = mock.MagicMock()
        runner.runtime_binding.cell_id = "desktop-linux-native"
        runner.runtime_manifest = {"source": {"commit": "source"}}
        runner.dom_evidence = {}
        cell = mock.MagicMock()
        cell.state_path.read_text.return_value = json.dumps({
            "sourceCommit": "source", "containerName": "original-cell",
        })
        previous = 'Net/ThemeName "Adwaita"\nGtk/EnableAnimations 1\n'
        cell.transport.run_argv.side_effect = [
            mock.Mock(stdout=json.dumps(value))
            for value in (previous, 'Net/ThemeName "Adwaita-dark"\n', previous)
        ]
        with mock.patch(
            "tooling.acceptance.gates.agent.chat_layout_visual.NativeDesktopLinuxProvisioner",
            return_value=cell,
        ), mock.patch("tooling.acceptance.gates.agent.chat_layout_visual.wait_until"):
            with native_theme(runner) as select:
                select("dark")
        calls = cell.transport.run_argv.call_args_list
        script = calls[1].args[0][5]
        self.assertIn("Net/ThemeName", script)
        self.assertNotIn("Gtk/ThemeName", script)
        self.assertEqual(calls[-1].args[0][-2:], ("restore", previous))
        self.assertEqual(runner.dom_evidence["layoutThemePreference"], {
            "preference": "Net/ThemeName", "themes": ["dark"], "restored": True,
        })


class HistoryVisualFocusTest(unittest.TestCase):
    def exercise(self, *, pointer_focus=False, keyboard_focus=True,
                 row_height=34, layout_height=34):
        runner = mock.MagicMock()
        runner.dom_evidence = {}
        state = {"mode": "pointer"}
        runner.click_visible.side_effect = lambda *_: state.update(mode="pointer")
        def execute(script, *_):
            if "data-pt-agent-composer-input" in script:
                state["mode"] = "pointer"
            return True

        runner.driver.execute_script.side_effect = execute

        def press(key):
            if key == NativeKey.ARROW_DOWN:
                state["mode"] = "keyboard"

        runner.press_native_key.side_effect = press

        def geometry(_, selector):
            return {
                "within": True, "rows": 9, "rowHeight": row_height,
                "layoutHeight": layout_height,
                "textBounded": True, "truncated": True,
                "focused": (keyboard_focus if state["mode"] == "keyboard" else pointer_focus)
                if selector.endswith("-list") else False,
            }

        with mock.patch.multiple(
            "tooling.acceptance.gates.agent.chat_layout_visual",
            native_theme=mock.Mock(side_effect=lambda _: nullcontext(mock.Mock())),
            resize=mock.Mock(), capture_layout=mock.Mock(),
            overlay_geometry=mock.Mock(side_effect=geometry),
            inspect_palette=mock.Mock(return_value={"review": "covered by palette contract tests"}),
        ):
            observations = history_visuals(runner, mock.Mock())
        return observations, runner

    def test_pointer_preserves_reading_and_keyboard_enters_list_in_every_theme_and_width(self):
        observations, runner = self.exercise()
        self.assertEqual(
            {(row["theme"], row["width"]) for row in observations},
            {(theme, width) for theme in ("light", "dark") for width in (1440, 880, 540)},
        )
        self.assertTrue(all(not row["pointerList"]["focused"] and row["list"]["focused"]
                            for row in observations))
        self.assertEqual(runner.press_native_key.call_args_list.count(mock.call(NativeKey.ARROW_DOWN)), 6)

    def test_rejects_pointer_focus_theft(self):
        with self.assertRaisesRegex(RuntimeError, "Pointer task list stole reading focus"):
            self.exercise(pointer_focus=True)

    def test_rejects_missing_keyboard_focus(self):
        with self.assertRaisesRegex(RuntimeError, "Themed task list lost focus"):
            self.exercise(keyboard_focus=False)

    def test_rejects_legacy_tall_rows(self):
        with self.assertRaisesRegex(RuntimeError, "row geometry"):
            self.exercise(row_height=56, layout_height=56)

    def test_requires_both_layout_and_rendered_geometry(self):
        for rendered, layout in ((35, 34), (34, 35), (float("nan"), 34), (34, float("nan"))):
            with self.subTest(rendered=rendered, layout=layout):
                with self.assertRaisesRegex(RuntimeError, "row geometry"):
                    self.exercise(row_height=rendered, layout_height=layout)


class PaintedPaletteTest(unittest.TestCase):
    def palette(self, theme):
        background, foreground = ([34, 37, 36], [241, 243, 242]) if theme == "dark" else (
            [253, 254, 253], [23, 26, 28])
        return {
            "documentScheme": theme,
            "conversation": {"background": background, "reading": background.copy()},
            "texts": [{"surface": surface, "background": background, "foreground": foreground}
                      for surface in ("message", "overlay")],
        }

    def test_accepts_readable_native_palettes_in_both_themes(self):
        for theme in ("light", "dark"):
            observed = self.palette(theme)
            validate_palette(observed, theme)
            self.assertTrue(all(row["contrast"] >= 4.5 for row in observed["texts"]))

    def test_rejects_outer_theme_stuck_in_light(self):
        observed = self.palette("dark")
        observed["documentScheme"] = "light"
        with self.assertRaisesRegex(RuntimeError, "Outer component theme"):
            validate_palette(observed, "dark")

    def test_rejects_hardcoded_white_conversation_rail(self):
        observed = self.palette("dark")
        observed["conversation"]["background"] = [255, 255, 255]
        with self.assertRaisesRegex(RuntimeError, "canonical reading surface"):
            validate_palette(observed, "dark")

    def test_rejects_unreadable_overlay_even_when_theme_and_geometry_match(self):
        observed = self.palette("dark")
        observed["texts"][1]["foreground"] = [23, 26, 28]
        with self.assertRaisesRegex(RuntimeError, "Unreadable dark overlay"):
            validate_palette(observed, "dark")

    def test_rejects_opposite_theme_message_background(self):
        observed = self.palette("dark")
        observed["texts"][0]["background"] = [255, 255, 255]
        with self.assertRaisesRegex(RuntimeError, "opposite theme"):
            validate_palette(observed, "dark")

    def test_rejects_missing_visible_message_evidence(self):
        observed = self.palette("dark")
        observed["texts"] = observed["texts"][1:]
        with self.assertRaisesRegex(RuntimeError, "no visible message"):
            validate_palette(observed, "dark")


if __name__ == "__main__":
    unittest.main()
