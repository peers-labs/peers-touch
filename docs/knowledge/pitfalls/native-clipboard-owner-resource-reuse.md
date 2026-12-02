---
kind: pitfall
title: Native clipboard replacement must release its managed owner
status: active
owns:
  - tooling/acceptance/drivers/native/linux_x11.py
  - tooling/acceptance/tests/test_native_file_input_x11.py
related:
  - docs/architecture/engineering/acceptance/decisions.md
detected: 2026-12-01
---

# Replaced X11 clipboard owner keeps the same resource ID

Replacing a managed clipboard value timed out even though xclip had registered
the new value. The Driver compared its selection owner with the resource ID
sampled before terminating the previous xclip process. X11 can reuse that
released ID for the new process; inequality is not evidence of replacement.

The existing Driver must finish terminating the exact managed process before
sampling the current selection and starting its replacement. A process from a
previous native operation may be absent or a terminated zombie. Keep the stop
and registration waits bounded, retain PID command verification, and preserve
an unmanaged selection owner. Do not remove native input or clipboard restore
from the business Journey.

## How to detect a recurrence

`NativeFileInputX11Test.test_text_clipboard_can_replace_and_restore_a_managed_owner`
reproduces the original timeout in an isolated real X11 server. It checks
replacement through the same adapter and a new adapter, exact text readback,
old process termination and restoration of the original clipboard. The original
PNG, native Ctrl+V and file-selection self-tests must continue to pass.
