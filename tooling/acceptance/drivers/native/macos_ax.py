"""One bounded AX error policy for native observations and one-shot actions."""

from __future__ import annotations

import ctypes
import time
from collections.abc import Callable
from dataclasses import dataclass


_REF = ctypes.c_void_p
# -25204 notification/reply timeout and -25200 cannot-complete are both
# transient "the XPC accessibility service is busy; try again" responses.
_TRANSIENT_READ_ERRORS = frozenset((-25204, -25200))
_CANNOT_COMPLETE = -25204
_OPTIONAL_ABSENCE = frozenset((-25205, -25212))
_READ_BUDGET_SECONDS = 1.5
_MESSAGE_TIMEOUT_SECONDS = 0.5


@dataclass(frozen=True)
class AXAttributeNoValue:
    """The OS explicitly reported no value, without returning a CF object."""

    attribute: str
    status: int = -25212


class NativeAXReadUnavailable(RuntimeError):
    def __init__(
        self, attribute: str, status: int | None, value_present: bool,
        elapsed_seconds: float, *, deadline_exceeded: bool = False,
    ) -> None:
        self.observed = {
            "axAttribute": attribute, "axStatus": status,
            "valuePresent": value_present,
            "axReadElapsedSeconds": elapsed_seconds,
            "focusDeadlineExceeded": deadline_exceeded,
        }
        super().__init__(f"{attribute} inspection failed: AX error {status}")


class NativeAXActionUnavailable(RuntimeError):
    def __init__(
        self, operation: str, status: int | None, elapsed_seconds: float,
        *, deadline_exceeded: bool = False,
    ) -> None:
        self.observed = {
            "axOperation": operation, "axStatus": status,
            "axActionElapsedSeconds": elapsed_seconds,
            "actionDeadlineExceeded": deadline_exceeded,
        }
        super().__init__(f"{operation} failed: AX error {status}")


class AXReadSession:
    def __init__(
        self, ax: ctypes.CDLL, cf: ctypes.CDLL, *, deadline: float,
        read_budget_seconds: float | None = None,
    ) -> None:
        self.ax = ax
        self.cf = cf
        self.deadline = deadline
        self.read_budget_seconds = read_budget_seconds or _READ_BUDGET_SECONDS
        self.read_deadline = min(deadline, time.monotonic() + self.read_budget_seconds)
        ax.AXUIElementCreateSystemWide.restype = _REF
        ax.AXUIElementSetMessagingTimeout.argtypes = [_REF, ctypes.c_float]
        ax.AXUIElementSetMessagingTimeout.restype = ctypes.c_int32
        system = ax.AXUIElementCreateSystemWide()
        try:
            self._check(
                ax.AXUIElementSetMessagingTimeout(system, _MESSAGE_TIMEOUT_SECONDS),
                "AX messaging timeout setup",
            )
        finally:
            cf.CFRelease(system)

    def begin_observation(self) -> None:
        """Share one read budget across a complete tree observation."""
        self.read_deadline = min(
            self.deadline, time.monotonic() + self.read_budget_seconds,
        )

    @staticmethod
    def _check(error: int, operation: str) -> None:
        if error != 0:
            raise RuntimeError(f"{operation} failed: AX error {error}")

    def read(self, element: _REF, name: str, operation: Callable[[], int]) -> int:
        error = 0
        while True:
            remaining = self.read_deadline - time.monotonic()
            if remaining <= 0:
                if error in _TRANSIENT_READ_ERRORS:
                    return error
                raise NativeAXReadUnavailable(
                    name, None, False, 0.0, deadline_exceeded=True,
                )
            self._check(
                self.ax.AXUIElementSetMessagingTimeout(
                    element, min(_MESSAGE_TIMEOUT_SECONDS, remaining),
                ),
                f"{name} timeout setup",
            )
            error = int(operation())
            if error not in _TRANSIENT_READ_ERRORS:
                return error
            remaining = self.read_deadline - time.monotonic()
            if remaining <= 0:
                return error
            time.sleep(min(0.01, remaining))

    def string(self, name: str) -> _REF:
        return self.cf.CFStringCreateWithCString(
            None, name.encode("utf-8"), 0x08000100,
        )

    def copy_attribute(
        self, element: _REF, name: str, *, required: bool = False,
        deadline: float | None = None,
    ) -> _REF | None:
        if deadline is not None:
            self.read_deadline = min(self.read_deadline, deadline)
        started = time.monotonic()
        key = self.string(name)
        value = _REF()

        def copy() -> int:
            nonlocal value
            if value:
                self.cf.CFRelease(value)
                value = _REF()
            return int(self.ax.AXUIElementCopyAttributeValue(
                element, key, ctypes.byref(value),
            ))

        try:
            error = self.read(element, name, copy)
            elapsed = time.monotonic() - started
            expired = time.monotonic() >= self.read_deadline
            if expired:
                raise NativeAXReadUnavailable(
                    name, error, bool(value), elapsed, deadline_exceeded=True,
                )
            if error != 0:
                if required or error not in _OPTIONAL_ABSENCE:
                    raise NativeAXReadUnavailable(name, error, bool(value), elapsed)
                return None
            if not value:
                raise NativeAXReadUnavailable(name, error, False, elapsed)
            result, value = value, _REF()
            return result
        finally:
            self.cf.CFRelease(key)
            if value:
                self.cf.CFRelease(value)

    def copy_attribute_or_no_value(
        self, element: _REF, name: str, *, deadline: float,
    ) -> _REF | AXAttributeNoValue:
        """Preserve exact NoValue; unsupported, null success and late replies fail."""
        try:
            return self.copy_attribute(element, name, required=True, deadline=deadline)
        except NativeAXReadUnavailable as error:
            facts = error.observed
            if (
                facts["axStatus"] == -25212
                and not facts["valuePresent"]
                and not facts["focusDeadlineExceeded"]
            ):
                return AXAttributeNoValue(name)
            raise

    def window_is_focused(
        self, application: _REF, window: _REF | None, *,
        deadline: float | None = None, required: bool = False,
    ) -> bool:
        """Compare the application's focused window with the observed AX object."""
        focused = self.copy_attribute(
            application, "AXFocusedWindow", deadline=deadline, required=required,
        )
        try:
            if not focused or not window:
                return False
            self.cf.CFEqual.argtypes = [_REF, _REF]
            self.cf.CFEqual.restype = ctypes.c_bool
            return bool(self.cf.CFEqual(focused, window))
        finally:
            if focused:
                self.cf.CFRelease(focused)

    def _one_shot(
        self, element: _REF, operation: str, invoke: Callable[[], int],
    ) -> None:
        # The short read timeout is also inherited by AX actions. A Search
        # confirmation can synchronously update the XPC-hosted panel, so it
        # must use the original operation deadline rather than the read cap.
        # A missing reply is an unknown mutation outcome: never replay it.
        started = time.monotonic()
        remaining = self.deadline - started
        if remaining <= 0:
            raise NativeAXActionUnavailable(
                operation, None, 0.0, deadline_exceeded=True,
            )
        self._check(
            self.ax.AXUIElementSetMessagingTimeout(element, remaining),
            f"{operation} timeout setup",
        )
        if time.monotonic() >= self.deadline:
            raise NativeAXActionUnavailable(
                operation, None, time.monotonic() - started,
                deadline_exceeded=True,
            )
        status = int(invoke())
        elapsed = time.monotonic() - started
        expired = time.monotonic() >= self.deadline
        if status != 0 or expired:
            raise NativeAXActionUnavailable(
                operation, status, elapsed, deadline_exceeded=expired,
            )

    def set_attribute(self, element: _REF, name: str, value: _REF) -> None:
        key = self.string(name)
        try:
            self._one_shot(
                element, f"{name} mutation",
                lambda: self.ax.AXUIElementSetAttributeValue(element, key, value),
            )
        finally:
            self.cf.CFRelease(key)

    def perform_action(self, element: _REF, name: str) -> None:
        key = self.string(name)
        try:
            self._one_shot(
                element, f"{name} action",
                lambda: self.ax.AXUIElementPerformAction(element, key),
            )
        finally:
            self.cf.CFRelease(key)
