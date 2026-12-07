from contextlib import nullcontext
import unittest
from unittest import mock

from tooling.acceptance.drivers.native.macos_panels import press_panel_button


class PanelAbsenceTest(unittest.TestCase):
    def test_completed_absence_stops_before_another_read_or_action(self):
        api = mock.Mock()
        api.attribute.return_value = nullcontext(object())
        api.items.return_value = []
        with (
            mock.patch("tooling.acceptance.drivers.native.macos_panels._Accessibility", return_value=api),
            mock.patch("tooling.acceptance.drivers.native.macos_panels.time.sleep") as sleep,
        ):
            result = press_panel_button(123, "Cancel", ("Open",), timeout_seconds=1.5)

        self.assertFalse(result["pressed"])
        api.attribute.assert_called_once_with(
            api.ax.AXUIElementCreateApplication.return_value, "AXWindows", required=True,
        )
        api.reads.begin_observation.assert_called_once()
        api.reads.perform_action.assert_not_called()
        sleep.assert_not_called()
        api.cf.CFRelease.assert_called_once_with(api.ax.AXUIElementCreateApplication.return_value)

    def test_failed_required_window_read_cannot_become_absence(self):
        api = mock.Mock()
        api.attribute.side_effect = RuntimeError("required AXWindows failed")
        with mock.patch(
            "tooling.acceptance.drivers.native.macos_panels._Accessibility", return_value=api,
        ):
            with self.assertRaisesRegex(RuntimeError, "required AXWindows failed"):
                press_panel_button(123, "Cancel", ("Open",), timeout_seconds=1.5)

        api.items.assert_not_called()
        api.reads.perform_action.assert_not_called()
        api.cf.CFRelease.assert_called_once_with(api.ax.AXUIElementCreateApplication.return_value)


if __name__ == "__main__":
    unittest.main()
