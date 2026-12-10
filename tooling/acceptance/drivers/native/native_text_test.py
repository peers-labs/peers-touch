"""Native text admission and keyboard routing; no OS input is emitted."""
from __future__ import annotations

import unittest
import ctypes
from dataclasses import replace
from types import SimpleNamespace
from unittest import mock

try:
    from Xlib import X, XK
except ModuleNotFoundError:
    X = XK = None
from tooling.acceptance.core.errors import DriverError, NativeInputBlocked
from tooling.acceptance.drivers.native.base import (
    LocalNativeInputIdentity, NativeInputIsolation, NativeInputMode, NativeKey, NativeModifier,
)
from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter
from tooling.acceptance.drivers.native.linux_xkb import KeyboardMap
from tooling.acceptance.drivers.native.macos import MacOSNativeDesktopAdapter
from tooling.acceptance.drivers.native.runtime import RemoteNativeDesktopAdapter


class MacNativeTextTests(unittest.TestCase):
    def adapter(self):
        mode = NativeInputMode.EXCLUSIVE_NATIVE_INPUT
        return MacOSNativeDesktopAdapter(mode, input_identity=LocalNativeInputIdentity(
            mode, NativeInputIsolation.ISOLATED_GUI_SESSION, "acceptance", "", "null",
        ))

    def test_unicode_and_surrogate_pairs_use_same_pid_native_key_pairs(self):
        adapter = self.adapter()
        with mock.patch.object(adapter, "activate_process") as activate, mock.patch.object(
            adapter, "post_key",
        ) as key, mock.patch.object(adapter, "_shortcut_key_code", return_value=12), mock.patch.object(
            adapter, "write_clipboard",
        ) as clipboard:
            adapter.replace_text_to_process(314, "文😀a")
        activate.assert_called_once_with(314)
        self.assertEqual(key.call_args_list, [
            mock.call(NativeKey.A, modifiers=(NativeModifier.PRIMARY,), private_source=True),
            *(mock.call(NativeKey.A, text=c, private_source=True) for c in "文😀a"),
        ])
        clipboard.assert_not_called()

    def test_invalid_value_is_refused_before_selection_or_activation(self):
        adapter = self.adapter()
        for value in ("", "secret\n", "\ud800", None):
            with self.subTest(value=repr(value)), mock.patch.object(
                adapter, "activate_process",
            ) as activate, mock.patch.object(adapter, "post_key") as key:
                with self.assertRaises(DriverError):
                    adapter.replace_text_to_process(314, value)
                activate.assert_not_called()
                key.assert_not_called()

    def test_semantic_mode_cannot_activate_or_type(self):
        adapter = MacOSNativeDesktopAdapter()
        with mock.patch.object(type(adapter), "input_mode", new_callable=mock.PropertyMock,
                               return_value=NativeInputMode.SEMANTIC_NON_INTRUSIVE), mock.patch.object(
            adapter, "activate_process",
        ) as activate:
            with self.assertRaises(NativeInputBlocked):
                adapter.replace_text_to_process(314, "secret")
        activate.assert_not_called()

    def test_non_us_command_layout_selects_character_a_at_its_actual_key(self):
        adapter = self.adapter()
        carbon, foundation = mock.Mock(), mock.Mock()
        carbon.TISCopyCurrentKeyboardLayoutInputSource.return_value = 41
        carbon.TISGetInputSourceProperty.return_value = 42
        carbon.LMGetKbdType.return_value = 40
        foundation.CFDataGetBytePtr.return_value = 43

        def translate(layout, code, action, flags, keyboard_type, options, dead, size, count, output):
            self.assertEqual((layout, action, flags, keyboard_type, options), (43, 0, 1, 40, 1))
            count._obj.value = 1
            output[0] = ord("a") if code == 12 else ord("q")
            return 0

        carbon.UCKeyTranslate.side_effect = translate

        class PropertyRef(ctypes.c_void_p):
            @classmethod
            def in_dll(cls, *args):
                return cls(44)

        with mock.patch("ctypes.CDLL", side_effect=[carbon, foundation]), mock.patch(
            "ctypes.c_void_p", PropertyRef,
        ):
            self.assertEqual(adapter._shortcut_key_code(NativeKey.A, (NativeModifier.PRIMARY,)), 12)
        foundation.CFRelease.assert_called_once_with(41)

    def test_unsupported_layout_cannot_activate_or_clear_field(self):
        adapter = self.adapter()
        with mock.patch.object(adapter, "_shortcut_key_code", side_effect=DriverError("unsupported")), mock.patch.object(
            adapter, "activate_process",
        ) as activate, mock.patch.object(adapter, "post_key") as key:
            with self.assertRaises(DriverError):
                adapter.replace_text_to_process(314, "secret")
        activate.assert_not_called()
        key.assert_not_called()

    def test_resolved_command_key_reaches_coregraphics_without_us_fallback(self):
        adapter = self.adapter()
        graphics, foundation = mock.Mock(), mock.Mock()
        graphics.CGEventSourceCreate.return_value = 11
        graphics.CGEventCreateKeyboardEvent.return_value = 12
        with mock.patch.object(adapter, "_shortcut_key_code", return_value=12), mock.patch.object(
            adapter, "_event_frameworks", return_value=(graphics, foundation),
        ):
            adapter.post_key(NativeKey.A, modifiers=(NativeModifier.PRIMARY,), private_source=True)
        self.assertEqual(graphics.CGEventCreateKeyboardEvent.call_args_list, [
            mock.call(11, 55, True), mock.call(11, 12, True),
            mock.call(11, 12, False), mock.call(11, 55, False),
        ])


@unittest.skipUnless(X is not None, "requires the declared Linux python-xlib dependency")
class X11NativeTextTests(unittest.TestCase):
    def setUp(self):
        self.adapter = LinuxX11NativeDesktopAdapter(":unused")
        self.display = mock.Mock()
        self.display.display.info = SimpleNamespace(min_keycode=8, max_keycode=13)
        self.rows = [
            [ord("a"), ord("A")], [ord("b"), ord("B")], [ord("-"), ord("_")],
            [ord("1"), ord("!")], [XK.string_to_keysym("Control_L"), 0],
            [XK.string_to_keysym("Shift_L"), 0],
        ]
        self.display.get_keyboard_mapping.return_value = self.rows
        self.bindings = [[13], [], [12], [], [], [], [], []]
        self.display.get_modifier_mapping.return_value = self.bindings
        self.keyboard = KeyboardMap(
            b"map", ((0, ()), (1, ((1, 1, 1),))),
            {code: ((1 if code < 12 else 0, 0, 0, 0), 1, len(row), tuple(row))
             for code, row in enumerate(self.rows, 8)},
            {12: (bytes([1, 4, 4, 4, 0, 0, 0, 0]),),
             13: (bytes([1, 4, 1, 1, 0, 0, 0, 0]),)}, frozenset(),
        )
        self.enterContext(mock.patch("tooling.acceptance.drivers.native.linux_xkb.read_keyboard",
                                     return_value=self.keyboard))
        self.enterContext(mock.patch("tooling.acceptance.drivers.native.linux_xkb.require_default_state"))
        self.display.query_keymap.return_value = [0] * 32
        self.display.screen().root.query_pointer.return_value.mask = 0
        self.display.screen().root.query_pointer.return_value.child = 0
        self.open = self.enterContext(mock.patch.object(self.adapter, "_open_display",
                                                       return_value=self.display))
        self.activate = self.enterContext(mock.patch.object(self.adapter, "activate_process"))
        self.target = mock.Mock(id=50)
        self.display.screen().root.id = 1
        self.target.query_tree.return_value.parent = self.display.screen().root
        self.display.get_input_focus.return_value.focus = self.target
        self.target.grab_keyboard.return_value = X.GrabSuccess
        self.enterContext(mock.patch.object(self.adapter, "_active_window", return_value=self.target))
        self.enterContext(mock.patch.object(self.adapter, "_window_pid", return_value=314))
        self.input = self.enterContext(mock.patch("Xlib.ext.xtest.fake_input"))

    def test_full_value_uses_real_mappings_and_releases_grab_without_clipboard(self):
        with mock.patch.object(self.adapter, "write_clipboard") as clipboard:
            self.adapter.replace_text_to_process(314, "aB-1")
        self.activate.assert_called_once_with(314)
        self.assertEqual(self.input.call_args_list, [
            mock.call(self.display, X.KeyPress, 12), mock.call(self.display, X.KeyPress, 8),
            mock.call(self.display, X.KeyRelease, 8), mock.call(self.display, X.KeyRelease, 12),
            mock.call(self.display, X.KeyPress, 8), mock.call(self.display, X.KeyRelease, 8),
            mock.call(self.display, X.KeyPress, 13), mock.call(self.display, X.KeyPress, 9),
            mock.call(self.display, X.KeyRelease, 9), mock.call(self.display, X.KeyRelease, 13),
            mock.call(self.display, X.KeyPress, 10), mock.call(self.display, X.KeyRelease, 10),
            mock.call(self.display, X.KeyPress, 11), mock.call(self.display, X.KeyRelease, 11),
        ])
        self.display.ungrab_server.assert_called_once()
        self.display.close.assert_called_once()
        clipboard.assert_not_called()
        self.display.ungrab_keyboard.assert_called_once_with(X.CurrentTime)

    def test_foreign_focus_is_refused_even_when_original_process_is_active(self):
        foreign = mock.Mock(id=99)
        foreign.query_tree.return_value.parent = self.display.screen().root
        self.display.get_input_focus.return_value.focus = foreign
        with self.assertRaisesRegex(DriverError, "focus is outside"):
            self.adapter.replace_text_to_process(314, "a")
        self.input.assert_not_called()
        self.target.grab_keyboard.assert_not_called()

    def test_focus_in_original_window_child_is_accepted(self):
        child = mock.Mock(id=51)
        child.query_tree.return_value.parent = self.target
        child.grab_keyboard.return_value = X.GrabSuccess
        self.display.get_input_focus.return_value.focus = child
        self.adapter.replace_text_to_process(314, "a")
        child.grab_keyboard.assert_called_once()
        self.assertTrue(self.input.called)

    def test_unchanged_symbols_with_removed_or_aliased_modifiers_emit_no_input(self):
        for bindings in (
            [[13], [], [], [], [], [], [], []],
            [[], [], [12], [], [], [], [], []],
            [[13], [], [12], [12], [], [], [], []],
        ):
            with self.subTest(bindings=bindings):
                self.display.get_modifier_mapping.return_value = bindings
                with self.assertRaises(DriverError):
                    self.adapter.replace_text_to_process(314, "a")
                self.input.assert_not_called()

    def test_existing_keyboard_grab_is_refused_before_any_key(self):
        self.target.grab_keyboard.return_value = X.AlreadyGrabbed
        with self.assertRaisesRegex(DriverError, "already grabbed"):
            self.adapter.replace_text_to_process(314, "a")
        self.input.assert_not_called()
        self.display.ungrab_keyboard.assert_not_called()

    def test_passive_ancestor_grab_refuses_without_events_and_releases_only_owned_probes(self):
        root = self.display.screen().root

        def conflict(*args, **kwargs):
            kwargs["onerror"](RuntimeError("BadAccess"), None)

        root.grab_key.side_effect = conflict
        with self.assertRaisesRegex(DriverError, "passive keyboard grab"):
            self.adapter.replace_text_to_process(314, "a")
        self.input.assert_not_called()
        self.assertEqual(root.grab_key.call_count, root.ungrab_key.call_count)
        self.assertEqual(self.target.grab_key.call_count, self.target.ungrab_key.call_count)
        self.display.ungrab_server.assert_called_once()

    def test_passive_pointer_descendant_is_included_in_route_qualification(self):
        child = mock.Mock(id=51)
        self.display.screen().root.query_pointer.return_value.child = self.target
        self.target.query_pointer.return_value.child = child
        child.query_pointer.return_value.child = 0
        self.adapter.replace_text_to_process(314, "a")
        self.assertTrue(child.grab_key.called)
        self.assertEqual(child.grab_key.call_count, child.ungrab_key.call_count)

    def test_observed_default_xorg_clear_locks_modifiers_are_qualified(self):
        keyboard = replace(self.keyboard, actions={
            12: (bytes([1, 5, 4, 4, 0, 0, 0, 0]),),
            13: (bytes([1, 1, 1, 1, 0, 0, 0, 0]),),
        })
        with mock.patch("tooling.acceptance.drivers.native.linux_xkb.read_keyboard",
                        return_value=keyboard):
            self.adapter.replace_text_to_process(314, "aB")
        self.assertIn(mock.call(self.display, X.KeyPress, 12), self.input.call_args_list)
        self.assertIn(mock.call(self.display, X.KeyPress, 13), self.input.call_args_list)

    def test_clear_locks_action_still_refuses_existing_xkb_locks_before_input(self):
        with mock.patch("tooling.acceptance.drivers.native.linux_xkb.require_default_state",
                        side_effect=DriverError("locked state")):
            with self.assertRaisesRegex(DriverError, "locked state"):
                self.adapter.replace_text_to_process(314, "aB")
        self.input.assert_not_called()

    def test_unmapped_final_character_cannot_clear_valid_prefix(self):
        with self.assertRaises(DriverError):
            self.adapter.replace_text_to_process(314, "a-z")
        self.activate.assert_not_called()
        self.input.assert_not_called()
        self.display.close.assert_called_once()

    def test_layout_drift_foreign_pid_held_keys_and_nondefault_group_refuse_before_input(self):
        for failure in ("layout", "pid", "keys", "group"):
            with self.subTest(failure=failure):
                self.display.reset_mock()
                self.display.get_keyboard_mapping.side_effect = (
                    [self.rows, list(reversed(self.rows))] if failure == "layout" else None
                )
                self.display.query_keymap.return_value = [1 if failure == "keys" else 0] * 32
                self.display.screen().root.query_pointer.return_value.mask = (
                    0x2000 if failure == "group" else 0
                )
                with mock.patch.object(self.adapter, "_window_pid",
                                       return_value=99 if failure == "pid" else 314):
                    with self.assertRaises(DriverError):
                        self.adapter.replace_text_to_process(314, "a")
                self.input.assert_not_called()
                self.display.ungrab_server.assert_called_once()
                self.display.close.assert_called_once()

    def test_failed_native_key_pair_releases_modifier_and_server(self):
        original = OSError("input failed")
        self.input.side_effect = [None, original, None, None]
        with self.assertRaises(DriverError) as caught:
            self.adapter.replace_text_to_process(314, "a")
        self.assertIs(caught.exception.__cause__, original)
        self.assertEqual(self.input.call_args_list[-2:], [
            mock.call(self.display, X.KeyRelease, 8), mock.call(self.display, X.KeyRelease, 12),
        ])
        self.display.ungrab_server.assert_called_once()
        self.display.close.assert_called_once()

    def test_semantic_mode_refuses_before_display_access(self):
        with mock.patch.object(type(self.adapter), "input_mode", new_callable=mock.PropertyMock,
                               return_value=NativeInputMode.SEMANTIC_NON_INTRUSIVE):
            with self.assertRaises(NativeInputBlocked):
                self.adapter.replace_text_to_process(314, "a")
        self.open.assert_not_called()
        self.activate.assert_not_called()
        self.input.assert_not_called()

    def test_old_text_parameter_cannot_silently_emit_an_unrelated_key(self):
        with self.assertRaises(DriverError):
            self.adapter.post_key(NativeKey.A, text="secret")
        self.open.assert_not_called()


class RemoteNativeTextTests(unittest.TestCase):
    def test_linux_uses_original_transport_with_exact_process_and_value(self):
        adapter = RemoteNativeDesktopAdapter(mock.Mock(), "linux")
        with mock.patch.object(adapter, "_execute") as execute:
            adapter.replace_text_to_process(314, "native-test")
        execute.assert_called_once_with("replace_text_to_process", {
            "processId": 314, "value": "native-test",
        })

    def test_unsupported_remote_platform_does_not_fall_back_to_paste(self):
        adapter = RemoteNativeDesktopAdapter(mock.Mock(), "win32")
        with mock.patch.object(adapter, "_execute") as execute:
            with self.assertRaises(DriverError):
                adapter.replace_text_to_process(314, "native-test")
        execute.assert_not_called()


if __name__ == "__main__":
    unittest.main()
