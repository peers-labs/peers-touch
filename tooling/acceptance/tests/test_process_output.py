"""Real pipe output must survive cancellation at the read boundary."""

from __future__ import annotations

import os
from pathlib import Path
import inspect
import select
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

from tooling.acceptance.core.launch_context import GateLaunchSpec, GateProcessLauncher


@unittest.skipUnless(os.name == "posix", "POSIX cancellation owner")
class ProcessOutputTest(unittest.TestCase):
    def test_existing_thread_signal_preserves_startup_and_owner_handlers(self):
        from tooling.acceptance.core.launch_context import _ProcessOutput

        lines, first = inspect.getsourcelines(_ProcessOutput.start)
        boundaries = {
            label: first + next(
                offset for offset, line in enumerate(lines) if text in line
            )
            for label, text in (
                ("handler-entry", "signal.signal(signum, defer)"),
                ("handlers-installed", "self.finished.clear()"),
                ("native-start", "self.thread.start()"),
            )
        }
        original_popen = subprocess.Popen
        for stage, boundary in boundaries.items():
            with self.subTest(stage=stage):
                send, delivered, stop = (
                    threading.Event(), threading.Event(), threading.Event()
                )
                helper_masks, processes, captures, injections = [], [], [], []
                original_mask = signal.pthread_sigmask(signal.SIG_BLOCK, set())
                original_handlers = {
                    signum: signal.getsignal(signum)
                    for signum in (signal.SIGINT, signal.SIGALRM)
                }

                def helper():
                    prior = signal.pthread_sigmask(
                        signal.SIG_UNBLOCK, {signal.SIGINT, signal.SIGALRM},
                    )
                    try:
                        helper_masks.append(signal.pthread_sigmask(signal.SIG_BLOCK, set()))
                        if send.wait(2) and not stop.is_set():
                            os.kill(os.getpid(), signal.SIGINT)
                            delivered.set()
                    finally:
                        signal.pthread_sigmask(signal.SIG_SETMASK, prior)

                existing_thread = threading.Thread(target=helper)
                existing_thread.start()

                def popen(*args, **kwargs):
                    process = original_popen(*args, **kwargs)
                    processes.append(process)
                    return process

                def trace_start(frame, event, arg):
                    if (
                        event == "line" and not injections
                        and frame.f_code is _ProcessOutput.start.__code__
                        and frame.f_lineno == boundary
                    ):
                        self.assertTrue(select.select(
                            [processes[0].stdout], [], [], 2,
                        )[0], "child output not ready at startup boundary")
                        injections.append(stage)
                        send.set()
                        self.assertTrue(delivered.wait(1))
                    return trace_start

                prior_trace = sys.gettrace()
                sys.settrace(trace_start)
                try:
                    with mock.patch(
                        "tooling.acceptance.core.launch_context.subprocess.Popen",
                        side_effect=popen,
                    ):
                        with self.assertRaises(KeyboardInterrupt):
                            GateProcessLauncher(termination_timeout_seconds=1).run(
                                GateLaunchSpec(
                                    (sys.executable, "-c",
                                     "import time;print('command started',flush=True);time.sleep(10)"),
                                    10, (),
                                ),
                                None,
                                capture_output=lambda out, err: captures.append((out, err)),
                            )
                    self.assertEqual(injections, [stage])
                    self.assertEqual(captures, [("command started\n", "")])
                    self.assertIsNotNone(processes[0].returncode)
                    self.assertTrue(processes[0].stdout.closed)
                    self.assertTrue(processes[0].stderr.closed)
                    self.assertEqual(
                        signal.pthread_sigmask(signal.SIG_BLOCK, set()), original_mask,
                    )
                    for signum, handler in original_handlers.items():
                        self.assertIs(signal.getsignal(signum), handler)
                    self.assertTrue(helper_masks)
                    self.assertFalse(helper_masks[0] & {signal.SIGINT, signal.SIGALRM})
                finally:
                    sys.settrace(prior_trace)
                    stop.set()
                    send.set()
                    existing_thread.join(timeout=1)
                    self.assertFalse(existing_thread.is_alive())
                    for process in processes:
                        if process.poll() is None:
                            os.killpg(process.pid, signal.SIGKILL)
                            process.communicate(timeout=1)

    def test_interrupt_before_and_during_reader_start_reaps_and_captures(self):
        from tooling.acceptance.core.launch_context import _ProcessOutput

        original_popen = subprocess.Popen
        original_start = threading.Thread.start
        for stage in ("before", "during", "after"):
            with self.subTest(stage=stage):
                processes, readers, captures = [], [], []
                interrupted = []
                original_mask = signal.pthread_sigmask(signal.SIG_BLOCK, set())

                def popen(*args, **kwargs):
                    process = original_popen(*args, **kwargs)
                    processes.append(process)
                    return process

                def start(thread):
                    readers.append(thread)
                    if stage in ("during", "after") and not interrupted:
                        self.assertTrue(select.select(
                            [processes[0].stdout], [], [], 2,
                        )[0], "child output not ready before reader startup")
                    if stage == "during" and not interrupted:
                        interrupted.append(stage)
                        signal.raise_signal(signal.SIGINT)
                    original_start(thread)
                    if stage == "after" and not interrupted:
                        interrupted.append(stage)
                        signal.raise_signal(signal.SIGINT)

                def before_start(frame, event, arg):
                    if (
                        stage == "before" and not interrupted
                        and event == "call"
                        and frame.f_code is _ProcessOutput.start.__code__
                    ):
                        self.assertTrue(select.select(
                            [processes[0].stdout], [], [], 2,
                        )[0], "child output not ready before interruption")
                        interrupted.append(stage)
                        signal.raise_signal(signal.SIGINT)
                    return before_start

                previous_trace = sys.gettrace()
                sys.settrace(before_start)
                try:
                    with mock.patch(
                        "tooling.acceptance.core.launch_context.subprocess.Popen",
                        side_effect=popen,
                    ), mock.patch.object(
                        threading.Thread, "start", side_effect=start, autospec=True,
                    ):
                        with self.assertRaises(KeyboardInterrupt):
                            GateProcessLauncher(termination_timeout_seconds=1).run(
                                GateLaunchSpec(
                                    (sys.executable, "-c",
                                     "import time;print('command started',flush=True);time.sleep(10)"),
                                    10, (),
                                ),
                                None,
                                capture_output=lambda out, err: captures.append((out, err)),
                            )
                    self.assertEqual(interrupted, [stage])
                    self.assertIsNotNone(processes[0].returncode)
                    self.assertEqual(captures, [("command started\n", "")])
                    self.assertEqual(
                        signal.pthread_sigmask(signal.SIG_BLOCK, set()), original_mask,
                    )
                    for reader in readers:
                        reader.join(timeout=1)
                        self.assertFalse(reader.is_alive())
                finally:
                    sys.settrace(previous_trace)
                    for process in processes:
                        if process.poll() is None:
                            os.killpg(process.pid, signal.SIGKILL)
                            process.communicate(timeout=1)

    def test_owner_interrupt_after_pipe_read_preserves_original_bytes(self):
        original_read = os.read
        original_signal = GateProcessLauncher._signal_process_tree
        released = threading.Event()
        readers = []
        captures = []
        program = (
            "import time;"
            "print('command started — 原始输出',flush=True);"
            "time.sleep(10)"
        )

        def interrupting_read(fd, size):
            data = original_read(fd, size)
            if b"command started" in data and not readers:
                readers.append(threading.current_thread())
                os.kill(os.getpid(), signal.SIGINT)
                if not released.wait(2):
                    raise AssertionError("owner did not enter process cleanup")
            return data

        def signal_process(process, *, force):
            released.set()
            original_signal(process, force=force)

        with mock.patch(
            "tooling.acceptance.core.launch_context.os.read",
            side_effect=interrupting_read,
        ), mock.patch.object(
            GateProcessLauncher, "_signal_process_tree",
            side_effect=signal_process,
        ):
            with self.assertRaises(KeyboardInterrupt):
                GateProcessLauncher(termination_timeout_seconds=1).run(
                    GateLaunchSpec((sys.executable, "-c", program), 10, ()),
                    None,
                    capture_output=lambda out, err: captures.append((out, err)),
                )
        self.assertEqual(
            captures, [("command started — 原始输出\n", "")],
        )
        self.assertEqual(len(readers), 1)
        self.assertIsNot(readers[0], threading.main_thread())
        readers[0].join(timeout=1)
        self.assertFalse(readers[0].is_alive(), "output reader survived cleanup")

    def test_completed_command_preserves_both_streams(self):
        captures = []
        completed = GateProcessLauncher().run(
            GateLaunchSpec(
                (sys.executable, "-c",
                 "import sys;print('stdout 原文');print('stderr 原文',file=sys.stderr)"),
                5,
                (),
            ),
            None,
            capture_output=lambda out, err: captures.append((out, err)),
        )
        self.assertEqual(completed.returncode, 0)
        self.assertEqual(completed.stdout, "stdout 原文\n")
        self.assertEqual(completed.stderr, "stderr 原文\n")
        self.assertEqual(captures, [(completed.stdout, completed.stderr)])

    def test_reader_is_not_retried_while_still_running(self):
        from tooling.acceptance.core.launch_context import _ProcessOutput

        entered, release = threading.Event(), threading.Event()
        process = mock.Mock(args=("synthetic",))

        def communicate(*, timeout):
            entered.set()
            if not release.wait(2):
                raise AssertionError("synthetic reader was not released")
            return "original", "diagnostic"

        process.communicate.side_effect = communicate
        output = _ProcessOutput(process)
        output.start(2)
        try:
            self.assertTrue(entered.wait(1))
            with self.assertRaises(subprocess.TimeoutExpired):
                output.drain(0.01)
            self.assertEqual(process.communicate.call_count, 1)
        finally:
            release.set()
            output.thread.join(timeout=1)
        self.assertFalse(output.thread.is_alive())
        self.assertEqual(output.drain(1), ("original", "diagnostic"))
        self.assertEqual(process.communicate.call_count, 1)

    def test_console_retry_joins_original_reader_and_keeps_absolute_cleanup_end(self):
        from tooling.acceptance.core.errors import EphemeralLaunchCleanupFailed
        from tooling.acceptance.core.lease import NativeConsoleLease

        original_read = os.read
        for retry_blocked in (False, True):
            with self.subTest(retry_blocked=retry_blocked), tempfile.TemporaryDirectory() as directory, mock.patch(
                "tooling.acceptance.core.lease.native_console_lease_path",
                return_value=Path(directory) / "console.lock",
            ), NativeConsoleLease("synthetic-output-retry", time.time() + 30) as lease:
                release = threading.Event()
                readers, captures, cleanup_ends = [], [], []
                launcher = GateProcessLauncher(console_lease=lease, termination_timeout_seconds=0.25)
                original_terminate = launcher._terminate

                def blocked_read(fd, size):
                    data = original_read(fd, size)
                    if b"command started" in data and not readers:
                        readers.append(threading.current_thread())
                        os.kill(os.getpid(), signal.SIGINT)
                        if not release.wait(3):
                            raise AssertionError("fixture did not release original reader")
                    return data

                def terminate(process, communication=None):
                    cleanup_ends.append(launcher._cleanup_deadline())
                    if len(cleanup_ends) == 1:
                        raise EphemeralLaunchCleanupFailed(
                            "synthetic initial cleanup interruption", operation="gate_process",
                        )
                    return original_terminate(process, communication)

                try:
                    with mock.patch(
                        "tooling.acceptance.core.launch_context.os.read", side_effect=blocked_read,
                    ), mock.patch.object(launcher, "_terminate", side_effect=terminate):
                        with self.assertRaisesRegex(EphemeralLaunchCleanupFailed, "initial cleanup"):
                            launcher.run(GateLaunchSpec(
                                (sys.executable, "-c",
                                 "import sys,time;print('command started 原文',flush=True);"
                                 "print('stderr 原文',file=sys.stderr,flush=True);time.sleep(10)"),
                                5, (),
                            ), None, capture_output=lambda out, err: captures.append((out, err)))
                        self.assertEqual(len(readers), 1)
                        original_output = launcher._communication
                        self.assertIs(original_output.thread, readers[0])
                        self.assertTrue(readers[0].is_alive())
                        self.assertTrue(lease._actors)
                        if retry_blocked:
                            with self.assertRaises(EphemeralLaunchCleanupFailed):
                                lease.release()
                            self.assertTrue(lease._actors)
                            self.assertIs(launcher._communication, original_output)
                            self.assertTrue(readers[0].is_alive())
                            self.assertEqual(captures, [])
                        release.set()
                        readers[0].join(timeout=1)
                        self.assertFalse(readers[0].is_alive())
                        lease.release()
                    self.assertTrue(all(end == cleanup_ends[0] for end in cleanup_ends))
                    self.assertEqual(lease._actors, {})
                    self.assertIsNone(launcher._communication)
                    self.assertEqual(captures, [("command started 原文\n", "stderr 原文\n")])
                finally:
                    release.set()
                    if readers:
                        readers[0].join(timeout=1)
                    launcher.cleanup()

    def test_timeout_recovery_interrupt_keeps_original_cleanup_output(self):
        from tooling.acceptance.core.errors import EphemeralLaunchTimeout

        original_read = os.read
        captures, readers = [], []
        program = """
import signal,sys,time
from pathlib import Path
def cleanup(_signal,_frame):
    print('cleanup stdout original',flush=True)
    print('cleanup stderr original',file=sys.stderr,flush=True)
    signal.signal(signal.SIGTERM,signal.SIG_IGN)
signal.signal(signal.SIGTERM,cleanup)
print('work stdout original',flush=True)
print('work stderr original',file=sys.stderr,flush=True)
Path(sys.argv[1]).touch()
time.sleep(10)
"""
        with tempfile.TemporaryDirectory() as temporary:
            ready = Path(temporary) / "ready"
            argv = (sys.executable, "-c", program, str(ready))
            process = subprocess.Popen(
                argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, text=True, start_new_session=True,
            )

            def interrupted_read(fd, size):
                data = original_read(fd, size)
                if b"cleanup stdout original" in data and not readers:
                    readers.append(threading.current_thread())
                    os.kill(os.getpid(), signal.SIGINT)
                return data

            try:
                end = time.monotonic() + 5
                while not ready.exists():
                    self.assertIsNone(process.poll())
                    self.assertLess(time.monotonic(), end)
                    time.sleep(0.005)
                with mock.patch(
                    "tooling.acceptance.core.launch_context.subprocess.Popen",
                    return_value=process,
                ), mock.patch(
                    "tooling.acceptance.core.launch_context.os.read",
                    side_effect=interrupted_read,
                ):
                    with self.assertRaises(EphemeralLaunchTimeout):
                        GateProcessLauncher(termination_timeout_seconds=0.5).run(
                            GateLaunchSpec(argv, 0.08, ()), None,
                            capture_output=lambda out, err: captures.append((out, err)),
                        )
                self.assertEqual(captures, [(
                    "work stdout original\ncleanup stdout original\n",
                    "work stderr original\ncleanup stderr original\n",
                )])
                self.assertEqual(len(readers), 1)
                self.assertIsNot(readers[0], threading.main_thread())
                readers[0].join(timeout=1)
                self.assertFalse(readers[0].is_alive())
                self.assertIsNotNone(process.returncode)
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.communicate(timeout=1)


if __name__ == "__main__":
    unittest.main()
