"""Observe the production Details divider in the native WebView and its pixels.

The Details content is hosted inside the ``ChatLeafSurface`` drawer envelope
(``[data-drawer-leaf][data-leaf-kind="detail"]``).  The inner
``[data-chat-detail-panel="open"]`` attribute is a static marker and does not
reflect visibility, so every spatial/pixel measurement targets the leaf, whose
``border-inline-start`` is the real divider painted by ``chat-leaf.css``.
"""

from __future__ import annotations

import hashlib
import json
import math
import tempfile
import time
from pathlib import Path
from typing import Any

from tooling.acceptance.core import AcceptanceGate, GateError
from tooling.acceptance.drivers.tauri import TauriSession
from tooling.acceptance.gates.chat.native_support import is_native_tauri_url, wait_until


LEAF = '[data-drawer-leaf][data-leaf-kind="detail"]'
TOGGLE = "[data-chat-detail-toggle]"
CLOSE = '[data-chat-detail-header-action="close"]'
# Logical CSS viewport the docked detail contract is qualified at.  The window
# outer size is compensated for the platform chrome by the resize contract.
DETAIL_VIEWPORT_WIDTH = 1280
DETAIL_VIEWPORT_HEIGHT = 800

DIRECT_DETAIL_BOUNDARY_ASSERTIONS = {
    "direct_details_opened_geometry", "direct_details_opened_pixels",
    "direct_details_reopened_geometry", "direct_details_reopened_pixels",
}
GROUP_DETAIL_BOUNDARY_ASSERTIONS = {
    "group_details_opened_geometry", "group_details_opened_pixels",
    "group_details_reopened_geometry", "group_details_reopened_pixels",
}
REQUIRED_DETAIL_BOUNDARY_ASSERTIONS = {
    "direct": DIRECT_DETAIL_BOUNDARY_ASSERTIONS,
    "group": GROUP_DETAIL_BOUNDARY_ASSERTIONS,
}

SNAPSHOT = """
const leaf = document.querySelector(arguments[0]);
if (!leaf) return null;
const detail = leaf.querySelector('[data-chat-detail-panel]');
const root = document.querySelector('[data-social-chat-layout]') || leaf.parentElement;
const cs = getComputedStyle(leaf);
const dcs = detail ? getComputedStyle(detail) : cs;
const rect = element => {
  const r = element.getBoundingClientRect();
  return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
};
const rgba = value => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  return Array.from(context.getImageData(0, 0, 1, 1).data);
};
const r = rect(leaf);
const exposed = [0.02, 0.25, 0.5, 0.75, 0.98].every(fraction => {
  const hit = document.elementFromPoint(r.x + 0.5, r.y + r.height * fraction);
  return hit === leaf || leaf.contains(hit);
});
return {
  conversationId: detail ? (detail.dataset.chatDetailConversation || null) : null,
  leafKind: leaf.dataset.leafKind || null,
  docked: leaf.dataset.docked === 'true',
  visibleAttr: leaf.dataset.visible || null,
  rootProgress: root ? (root.dataset.leafProgress ?? null) : null,
  rect: r,
  stage: root ? rect(root) : null,
  viewport: {width: innerWidth, height: innerHeight},
  borderWidth: parseFloat(cs.borderInlineStartWidth),
  borderStyle: cs.borderInlineStartStyle,
  borderColor: rgba(cs.borderInlineStartColor),
  backgroundColor: rgba(dcs.backgroundColor),
  visible: cs.visibility === 'visible' && cs.display !== 'none'
    && Number(cs.opacity) === 1,
  exposed,
  theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
};
"""


def _rendered_border_color(observation: dict[str, Any]) -> list[int]:
    border, background = (observation[key] for key in ("borderColor", "backgroundColor"))
    if (
        not isinstance(border, list) or not isinstance(background, list)
        or len(border) != 4 or len(background) != 4
        or any(type(value) is not int or not 0 <= value <= 255 for value in border + background)
        or border[3] == 0 or background[3] != 255
    ):
        raise ValueError("invalid divider colors")
    alpha = border[3] / 255
    return [round(border[i] * alpha + background[i] * (1 - alpha)) for i in range(3)]


def _spatial_ready(observation: Any) -> bool:
    """Spatial settle contract for the docked leaf (colors judged separately)."""
    if not isinstance(observation, dict):
        return False
    rect, viewport = observation.get("rect"), observation.get("viewport")
    if not isinstance(rect, dict) or not isinstance(viewport, dict):
        return False
    try:
        return (
            observation.get("docked") is True
            and observation.get("visible") is True
            and rect["width"] > 1
            and rect["height"] > 64
            and rect["x"] >= 0
            and rect["y"] >= 0
            and rect["right"] <= viewport["width"] + 1.5
            and rect["bottom"] <= viewport["height"] + 1.5
        )
    except (KeyError, TypeError):
        return False


def boundary_geometry_valid(observation: Any) -> bool:
    if not _spatial_ready(observation):
        return False
    try:
        border = observation["borderColor"]
        background = observation["backgroundColor"]
        rendered = _rendered_border_color(observation)
        rect, viewport, stage = (
            observation.get("rect"), observation.get("viewport"), observation.get("stage"),
        )
        # The leaf is absolutely positioned with ``right: 0`` inside the chat
        # layout root (the stage), which itself carries the window/rail inset.
        # Anchor to that containing block; the viewport edge is only an outer
        # bound and may be a few px wider than the stage.
        right_anchor = stage["right"] if isinstance(stage, dict) and "right" in stage else viewport["width"]
        valid = (
            observation.get("exposed") is True
            and bool(observation.get("conversationId"))
            and observation.get("borderStyle") == "solid"
            and observation.get("borderWidth") == 1
            and border == observation.get("expectedColor", border)
            and max(abs(rendered[i] - background[i]) for i in range(3)) > 6
            and abs(rect["right"] - right_anchor) <= 1.5
            and rect["right"] <= viewport["width"] + 1.5
        )
        if isinstance(stage, dict):
            valid = valid and (
                abs(rect["y"] - stage["y"]) <= 1.5
                and abs(rect["bottom"] - stage["bottom"]) <= 1.5
            )
        return valid
    except (KeyError, TypeError, ValueError):
        return False


def _geometry_signature(observation: dict[str, Any]) -> tuple[Any, ...]:
    rect = observation.get("rect") or {}
    return (rect.get("x"), rect.get("y"), rect.get("width"), rect.get("height"),
            rect.get("right"), rect.get("bottom"))


def _snapshot(client: TauriSession) -> Any:
    return client.execute_script(SNAPSHOT, LEAF)


def _ensure_wide_viewport(client: TauriSession) -> None:
    """Place the native window at the qualified logical 1280x800 viewport."""
    from tooling.acceptance.gates.chat.drawer_layout import inherited_large_window_size

    driver = client.driver
    original = driver.get_window_rect()
    viewport = client.execute_script("return {width: innerWidth, height: innerHeight};")
    outer_w, outer_h = inherited_large_window_size(
        original["width"], original["height"],
        viewport["width"], viewport["height"],
        DETAIL_VIEWPORT_WIDTH, DETAIL_VIEWPORT_HEIGHT,
    )
    driver.set_window_size(outer_w, outer_h)
    wait_until(
        lambda: client.execute_script("return innerWidth === arguments[0];", DETAIL_VIEWPORT_WIDTH),
        f"Details logical viewport {DETAIL_VIEWPORT_WIDTH}", timeout=10, interval=0.05,
    )


def wait_for_settled_leaf(
    client: TauriSession,
    *,
    timeout: float = 15,
    interval: float = 0.1,
    stable_samples: int = 2,
) -> dict[str, Any]:
    """Wait for the detail leaf to be docked, in bounds and motionless."""
    deadline = time.monotonic() + timeout
    previous: tuple[Any, ...] | None = None
    consecutive = 0
    last: Any = None
    while time.monotonic() < deadline:
        observation = _snapshot(client)
        last = observation
        if _spatial_ready(observation):
            signature = _geometry_signature(observation)
            consecutive = consecutive + 1 if signature == previous else 1
            previous = signature
            if consecutive >= stable_samples:
                observation["expectedColor"] = observation["borderColor"]
                return observation
        else:
            consecutive = 0
            previous = None
        time.sleep(interval)
    raise GateError(
        "timed out waiting for native Details leaf geometry to settle; "
        f"last observation={json.dumps(last, sort_keys=True)[:600]}"
    )


def _ensure_open(client: TauriSession) -> dict[str, Any]:
    observation = _snapshot(client)
    if not (isinstance(observation, dict) and observation.get("docked")
            and observation.get("visible")):
        client.find_element(TOGGLE, 10).click()
    return wait_for_settled_leaf(client)


def _leaf_is_closed(observation: Any) -> bool:
    if observation is None:
        return True
    if not isinstance(observation, dict):
        return False
    # The root progress is the authoritative lifecycle signal; the leaf may
    # retain data-docked=true during the close motion, so docked alone is wrong.
    progress = observation.get("rootProgress")
    if progress is not None:
        return str(progress) == "0"
    return observation.get("visible") is False


def wait_for_leaf_closed(client: TauriSession, *, timeout: float = 10, interval: float = 0.1) -> None:
    deadline = time.monotonic() + timeout
    last: Any = None
    while time.monotonic() < deadline:
        last = _snapshot(client)
        if _leaf_is_closed(last):
            return
        time.sleep(interval)
    raise GateError(
        "timed out waiting for Details leaf to close; "
        f"last observation={json.dumps(last, sort_keys=True)[:500]}"
    )


def _close_leaf(client: TauriSession) -> None:
    # Prefer the canonical header close control (proven reachable by the
    # profile layout); fall back to the toolbar toggle for older shells.
    try:
        client.find_element(CLOSE, 2).click()
    except Exception:  # noqa: BLE001
        client.find_element(TOGGLE, 10).click()
    wait_for_leaf_closed(client)


def boundary_pixels(image: Any, observation: dict[str, Any]) -> dict[str, Any]:
    """Require the rendered hairline, including the body below the header."""
    if not boundary_geometry_valid(observation):
        raise GateError("Details divider geometry or theme color is invalid")
    rect, viewport = observation["rect"], observation["viewport"]
    sx, sy = image.width / viewport["width"], image.height / viewport["height"]
    x = math.floor((rect["x"] + 0.5) * sx)
    top, bottom = math.ceil((rect["y"] + 1) * sy), math.floor((rect["bottom"] - 1) * sy)
    if not (0 <= x < image.width and 0 <= top < bottom <= image.height):
        raise GateError("Details divider lies outside the native screenshot")
    expected = _rendered_border_color(observation)
    rgb = image.convert("RGB")
    rows = [
        max(abs(a - b) for a, b in zip(rgb.getpixel((x, y)), expected)) <= 3
        for y in range(top, bottom)
    ]
    # Every section must retain the line; a matching header alone cannot pass.
    bands = [
        rows[index * len(rows) // 4:(index + 1) * len(rows) // 4]
        for index in range(4)
    ]
    fractions = [sum(band) / len(band) if band else 0 for band in bands]
    return {
        "passed": all(fraction >= 0.98 for fraction in fractions),
        "matchedFractions": fractions,
        "sampledRows": len(rows),
        "pixelColumn": x,
        "screenshotScale": {"x": sx, "y": sy},
    }


def prove_detail_panel_boundary(
    gate: AcceptanceGate, client: TauriSession, *, kind: str,
) -> dict[str, Any]:
    """Observe the production Details leaf divider and its pixels.

    Leaves the Details panel open/docked for the rest of the gate.
    """
    if not is_native_tauri_url(client.get_current_url()):
        raise GateError("Details divider requires a native Desktop session")

    _ensure_wide_viewport(client)
    _ensure_open(client)

    samples: dict[str, Any] = {}
    for state in ("opened", "reopened"):
        if state == "reopened":
            _close_leaf(client)
            client.find_element(TOGGLE, 10).click()
        observation = wait_for_settled_leaf(client)
        with tempfile.TemporaryDirectory(prefix="chat-divider-") as directory:
            screenshot = Path(directory) / f"{kind}-{state}.png"
            client.save_screenshot(screenshot)
            artifact = gate.report.add_evidence_file(
                f"{kind}-details-{state}", screenshot,
                destination_dir=gate.evidence_dir,
            )
            samples[state] = {
                "observation": observation, "screenshot": artifact,
                "screenshotSha256": hashlib.sha256(screenshot.read_bytes()).hexdigest(),
            }
            gate.report.runtime.setdefault("detailsBoundary", {})[kind] = samples
            if _snapshot(client)["rect"] != observation["rect"]:
                raise GateError("Details geometry changed during native screenshot capture")
            gate.assert_condition(
                f"{kind}_details_{state}_geometry",
                boundary_geometry_valid(observation),
                json.dumps(observation, sort_keys=True),
            )
            from PIL import Image

            with Image.open(screenshot) as image:
                pixels = boundary_pixels(image, observation)
            samples[state]["pixels"] = pixels
        gate.assert_condition(
            f"{kind}_details_{state}_pixels", pixels["passed"],
            json.dumps(pixels, sort_keys=True),
        )
    return samples
