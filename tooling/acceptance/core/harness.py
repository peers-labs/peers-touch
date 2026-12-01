from __future__ import annotations

from contextlib import contextmanager
from typing import Any, Iterator

from .errors import GateError


ASYNC_HARNESS_SCRIPT = """
const method = arguments[0];
const payload = arguments[1];
const namespace = arguments[2] || null;
const done = arguments[arguments.length - 1];
const root = window.__PT_ACCEPTANCE__;
if (!root) {
  done({ error: 'acceptance harness not mounted' });
  return;
}
const harness = namespace ? (root[namespace] || null) : root;
if (!harness || typeof harness[method] !== 'function') {
  done({ error: `acceptance harness method unavailable: ${namespace ? namespace + '.' : ''}${method}` });
  return;
}
harness[method](payload)
  .then((value) => done({ value }))
  .catch((error) => {
    const message = String(error && error.message || error);
    const stack = String(error && error.stack || '');
    done({ error: stack ? `${message}\n${stack}` : message });
  });
"""


@contextmanager
def _script_timeout_scope(driver: Any, timeout: float) -> Iterator[Any]:
    target = driver.driver if hasattr(driver, "driver") else driver
    setter = getattr(target, "set_script_timeout", None)
    original_script_timeout = target.timeouts.script if callable(setter) else None
    command_executor = getattr(target, "command_executor", None)
    client_config = getattr(command_executor, "_client_config", None)
    if client_config is not None and hasattr(client_config, "timeout"):
        original_transport_timeout = client_config.timeout
        transport_setter = lambda value: setattr(client_config, "timeout", value)
    else:
        transport_setter = getattr(command_executor, "set_timeout", None)
        transport_getter = getattr(command_executor, "get_timeout", None)
        if callable(transport_setter) and callable(transport_getter):
            original_transport_timeout = transport_getter()
        else:
            transport_setter = None
            original_transport_timeout = None
    try:
        if callable(setter):
            setter(timeout)
        if callable(transport_setter):
            transport_setter(timeout + 5)
        yield target
    finally:
        try:
            if callable(setter):
                setter(original_script_timeout)
        finally:
            if callable(transport_setter):
                transport_setter(original_transport_timeout)


def call_async_harness(
    driver: Any,
    method: str,
    payload: dict[str, Any] | None = None,
    namespace: str | None = None,
    script_timeout: float = 45.0,
) -> Any:
    with _script_timeout_scope(driver, script_timeout) as raw_driver:
        result = raw_driver.execute_async_script(
            ASYNC_HARNESS_SCRIPT,
            method,
            payload or {},
            namespace,
        )
    if not isinstance(result, dict):
        raise GateError(f"harness {method} returned non-dict: {result!r}")
    if result.get("error"):
        raise GateError(f"harness {namespace + '.' if namespace else ''}{method} failed: {result['error']}")
    return result.get("value")


def harness_ready(driver: Any, namespace: str | None = None, timeout: float = 30.0) -> bool:
    script = """
    const ns = arguments[0];
    return Boolean(
      document.querySelector('#root') &&
      window.__PT_ACCEPTANCE__ &&
      (ns ? window.__PT_ACCEPTANCE__[ns] : true)
    );
    """
    with _script_timeout_scope(driver, 5) as raw_driver:
        end_time = _time() + timeout
        while _time() < end_time:
            try:
                ready = raw_driver.execute_script(script, namespace)
                if ready:
                    return True
            except Exception:
                pass
            _sleep(0.3)
    return False


def _time() -> float:
    import time
    return time.time()


def _sleep(seconds: float) -> None:
    import time
    time.sleep(seconds)
