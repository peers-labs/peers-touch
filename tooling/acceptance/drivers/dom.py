"""Shared rendered DOM qualification and bounded passive observations.

These helpers never activate a process or dispatch input. The caller retains
its existing native or explicitly declared DOM event mechanism.
"""

from __future__ import annotations

import math
import secrets
from collections.abc import Mapping, Sequence
from typing import Any

from tooling.acceptance.core.errors import DriverError


DOM_TARGET = r"""
function domTarget(node, {action = 'observe', allowScroll = false} = {}) {
  if (!node?.isConnected || document.visibilityState !== 'visible') return null;
  if (node.closest('[hidden], [inert], [aria-hidden="true"]')) return null;
  for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility !== 'visible'
        || Number(style.opacity) === 0) return null;
  }
  const modals = Array.from(document.querySelectorAll(
    '[aria-modal="true"], dialog[open]'
  )).filter(modal => {
    const style = getComputedStyle(modal);
    return !modal.closest('[hidden], [inert], [aria-hidden="true"]')
      && style.display !== 'none' && style.visibility === 'visible'
      && Number(style.opacity) !== 0 && modal.getClientRects().length > 0;
  });
  if (modals.some(modal => !modal.contains(node) && !node.contains(modal))) return null;
  if (action !== 'observe' && (node.matches(':disabled')
      || node.closest('[aria-disabled="true"]'))) return null;
  if (action === 'write' && (node.readOnly
      || !['INPUT', 'TEXTAREA'].includes(node.tagName)
      || (node.tagName === 'INPUT'
          && !['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(node.type)))) {
    return null;
  }
  const clips = value => /^(auto|scroll|hidden|clip)$/.test(value);
  const visibleBounds = () => {
    const rect = node.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewLeft = viewport?.offsetLeft ?? 0, viewTop = viewport?.offsetTop ?? 0;
    let left = Math.max(viewLeft, rect.left);
    let right = Math.min(viewLeft + (viewport?.width ?? innerWidth), rect.right);
    let top = Math.max(viewTop, rect.top);
    let bottom = Math.min(viewTop + (viewport?.height ?? innerHeight), rect.bottom);
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (!clips(style.overflowX) && !clips(style.overflowY)) continue;
      const box = parent.getBoundingClientRect();
      const scaleX = parent.offsetWidth ? box.width / parent.offsetWidth : 1;
      const scaleY = parent.offsetHeight ? box.height / parent.offsetHeight : 1;
      if (clips(style.overflowX)) {
        const edge = box.left + parent.clientLeft * scaleX;
        left = Math.max(left, edge);
        right = Math.min(right, edge + parent.clientWidth * scaleX);
      }
      if (clips(style.overflowY)) {
        const edge = box.top + parent.clientTop * scaleY;
        top = Math.max(top, edge);
        bottom = Math.min(bottom, edge + parent.clientHeight * scaleY);
      }
    }
    return right > left && bottom > top ? {left, right, top, bottom} : null;
  };
  let bounds = visibleBounds();
  if (!bounds && allowScroll) {
    node.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
    bounds = visibleBounds();
  }
  if (!bounds) return null;
  const x = (bounds.left + bounds.right) / 2, y = (bounds.top + bounds.bottom) / 2;
  const hit = document.elementFromPoint(x, y);
  if (!hit || (hit !== node && !node.contains(hit))) return null;
  return {x, y, dpr: devicePixelRatio};
}

function uniqueDOMTarget(selector, options) {
  const candidates = Array.from(document.querySelectorAll(selector));
  let targets = candidates.filter(node => domTarget(node, {...options, allowScroll: false}));
  if (!targets.length && options?.allowScroll) {
    // Reveal only an unambiguous target. Never scroll every match and return
    // geometry that was invalidated by revealing a different candidate.
    const eligible = candidates.filter(node => node.isConnected
      && !node.closest('[hidden], [inert], [aria-hidden="true"]')
      && node.getClientRects().length > 0);
    if (eligible.length === 1 && domTarget(eligible[0], options)) targets = eligible;
  }
  if (targets.length > 1) throw Error('Rendered DOM target is ambiguous');
  return targets[0] ?? null;
}
"""


DOM_CLICK = DOM_TARGET + r"""
const node = uniqueDOMTarget(arguments[0], {action: 'click', allowScroll: true});
const found = Boolean(document.querySelector(arguments[0]));
if (node) node.click();
return {found, visible: Boolean(node), activated: Boolean(node),
  tagName: node?.tagName.toLowerCase() ?? ''};
"""

DOM_OBSERVE = DOM_TARGET + r"""
const node = uniqueDOMTarget(arguments[0], {action: 'observe'});
const found = Boolean(document.querySelector(arguments[0]));
const matched = Boolean(node) && (arguments[2] !== null
  ? ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName)
    && node.value === arguments[2]
  : arguments[1].length === 0 || (node.textContent || '').includes(arguments[1]));
return {found, visible: Boolean(node), matched,
  tagName: node?.tagName.toLowerCase() ?? ''};
"""

DOM_SET_VALUE = DOM_TARGET + r"""
const node = uniqueDOMTarget(arguments[0], {action: 'write', allowScroll: true});
const found = Boolean(document.querySelector(arguments[0]));
const descriptor = node && Object.getOwnPropertyDescriptor(
  node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value');
let updated = false;
if (node && descriptor?.set) {
  node.focus();
  // Focus may open an on-screen keyboard or another modal; requalify before input.
  if (domTarget(node, {action: 'write'})) {
    descriptor.set.call(node, arguments[1]);
    node.dispatchEvent(new Event('input', {bubbles: true}));
    node.dispatchEvent(new Event('change', {bubbles: true}));
    updated = node.value === arguments[1];
  }
}
return {found, visible: Boolean(node), updated, tagName: node?.tagName.toLowerCase() ?? ''};
"""


DOM_OBSERVATION_START = DOM_TARGET + r"""
const [key, selector, expectedTexts, durationMs] = arguments;
if (Object.prototype.hasOwnProperty.call(window, key)) return false;
const started = performance.now();
const state = {state: 'armed', visible: false, matchedAtMs: null,
  clearedAtMs: null, samples: 0};
let frame, timer, closed = false;
const stop = () => {
  if (closed) return;
  closed = true;
  cancelAnimationFrame(frame);
  clearTimeout(timer);
  removeEventListener('pagehide', remove);
};
const remove = () => { stop(); delete window[key]; };
const sample = () => {
  if (document.visibilityState !== 'visible') throw Error('Receiver document is hidden');
  const node = uniqueDOMTarget(selector, {action: 'observe'});
  return Boolean(node) && (expectedTexts === null
    || expectedTexts.some(text => (node.textContent || '').includes(text)));
};
try {
  if (sample()) return false; // A stale positive cannot establish a fresh transition.
} catch (error) { return false; }
window[key] = {state, stop: remove};
const tick = () => {
  if (closed) return;
  if (performance.now() - started >= durationMs) {
    state.state = 'expired'; stop(); return;
  }
  try {
    state.visible = sample();
    state.samples++;
    const elapsed = performance.now() - started;
    if (state.visible && state.matchedAtMs === null) {
      state.matchedAtMs = elapsed; state.state = 'visible';
    } else if (!state.visible && state.matchedAtMs !== null && state.clearedAtMs === null) {
      state.clearedAtMs = elapsed; state.state = 'cleared';
    }
  } catch (error) { state.state = 'invalid'; stop(); return; }
  frame = requestAnimationFrame(tick);
};
addEventListener('pagehide', remove, {once: true});
timer = setTimeout(() => { state.state = 'expired'; stop(); }, durationMs);
frame = requestAnimationFrame(tick);
return true;
"""

DOM_OBSERVATION_READ = r"""
return window[arguments[0]] ? {...window[arguments[0]].state} : null;
"""

DOM_OBSERVATION_CLOSE = r"""
const slot = window[arguments[0]];
if (slot) slot.stop();
return !Object.prototype.hasOwnProperty.call(window, arguments[0]);
"""


def observation_snapshot(value: object) -> dict[str, Any]:
    fields = {"state", "visible", "matchedAtMs", "clearedAtMs", "samples"}
    if not isinstance(value, Mapping) or set(value) != fields:
        raise DriverError("Rendered DOM observation lost its document scope")
    if value["state"] not in {"armed", "visible", "cleared"}:
        raise DriverError(f"Rendered DOM observation is {value['state']}")
    if not isinstance(value["visible"], bool) or type(value["samples"]) is not int or value["samples"] < 0:
        raise DriverError("Rendered DOM observation has invalid sample state")
    for key in ("matchedAtMs", "clearedAtMs"):
        item = value[key]
        if item is not None and (type(item) not in (int, float) or not math.isfinite(item) or item < 0):
            raise DriverError("Rendered DOM observation has invalid timing")
    if value["clearedAtMs"] is not None and (
        value["matchedAtMs"] is None or value["clearedAtMs"] < value["matchedAtMs"]
    ):
        raise DriverError("Rendered DOM observation has invalid transition order")
    return dict(value)


class DOMObservation:
    """One document-bound scope, with constant retention and mandatory cleanup."""

    def __init__(
        self, session: Any, selector: str, expected_texts: Sequence[str] | None, timeout_seconds: float,
    ) -> None:
        if not isinstance(selector, str) or not selector or len(selector.encode()) > 2048:
            raise DriverError("Rendered DOM observation requires a bounded selector")
        if type(timeout_seconds) not in (int, float) or not 0 < timeout_seconds <= 120 or not math.isfinite(timeout_seconds):
            raise DriverError("Rendered DOM observation requires a bounded deadline")
        if expected_texts is not None and (isinstance(expected_texts, (str, bytes)) or not expected_texts or len(expected_texts) > 8 or any(
            not isinstance(text, str) or not text or len(text.encode()) > 2048
            for text in expected_texts
        )):
            raise DriverError("Rendered DOM observation requires bounded text alternatives")
        self.session = session
        self.observation_id = secrets.token_hex(16)
        self._closed = False
        try:
            armed = session.execute_script(
                DOM_OBSERVATION_START, self.observation_id, selector,
                list(expected_texts) if expected_texts is not None else None, timeout_seconds * 1000,
            )
            if armed is not True:
                raise DriverError("Rendered DOM observation could not establish a fresh baseline")
        except BaseException:
            self.close()
            raise

    def read(self) -> dict[str, Any]:
        if self._closed:
            raise DriverError("Rendered DOM observation is closed")
        return observation_snapshot(
            self.session.execute_script(DOM_OBSERVATION_READ, self.observation_id)
        )

    def close(self) -> None:
        if not self._closed:
            if self.session.execute_script(DOM_OBSERVATION_CLOSE, self.observation_id) is not True:
                raise DriverError("Rendered DOM observation cleanup failed")
            self._closed = True

    def __enter__(self) -> DOMObservation:
        return self

    def __exit__(self, exc_type: Any, exc: Any, traceback: Any) -> None:
        try:
            self.close()
        except DriverError as cleanup_error:
            if exc is None:
                raise
            exc.add_note(str(cleanup_error))
