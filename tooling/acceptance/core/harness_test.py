from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from tooling.acceptance.core.errors import GateError
from tooling.acceptance.core.harness import (
    ASYNC_HARNESS_SCRIPT,
    call_async_harness,
    harness_ready,
)


class ScopedDriver:
    def __init__(self) -> None:
        self.timeouts = SimpleNamespace(script=10)
        self.command_executor = SimpleNamespace(
            _client_config=SimpleNamespace(timeout=60),
        )
        self.result = {"value": "original result"}
        self.async_action = lambda: self.result
        self.ready_action = lambda: True
        self.observed = []

    def set_script_timeout(self, value) -> None:
        self.timeouts.script = value

    def observe_timeouts(self) -> None:
        self.observed.append((
            self.timeouts.script, self.command_executor._client_config.timeout,
        ))

    def execute_async_script(self, *args):
        self.observe_timeouts()
        return self.async_action()

    def execute_script(self, *args):
        self.observe_timeouts()
        return self.ready_action()


class HarnessDiagnosticsTest(unittest.TestCase):
    def test_async_failure_preserves_message_when_webkit_stack_omits_it(
        self,
    ) -> None:
        self.assertIn(
            "stack ? `${message}\n${stack}` : message",
            ASYNC_HARNESS_SCRIPT,
        )

    def assert_restored(self, driver) -> None:
        self.assertEqual(driver.timeouts.script, 10)
        self.assertEqual(driver.command_executor._client_config.timeout, 60)

    def test_success_restores_wrapped_driver_timeouts(self) -> None:
        driver = ScopedDriver()
        value = call_async_harness(SimpleNamespace(driver=driver), "read", script_timeout=120)
        self.assertEqual(value, "original result")
        self.assertEqual(driver.observed, [(120, 125)])
        self.assert_restored(driver)

    def test_failures_restore_timeouts_without_replacing_results(self) -> None:
        for result in ({"error": "original failure"}, "not a dict"):
            with self.subTest(result=result):
                driver = ScopedDriver()
                driver.result = result
                with self.assertRaises(GateError):
                    call_async_harness(driver, "read")
                self.assert_restored(driver)
        driver = ScopedDriver()

        def timeout():
            raise TimeoutError("original transport timeout")

        driver.async_action = timeout
        with self.assertRaisesRegex(TimeoutError, "original transport timeout"):
            call_async_harness(driver, "read")
        self.assert_restored(driver)

    def test_nested_call_restores_its_enclosing_scope(self) -> None:
        driver = ScopedDriver()

        def outer():
            driver.async_action = lambda: {"value": "nested"}
            value = call_async_harness(driver, "nested", script_timeout=20)
            driver.observe_timeouts()
            return {"value": value}

        driver.async_action = outer
        self.assertEqual(call_async_harness(driver, "outer", script_timeout=120), "nested")
        self.assertEqual(driver.observed, [(120, 125), (20, 25), (120, 125)])
        self.assert_restored(driver)

    def test_ready_and_exhausted_wait_restore_timeouts(self) -> None:
        driver = ScopedDriver()
        self.assertTrue(harness_ready(driver))
        self.assertEqual(driver.observed, [(5, 10)])
        self.assert_restored(driver)
        driver = ScopedDriver()

        def unavailable():
            raise TimeoutError("document replaced")

        driver.ready_action = unavailable
        with patch("tooling.acceptance.core.harness._time", side_effect=[0, 0, 2]), patch(
            "tooling.acceptance.core.harness._sleep",
        ):
            self.assertFalse(harness_ready(driver, timeout=1))
        self.assert_restored(driver)

    def test_legacy_transport_accessor_restores_original_timeout(self) -> None:
        driver = ScopedDriver()
        original = driver.command_executor._client_config
        driver.command_executor = SimpleNamespace(
            get_timeout=lambda: original.timeout,
            set_timeout=lambda value: setattr(original, "timeout", value),
        )
        driver.async_action = lambda: {"value": original.timeout}
        driver.observe_timeouts = lambda: None
        self.assertEqual(call_async_harness(driver, "read", script_timeout=120), 125)
        self.assertEqual(driver.timeouts.script, 10)
        self.assertEqual(original.timeout, 60)


if __name__ == "__main__":
    unittest.main()
