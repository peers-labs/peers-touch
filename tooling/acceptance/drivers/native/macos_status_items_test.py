from __future__ import annotations

import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from tooling.acceptance.drivers.native.macos_status_items import status_item


class NativeStatusItemTests(unittest.TestCase):
    """Exercise fresh tree selection and native reference/action ownership."""

    def setUp(self) -> None:
        self.item = {
            "AXRole": "AXMenuBarItem", "AXHelp": "电脑操作", "AXTitle": "暂无工具运行",
            "AXPosition": [489, 0], "AXSize": [118, 33],
        }
        self.bar = {"AXChildren": [self.item]}
        self.app = {"AXExtrasMenuBar": self.bar}
        self.references = {}
        self.presses = []

        def retain(value):
            key = id(value)
            self.references[key] = self.references.get(key, 0) + 1
            return value

        def release(value):
            key = id(value)
            self.references[key] -= 1
            self.assertGreaterEqual(self.references[key], 0)

        def copy(element, name, *, required=False):
            value = element.get(name)
            if value is None and required:
                raise RuntimeError("required native attribute failed")
            return retain(value) if value is not None else None

        def geometry(value, kind, output):
            output._obj.first, output._obj.second = value
            return True

        self.native = {
            "application_services": SimpleNamespace(
                AXUIElementCreateApplication=lambda pid: retain(self.app),
                AXValueGetValue=Mock(side_effect=geometry),
            ),
            "core_foundation": SimpleNamespace(CFRetain=retain, CFRelease=release),
            "copy_attribute": copy, "array_items": lambda value: value or [],
            "copied_text": lambda item, name: item.get(name, ""),
            "copied_boolean": lambda item, name, **kwargs: item[name],
            "perform_action": lambda item, action: self.presses.append(item),
            "reads": SimpleNamespace(read_deadline=time.monotonic() + 1),
        }
        self.addCleanup(lambda: self.assertTrue(all(count == 0 for count in self.references.values())))

    def open_menu(self):
        action = {"AXTitle": "查看镜像", "AXEnabled": True}
        menu = {"AXRole": "AXMenu", "AXChildren": [action]}
        self.item["AXChildren"] = [menu]
        return action

    def test_fresh_extras_tree_reports_the_replacement_status_item(self):
        observed = status_item(self.native, 123, "电脑操作")
        self.assertEqual(observed["title"], "暂无工具运行")
        self.assertEqual(observed["position"], [489, 0])
        self.assertEqual(observed["size"], [118, 33])
        self.assertEqual(self.presses, [])

    def test_duplicate_identity_refuses_before_native_input(self):
        self.bar["AXChildren"].append(dict(self.item))
        with self.assertRaisesRegex(RuntimeError, "ambiguous"):
            status_item(self.native, 123, "电脑操作", "查看镜像")
        self.assertEqual(self.presses, [])

    def test_menu_actions_borrow_the_same_native_item_and_press_once(self):
        action = self.open_menu()
        self.assertEqual(status_item(self.native, 123, "电脑操作", "查看镜像"), {"pressed": True})
        self.assertEqual(self.presses, [self.item, action])

    def test_failed_initial_press_is_never_replayed(self):
        def fail(item, action):
            self.presses.append(item)
            raise RuntimeError("unknown native reply")
        self.native["perform_action"] = fail
        with self.assertRaisesRegex(RuntimeError, "unknown native reply"):
            status_item(self.native, 123, "电脑操作", "查看镜像")
        self.assertEqual(self.presses, [self.item])

    def test_disabled_action_is_not_pressed(self):
        action = self.open_menu()
        action["AXEnabled"] = False
        with self.assertRaisesRegex(RuntimeError, "disabled"):
            status_item(self.native, 123, "电脑操作", "查看镜像")
        self.assertEqual(self.presses, [self.item])

    def test_unopened_menu_cannot_extend_its_read_deadline(self):
        self.native["reads"].read_deadline = time.monotonic() - 1
        with self.assertRaisesRegex(RuntimeError, "deadline"):
            status_item(self.native, 123, "电脑操作", "查看镜像")
        self.assertEqual(self.presses, [self.item])

    def test_missing_required_bar_releases_the_original_application(self):
        self.app.clear()
        with self.assertRaisesRegex(RuntimeError, "required native attribute"):
            status_item(self.native, 123, "电脑操作")
        self.assertEqual(self.presses, [])
