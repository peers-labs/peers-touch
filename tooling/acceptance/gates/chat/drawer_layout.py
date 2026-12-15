"""Drawer geometry and input in an already authenticated Native Chat client."""
from __future__ import annotations

import json
import math
import time
from typing import Any

from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys

from tooling.acceptance.core.errors import BlockedError, GateError
from tooling.acceptance.core.resource_diagnostic import ResourceDiagnostic
from tooling.acceptance.drivers.dom import DOM_TARGET
from tooling.acceptance.gates.chat.native_support import wait_until

REQUIRED_DRAWER_ASSERTIONS = {
    "drawer_reported_widths_usable", "drawer_compressed_pointer_continuity",
    "drawer_cancel_and_keyboard", "drawer_back_preserves_draft",
}

SNAPSHOT = """
const root = document.querySelector('[data-social-chat-layout]');
if (!root) return null;
const box = e => e.getBoundingClientRect().toJSON();
const cat = root.querySelector('[data-drawer-catalog]');
const handle = root.querySelector('[data-chat-rail-resize]');
const controls = [...root.querySelectorAll('.sc-rail-header button,.sc-chat-head button,.sc-composer button')]
  .filter(e => !e.closest('[inert],[aria-hidden="true"]') && getComputedStyle(e).visibility !== 'hidden'
    && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0)
  .map(e => ({id: e.dataset.actionId || e.getAttribute('aria-label'), box: box(e),
    hit: e.contains(document.elementFromPoint(box(e).x + box(e).width/2, box(e).y + box(e).height/2)),
    disabled: e.disabled || e.getAttribute('aria-disabled') === 'true'}));
return {stage: box(root), catalog: box(cat), handle: box(handle),
  preference: Number(root.dataset.preferredWidth), exposure: Number(root.dataset.catalogExposure),
  rest: root.dataset.catalogRest, phase: root.dataset.catalogPhase,
  minimum: Number(handle.getAttribute('aria-valuemin')), maximum: Number(handle.getAttribute('aria-valuemax')),
  navigation: Number(root.dataset.navigationProgress), available: handle.dataset.available,
  paper: root.querySelector('.sc-sessions').getBoundingClientRect().width,
  compact: root.querySelector('.sc-sessions').dataset.railCompact, controls};
"""


def drawer_geometry_valid(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    stage, cat, handle = (value[key] for key in ("stage", "catalog", "handle"))
    return (
        cat["width"] >= 64 and value["available"] == "true"
        and handle["left"] >= stage["left"] - .75 and handle["right"] <= stage["right"] + .75
        and handle["left"] <= cat["right"] + .75 and handle["right"] >= cat["right"] - .75
        and all(
            (control["hit"] or control["disabled"])
            and control["box"]["left"] >= stage["left"] - .75
            and control["box"]["right"] <= stage["right"] + .75
            and control["box"]["bottom"] <= stage["bottom"] + .75
            for control in value["controls"]
        )
    )


# Two identical poll signatures (~100 ms apart) prove the resize guide has
# stopped moving even if the internal phase flag lags the published geometry.
DRAWER_STABLE_SAMPLES = 2


def drawer_rect_signature(value: Any) -> tuple[Any, ...] | None:
    """Rounded geometry signature used to detect a settled native frame."""
    if not isinstance(value, dict):
        return None
    try:
        stage, cat, handle = value["stage"], value["catalog"], value["handle"]
        return (
            round(float(stage["left"]), 1), round(float(stage["right"]), 1),
            round(float(stage["top"]), 1), round(float(stage["bottom"]), 1),
            round(float(cat["left"]), 1), round(float(cat["right"]), 1),
            round(float(cat["width"]), 1),
            round(float(handle["left"]), 1), round(float(handle["right"]), 1),
            len(value.get("controls") or []),
        )
    except (KeyError, TypeError, ValueError):
        return None


def drawer_settle_ready(
    value: Any,
    previous_signature: tuple[Any, ...] | None,
    stable_samples: int,
) -> tuple[bool, tuple[Any, ...] | None, int]:
    """Decide whether a native drawer frame is settled and fully operable.

    The strong geometric/control contract (``drawer_geometry_valid``) is always
    required. The internal ``phase == "idle"`` flag is the fast path; when WKWebView
    automation delays the RAF/timer that clears it, a stable valid frame is an
    equivalent proof. This never relaxes hit-testing or bounds assertions.
    """
    signature = drawer_rect_signature(value)
    if not drawer_geometry_valid(value):
        return False, signature, 0
    if isinstance(value, dict) and value.get("phase") == "idle":
        return True, signature, DRAWER_STABLE_SAMPLES
    if signature is not None and signature == previous_signature:
        stable_samples += 1
        if stable_samples >= DRAWER_STABLE_SAMPLES:
            return True, signature, stable_samples
    else:
        stable_samples = 1
    return False, signature, stable_samples


def drawer_timeout_clauses(
    value: Any, *, width: int, height: int, geometry_seen: bool,
) -> dict[str, Any]:
    """Compact, evidence-bearing breakdown of why a frame never settled."""
    clauses: dict[str, Any] = {"geometryEverValid": geometry_seen}
    if not isinstance(value, dict):
        return clauses
    stage = value.get("stage") if isinstance(value.get("stage"), dict) else {}
    cat = value.get("catalog") if isinstance(value.get("catalog"), dict) else {}
    controls = value.get("controls") if isinstance(value.get("controls"), list) else []
    clauses.update({
        "width": width, "height": height,
        "phase": value.get("phase"), "available": value.get("available"),
        "catalogWidth": cat.get("width"), "controlsTotal": len(controls),
        "controlsBad": [
            {"id": c.get("id"), "hit": c.get("hit"), "disabled": c.get("disabled"),
             "left": (c.get("box") or {}).get("left"), "right": (c.get("box") or {}).get("right"),
             "bottom": (c.get("box") or {}).get("bottom"),
             "stageRight": stage.get("right"), "stageBottom": stage.get("bottom")}
            for c in controls
            if not (
                (c.get("hit") or c.get("disabled"))
                and (c.get("box") or {}).get("left", -1) >= stage.get("left", 0) - .75
                and (c.get("box") or {}).get("right", 0) <= stage.get("right", 0) + .75
                and (c.get("box") or {}).get("bottom", 0) <= stage.get("bottom", 0) + .75
            )
        ][:12],
    })
    return clauses


def profile_geometry_current(value: Any) -> bool:
    """Require the shared allocation to describe this measured native frame.

    Window sizing and ResizeObserver publication are separate observable
    events. An already-open leaf retains progress=1 across both, so that
    progress alone cannot qualify a new frame. Do not wait away clipped or
    unreachable controls here; the original product assertions own them.
    """
    if not isinstance(value, dict) or value.get("progress") != 1:
        return False
    stage = value.get("stage")
    if not isinstance(stage, dict):
        return False
    measured, allocated = stage.get("width"), value.get("allocatedWidth")
    if not all(isinstance(width, (int, float)) and not isinstance(width, bool)
               and math.isfinite(width) for width in (measured, allocated)):
        return False
    return measured > 0 and abs(measured - allocated) < .75


# Compact cold-launch auth-surface contract. The auth footer language control is
# the product-owned ``[data-action-id="auth.language"]`` button (covered by
# apps/desktop/src/pages/login/useLoginSurface.test.tsx). Its accessible name is
# a localized switch-action label (for example "切换为中文" in an English UI), so
# the former literal ``button[aria-label="Language"]`` selector no longer matches
# the current surface and made the Gate time out before login. The stable action
# hook keeps the original assertion intent while staying locale-independent.
COMPACT_AUTH_SURFACE_SCRIPT = DOM_TARGET + """
    const veil = document.getElementById('pt-boot-fallback');
    return innerWidth === 360 && innerHeight === 640
      && !!veil && veil.hasAttribute('data-hidden')
      && !!uniqueDOMTarget('[data-action-id="auth.language"]', {action: 'observe'});
"""

AUTH_SURFACE_OBSERVATION_SCRIPT = """
    const veil = document.getElementById('pt-boot-fallback');
    const footer = document.querySelector('[data-action-id="auth.language"]');
    const rect = footer?.getBoundingClientRect();
    return {
      width: innerWidth, height: innerHeight, scale: devicePixelRatio,
      visibility: document.visibilityState, focused: document.hasFocus(),
      veilPresent: !!veil, veilReleased: !!veil?.hasAttribute('data-hidden'),
      veilOpacity: veil ? Number(getComputedStyle(veil).opacity) : null,
      footer: rect?.toJSON() ?? null,
      footerHit: !!rect && footer.contains(document.elementFromPoint(
        rect.x + rect.width / 2, rect.y + rect.height / 2)),
      paintedFrames: (window.__PT_WINDOW_OBSERVATIONS__ || []).length,
      lastPaint: (window.__PT_WINDOW_OBSERVATIONS__ || []).slice(-1)[0] ?? null,
    };
"""

# The enlarged native window must expose a 1200x800 CSS viewport for the
# inherited-large-window qualification and the drawer geometry assertions.
LARGE_AUTH_WINDOW_WIDTH = 1200
LARGE_AUTH_WINDOW_HEIGHT = 800


def inherited_large_window_size(
    rect_width: int,
    rect_height: int,
    inner_width: int,
    inner_height: int,
    target_width: int = LARGE_AUTH_WINDOW_WIDTH,
    target_height: int = LARGE_AUTH_WINDOW_HEIGHT,
) -> tuple[int, int]:
    """Return the outer window size that yields the target CSS viewport.

    The Tauri WDIO window commands and the renderer ``innerWidth/innerHeight``
    share one logical coordinate space (verified on a Retina host with
    ``devicePixelRatio=2``: a 360x640 compact window reports rect 360x640 and
    inner 360x640). Multiplying the CSS delta by the device pixel ratio double
    scales the request (360 + (1200-360)*2 = 2040) and the exact ``innerWidth
    === 1200`` wait then times out. Compensate only the observed outer/inner
    difference, which also absorbs window decoration on drivers that report it.
    """
    return (
        int(rect_width) + (int(target_width) - int(inner_width)),
        int(rect_height) + (int(target_height) - int(inner_height)),
    )


def prove_auth_surface(gate: Any, client: Any, actor: str) -> dict[str, Any]:
    """Observe cold launch and renderer reload before the original login."""
    evidence: dict[str, Any] = {}
    gate.report.runtime.setdefault("authSurfaces", {})[actor] = evidence
    phase = "cold"

    def compact():
        evidence[f"{phase}Observation"] = client.execute_script(AUTH_SURFACE_OBSERVATION_SCRIPT)
        return client.execute_script(COMPACT_AUTH_SURFACE_SCRIPT)

    try:
        wait_until(compact, "compact native login on cold launch", timeout=15, interval=.05)
        cold = client.execute_script("return {width: innerWidth, height: innerHeight};")
        gate.save_screenshot(client, f"{actor}-auth-cold")
        original = client.driver.get_window_rect()
        viewport = client.execute_script("return {width: innerWidth, height: innerHeight};")
        target_width, target_height = inherited_large_window_size(
            original["width"],
            original["height"],
            viewport["width"],
            viewport["height"],
        )
        client.driver.set_window_size(target_width, target_height)
        wait_until(lambda: client.execute_script("return innerWidth === 1200;"),
                   "inherited large native window", timeout=10, interval=.05)
        client.driver.refresh()
        phase = "reload"
        wait_until(compact, "renderer reload restores compact native login", timeout=15, interval=.05)
        reloaded = client.execute_script("return {width: innerWidth, height: innerHeight};")
        gate.save_screenshot(client, f"{actor}-auth-reloaded")
        gate.assert_condition("auth_reload_restores_compact_native_window", cold == reloaded)
        evidence.update(cold=cold, reloaded=reloaded, inheritedWidth=1200)
        return evidence
    except Exception:
        # Keep the failed frame before the original Gate closes its clients.
        # Diagnostic capture never alters the bounded auth predicate or input.
        captures = (
            ("failureScreenshot", lambda: gate.save_screenshot(client, f"{actor}-auth-{phase}-failed")),
            ("failureObservation", lambda: client.execute_script(AUTH_SURFACE_OBSERVATION_SCRIPT)),
        )
        for name, capture in captures:
            try:
                evidence[name] = capture()
            except Exception as error:
                evidence[name] = {"captureErrorType": type(error).__name__}
        raise


def prove_profile_layout(gate: Any) -> None:
    """Borrow the original sender/receiver and prove the uncovered writing pane."""
    from tooling.acceptance.gates.chat.native_two_client_runner import message_snapshot

    client = gate.clients["alice"]
    receiver = gate.clients["bob"]
    driver = client.driver
    original = driver.get_window_rect()
    viewport = client.execute_script("return {width: innerWidth, height: innerHeight};")
    evidence: dict[str, Any] = {"frames": []}
    gate.report.runtime["profileLayout"] = evidence

    def observe():
        return client.execute_script("""
            const root = document.querySelector('[data-social-chat-layout]');
            const leaf = root?.querySelector('[data-drawer-leaf]');
            const body = root?.querySelector('.sc-chat-work__body');
            const composer = body?.querySelector('.sc-composer');
            const editor = composer?.querySelector('textarea');
            if (!leaf || !composer || !editor) return null;
            const box = e => e.getBoundingClientRect().toJSON();
            const hit = e => {
              const r = box(e);
              return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
            };
            const close = leaf.querySelector('[data-chat-detail-header-action="close"]');
            const style = getComputedStyle(leaf);
            const allocation = getComputedStyle(root);
            return {
              progress: Number(root.dataset.leafProgress), docked: leaf.dataset.docked === 'true',
              allocatedWidth: parseFloat(allocation.getPropertyValue('--sc-catalog-exposure'))
                + parseFloat(allocation.getPropertyValue('--sc-work-width')),
              stage: box(root), leaf: box(leaf), composer: box(composer),
              editor: box(editor), editorHit: hit(editor),
              bodyInert: body.inert, closeHit: !!close && hit(close),
              divider: {width: parseFloat(style.borderInlineStartWidth),
                        style: style.borderInlineStartStyle, color: style.borderInlineStartColor},
              controls: [...composer.querySelectorAll('button')].filter(e => {
                const r=box(e); return r.width>0 && r.height>0 && getComputedStyle(e).visibility!=='hidden';
              }).map(e => ({box:box(e),hit:hit(e),disabled:e.disabled||e.getAttribute('aria-disabled')==='true'})),
            };
        """)

    try:
        # A real control opens Details; small windows are reached while it is open.
        driver.set_window_size(*inherited_large_window_size(
            original["width"], original["height"],
            viewport["width"], viewport["height"], 1360, 800,
        ))
        wait_until(lambda: client.execute_script("return innerWidth === 1360;"),
                   "wide native writing pane", timeout=10, interval=.05)
        client.semantic_click(client.find_element("[data-chat-detail-toggle]"))
        wait_until(lambda: (v := observe()) and v["progress"] == 1,
                   "native Details reaches its stop", timeout=10, interval=.05)
        for width in (1360, 1280, 1200, 1100, 900, 676):
            driver.set_window_size(*inherited_large_window_size(
                original["width"], original["height"],
                viewport["width"], viewport["height"], width, 800,
            ))
            wait_until(lambda: client.execute_script("return innerWidth === arguments[0];", width),
                       f"native profile width {width}", timeout=10, interval=.05)
            value = wait_until(lambda: v if profile_geometry_current(v := observe()) else None,
                               "profile geometry settled", timeout=10, interval=.05)
            evidence["frames"].append(value)
            gate.save_screenshot(client, f"profile-{width}")
            gate.assert_condition(
                "profile_divider_spans_native_pane",
                value["divider"]["width"] >= 1 and value["divider"]["style"] == "solid"
                and abs(value["leaf"]["top"] - value["stage"]["top"]) < .75
                and abs(value["leaf"]["bottom"] - value["stage"]["bottom"]) < .75,
            )
            gate.assert_condition("profile_close_remains_reachable", value["closeHit"])
            if value["docked"]:
                gate.assert_condition(
                    "profile_dock_preserves_whole_composer",
                    not value["bodyInert"] and value["editorHit"]
                    and value["composer"]["right"] <= value["leaf"]["left"] + .75
                    and all(c["box"]["right"] <= value["leaf"]["left"] + .75
                            and (c["hit"] or c["disabled"]) for c in value["controls"]),
                )
            else:
                gate.assert_condition("profile_compressed_parent_is_inert", value["bodyInert"])
        # Return to the dock and submit through the existing real composer owner.
        driver.set_window_size(*inherited_large_window_size(
            original["width"], original["height"],
            viewport["width"], viewport["height"], 1280, 800,
        ))
        wait_until(lambda: (v := observe()) and v["docked"] and v["editorHit"] and not v["bodyInert"],
                   "writing restored beside Details", timeout=10, interval=.05)
        text = f"profile-open-send-{time.time_ns()}"
        editor = client.find_element('[data-pt-text-input="chat-composer"]')
        editor.send_keys(text)
        gate.assert_condition("profile_open_accepts_native_text", editor.get_attribute("value") == text)
        client.find_element("[data-chat-send]").click()
        sent = wait_until(lambda: message_snapshot(client, text), "sender message beside Details")
        received = wait_until(lambda: message_snapshot(receiver, text), "receiver message while Details is open")
        gate.assert_condition(
            "profile_open_send_reaches_receiver",
            bool(sent.get("messageUlid")) and received.get("messageUlid") == sent["messageUlid"],
        )
        evidence["messageId"] = sent["messageUlid"]
        gate.save_screenshot(client, "profile-open-sent")
        client.semantic_click(client.find_element('[data-chat-detail-header-action="close"]'))
        wait_until(lambda: (v := observe()) and v["progress"] == 0 and not v["bodyInert"],
                   "profile close restores writing pane", timeout=10, interval=.05)
    finally:
        driver.set_window_rect(**original)
        wait_until(lambda: client.execute_script("return innerWidth === arguments[0] && innerHeight === arguments[1];",
                                                viewport["width"], viewport["height"]),
                   "profile journey restores native window", timeout=10, interval=.05)
        evidence["windowRestored"] = True


def prove_drawer_layout(gate: Any) -> None:
    """Borrow the existing client, window, send/restart and cleanup lifecycle."""
    client = gate.clients["bob"]
    driver = client.driver
    original = driver.get_window_rect()
    viewport = client.execute_script("return {width: innerWidth, height: innerHeight};")
    evidence: dict[str, Any] = {"inputMode": "semantic-nonintrusive", "frames": [], "pointer": []}
    gate.report.runtime["drawerLayout"] = evidence

    def snapshot():
        return client.execute_script(SNAPSHOT)

    def settled():
        return wait_until(
            lambda: v if (v := snapshot()) and v["phase"] == "idle" else None,
            "native drawer guide at its resting stop", timeout=10, interval=.05,
        )

    def resize(width: int, height: int):
        driver.set_window_size(*inherited_large_window_size(
            original["width"], original["height"],
            viewport["width"], viewport["height"], width, height,
        ))
        wait_until(
            lambda: client.execute_script("return innerWidth === arguments[0] && innerHeight === arguments[1];", width, height),
            f"native {width}x{height} viewport", timeout=10, interval=.05,
        )
        deadline = time.monotonic() + 10
        last: Any = None
        previous_signature: tuple[Any, ...] | None = None
        stable_samples = 0
        geometry_seen = False
        while time.monotonic() < deadline:
            last = snapshot()
            if drawer_geometry_valid(last):
                geometry_seen = True
            ready, signature, stable_samples = drawer_settle_ready(
                last, previous_signature, stable_samples,
            )
            if ready:
                return last
            previous_signature = signature
            time.sleep(0.05)
        clauses = drawer_timeout_clauses(
            last, width=width, height=height, geometry_seen=geometry_seen,
        )
        raise GateError(
            "timed out waiting for native drawer frame and complete controls"
            f" width={width} height={height} clauses={json.dumps(clauses, ensure_ascii=False)}"
            f" snapshot={json.dumps(last, ensure_ascii=False)[:1600]}"
        )

    try:
        handle = client.find_element("[data-chat-rail-resize]")
        # End then a double-click returns to the default through real UI input.
        ActionChains(driver).double_click(handle).perform()
        settled()
        for width in (676, 554):
            v = resize(width, 672)
            evidence["frames"].append(v)
            gate.assert_condition("drawer_reported_widths_usable",
                                  v["catalog"]["width"] >= 200 and v["compact"] == "false",
                                  f"{width}px window: {v}")
            gate.save_screenshot(client, f"drawer-{width}")
        handle = client.find_element("[data-chat-rail-resize]")
        preferred = snapshot()["preference"]
        client.semantic_key_sequence(handle, Keys.HOME)
        collapsed = settled()
        evidence["keyboardHome"] = collapsed
        gate.assert_condition("drawer_cancel_and_keyboard",
                              collapsed["rest"] == "compact" and collapsed["catalog"]["width"] == 64
                              and collapsed["preference"] == preferred)
        # The first arrow out of compact jumps the unsittable 64..160 gap to
        # the smallest usable rest; the next arrow keeps an exact free-band width.
        client.semantic_key_sequence(handle, Keys.ARROW_RIGHT)
        smallestUsable = settled()
        gate.assert_condition("drawer_cancel_and_keyboard",
                              smallestUsable["rest"] == "expanded"
                              and abs(smallestUsable["catalog"]["width"] - 160) < .75
                              and abs(smallestUsable["preference"] - 160) < .75)
        client.semantic_key_sequence(handle, Keys.ARROW_RIGHT)
        stepped = settled()
        gate.assert_condition("drawer_cancel_and_keyboard",
                              stepped["rest"] == "expanded"
                              and abs(stepped["catalog"]["width"] - 176) < .75
                              and abs(stepped["preference"] - 176) < .75)
        ActionChains(driver).double_click(handle).perform()
        settled()
        editor = client.find_element("[data-drawer-work] textarea")
        draft = "Native drawer pressure preserves this draft."
        editor.send_keys(draft)
        client.semantic_key_sequence(handle, Keys.ESCAPE)
        closed = wait_until(lambda: v if (v := snapshot()) and v["navigation"] == 0 else None,
                            "native Back restores catalogue", timeout=10, interval=.05)
        evidence["back"] = closed
        gate.assert_condition("drawer_back_preserves_draft",
                              drawer_geometry_valid(closed) and abs(closed["catalog"]["width"] - closed["paper"]) < .75)
        client.semantic_click(client.find_element(".sc-session-row.is-active"))
        wait_until(lambda: (snapshot() or {}).get("navigation") == 1,
                   "native conversation returns", timeout=10, interval=.05)
        retained = client.find_element("[data-drawer-work] textarea").get_attribute("value")
        evidence["draftRetained"] = retained == draft
        gate.assert_condition("drawer_back_preserves_draft", evidence["draftRetained"])
        for width, height in ((390, 320), (554, 320), (676, 420)):
            evidence["frames"].append(resize(width, height))
        for width in (676, 554):
            v = resize(width, 672)
            handle = client.find_element("[data-chat-rail-resize]")
            client.execute_script("""
                const handle = arguments[0], counts = {pointerDown:0, mouseDown:0};
                const pointer = () => counts.pointerDown++;
                const mouse = () => counts.mouseDown++;
                handle.addEventListener('pointerdown', pointer, true);
                handle.addEventListener('mousedown', mouse, true);
                handle.__ptDrawerInputObservation = {counts, close: () => {
                    handle.removeEventListener('pointerdown', pointer, true);
                    handle.removeEventListener('mousedown', mouse, true);
                }};
            """, handle)
            try:
                ActionChains(driver, duration=0).move_to_element(handle).click_and_hold().move_by_offset(-16, 0).perform()
                counts = client.execute_script("return arguments[0].__ptDrawerInputObservation.counts;", handle)
                evidence["driverInput"] = counts
                if counts["pointerDown"] == 0 and counts["mouseDown"] > 0:
                    raise BlockedError(
                        reason="Native WebDriver emitted only MouseEvent for the required pointer gesture",
                        resource="native-drawer-pointer-input",
                        diagnostic=ResourceDiagnostic.observed(
                            owner="native-webdriver", resource="native-drawer-pointer-input",
                            expected={"pointerDown": 1, "captureLifecycle": True},
                            observed=counts,
                            recovery_action="Use a qualified pointer input backend; preserve the resizer's pointer capture and the original gesture assertions.",
                        ),
                    )
            finally:
                client.execute_script("""
                    arguments[0].__ptDrawerInputObservation.close();
                    delete arguments[0].__ptDrawerInputObservation;
                """, handle)
                # The protocol button must be released even if capability
                # observation fails; no system pointer input is posted.
                if evidence.get("driverInput", {}).get("pointerDown") == 0:
                    ActionChains(driver).release().perform()
            moved = wait_until(
                lambda: s if (s := snapshot()) and abs(s["catalog"]["width"] - (v["catalog"]["width"] - 16)) < .75 else None,
                "native compressed boundary follows pointer", timeout=10, interval=.05,
            )
            evidence["pointer"].append({"before": v, "after": moved})
            gate.assert_condition("drawer_compressed_pointer_continuity",
                                  moved["preference"] == v["preference"])
            ActionChains(driver).send_keys(Keys.ESCAPE).release().perform()
            restored = settled()
            gate.assert_condition("drawer_cancel_and_keyboard",
                                  restored["preference"] == v["preference"]
                                  and abs(restored["catalog"]["width"] - v["catalog"]["width"]) < .75)
            # A release inside the usable band keeps the exact drawn width
            # instead of snapping to the maximum stop.
            ActionChains(driver, duration=0).move_to_element(handle).click_and_hold().move_by_offset(-16, 0).release().perform()
            freeBand = settled()
            gate.assert_condition("drawer_cancel_and_keyboard",
                                  freeBand["rest"] == "expanded"
                                  and abs(freeBand["catalog"]["width"] - (v["catalog"]["width"] - 16)) < .75
                                  and abs(freeBand["preference"] - freeBand["catalog"]["width"]) < .75)
            # Only the 64..160 gap snaps, and only toward the gesture's direction.
            client.semantic_key_sequence(handle, Keys.HOME)
            settled()
            ActionChains(driver, duration=0).move_to_element(handle).click_and_hold().move_by_offset(16, 0).release().perform()
            smallestUsable = settled()
            gate.assert_condition("drawer_cancel_and_keyboard",
                                  smallestUsable["rest"] == "expanded"
                                  and abs(smallestUsable["catalog"]["width"] - 160) < .75)
            ActionChains(driver, duration=0).move_to_element(handle).click_and_hold().move_by_offset(-16, 0).release().perform()
            collapsed = settled()
            gate.assert_condition("drawer_cancel_and_keyboard",
                                  collapsed["rest"] == "compact"
                                  and abs(collapsed["catalog"]["width"] - collapsed["minimum"]) < .75)
            # End reaches the finite maximum, but a short pull releases at the
            # exact free-band width rather than being pulled back to the stop.
            client.semantic_key_sequence(handle, Keys.END)
            settled()
            ActionChains(driver, duration=0).move_to_element(handle).click_and_hold().move_by_offset(-16, 0).move_by_offset(1, 0).release().perform()
            expanded = settled()
            gate.assert_condition("drawer_cancel_and_keyboard",
                                  expanded["rest"] == "expanded"
                                  and abs(expanded["catalog"]["width"] - (expanded["maximum"] - 15)) < .75
                                  and abs(expanded["preference"] - expanded["catalog"]["width"]) < .75)
        client.semantic_key_sequence(handle, Keys.HOME)
        settled()
        resize(1200, 672)

        def wide_restored(value: Any) -> bool:
            return (
                isinstance(value, dict)
                and value.get("rest") == "expanded"
                and abs((value.get("catalog") or {}).get("width", -1) - value.get("preference", -2)) < .75
            )

        # Frame growth after HOME re-expands to the remembered preference via
        # the ResizeObserver frame transition. Generic geometry settle can return
        # on the pre-transition compact/settling frame when RAF delivery is
        # starved on a loaded shared session, so wait for the exact restoration
        # contract rather than sampling once.
        deadline = time.monotonic() + 10
        wide: Any = None
        while time.monotonic() < deadline:
            candidate = snapshot()
            if wide_restored(candidate):
                wide = candidate
                break
            wide = candidate
            time.sleep(.05)
        evidence["finalWide"] = {
            "rest": (wide or {}).get("rest"),
            "phase": (wide or {}).get("phase"),
            "catalogWidth": ((wide or {}).get("catalog") or {}).get("width"),
            "preference": (wide or {}).get("preference"),
            "minimum": (wide or {}).get("minimum"),
            "maximum": (wide or {}).get("maximum"),
        }
        if wide is None or not wide_restored(wide):
            raise GateError(
                "wide frame after HOME did not restore the remembered catalog preference"
                f" snapshot={json.dumps(wide, ensure_ascii=False)[:1600]}"
            )
        gate.assert_condition("drawer_reported_widths_usable",
                              wide["rest"] == "expanded"
                              and abs(wide["catalog"]["width"] - wide["preference"]) < .75,
                              f"final 1200x672 after HOME: {json.dumps(evidence['finalWide'], ensure_ascii=False)}")
    finally:
        driver.set_window_rect(**original)
        wait_until(
            lambda: client.execute_script("return innerWidth === arguments[0] && innerHeight === arguments[1];",
                                          viewport["width"], viewport["height"]),
            "native original window bounds restored", timeout=10, interval=.05,
        )
        evidence["windowRestored"] = True
