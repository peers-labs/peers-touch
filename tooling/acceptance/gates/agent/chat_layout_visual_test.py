"""Guard the original layout oracle's pointer and keyboard focus contract."""
from contextlib import nullcontext
import json
import unittest
from unittest import mock

from tooling.acceptance.drivers.native import NativeKey
from tooling.acceptance.gates.agent.chat_layout_visual import history_visuals, native_theme, validate_palette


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
    def exercise(self, *, pointer_focus=False, keyboard_focus=True):
        runner = mock.MagicMock()
        runner.dom_evidence = {}
        runner.driver.execute_script.return_value = True
        state = {"mode": "pointer"}
        runner.click_visible.side_effect = lambda *_: state.update(mode="pointer")

        def press(key):
            if key == NativeKey.ENTER:
                state["mode"] = "keyboard"

        runner.press_native_key.side_effect = press

        def geometry(_, selector):
            return {
                "within": True, "rows": 9, "rowHeight": 56,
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
        self.assertEqual(runner.press_native_key.call_args_list.count(mock.call(NativeKey.ENTER)), 6)

    def test_rejects_pointer_focus_theft(self):
        with self.assertRaisesRegex(RuntimeError, "Pointer task list stole reading focus"):
            self.exercise(pointer_focus=True)

    def test_rejects_missing_keyboard_focus(self):
        with self.assertRaisesRegex(RuntimeError, "Themed task list lost focus"):
            self.exercise(keyboard_focus=False)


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
