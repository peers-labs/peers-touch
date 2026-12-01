from __future__ import annotations

import base64
import io
import unittest
from unittest import mock

from PIL import Image

from tooling.acceptance.core.errors import DriverError, NativeInputBlocked
from tooling.acceptance.drivers.native.base import NativeInputMode
from tooling.acceptance.drivers.native.linux_x11 import LinuxX11NativeDesktopAdapter
from tooling.acceptance.drivers.native.runtime import RemoteNativeDesktopAdapter


def png_bytes() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (3, 2), (31, 47, 83)).save(output, format="PNG")
    return output.getvalue()


class NativeFileInputTest(unittest.TestCase):
    def setUp(self) -> None:
        self.adapter = LinuxX11NativeDesktopAdapter(":unused")

    def test_png_clipboard_keeps_original_bytes_and_declares_image_target(self) -> None:
        value = png_bytes()
        with mock.patch.object(self.adapter, "_write_clipboard") as write:
            self.adapter.write_clipboard_content(value, mime_type="image/png")
        write.assert_called_once_with(value, target="image/png")

    def test_text_clipboard_retains_existing_text_owner(self) -> None:
        with mock.patch.object(self.adapter, "write_clipboard") as write:
            self.adapter.write_clipboard_content(b"plain", mime_type="text/plain")
        write.assert_called_once_with(b"plain")

    def test_invalid_png_and_unsupported_mime_do_not_mutate_clipboard(self) -> None:
        for value, mime_type in ((b"not PNG", "image/png"), (b"private", "audio/wav")):
            with self.subTest(mime_type=mime_type):
                with mock.patch.object(self.adapter, "_write_clipboard") as write:
                    with self.assertRaises(DriverError):
                        self.adapter.write_clipboard_content(value, mime_type=mime_type)
                write.assert_not_called()

    def test_semantic_input_blocks_clipboard_before_reading_or_mutating(self) -> None:
        with mock.patch.object(
            type(self.adapter), "input_mode",
            new_callable=mock.PropertyMock,
            return_value=NativeInputMode.SEMANTIC_NON_INTRUSIVE,
        ), mock.patch.object(self.adapter, "_write_clipboard") as write:
            with self.assertRaises(NativeInputBlocked):
                self.adapter.write_clipboard_content(png_bytes(), mime_type="image/png")
        write.assert_not_called()

    def test_semantic_input_blocks_drop_before_file_or_display_access(self) -> None:
        with mock.patch.object(
            type(self.adapter), "input_mode",
            new_callable=mock.PropertyMock,
            return_value=NativeInputMode.SEMANTIC_NON_INTRUSIVE,
        ), mock.patch.object(self.adapter, "_open_display") as open_display:
            with self.assertRaises(NativeInputBlocked):
                self.adapter.drop_files_to_process(12, ("/private/file",), (10, 20))
        open_display.assert_not_called()

    def test_foreign_drop_point_is_rejected_before_protocol_mutation(self) -> None:
        with mock.patch.object(
            self.adapter, "_process_file_environment",
            return_value={"PT_ACTOR_ROOT": "/actor"},
        ), mock.patch.object(self.adapter, "activate_process"), mock.patch.object(
            self.adapter, "window_stack_at_point",
        ) as stack, mock.patch.object(self.adapter, "_open_display") as open_display:
            stack.return_value.error = ""
            stack.return_value.point_owned_by.return_value = False
            with self.assertRaisesRegex(DriverError, "owned"):
                self.adapter.drop_files_to_process(12, ("/actor/file",), (10, 20))
        open_display.assert_not_called()

    def test_invalid_drop_point_is_rejected_before_activation(self) -> None:
        for point in ((float("nan"), 1), (-1, 2), (1,)):
            with self.subTest(point=point), mock.patch.object(
                self.adapter, "activate_process",
            ) as activate:
                with self.assertRaisesRegex(DriverError, "point"):
                    self.adapter.drop_files_to_process(12, ("/actor/file",), point)
                activate.assert_not_called()

    def test_remote_clipboard_preserves_binary_type_and_content(self) -> None:
        value = png_bytes()
        adapter = RemoteNativeDesktopAdapter(mock.Mock(), "linux")
        with mock.patch.object(adapter, "_execute", return_value={}) as execute:
            adapter.write_clipboard_content(value, mime_type="image/png")
        execute.assert_called_once_with("write_clipboard_content", {
            "content": base64.b64encode(value).decode("ascii"), "mimeType": "image/png",
        })

    def test_remote_drop_preserves_process_and_staged_paths(self) -> None:
        adapter = RemoteNativeDesktopAdapter(mock.Mock(), "linux")
        with mock.patch.object(adapter, "_execute", return_value={}) as execute:
            adapter.drop_files_to_process(12, ("/actor/a b.txt",), (10.0, 20.0))
        execute.assert_called_once_with("drop_files_to_process", {
            "processId": 12, "paths": ["/actor/a b.txt"], "point": [10.0, 20.0],
        })


if __name__ == "__main__":
    unittest.main()
