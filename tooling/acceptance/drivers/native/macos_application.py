"""Public LaunchServices lifecycle for the original local Tauri launcher."""

from __future__ import annotations

import ctypes
from pathlib import Path
import subprocess
import time
from typing import Any, Mapping

from tooling.acceptance.core.drivers.launcher import ObservedNativeTermination
from tooling.acceptance.core.errors import DriverError


class MacOSApplicationProcess:
    """Retain the actual callback object, including an uncertain pending launch."""

    def __init__(self, descriptor: Mapping[str, Any], environment: Mapping[str, str]) -> None:
        from AppKit import NSWorkspace, NSWorkspaceOpenConfiguration
        from Foundation import NSDate, NSDefaultRunLoopMode, NSRunLoop, NSURL

        self._date = NSDate
        self._mode = NSDefaultRunLoopMode
        self._loop = NSRunLoop.currentRunLoop()
        self._url = NSURL.fileURLWithPath_(descriptor["path"])
        self._workspace = NSWorkspace.sharedWorkspace()
        self._configuration = NSWorkspaceOpenConfiguration.configuration()
        self._configuration.setEnvironment_(dict(environment))
        self._configuration.setArguments_([])
        self._configuration.setCreatesNewApplicationInstance_(True)
        self._configuration.setAllowsRunningApplicationSubstitution_(False)
        self._configuration.setActivates_(False)
        self._configuration.setAddsToRecentItems_(False)
        self._configuration.setPromptsUserIfNeeded_(False)
        self._descriptor = dict(descriptor)
        self._application = None
        self._reply_received = False
        self._launch_error = None
        self.pid: int | None = None
        self.identity: dict[str, Any] | None = None
        self.spawn_refused = False

        def completed(application, error) -> None:
            self._application = application
            self._launch_error = error
            self._reply_received = True
            self.spawn_refused = application is None and error is not None
            if application is not None:
                self.pid = int(application.processIdentifier())

        self._completed = completed

    def _pump(self, seconds: float) -> None:
        self._loop.runMode_beforeDate_(
            self._mode, self._date.dateWithTimeIntervalSinceNow_(max(0, seconds)),
        )

    def _await_reply(self, timeout: float) -> None:
        ends = time.monotonic() + timeout
        while not self._reply_received and time.monotonic() < ends:
            self._pump(min(0.05, max(0, ends - time.monotonic())))
        if not self._reply_received:
            raise subprocess.TimeoutExpired("NSWorkspace original app launch", timeout)

    def start(self, timeout: float) -> None:
        self._workspace.openApplicationAtURL_configuration_completionHandler_(
            self._url, self._configuration, self._completed,
        )
        self._await_reply(timeout)
        if self._application is None or self._launch_error is not None:
            code = int(self._launch_error.code()) if self._launch_error is not None else None
            raise DriverError(f"NSWorkspace application launch refused (code {code})")
        application = self._application
        bundle_url, executable_url = application.bundleURL(), application.executableURL()
        if bundle_url is None or executable_url is None or not self.pid or self.pid <= 0:
            raise DriverError("NSWorkspace returned incomplete original application identity")
        self.identity = {
            "processId": self.pid,
            "identifier": str(application.bundleIdentifier()),
            "path": str(Path(str(bundle_url.path())).resolve()),
            "executablePath": str(Path(str(executable_url.path())).resolve()),
        }
        for field in ("identifier", "path", "executablePath"):
            if self.identity[field] != self._descriptor[field]:
                raise DriverError("NSWorkspace application identity differs from its verified bundle")
        responsible = ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid
        responsible.argtypes = [ctypes.c_int]
        responsible.restype = ctypes.c_int
        self.identity["responsibleProcessId"] = int(responsible(self.pid))

    def poll(self) -> ObservedNativeTermination | None:
        self._pump(0)
        if self._application is not None and self._application.isTerminated():
            return ObservedNativeTermination(self.pid)
        return None

    def wait(self, timeout: float) -> ObservedNativeTermination:
        ends = time.monotonic() + timeout
        while time.monotonic() < ends:
            observed = self.poll()
            if observed is not None:
                return observed
            self._pump(min(0.05, max(0, ends - time.monotonic())))
        raise subprocess.TimeoutExpired("NSWorkspace original application", timeout)

    def terminate(self) -> None:
        if self._application is None:
            self._await_reply(5.0)
        if self._application is not None:
            self._application.terminate()

    def kill(self) -> None:
        if self._application is None:
            raise DriverError("NSWorkspace original launch identity remains unknown")
        self._application.forceTerminate()
