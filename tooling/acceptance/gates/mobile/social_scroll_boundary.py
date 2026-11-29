"""Observe the real Social reading viewport through the existing native session."""
from collections.abc import Callable, Mapping
from math import isfinite
from typing import Any

from tooling.acceptance.core.gate import GateError


MEASURE = """
const visible = node => !node.closest('[hidden], [inert]')
  && node.getClientRects().length > 0
  && getComputedStyle(node).visibility !== 'hidden';
const page = Array.from(document.querySelectorAll(
  '[data-acceptance-id="social-moments-page"]')).find(visible);
const scroll = page?.querySelector('.mobile-moments-scroll')
  || page?.querySelector('.page-container') || page;
const header = page?.querySelector('.mobile-moments-header');
const tabbar = document.querySelector('.mobile-tabbar-host');
const rect = node => {
  if (!node) return null;
  const r = node.getBoundingClientRect();
  return {top:r.top, bottom:r.bottom, left:r.left, width:r.width, height:r.height};
};
const h = rect(header), s = rect(scroll), t = rect(tabbar);
const safeTop = page ? parseFloat(getComputedStyle(page).paddingTop) : 0;
const probes = h && t ? [safeTop / 2, (h.top+h.bottom)/2, h.bottom-1,
  (t.top+t.bottom)/2] : [];
const escapedContent = probes.flatMap(y => [0.2, 0.5, 0.8].flatMap(f => {
  const x = innerWidth*f, hit = document.elementFromPoint(x,y);
  return hit?.closest('[data-acceptance-id="social-moment-card"]')
    ? [{x,y}] : [];
}));
return {
  header:h, scroll:s, tabbar:t, safeTop,
  scrollTop:scroll?.scrollTop || 0, scrollHeight:scroll?.scrollHeight || 0,
  clientHeight:scroll?.clientHeight || 0, escapedContent,
  pageScrollTop:page?.scrollTop || 0,
  commentsVisible:Number(page?.querySelector(
    '[data-comment-visible]')?.getAttribute('data-comment-visible') || 0),
};
"""


def read_geometry(session: Any) -> dict[str, Any]:
    value = session.execute_script(MEASURE)
    if not isinstance(value, Mapping):
        raise GateError("Social scroll geometry is missing")
    for key in ("header", "scroll", "tabbar"):
        region = value.get(key)
        if not isinstance(region, Mapping) or any(
            not isinstance(region.get(field), (int, float))
            for field in ("top", "bottom", "left", "width", "height")
        ):
            raise GateError(f"Social {key} rectangle is invalid")
    if not isinstance(value.get("escapedContent"), list):
        raise GateError("Social clipping hit-test observation is missing")
    return dict(value)


def require_boundary(before: Mapping[str, Any], after: Mapping[str, Any]) -> None:
    if (
        before["commentsVisible"] < 41
        or before["scrollHeight"] <= before["clientHeight"] + 300
        or after["scrollTop"] < 200
        or after["scrollTop"] <= before["scrollTop"] + 100
    ):
        raise GateError("Long Social comments did not exercise native scrolling")
    for metrics in (before, after):
        if (
            metrics["safeTop"] <= 0
            or metrics["header"]["top"] < metrics["safeTop"] - 1
            or metrics["scroll"]["top"] < metrics["header"]["bottom"] - 1
            or metrics["scroll"]["bottom"] > metrics["tabbar"]["top"] + 1
            or metrics["escapedContent"]
            or metrics["pageScrollTop"] != 0
        ):
            raise GateError(f"Social content escapes its reading viewport: {dict(metrics)}")
    for region in ("header", "tabbar"):
        for edge in ("top", "bottom"):
            if abs(before[region][edge] - after[region][edge]) > 1:
                raise GateError(f"Social {region} moves during comment scrolling")


def require_reaction_boundary(
    panel: Any, reading: Mapping[str, Any],
) -> None:
    """Require the painted picker to avoid both fixed rails and the safe area."""
    if not isinstance(panel, Mapping) or any(
        not isinstance(panel.get(edge), (int, float))
        or isinstance(panel[edge], bool) or not isfinite(panel[edge])
        for edge in ("left", "right", "top", "bottom")
    ):
        raise GateError("Social reaction panel rectangle is invalid")
    scroll = reading["scroll"]
    top = max(reading["safeTop"], reading["header"]["bottom"], scroll["top"])
    bottom = min(reading["tabbar"]["top"], scroll["bottom"])
    if (
        panel["right"] <= panel["left"] or panel["bottom"] <= panel["top"]
        or panel["left"] < scroll["left"] - 1
        or panel["right"] > scroll["left"] + scroll["width"] + 1
        or panel["top"] < top - 1 or panel["bottom"] > bottom + 1
    ):
        raise GateError(f"Social reaction panel escapes its reading viewport: {dict(panel)}")


def observe_long_comments(
    session: Any,
    *,
    capture: Callable[[str], Mapping[str, Any]],
) -> dict[str, Any]:
    """Capture before/after real iOS drags; never move scroll via JavaScript."""
    before = read_geometry(session)
    captures = {"top": dict(capture("top"))}
    region = before["scroll"]
    x = region["left"] + region["width"] / 2
    try:
        session.switch_to_native()
        for _ in range(3):
            session.execute_script("mobile: dragFromToForDuration", {
                "duration": 0.45, "fromX": x, "toX": x,
                "fromY": region["bottom"] - 60,
                "toY": region["top"] + 50,
            })
    finally:
        session.switch_to_app_webview()
    session.execute_async_script("""
const done = arguments[arguments.length-1];
requestAnimationFrame(() => requestAnimationFrame(() => done(true)));
""")
    after = read_geometry(session)
    captures["scrolled"] = dict(capture("scrolled"))
    require_boundary(before, after)
    return {"before": before, "after": after, "captures": captures}
