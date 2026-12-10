from __future__ import annotations

import json
import math
from typing import Callable

from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.remote.webelement import WebElement

from tooling.acceptance.core.errors import DriverError
from tooling.acceptance.drivers.dom import DOM_TARGET
from tooling.acceptance.drivers.native.base import MouseAction, NativeDesktopAdapter


class NativeElementClick:
    """Map a Selenium element to the exact actor's isolated native input surface."""

    def __init__(
        self, adapter: NativeDesktopAdapter, process_id: Callable[[], int | None],
    ) -> None:
        self._adapter = adapter
        self._process_id = process_id

    def __call__(self, driver: WebDriver, element_id: str) -> None:
        point = self.target_point(driver, element_id)
        self._adapter.post_mouse(
            (MouseAction.MOVE, MouseAction.LEFT_DOWN, MouseAction.LEFT_UP), point,
        )

    def target_point(self, driver: WebDriver, element_id: str) -> tuple[float, float]:
        """Resolve the original visible hit geometry for native click or drop."""
        adapter = self._adapter
        adapter.require_exclusive_input("click a WebView element with native input")
        process_id = self._process_id()
        if not isinstance(process_id, int) or isinstance(process_id, bool) or process_id <= 0:
            raise DriverError("Native element click requires the launched Desktop PID")
        adapter.activate_process(process_id)
        target = self._viewport_target(driver, element_id, allow_scroll=True)
        # Remote window probes can outlive a layout transition. Requalify only
        # before input; an unknown native action must never be replayed.
        for _ in range(3):
            origin = adapter.content_origin(process_id)
            if origin is None or not all(math.isfinite(value) for value in origin):
                raise DriverError("Native element click cannot resolve the Desktop content origin")
            point = (
                origin[0] + target["x"] * target["dpr"],
                origin[1] + target["y"] * target["dpr"],
            )
            stack = adapter.window_stack_at_point(point)
            if stack.error or not stack.point_owned_by(process_id):
                detail = {
                    "processId": process_id,
                    "contentOrigin": list(origin),
                    "viewportTarget": target,
                    "screenPoint": list(point),
                    "windowStack": stack.to_dict(),
                }
                raise DriverError(
                    "Native element click point is not owned by the launched Desktop: "
                    + json.dumps(detail, sort_keys=True),
                )
            current = self._viewport_target(driver, element_id, allow_scroll=False)
            if current == target:
                return point
            target = current
        raise DriverError("Native element click target kept moving before native input")

    @staticmethod
    def _viewport_target(
        driver: WebDriver, element_id: str, *, allow_scroll: bool,
    ) -> dict[str, float]:
        target = driver.execute_script(
            DOM_TARGET + """
            return domTarget(arguments[0], {action: 'click', allowScroll: arguments[1]});
            """,
            WebElement(driver, element_id),
            allow_scroll,
        )
        if not isinstance(target, dict) or any(
            not isinstance(target.get(key), (int, float))
            or isinstance(target[key], bool)
            or not math.isfinite(target[key])
            for key in ("x", "y", "dpr")
        ) or target["dpr"] <= 0:
            raise DriverError("Native element click has no visible, enabled hit target")
        return target
