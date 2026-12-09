from __future__ import annotations

import json
import math
from typing import Callable

from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.remote.webelement import WebElement

from tooling.acceptance.core.errors import DriverError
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
            """
            const [element, allowScroll] = arguments;
            if (!element.isConnected || element.matches(':disabled')) return null;
            const style = getComputedStyle(element);
            if (style.visibility !== 'visible' || style.display === 'none') return null;
            const clips = value => /^(auto|scroll|hidden|clip)$/.test(value);
            const visibleBounds = () => {
              const rect = element.getBoundingClientRect();
              let left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
              let top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
              for (let parent = element.parentElement; parent; parent = parent.parentElement) {
                const parentStyle = getComputedStyle(parent);
                if (!clips(parentStyle.overflowX) && !clips(parentStyle.overflowY)) continue;
                const box = parent.getBoundingClientRect();
                const scaleX = parent.offsetWidth ? box.width / parent.offsetWidth : 1;
                const scaleY = parent.offsetHeight ? box.height / parent.offsetHeight : 1;
                if (clips(parentStyle.overflowX)) {
                  const edge = box.left + parent.clientLeft * scaleX;
                  left = Math.max(left, edge);
                  right = Math.min(right, edge + parent.clientWidth * scaleX);
                }
                if (clips(parentStyle.overflowY)) {
                  const edge = box.top + parent.clientTop * scaleY;
                  top = Math.max(top, edge);
                  bottom = Math.min(bottom, edge + parent.clientHeight * scaleY);
                }
              }
              return right > left && bottom > top ? {left, right, top, bottom} : null;
            };
            let bounds = visibleBounds();
            if (!bounds && allowScroll) {
              element.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
              bounds = visibleBounds();
            }
            if (!bounds) return null;
            const x = (bounds.left + bounds.right) / 2, y = (bounds.top + bounds.bottom) / 2;
            const hit = document.elementFromPoint(x, y);
            if (!hit || (hit !== element && !element.contains(hit))) return null;
            return {x, y, dpr: devicePixelRatio};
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
