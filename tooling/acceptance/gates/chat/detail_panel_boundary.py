"""Observe the production Details divider in the native WebView and its pixels."""

from __future__ import annotations

import hashlib
import json
import math
import tempfile
from pathlib import Path
from typing import Any

from tooling.acceptance.core import AcceptanceGate, GateError
from tooling.acceptance.drivers.tauri import TauriSession
from tooling.acceptance.gates.chat.native_support import is_native_tauri_url, wait_until


PANEL = '[data-chat-detail-panel="open"]'
TOGGLE = "[data-chat-detail-toggle]"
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
const panel = document.querySelector(arguments[0]);
const pane = document.querySelector('[data-chat-conversation-pane]');
if (!panel || !pane) return null;
const style = getComputedStyle(panel);
const header = panel.firstElementChild;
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
const r = rect(panel);
const exposed = [0.02, 0.25, 0.5, 0.75, 0.98].every(fraction => {
  const hit = document.elementFromPoint(r.x + 0.5, r.y + r.height * fraction);
  return hit === panel || panel.contains(hit);
});
return {
  conversationId: panel.dataset.chatDetailConversation,
  paneConversationId: pane.dataset.chatConversationPane,
  rect:r, pane:rect(pane), viewport:{width:innerWidth,height:innerHeight},
  borderWidth:parseFloat(style.borderLeftWidth), borderStyle:style.borderLeftStyle,
  borderColor:rgba(style.borderLeftColor),
  expectedColor:header ? rgba(getComputedStyle(header).borderBottomColor) : null,
  backgroundColor:rgba(style.backgroundColor),
  visible:style.visibility === 'visible' && style.display !== 'none'
    && Number(style.opacity) === 1,
  exposed,
  theme:matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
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


def boundary_geometry_valid(observation: Any) -> bool:
    if not isinstance(observation, dict):
        return False
    rect, pane, viewport = (
        observation.get(key) for key in ("rect", "pane", "viewport")
    )
    if not all(isinstance(value, dict) for value in (rect, pane, viewport)):
        return False
    try:
        border = observation["borderColor"]
        background = observation["backgroundColor"]
        rendered = _rendered_border_color(observation)
        return (
            observation.get("visible") is True
            and observation.get("exposed") is True
            and bool(observation.get("conversationId"))
            and observation["conversationId"] == observation.get("paneConversationId")
            and observation.get("borderStyle") == "solid"
            and observation.get("borderWidth") == 1
            and border == observation.get("expectedColor")
            and max(abs(rendered[i] - background[i]) for i in range(3)) > 6
            and rect["width"] > 1
            and rect["height"] > 64
            and rect["x"] >= 0
            and rect["y"] >= 0
            and rect["right"] <= viewport["width"] + 0.75
            and rect["bottom"] <= viewport["height"] + 0.75
            and abs(pane["right"] - rect["x"]) <= 0.75
            and abs(pane["y"] - rect["y"]) <= 0.75
            and abs(pane["bottom"] - rect["bottom"]) <= 0.75
        )
    except (KeyError, TypeError, ValueError):
        return False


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
    """Reuse an authenticated native session; leave its Details panel open."""
    if not is_native_tauri_url(client.get_current_url()):
        raise GateError("Details divider requires a native Desktop session")
    if not client.find_elements(PANEL):
        client.find_element(TOGGLE, 10).click()

    samples: dict[str, Any] = {}
    for state in ("opened", "reopened"):
        if state == "reopened":
            client.find_element(TOGGLE, 10).click()
            wait_until(lambda: not client.find_elements(PANEL), "Details closed", timeout=10)
            client.find_element(TOGGLE, 10).click()
        observation = wait_until(
            lambda: client.execute_script(SNAPSHOT, PANEL),
            "native Details panel rendered", timeout=10,
        )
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
            if client.execute_script(SNAPSHOT, PANEL) != observation:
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
