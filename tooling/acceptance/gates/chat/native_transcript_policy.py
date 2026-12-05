"""Native receiver checks for the shared Chat and Agent transcript surfaces."""

from __future__ import annotations

import secrets
from typing import Any

from tooling.acceptance.core.harness import call_async_harness
from tooling.acceptance.drivers.native.base import MouseAction, NativeKey
from tooling.acceptance.drivers.native.element_click import NativeElementClick


OBSERVE_SCROLL = """
  const node = document.querySelector(arguments[0]);
  if (!node || window.__ptTranscriptScroll) throw new Error('Native scroll observation unavailable');
  const timing = {scrollEvents: 0, lastScrollMs: null, firstActiveMs: null, hiddenMs: null};
  const samples = [];
  const sample = kind => {
    const now = performance.now();
    const active = node.dataset.scrollbarActive === 'true';
    if (kind === 'scroll') { timing.scrollEvents++; timing.lastScrollMs = now; }
    if (active) { timing.firstActiveMs ??= now; timing.hiddenMs = null; }
    else if (timing.firstActiveMs !== null) timing.hiddenMs ??= now;
    samples.push({kind, ms: now, active, top: node.scrollTop});
    if (samples.length > 32) samples.shift();
  };
  const onScroll = () => sample('scroll');
  const observer = new MutationObserver(() => sample('paint'));
  node.addEventListener('scroll', onScroll, {passive: true});
  observer.observe(node, {attributes: true, attributeFilter: ['data-scrollbar-active']});
  window.__ptTranscriptScroll = {
    node, timing, samples,
    stop: () => {
      observer.disconnect();
      node.removeEventListener('scroll', onScroll);
    }
  };
"""

STOP_SCROLL_OBSERVATION = """
  const observation = window.__ptTranscriptScroll;
  if (!observation) return null;
  observation.stop();
  delete window.__ptTranscriptScroll;
  return {...observation.timing, samples: observation.samples,
    terminal: {ms: performance.now(), connected: observation.node.isConnected,
      active: observation.node.dataset.scrollbarActive, top: observation.node.scrollTop}};
"""


def scroll_snapshot(runner: Any, selector: str) -> dict[str, Any] | None:
    return runner.driver.execute_script("""
      const node = document.querySelector(arguments[0]);
      if (!node) return null;
      const observed = window.__ptTranscriptScroll?.node;
      // Diagnostics only: never use private React state as the visibility oracle.
      let fiber = node[Object.keys(node).find(key => key.startsWith('__reactFiber$'))];
      let ownerState = null;
      for (let depth = 0; fiber && depth < 4; depth++, fiber = fiber.return) {
        const state = fiber.memoizedState;
        const timer = state?.next?.memoizedState;
        const intent = state?.next?.next?.memoizedState;
        if (fiber.tag !== 11 || typeof state?.memoizedState !== 'boolean'
          || !timer || !intent || typeof intent.current !== 'number'
          || !(timer.current === null || typeof timer.current === 'number')) continue;
        ownerState = {
          active: state.memoizedState, alternateActive: fiber.alternate?.memoizedState?.memoizedState,
          idleTimer: timer.current, userScrollUntil: intent.current,
          pendingUpdate: !!state.queue?.pending, lanes: fiber.lanes, wallMs: Date.now()
        };
        break;
      }
      return {
        height: node.clientHeight, scrollHeight: node.scrollHeight,
        top: node.scrollTop, width: node.clientWidth,
        active: node.dataset.scrollbarActive,
        thumb: getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor,
        ownerState,
        observation: observed ? {
          ms: performance.now(), sameNode: observed === node, connected: observed.isConnected,
          observedActive: observed.dataset.scrollbarActive,
          observedTop: observed.scrollTop, visible: !!node.getClientRects().length,
          matches: document.querySelectorAll(arguments[0]).length
        } : null,
        motion: window.__ptTranscriptScroll?.node === node
          ? {...window.__ptTranscriptScroll.timing} : null
      };
    """, selector)


def hover(runner: Any, selector: str) -> None:
    element = runner.driver.find_element("css selector", selector)
    adapter = runner.runtime_binding.native_adapter
    point = NativeElementClick(adapter, lambda: runner.tauri_driver.process_id).target_point(
        runner.driver, element.id,
    )
    adapter.post_mouse((MouseAction.MOVE,), point)


def prove_scroll(runner: Any, selector: str, label: str, wait_until: Any, require: Any,
                 *, overflow: bool) -> dict[str, Any]:
    resting = wait_until(lambda: (
        frame if (frame := scroll_snapshot(runner, selector))
        and frame["active"] == "false" else None
    ), f"{label} resting scrollbar", timeout=5)
    require((resting["scrollHeight"] > resting["height"]) is overflow,
            f"{label} does not have the declared content size")
    hover(runner, selector)
    hovered = scroll_snapshot(runner, selector)
    require(hovered["active"] == "false", f"{label} hover revealed the scrollbar")
    runner.driver.execute_script("""
      const node = document.querySelector(arguments[0]);
      node.focus({preventScroll: true});
    """, selector)
    focused = scroll_snapshot(runner, selector)
    require(focused["active"] == "false", f"{label} focus revealed the scrollbar")
    key = NativeKey.HOME if resting["top"] > 1 else NativeKey.END
    if not overflow:
        runner.press_native_key(key, selector=selector)
        after = scroll_snapshot(runner, selector)
        require(after["active"] == "false" and after["top"] == resting["top"],
                f"{label} revealed a scrollbar without scrolling")
        return {"resting": resting, "hover": hovered, "focus": focused, "afterInput": after}
    runner.driver.execute_script(OBSERVE_SCROLL, selector)
    frames = []
    def observe():
        frame = scroll_snapshot(runner, selector)
        frames.append(frame)
        if len(frames) > 40:
            frames.pop(0)
        return frame
    try:
        runner.press_native_key(key, selector=selector)
        active = wait_until(lambda: (
            frame if (frame := observe())
            and frame["active"] == "true" and frame["top"] != resting["top"] else None
        ), f"{label} native scrolling activity", timeout=3)
        runner.screenshots[f"{label}-scroll-active"] = runner.driver.get_screenshot_as_png()
        idle = wait_until(lambda: (
            frame if (frame := observe())
            and frame["active"] == "false" and scroll_has_hidden(frame.get("motion")) else None
        ), f"{label} scrollbar hides after native scrolling stops", timeout=15)
        motion = idle["motion"]
        require(motion["hiddenMs"] - motion["lastScrollMs"] <= 5000,
                f"{label} scrollbar did not hide within five seconds of the last native scroll")
        require(resting["width"] == hovered["width"] == focused["width"]
                == active["width"] == idle["width"], f"{label} scrollbar resized the transcript")
        require(active["thumb"] != idle["thumb"], f"{label} native scrollbar paint did not change")
        runner.screenshots[f"{label}-scroll-idle"] = runner.driver.get_screenshot_as_png()
        return {"resting": resting, "hover": hovered, "focus": focused,
                "nativeInput": key.value, "active": active, "idle": idle}
    finally:
        runner.dom_evidence[f"{label}ScrollFrames"] = frames
        runner.dom_evidence[f"{label}ScrollTiming"] = runner.driver.execute_script(
            STOP_SCROLL_OBSERVATION,
        )


def scroll_has_hidden(motion: Any) -> bool:
    """An idle transition before the last native scroll does not prove stopping."""
    return (
        isinstance(motion, dict) and motion.get("scrollEvents", 0) > 0
        and isinstance(motion.get("lastScrollMs"), (int, float))
        and isinstance(motion.get("hiddenMs"), (int, float))
        and isinstance(motion.get("firstActiveMs"), (int, float))
        and motion["hiddenMs"] >= motion["lastScrollMs"]
    )


def prove_saved_messages_scroll(runner: Any, wait_until: Any, require: Any) -> dict[str, Any]:
    """Prepare self-direct, then send and read through the native Chat surface."""
    created = call_async_harness(
        runner.driver, "createDirectConversation", {"peerPtid": runner.actor_ptid},
        namespace="chat",
    )
    conversation_id = (created or {}).get("conversationId")
    require(bool(conversation_id), "Saved Messages preparation returned no conversation")
    runner.click_visible('[data-pt-primary-nav="chat"] button', "open native Chat")
    call_async_harness(
        runner.driver, "syncFriendSession", {"sessionUlid": conversation_id},
        namespace="chat",
    )
    selector = '.chat-message-scroll[data-scrollbar-visibility="activity"]'
    runner.wait_visible_element(selector, "owned Saved Messages transcript")

    def send(text: str) -> dict[str, Any]:
        runner.set_input_value('[data-pt-text-input="chat-composer"]', text, "Saved Messages text")
        runner.click_visible("[data-chat-send]", "send to this fixture actor's Saved Messages")
        return wait_until(lambda: runner.driver.execute_script("""
          const node = document.querySelector(arguments[0]);
          const text = arguments[1];
          if (!node?.innerText.includes(text)) return null;
          return {text: node.innerText,
            errors: [...document.querySelectorAll('[data-chat-composer-error]')].map(n => n.innerText)};
        """, selector, text.split("\n")[0]), "native Saved Messages text", timeout=30)

    marker = f"transcript-{secrets.token_hex(5)}"
    short = send(marker)
    require(not short["errors"], "Native Chat rejected the short Saved Message")
    empty = prove_scroll(runner, selector, "chat-short", wait_until, require, overflow=False)
    long_text = "\n".join(f"{marker} {index:02}: native transcript reading." for index in range(45))
    long = send(long_text)
    require(not long["errors"] and all(line in long["text"] for line in long_text.splitlines()),
            "Native Chat lost submitted multiline content")
    filled = prove_scroll(runner, selector, "chat-long", wait_until, require, overflow=True)
    return {"conversationId": conversation_id, "recipient": "fixture-actor-self",
            "short": empty, "long": filled}


def prove_message_actions(runner: Any, message: str, composer: str,
                          wait_until: Any, require: Any) -> dict[str, Any]:
    def frame() -> dict[str, Any] | None:
        return runner.driver.execute_script("""
          const root = document.querySelector(arguments[0]);
          const bar = root?.querySelector('[data-message-actions]');
          if (!bar) return null;
          const style = getComputedStyle(bar);
          return {opacity: Number(style.opacity), pointerEvents: style.pointerEvents,
            focused: bar.contains(document.activeElement)};
        """, message)

    def settled(opacity: int) -> dict[str, Any]:
        return wait_until(lambda: (
            value if (value := frame()) and value["opacity"] == opacity else None
        ), "native message action visibility", timeout=3)

    hover(runner, composer)
    runner.press_native_key(NativeKey.ESCAPE, selector=composer)
    hidden = settled(0)
    require(hidden["pointerEvents"] == "none", "Resting message actions still take pointer input")
    hover(runner, message)
    hovered = settled(1)
    require(hovered["pointerEvents"] == "auto", "Hovered message actions are not clickable")
    hover(runner, composer)
    left = settled(0)
    runner.press_native_key(NativeKey.TAB, selector=f'{message} [data-pt-message-action="copy"]')
    keyboard = settled(1)
    require(keyboard["focused"], "Message actions are not reachable through keyboard focus")
    runner.screenshots["message-actions-keyboard"] = runner.driver.get_screenshot_as_png()
    return {"hidden": hidden, "hover": hovered, "left": left, "keyboard": keyboard}


def prove_structural_borders(runner: Any, require: Any) -> dict[str, Any]:
    frame = runner.driver.execute_script("""
      const rail = document.querySelector('[data-pt-workbench-rail]');
      const index = document.querySelector('.pt-conversation-index-rail');
      const composer = document.querySelector('[data-pt-agent-composer-bar]');
      if (!rail || !index || !composer) return null;
      const r = rail.getBoundingClientRect(), parent = rail.parentElement.getBoundingClientRect();
      return {railBorder: getComputedStyle(rail).borderTopWidth,
        railRadius: getComputedStyle(rail).borderTopLeftRadius,
        railShadow: getComputedStyle(rail).boxShadow,
        topInset: r.top - parent.top, rightInset: parent.right - r.right,
        indexBorders: ['Top', 'Right', 'Bottom', 'Left'].map(side =>
          getComputedStyle(index)['border' + side + 'Width']),
        composerTopBorder: getComputedStyle(composer).borderTopWidth};
    """)
    require(frame and frame["railBorder"] == "1px" and frame["railShadow"] != "none"
            and float(frame["railRadius"].removesuffix("px")) > 0
            and frame["topInset"] > 0 and frame["rightInset"] > 0,
            "The Workbench toolbar lost its framed floating surface")
    require(all(width == "0px" for width in frame["indexBorders"])
            and frame["composerTopBorder"] == "0px",
            "The locator or composer regained a decorative border")
    return frame
