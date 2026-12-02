"""One continuous, source-bound native device Search journey."""
from __future__ import annotations

import json
import math
import re
import subprocess
import tempfile
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys

from tooling.acceptance import search_capture
from tooling.acceptance.core import AcceptanceGate, GateError
from tooling.acceptance.gates.chat.native_support import (
    DEV_ACCOUNT_PASSWORD, async_harness, is_native_tauri_url, selected_native_runtime,
)
from tooling.acceptance.gates.chat.native_two_client_runner import (
    NativeTwoClientGate, read_station_version, wait_until,
)
from tooling.acceptance.gates.chat.device_search_fixture import (
    DeviceSearchCommonFixture, chat_samples,
)
from tooling.acceptance.gates.chat.device_search_replay import DeviceSearchReplayRecorder

GATE_ID = "chat-device-search-native-e2e"
JOURNEY_ID = "device-search"
UI_ASSERTIONS = {
    "chinese_search", "attachment_filename", "historical_open", "thread_open",
    "pagination",
    "repeat_cache", "reopen_cache", "backspace_cache", "return_cache",
    "input_continuity", "responsive_geometry", "keyboard_row_focus", "space_returns_input",
    "compact_message_metadata", "edit_invalidation", "hide_invalidation",
    "functions_navigation", "empty_state", "invalid_query_error", "invalid_query_recovery",
    "logout_clears_search", "same_window_account_isolation",
}
RESULT_ASSERTIONS = UI_ASSERTIONS - {
    "historical_open", "thread_open", "hide_invalidation",
    "functions_navigation", "empty_state", "invalid_query_error", "logout_clears_search",
}
REQUIRED_ASSERTIONS = UI_ASSERTIONS | {
    "native_runtime", "source_build_runtime_identity", "actor_isolation",
    "search_geometry_stability",
    "forged_authority_denied", "stale_content_denied", "hidden_reference_denied",
    "previous_session_cursor_denied", "sender_session_preserved", "resources_released",
}
REQUIRED_STEPS = {
    "station.identity", "fixture.reset", "client.authenticated",
    "runtime.source_identity", "search.surface_ready",
    "conversation.open", "message.seed", "search.sender_session_preserved",
    "search.account_scope_seed", "search.account_scope_result",
} | {f"search.{name}" for name in UI_ASSERTIONS}

GEOMETRY_REGIONS = ("panel", "field", "intents", "body")
STABLE_GEOMETRY_REGIONS = GEOMETRY_REGIONS
RESPONSIVE_VIEWPORTS = (("wide", 1200, 800), ("short", 860, 640), ("narrow", 520, 720))

# Observation only: use this same projection in the immutable frame and replay
# transport. It must not click, scroll, focus or query a product owner.
ROW_PRESENTATION_JS = """
    const headerCenters = modal => Object.fromEntries(Object.entries({
        search: '.ptc-search-leading svg', input: '.ptc-search-input',
        status: '.ptc-search-loading-slot', info: '.ptc-search-info svg',
        escape: '.ptc-search-kbd', close: '.ptc-search-close svg',
    }).map(([name, selector]) => {
        const rect = modal.querySelector(selector)?.getBoundingClientRect();
        return [name, rect ? rect.y + rect.height / 2 : null];
    }));
    const rowPresentation = row => {
        const title = row.querySelector('.ptc-search-row-title');
        const metadata = row.querySelector('.ptc-search-metadata');
        const meta = row.querySelector('.ptc-search-row-meta');
        const style = getComputedStyle(row);
        return {
            rowKey: row.dataset.searchRowKey,
            kind: row.dataset.searchResult || 'function',
            height: row.getBoundingClientRect().height,
            radius: style.borderRadius,
            active: row.classList.contains('is-active'),
            background: style.backgroundColor,
            boxShadow: style.boxShadow,
            contentWidth: row.getBoundingClientRect().width
                - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
                - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
            metadataWidth: metadata?.getBoundingClientRect().width || 0,
            metadataHeight: metadata?.getBoundingClientRect().height || 0,
            metadataLines: [...(meta?.querySelectorAll(':scope > span[title]') || [])]
                .map(line => ({text: line.textContent, title: line.title})),
            title: title?.textContent || '',
            accessibleText: row.textContent,
            titleWhiteSpace: title ? getComputedStyle(title).whiteSpace : '',
            titleMask: title ? getComputedStyle(title).webkitMaskImage : '',
            messageIcon: !!row.querySelector('.ptc-search-row-icon'),
            zone: !!row.querySelector('.ptc-search-row-zone'),
        };
    };
"""


def compact_search_rows(rows: list[dict[str, Any]]) -> bool:
    """Check measured content tracks and complete text, not source spellings."""
    if not isinstance(rows, list) or not rows:
        return False
    for row in rows:
        values = [row.get(key) for key in
                  ("height", "contentWidth", "metadataWidth", "metadataHeight")]
        if not all(isinstance(value, (int, float)) and not isinstance(value, bool)
                   and math.isfinite(value) for value in values):
            return False
        height, width, metadata_width, metadata_height = values
        if abs(height - 44) > 1 or width <= 0 or not 0 < metadata_height <= 32.5:
            return False
        if abs(metadata_width - min(190, max(100, width * .3))) > 1:
            return False
        if not row.get("title") or row["title"] not in row.get("accessibleText", "") \
                or row.get("titleWhiteSpace") != "nowrap" \
                or "gradient" not in row.get("titleMask", ""):
            return False
        if row.get("kind") == "message":
            lines = row.get("metadataLines", [])
            if row.get("messageIcon") or row.get("zone") or len(lines) != 2 \
                    or any(not line.get("text") or line["text"] != line.get("title")
                           for line in lines):
                return False
    return True


def stable_search_geometry(samples: list[dict[str, Any]]) -> bool:
    """Compare the persistent Search shell within the same native viewport."""
    baselines: dict[tuple[float, float], dict[str, Any]] = {}
    if not samples:
        return False
    for sample in samples:
        if sample.get("footer") is not None or sample.get("actions") is not None:
            return False
        viewport = sample.get("viewport", {})
        if not isinstance(viewport, dict):
            return False
        size = tuple(viewport.get(axis) for axis in ("width", "height"))
        if not all(isinstance(value, (int, float)) and not isinstance(value, bool)
                   and math.isfinite(value) and value > 0 for value in size):
            return False
        baseline = baselines.setdefault(size, sample)
        for region in GEOMETRY_REGIONS:
            rect = sample.get(region, {})
            if not isinstance(rect, dict) or rect.get("width", 0) <= 0 or rect.get("height", 0) <= 0:
                return False
        for region in STABLE_GEOMETRY_REGIONS:
            rect = sample.get(region, {})
            reference = baseline.get(region, {})
            if not isinstance(rect, dict) or not isinstance(reference, dict):
                return False
            for axis in ("x", "y", "width", "height"):
                value, original = rect.get(axis), reference.get(axis)
                if not isinstance(value, (int, float)) or isinstance(value, bool) \
                        or not math.isfinite(value) or not isinstance(original, (int, float)) \
                        or abs(value - original) > 1:
                    return False
            if rect["width"] <= 0 or rect["height"] <= 0:
                return False
        panel = sample["panel"]
        if panel["x"] < 0 or panel["y"] < 0 \
                or panel["x"] + panel["width"] > size[0] + 1 \
                or panel["y"] + panel["height"] > size[1] + 1:
            return False
        for region in GEOMETRY_REGIONS[1:]:
            rect = sample[region]
            if rect["x"] < panel["x"] - 1 or rect["y"] < panel["y"] - 1 \
                    or rect["x"] + rect["width"] > panel["x"] + panel["width"] + 1 \
                    or rect["y"] + rect["height"] > panel["y"] + panel["height"] + 1:
                return False
    return True


def read_counts(lines: list[str]) -> dict[str, int]:
    clean = [re.sub(r"\x1b\[[0-9;]*m", "", line) for line in lines]
    return {
        "lineCount": len(lines),
        "sourceReads": sum(
            "Search read" in line and re.search(r"source_read[=:]\s*true", line) is not None
            for line in clean
        ),
        "hydrationReads": sum(
            int(value) for line in clean
            if "Search hydration" in line
            for value in re.findall(r"source_reads[=:]\s*(\d+)", line)
        ),
    }


class DeviceSearchGate(NativeTwoClientGate):
    gate_id = GATE_ID
    journey_id = JOURNEY_ID
    phase = "chat-device-search"
    bom = ("SEARCH-DEVICE-FIND-OPEN",)
    spec = ("chat-device-search",)
    history_count = 55
    history_batch_size = 10
    common_social_samples: tuple = ()
    replay_required_operations = (
        {"id": "historical_open", "kind": "content-open", "sampleKey": "message"},
        {"id": "thread_open", "kind": "content-open", "sampleKey": "reply"},
        {"id": "functions_navigation", "kind": "function-navigation", "rowKey": "function:security"},
    )
    replay_required_assertions = REQUIRED_ASSERTIONS | {"historical_open_return", "thread_open_return"}

    def __init__(self) -> None:
        selected = selected_native_runtime(self.gate_id)
        if selected is None or selected.binding.cell_id != "desktop-macos-native":
            raise GateError("Search requires the selected native macOS runtime")
        super().__init__(
            manifest=selected.manifest, actor_manifest=selected.actor_manifest,
            runtime_binding=selected.binding, gate_id=self.gate_id, journey_id=self.journey_id,
        )
        # Bob sends the first content; creation must populate his native owner
        # before Alice can receive and project the conversation.
        self.direction_order = ("bob", "alice")
        self.token = uuid.uuid4().hex[:12]
        self.query = f"周会 {self.token}"
        self.conversation = ""
        self.message = ""
        self.reply = ""
        self.report.runtime["search"] = {"cache": {}, "resources": {}, "ui": {}}

    @property
    def receiver(self) -> Any:
        return self.clients["alice"]

    def cleanup_clients(self) -> dict[str, Any]:
        # Chat and Social inherit this same terminal observation boundary.
        # A journal failure must never prevent the existing owner releasing
        # clients, logs, storage or leases.
        export_error = None
        try:
            if hasattr(self, "replay"):
                self.replay.publish_journal()
        except Exception as error:
            export_error = error
        try:
            cleanup = super().cleanup_clients()
        except Exception as error:
            if export_error is not None:
                error.add_note(f"Search original journal export also failed: {export_error}")
            raise
        if export_error is not None:
            raise export_error
        return cleanup

    def wait_js(self, expression: str, description: str, timeout: float = 30) -> Any:
        return wait_until(
            lambda: self.receiver.execute_script(f"return Boolean({expression});"),
            description, timeout=timeout,
        )

    def field(self) -> Any:
        return self.receiver.find_element(".pt-search-field input", 20)

    def press(self, key: str) -> None:
        self.receiver.execute_script(
            "arguments[0].focus({preventScroll: true});", self.field(),
        )
        ActionChains(self.receiver.driver).send_keys(key).perform()

    def surface(self) -> dict[str, Any]:
        return self.receiver.execute_script(ROW_PRESENTATION_JS + """
            const watch = window.__PT_SEARCH_CAPTURE_WATCH__;
            if (watch && watch.observer.takeRecords().length) watch.revision += 1;
            const field = document.querySelector('.pt-search-field');
            const modal = field?.closest('.pt-search-overlay[role="dialog"]');
            const panel = modal?.querySelector('.pt-search-panel');
            const result = {
                domRevision: watch?.revision || 0,
                searchOpen: !!field, painted: !field,
                visibilityState: document.visibilityState,
                modalClass: modal?.className || '',
                query: field?.querySelector('input')?.value || '',
                displayedQuery: document.querySelector('.pt-search-body')?.dataset.displayedQuery || '',
                busy: document.querySelector('.pt-search-body')?.getAttribute('aria-busy') === 'true',
                bodyText: document.querySelector('.pt-search-body')?.innerText || '',
                resultCount: document.querySelectorAll('.pt-search-row').length,
                resultText: [...document.querySelectorAll('.pt-search-row')]
                    .map(row => row.innerText).join('\\n'),
                loading: !!document.querySelector('.pt-search-status'),
            };
            if (!field || !modal || !panel) return result;
            const rect = field.getBoundingClientRect();
            result.bounds = rect.toJSON();
            result.geometry = {
                viewport: {width: innerWidth, height: innerHeight},
                headerCenters: headerCenters(modal),
                ...Object.fromEntries(Object.entries({
                    panel: '.pt-search-panel', field: '.pt-search-field',
                    intents: '.pt-search-intents', body: '.pt-search-body',
                    footer: '.pt-search-footer', coverage: '.pt-search-coverage',
                    actions: '.pt-search-footer-actions',
                }).map(([region, selector]) => [
                    region, modal.querySelector(selector)?.getBoundingClientRect().toJSON(),
                ])),
            };
            result.opacity = getComputedStyle(modal).opacity;
            result.presentation = {
                panelRadius: getComputedStyle(panel).borderRadius,
                font: getComputedStyle(modal).fontFamily,
                lineHeight: getComputedStyle(modal).lineHeight,
                rows: [...modal.querySelectorAll('.pt-search-row')].map(rowPresentation),
            };
            result.motionActive = false;
            let visible = rect.width > 0 && rect.height > 0
                && rect.left >= 0 && rect.top >= 0
                && rect.right <= innerWidth && rect.bottom <= innerHeight;
            for (let node = field; node && visible; node = node.parentElement) {
                const style = getComputedStyle(node);
                result.motionActive ||= node.getAnimations().some(
                    animation => animation.pending || animation.playState === 'running',
                );
                visible = style.display !== 'none' && style.visibility === 'visible'
                    && Number(style.opacity) >= 0.99;
            }
            const hit = document.elementFromPoint(
                rect.left + rect.width / 2, rect.top + rect.height / 2,
            );
            result.painted = visible && !result.motionActive
                && !!hit && panel.contains(hit);
            return result;
        """)

    def wait_surface(self) -> dict[str, Any]:
        try:
            return wait_until(
                lambda: (state if (state := self.surface()).get("painted") else None),
                "painted native Search surface", timeout=30,
            )
        except GateError:
            self.report.runtime["search"]["surfaceReadiness"] = {
                **self.surface(),
                "screenshot": self.save_screenshot(self.receiver, "surface-readiness"),
                "dom": self.save_dom(self.receiver, "surface-readiness"),
            }
            raise

    def open_search(self) -> None:
        if not self.receiver.find_elements(".pt-search-field input"):
            self.receiver.find_element(
                '[data-pt-primary-nav="search"] button[data-action-id="primary-nav.search"]', 20,
            ).click()
        self.field()
        self.record_geometry("surface_ready", self.wait_surface())
        self.assert_condition(
            "search_singleton",
            len(self.receiver.find_elements(".pt-search-field input")) == 1,
        )

    def record_geometry(self, name: str, rendering: dict[str, Any]) -> None:
        """Observe the current frame without changing its focus or content."""
        if not rendering.get("searchOpen"):
            return
        samples = self.report.runtime["search"].setdefault("geometry", [])
        samples.append({"name": name, **rendering.get("geometry", {})})
        stable = stable_search_geometry(samples)
        if not stable:
            diagnostic = {"sample": samples[-1]}
            self.report.runtime["search"]["geometryFailure"] = diagnostic
            try:
                diagnostic["painted"] = self.receiver.execute_async_script(
                    search_capture.CAPTURE_PAINT_JS, 1000,
                )
                diagnostic["afterPaint"] = self.surface().get("geometry", {})
                diagnostic["filterRail"] = self.receiver.execute_script("""
                    const rail = document.querySelector('.ptc-search-intents');
                    if (!rail) return null;
                    const style = getComputedStyle(rail);
                    return {
                        bounds: rail.getBoundingClientRect().toJSON(),
                        clientWidth: rail.clientWidth, clientHeight: rail.clientHeight,
                        scrollWidth: rail.scrollWidth, scrollHeight: rail.scrollHeight,
                        offsetWidth: rail.offsetWidth, offsetHeight: rail.offsetHeight,
                        scrollLeft: rail.scrollLeft, scrollTop: rail.scrollTop,
                        overflowX: style.overflowX, overflowY: style.overflowY,
                        paddingTop: style.paddingTop, paddingBottom: style.paddingBottom,
                        scrollbarWidth: style.scrollbarWidth,
                        buttons: [...rail.querySelectorAll('button')].map(button => ({
                            text: button.innerText,
                            bounds: button.getBoundingClientRect().toJSON(),
                        })),
                    };
                """)
                diagnostic["screenshot"] = self.save_screenshot(self.receiver, "geometry-failure")
                diagnostic["dom"] = self.save_dom(self.receiver, "geometry-failure")
            except Exception as error:
                diagnostic["diagnosticErrorType"] = type(error).__name__
        self.assert_condition("search_geometry_stability", stable,
                              f"painted Search geometry across {len(samples)} observations")

    def capture_presentation(self, name: str) -> None:
        """Exercise explanation/copy at an explicit Journey action boundary."""
        samples = self.report.runtime["search"].get("geometry", [])
        self.receiver.find_element(".pt-search-info", 10).click()
        self.wait_js("!!document.querySelector('.ptc-search-popover')", "Search authority explanation")
        deadline = time.monotonic() + 30
        last_info_visibility: dict[str, Any] | None = None
        def painted_info() -> dict[str, Any] | None:
            nonlocal last_info_visibility
            presentation = self.receiver.execute_script(search_capture.TARGET_VISIBILITY_JS + """
                const root = document.querySelector('.ptc-search-popover');
                const visibility = targetVisibility(root);
                if (!visibility.visible) {
                    const ancestors = [];
                    for (let node = root; node && ancestors.length < 20; node = node.parentElement) {
                        const style = getComputedStyle(node);
                        ancestors.push({
                            tag: node.tagName, class: node.className,
                            bounds: node.getBoundingClientRect().toJSON(),
                            clientWidth: node.clientWidth, clientHeight: node.clientHeight,
                            overflowX: style.overflowX, overflowY: style.overflowY,
                            opacity: style.opacity, pointerEvents: style.pointerEvents,
                            position: style.position, zIndex: style.zIndex,
                        });
                    }
                    return {unpainted: true, visibility, ancestors};
                }
                const panel = root.closest('.pt-overlay');
                const style = getComputedStyle(panel);
                return {
                    bounds: root.getBoundingClientRect().toJSON(),
                    panel: panel.getBoundingClientRect().toJSON(),
                    font: style.fontFamily,
                    fontToken: style.getPropertyValue('--pt-font').trim(),
                    lineHeight: style.lineHeight,
                    background: style.backgroundColor, radius: style.borderRadius,
                    text: root.innerText, opacity: visibility.opacity,
                };
            """)
            if presentation is None:
                return None
            if presentation.get("unpainted"):
                last_info_visibility = presentation
                return None
            painted = self.receiver.execute_async_script(
                search_capture.CAPTURE_PAINT_JS,
                max(1, int((deadline - time.monotonic()) * 1000)),
            )
            if not painted or time.monotonic() >= deadline:
                raise GateError("Search explanation paint frames timed out")
            return presentation
        try:
            info_presentation = wait_until(painted_info, "painted Search authority explanation", timeout=30)
        except GateError:
            diagnostic = {"name": name, "lastVisibility": last_info_visibility}
            self.report.runtime["search"]["infoCaptureFailure"] = diagnostic
            try:
                diagnostic["screenshot"] = self.save_screenshot(self.receiver, "info-capture-failure")
                diagnostic["dom"] = self.save_dom(self.receiver, "info-capture-failure")
            except Exception as error:
                diagnostic["diagnosticErrorType"] = type(error).__name__
            raise
        info = self.receiver.execute_script("""
            const root = document.querySelector('.ptc-search-popover');
            return {
                title: root.querySelector('h5').innerText,
                sections: [...root.querySelectorAll('section')].map(section => ({
                    title: section.querySelector('h6').innerText,
                    paragraphs: [...section.querySelectorAll('p')].map(node => node.innerText),
                    items: [...section.querySelectorAll('li')].map(node => node.innerText),
                })),
            };
        """)
        info_screenshot = self.save_screenshot(self.receiver, f"{name}-{len(samples):03}-info")
        self.receiver.find_element(".pt-search-info", 10).click()
        self.wait_js("!document.querySelector('.ptc-search-popover')", "Search explanation closed")
        self.field().click()
        self.capture_presentation_body(name, samples, info, info_presentation, info_screenshot)

    def presentation_frame(self) -> dict[str, Any] | None:
        """Observe the current original surface without explanation/copy actions."""
        return self.receiver.execute_script(ROW_PRESENTATION_JS + """
            const modal = document.querySelector('.pt-search-overlay');
            if (!modal) return null;
            const panel = modal.querySelector('.pt-search-panel');
            const watch = window.__PT_SEARCH_CAPTURE_WATCH__;
            if (watch && watch.observer.takeRecords().length) watch.revision += 1;
            const text = selector => modal.querySelector(selector)?.innerText || '';
            const groups = [...modal.querySelectorAll('.ptc-search-group')].map(group => ({
                key: group.dataset.searchGroup,
                labelKey: group.querySelector('.ptc-search-group-title').innerText.replace(/\\s*·\\s*\\d+$/, ''),
                rows: [...group.querySelectorAll('button.pt-search-row')].map(row => ({
                    rowKey: row.dataset.searchRowKey,
                    kind: row.dataset.searchResult || 'function',
                    title: row.querySelector('.ptc-search-row-title')?.innerText || '',
                    snippet: row.querySelector('.ptc-search-row-snippet')?.innerText,
                    metaText: (() => {
                        const meta = row.querySelector('.ptc-search-row-meta');
                        if (!meta) return undefined;
                        const lines = [...meta.querySelectorAll(':scope > span[title]')];
                        return lines.length ? lines.map(line => line.textContent).join('\\n')
                            : meta.innerText;
                    })(),
                     iconId: [...(row.querySelector('.ptc-search-row-icon svg')?.classList || [])]
                         .find(name => name.startsWith('lucide-'))?.slice(7),
                    zoneKey: row.querySelector('.ptc-search-row-zone')?.innerText,
                    copyable: !!row.parentElement.querySelector('.ptc-search-copy'),
                    resource: row.dataset.resourceId ? {
                        id: row.dataset.resourceId, sourceId: row.dataset.sourceId,
                        kind: row.dataset.resourceKind,
                    } : undefined,
                })),
            }));
            const selected = modal.querySelector('.ptc-search-row.is-active');
            const style = getComputedStyle(modal);
            return {
                domRevision: watch?.revision || 0,
                environment: {theme: style.colorScheme, locale: document.documentElement.lang},
                geometry: {
                    viewport: {width: innerWidth, height: innerHeight},
                    headerCenters: headerCenters(modal),
                    ...Object.fromEntries(Object.entries({
                        panel: '.pt-search-panel', field: '.pt-search-field',
                        intents: '.pt-search-intents', body: '.pt-search-body',
                        footer: '.pt-search-footer', coverage: '.pt-search-coverage',
                        actions: '.pt-search-footer-actions',
                    }).map(([region, selector]) => [
                        region, modal.querySelector(selector)?.getBoundingClientRect().toJSON(),
                    ])),
                },
                presentation: {
                    panelRadius: getComputedStyle(panel).borderRadius,
                    font: style.fontFamily,
                    lineHeight: style.lineHeight,
                    rows: [...modal.querySelectorAll('.pt-search-row')].map(rowPresentation),
                },
                model: {
                    query: modal.querySelector('input').value,
                    displayedQuery: modal.querySelector('.ptc-search-body').dataset.displayedQuery,
                    status: text('.ptc-search-error') ? 'error' : 'ready',
                     loadingVisible: !!modal.querySelector('.ptc-search-status'),
                     functionsMode: modal.querySelector('[data-search-filter="functions"]')
                         ?.getAttribute('aria-selected') === 'true',
                    isProgressive: modal.querySelector('.ptc-search-body').getAttribute('aria-busy') === 'true',
                    groups: groups.filter(group => group.key !== 'quick' && group.key !== 'recent'),
                    quickFunctions: groups.find(group => group.key === 'quick')?.rows,
                    recentItems: groups.find(group => group.key === 'recent')?.rows,
                    showEmpty: !!modal.querySelector('.ptc-search-empty'),
                    emptyTitleKey: text('.ptc-search-empty strong'),
                    errorKey: text('.ptc-search-error > span') || null,
                    filters: [...modal.querySelectorAll('[data-search-filter]')].map(button => ({
                        id: button.dataset.searchFilter, labelKey: button.innerText,
                        active: button.getAttribute('aria-selected') === 'true',
                    })),
                    pendingSources: modal.querySelector('.ptc-search-status-pending') ? ['pending'] : [],
                    coverage: [...modal.querySelectorAll('.ptc-search-status-chip')].map((chip, i) => ({
                        zoneKey: String(i), detailKey: chip.innerText,
                    })),
                    hasMore: !!modal.querySelector('.ptc-search-more'),
                    opening: !!modal.querySelector('.ptc-search-opening'),
                    groupTitleKey: 'search.results',
                    selectedKey: selected?.dataset.searchRowKey || null,
                    scrollTop: modal.querySelector('.ptc-search-body').scrollTop,
                    info: (() => {
                        const serialized = modal.querySelector('.ptc-search-info')?.dataset.searchInfo;
                        return serialized ? JSON.parse(serialized) : undefined;
                    })(),
                },
                text: modal.innerText,
                accessibleNames: [...modal.querySelectorAll('input, button')].map(node => ({
                    role: node.getAttribute('role') || node.tagName.toLowerCase(),
                    name: node.getAttribute('aria-label') || (node.getAttribute('aria-labelledby')
                        ? node.getAttribute('aria-labelledby').split(/\\s+/)
                            .map(id => document.getElementById(id)?.textContent || '').join(' ')
                        : node.innerText),
                    disabled: node.disabled || node.getAttribute('aria-disabled') === 'true',
                })),
                 labels: {
                     'search.boundary': text('.ptc-search-boundary'),
                     'search.label': modal.getAttribute('aria-label'),
                     'search.input.placeholder': modal.querySelector('input').placeholder,
                     'search.close': modal.querySelector('.ptc-search-close').getAttribute('aria-label'),
                     'search.empty.detail': text('.ptc-search-empty > span'),
                     'search.retry': text('.ptc-search-error button'),
                     'search.more': text('.ptc-search-more'),
                     'search.opening': text('.ptc-search-opening'),
                     'search.coverage.pending': text('.ptc-search-status-pending'),
                     'search.copy.label': text('.ptc-search-visuallyhidden'),
                     'search.moreInfo': modal.querySelector('.ptc-search-info')?.getAttribute('aria-label'),
                     'search.keyboard.escape': text('.ptc-search-kbd'),
                     'search.quickFunctions': groups.find(group => group.key === 'quick')?.labelKey || '',
                     'search.recent': groups.find(group => group.key === 'recent')?.labelKey || '',
                     'search.results': modal.querySelector('.ptc-search-list')?.getAttribute('aria-label') || '',
                     'search.range': modal.querySelector('.ptc-search-intents')?.getAttribute('aria-label') || '',
                 },
                theme: Object.fromEntries([...style].filter(key => key.startsWith('--pt-'))
                    .map(key => [key, style.getPropertyValue(key).trim()])),
            };
        """)

    def capture_presentation_body(
        self, name: str, samples: list[dict[str, Any]], info: dict[str, Any],
        info_presentation: dict[str, Any], info_screenshot: dict[str, Any],
    ) -> None:
        # The explanation action can allow an asynchronous source to publish
        # new rows. Freeze the replay payload and its own real native image
        # together; the original Journey frame and geometry remain untouched.
        deadline = time.monotonic() + 30
        self.receiver.execute_script(search_capture.CAPTURE_START_JS)
        try:
            with tempfile.TemporaryDirectory(prefix="search-presentation-") as directory:
                screenshot_path = Path(directory) / "frame.png"
                dom_path = Path(directory) / "frame.html"

                def stable_presentation() -> dict[str, Any] | None:
                    before = self.surface()
                    if not before.get("painted"):
                        return None
                    data = self.presentation_frame()
                    if data is None:
                        return None
                    painted = self.receiver.execute_async_script(
                        search_capture.CAPTURE_PAINT_JS,
                        max(1, int((deadline - time.monotonic()) * 1000)),
                    )
                    if not painted or time.monotonic() >= deadline:
                        raise GateError(f"{name} presentation paint frames timed out")
                    self.receiver.save_screenshot(screenshot_path)
                    dom_path.write_text(self.receiver.get_page_source())
                    if time.monotonic() >= deadline:
                        raise GateError(f"{name} stable presentation capture timed out")
                    if self.surface() != before or self.presentation_frame() != data:
                        return None
                    return data

                capture = wait_until(
                    stable_presentation, f"stable native presentation for {name}", timeout=30,
                )
                prefix = f"{name}-{len(samples):03}-presentation"
                presentation_screenshot = self.report.add_evidence_file(
                    f"{prefix}-screenshot", screenshot_path, destination_dir=self.evidence_dir,
                )
                presentation_dom = self.report.add_evidence_file(
                    f"{prefix}-dom", dom_path, destination_dir=self.evidence_dir,
                )
        finally:
            self.receiver.execute_script(search_capture.CAPTURE_END_JS)
        capture["infoPresentation"] = {**info_presentation, "content": info}
        copyable = [row for group in capture["model"]["groups"] for row in group["rows"]
                    if row.get("copyable")]
        if copyable:
            # Observe the current public presentation; this does not issue FIND
            # or alter the cache counters measured by the original Journey.
            page = async_harness(self.receiver, "deviceSearchPresentation", {}).get("page") or {}
            items = page.get("items") or []
            for row in copyable:
                item = next((item for item in items
                             if item.get("sourceId") == row.get("resource", {}).get("sourceId")
                             and item.get("resource", {}).get("id") == row.get("resource", {}).get("id")), None)
                if item is None:
                    raise GateError("Copyable native row has no current qualified presentation item")
                row["copyText"] = "\n".join(value for value in (item.get("title"), item.get("snippet")) if value)
            if "copyAction" not in self.report.runtime["search"]:
                row = copyable[0]
                selector = f'.ptc-search-item:has(> button[data-search-row-key={json.dumps(row["rowKey"])}]) .pt-search-copy'
                self.receiver.find_element(selector, 10).click()
                wait_until(lambda: self.runtime_binding.native_adapter.read_clipboard().decode("utf-8") == row["copyText"],
                           "real Search clipboard effect", timeout=5)
                self.assert_condition("copy_action", True, row["rowKey"])
                self.report.runtime["search"]["copyAction"] = {
                    "rowKey": row["rowKey"], "text": row["copyText"], "clipboardMatched": True,
                }
        for group in capture["model"]["groups"]:
            # "key" alone is a secret field to the general text redactor.
            # Name this public presentation identifier explicitly in transport.
            group["groupId"] = group.pop("key")
        self.report.runtime["search"].setdefault("presentationCaptures", []).append({
            "name": name, "viewport": capture["geometry"]["viewport"],
            "geometry": capture["geometry"],
            "presentation": capture["presentation"],
            "screenshot": presentation_screenshot, "dom": presentation_dom,
            "infoScreenshot": info_screenshot,
            # Standard JSON text receives the normal evidence text redactor.
            # Public compound DOM fields (groupId, rowKey, labelKey) remain replayable;
            # actual credentials still receive all existing secret scans.
            "dataJson": json.dumps(capture, ensure_ascii=False),
        })

    def settled(self) -> None:
        try:
            self.wait_js(
                "document.querySelector('.pt-search-field input')"
                " && document.querySelector('.pt-search-body')?.getAttribute('aria-busy') === 'false'"
                " && (document.querySelector('.pt-search-error')"
                " || document.querySelector('[data-search-filter=\"functions\"]')?.getAttribute('aria-selected') === 'true'"
                " || document.querySelector('.pt-search-body')?.dataset.displayedQuery"
                " === document.querySelector('.pt-search-field input')?.value.trim())",
                "settled Search UI",
            )
        except (TimeoutException, GateError):
            self.report.runtime["search"]["settlementFailure"] = {
                **self.surface(),
                "screenshot": self.save_screenshot(self.receiver, "settlement-failure"),
                "dom": self.save_dom(self.receiver, "settlement-failure"),
            }
            raise

    def fill(self, query: str, *, replay_name: str | None = None) -> None:
        pending = self.replay.begin_action(replay_name, {
            "kind": "query", "value": query, "admitted": True,
        }) if replay_name else None
        field = self.field()
        field.clear()
        field.send_keys(query)
        self.wait_js(
            f"document.querySelector('.pt-search-field input')?.value === {json.dumps(query)}",
            "Search input acknowledgement",
        )
        # Wait for debounce admission, then the terminal UI; no fixed idle delay.
        self.wait_js(
            "document.querySelector('.pt-search-row')"
            " || document.querySelector('.pt-search-empty')"
            " || document.querySelector('.pt-search-error')",
            "Search terminal content",
        )
        self.settled()
        if pending:
            self.replay.finish_action(pending)

    def select_filter(self, filter_id: str, *, replay_name: str | None = None) -> None:
        button = self.receiver.find_element(f'[data-search-filter="{filter_id}"]')
        if button.get_attribute("aria-selected") == "true":
            return
        pending = self.replay.begin_action(replay_name, {
            "kind": "filter", "filterId": filter_id,
        }) if replay_name else None
        button.click()
        self.settled()
        if pending:
            self.replay.finish_action(pending)

    def input_action(self, value: str, action: Callable[[], None], *, replay_name: str) -> None:
        pending = self.replay.begin_action(replay_name, {
            "kind": "query", "value": value, "admitted": True,
        })
        action()
        self.wait_js(
            f"document.querySelector('.pt-search-field input')?.value === {json.dumps(value)}",
            "Search key input acknowledgement",
        )
        self.settled()
        self.replay.finish_action(pending)

    def submit_input(self, *, replay_name: str | None = None) -> None:
        # A same-intent return correctly retains selection. Submission is a
        # distinct action: move that retained cursor back to the input before
        # Enter, rather than accidentally opening the selected result.
        moves = self.receiver.execute_script("""
            const rows = [...document.querySelectorAll('.pt-search-row')];
            return rows.findIndex(row => row.classList.contains('is-active')) + 1;
        """)
        if moves:
            self.receiver.semantic_key_sequence(self.field(), *([Keys.ARROW_UP] * moves))
        self.wait_js(
            "!document.querySelector('.pt-search-row.is-active')"
            " && document.activeElement === document.querySelector('.pt-search-field input')",
            "Search submission cursor and focus returned to the input",
        )
        pending = self.replay.begin_action(replay_name, {"kind": "submit"}) if replay_name else None
        self.press(Keys.ENTER)
        self.settled()
        if pending:
            self.replay.finish_action(pending)

    def submit(self, query: str, *, replay_name: str | None = None) -> None:
        self.open_search()
        self.select_filter("messages", replay_name=replay_name + "_filter" if replay_name else None)
        self.fill(query, replay_name=replay_name + "_query" if replay_name else None)
        self.submit_input(replay_name=replay_name + "_submit" if replay_name else None)

    def rows(self) -> str:
        return str(self.receiver.execute_script(
            "return [...document.querySelectorAll('.pt-search-row')]"
            ".map(row => row.innerText).join('\\n');",
        ))

    def retain_pagination_failure(self) -> None:
        """Read the failed presentation without issuing another native query."""
        diagnostic: dict[str, Any] = {"assertionPassed": False}
        self.report.runtime["search"]["paginationFailure"] = diagnostic
        try:
            diagnostic["surface"] = self.receiver.execute_script("""
                const body = document.querySelector('.pt-search-body');
                const more = document.querySelector('.pt-search-more');
                return {
                    rowCount: document.querySelectorAll('.pt-search-row').length,
                    busy: body?.getAttribute('aria-busy') === 'true',
                    error: !!document.querySelector('.pt-search-error'),
                    loading: !!document.querySelector('.pt-search-status'),
                    hasMoreControl: !!more, moreDisabled: more?.disabled ?? null,
                    visibilityState: document.visibilityState,
                };
            """)
            view = async_harness(self.receiver, "deviceSearchPresentation", {}, timeout=5)
            page = view.get("page") or {}
            diagnostic["presentation"] = {
                "open": view.get("open"), "status": view.get("status"),
                "filter": view.get("filter"), "rowCount": len(page.get("items", [])),
                "hasMore": page.get("hasMore", False),
                "nextCursor": page.get("nextCursor", ""),
                "sources": page.get("sources", []), "coverage": page.get("coverage", []),
            }
            diagnostic["screenshot"] = self.save_screenshot(self.receiver, "pagination-failure")
            diagnostic["dom"] = self.save_dom(self.receiver, "pagination-failure")
        except Exception as error:
            # A diagnostic failure must never replace the original product failure.
            diagnostic["errorType"] = type(error).__name__

    def visible(self, name: str, predicate: Any, detail: Any = None,
                target_selector: str | None = None,
                before_capture: Callable[[float], None] | None = None,
                observation: Callable[[float], dict[str, Any]] | None = None) -> None:
        def observe() -> None:
            def frame() -> dict[str, Any]:
                if target_selector is None:
                    return self.surface()
                return self.receiver.execute_script(search_capture.TARGET_VISIBILITY_JS + """
                    const target = document.querySelector(arguments[0]);
                    const visibility = targetVisibility(target);
                    return {searchOpen: false, painted: visibility.visible, visibility,
                        loading: false, busy: false, query: '',
                        resultCount: document.querySelectorAll('.pt-search-row').length,
                        destination: target?.getAttribute('data-pt-section-host')
                            || target?.getAttribute('data-message-ulid')
                            || target?.getAttribute('data-message-content')
                            || target?.getAttribute('data-thread-message-id') || arguments[0],
                        geometry: target?.getBoundingClientRect().toJSON()};
                """, target_selector)

            deadline = time.monotonic() + 30
            if before_capture:
                before_capture(deadline)
            self.receiver.execute_script(search_capture.CAPTURE_START_JS)
            with tempfile.TemporaryDirectory(prefix="search-capture-") as directory:
                screenshot_path = Path(directory) / "frame.png"
                dom_path = Path(directory) / "frame.html"

                def capture() -> dict[str, Any] | None:
                    # Native focus scrolling can settle on the next paint.
                    # Wait before qualifying visibility, including retries of
                    # a clipped or pending frame; neither observation moves it.
                    painted = self.receiver.execute_async_script(
                        search_capture.CAPTURE_PAINT_JS,
                        max(1, int((deadline - time.monotonic()) * 1000)),
                    )
                    if not painted or time.monotonic() >= deadline:
                        raise GateError(f"{name} native paint frames timed out")
                    rendering = frame()
                    if not rendering["painted"] or rendering["loading"] or rendering["busy"] or not predicate():
                        return None
                    if observation is not None:
                        rendering["originalObservation"] = observation(deadline)
                        if not rendering["originalObservation"].get("accepted"):
                            return None
                    self.receiver.save_screenshot(screenshot_path)
                    dom_path.write_text(self.receiver.get_page_source())
                    if time.monotonic() >= deadline:
                        raise GateError(f"{name} stable native capture timed out")
                    after = frame()
                    if observation is not None:
                        after["originalObservation"] = observation(deadline)
                        if time.monotonic() >= deadline:
                            raise GateError(f"{name} original observation capture timed out")
                    matched = bool(predicate())
                    if after != rendering or not matched:
                        return None
                    return {**rendering, "assertionPassed": matched}

                try:
                    rendering = wait_until(
                        capture, f"stable painted Search evidence for {name}",
                        timeout=max(0, deadline - time.monotonic()),
                    )
                except GateError:
                    self.report.runtime["search"]["captureFailure"] = {
                        "assertion": name, "rendering": frame(),
                        "screenshot": self.save_screenshot(self.receiver, f"{name}-capture-failure"),
                        "dom": self.save_dom(self.receiver, f"{name}-capture-failure"),
                    }
                    raise
                finally:
                    self.receiver.execute_script(search_capture.CAPTURE_END_JS)
                screenshot = self.report.add_evidence_file(
                    f"{name}-screenshot", screenshot_path, destination_dir=self.evidence_dir,
                )
                dom = self.report.add_evidence_file(
                    f"{name}-dom", dom_path, destination_dir=self.evidence_dir,
                )
            self.record_geometry(name, rendering)
            self.assert_condition(name, rendering["assertionPassed"], json.dumps(detail))
            self.report.runtime["search"]["ui"][name] = {
                "actor": "alice", "screenshot": screenshot, "dom": dom,
                "rendering": rendering,
                "query": rendering["query"],
            }
        self.step(f"search.{name}", observe, "alice")

    def reconcile_continuity(self, name: str) -> None:
        root, row = ".pt-search-body", ".pt-search-row"
        owner = self.report.runtime["search"].setdefault("continuityOwner", {}).setdefault(name, {})
        owner["before"] = {
            "state": async_harness(self.receiver, "deviceSearchState", {}),
            "presentation": async_harness(self.receiver, "deviceSearchPresentation", {}),
            "counts": self.counts(),
        }
        before = self.receiver.execute_script(search_capture.SEARCH_CONTINUITY_START_JS, root, row)
        try:
            if not before or not before["items"]:
                raise GateError("Search continuity needs the current real result page")
            self.wait_js(
                "performance.now() - window.__PT_SEARCH_CONTINUITY__.started >= 2100",
                "one scheduled Search reconcile interval",
            )
            self.settled()
            after = self.receiver.execute_script(search_capture.SEARCH_CONTINUITY_END_JS, root, row)
            self.report.runtime["search"].setdefault("scheduledContinuity", {})[name] = {
                "before": before, "after": after,
            }
            owner["after"] = {
                "state": async_harness(self.receiver, "deviceSearchState", {}),
                "presentation": async_harness(self.receiver, "deviceSearchPresentation", {}),
                "counts": self.counts(),
            }
            self.assert_condition(name + "_scheduled_continuity", (
                after["elapsedMs"] >= 2100 and after["sameNodes"]
                and after["items"] == before["items"]
                and after["anchor"] == before["anchor"]
                and abs(after["scrollTop"] - before["scrollTop"]) <= 1
                and (before["anchorTop"] is None or (
                    after["anchorTop"] is not None
                    and abs(after["anchorTop"] - before["anchorTop"]) <= 1
                ))
            ))
        finally:
            self.receiver.execute_script("delete window.__PT_SEARCH_CONTINUITY__;")

    def counts(self) -> dict[str, int]:
        path = Path(self.receiver.log_path)
        if not path.is_file():
            raise GateError("Search source-read diagnostic log is missing")
        return read_counts(path.read_text(errors="replace").splitlines())

    def cached(self, name: str, action: Any) -> None:
        before = self.counts()
        action()
        self.settled()
        after = self.counts()
        self.report.runtime["search"]["cache"][name] = {"before": before, "after": after}
        self.visible(name, lambda: (
            self.field().get_attribute("value") == self.query
            and self.token in self.rows() and before["sourceReads"] == after["sourceReads"]
            and before["hydrationReads"] == after["hydrationReads"]
        ))
        after = self.counts()
        self.report.runtime["search"]["cache"][name]["after"] = after
        self.assert_condition(name, (
            before["sourceReads"] == after["sourceReads"]
            and before["hydrationReads"] == after["hydrationReads"]
        ))

    def native_page(self, query: str) -> dict[str, Any]:
        result = async_harness(self.receiver, "deviceSearchPage", {
            "query": query, "requestId": uuid.uuid4().hex,
        })
        if result.get("accepted") is not True:
            raise GateError(f"Search native diagnostic query failed: {result}")
        return result["page"]

    def resolve(self, resource: dict[str, Any]) -> dict[str, Any]:
        return async_harness(self.receiver, "deviceSearchResolve", {
            "resource": resource, "sourceId": "device.messaging", "requestId": uuid.uuid4().hex,
        })

    def message_ref(self) -> dict[str, Any]:
        page = self.native_page(self.query)
        return next(
            item["resource"] for item in page.get("items", [])
            if item.get("resource", {}).get("messageId") == self.message
        )

    def denied(self, name: str, resource: dict[str, Any], code: int) -> None:
        result = self.resolve(resource)
        self.report.runtime["search"].setdefault("denials", {})[name] = result
        self.assert_condition(name, result.get("accepted") is False and result.get("errorCode") == code)

    def seed(self) -> None:
        self.common_fixture = DeviceSearchCommonFixture(self, (
            *chat_samples(self.query, self.token, self.history_count),
            *self.common_social_samples,
        ))
        common = self.common_fixture
        common.prepare()
        self.replay = DeviceSearchReplayRecorder(self)
        payload = {"conversationId": self.conversation, "kind": "friend"}
        sent = async_harness(self.clients["bob"], "sendInteractionMessage", {
            **payload, "content": common.sample("message").text,
        }, timeout=90)
        self.message = str(sent.get("messageId") or "")
        common.bind("message", sent, resource_id=self.message)
        reply = async_harness(self.clients["bob"], "sendInteractionMessage", {
            **payload, "content": common.sample("reply").text,
            "threadRootMessageId": self.message, "replyToMessageId": self.message,
        }, timeout=90)
        self.reply = str(reply.get("messageId") or "")
        common.bind("reply", reply, resource_id=self.reply, parent_id=self.message)
        if not self.message or not self.reply:
            raise GateError("Search seed requires real committed message identities")
        # Submit admits durable drafts; it does not prove transport completion.
        # This native-owner receipt is Fixture readiness; Search still uses UI.
        filler_ids: list[str] = []
        self.report.runtime["search"]["resources"].update({
            "conversationId": self.conversation, "messageId": self.message,
            "replyId": self.reply, "fillerIds": filler_ids,
        })
        received: set[str] = set()

        def received_message(message_id: str) -> bool:
            if message_id not in received:
                page = async_harness(self.receiver, "messagePage", {
                    "conversationId": self.conversation, "limit": 100,
                })
                received.update(page.get("messageIds", []))
            return message_id in received

        # Thread replies are not part of messagePage's main timeline. The
        # original thread_open step independently proves that reply later.
        wait_until(
            lambda: received_message(self.message),
            "receiver commits seeded message", timeout=30,
        )
        for start in range(1, self.history_count + 1, self.history_batch_size):
            count = min(self.history_batch_size, self.history_count - start + 1)
            filler = async_harness(self.clients["bob"], "sendInteractionMessageBatch", {
                **payload, **common.filler_batch(start, count),
            }, timeout=180)
            batch_ids = filler.get("messageIds", [])
            if len(batch_ids) != count:
                raise GateError("Search history fixture did not admit every required message")
            for index, message_id in enumerate(batch_ids, start):
                common.bind(f"filler-{index}", {
                    "messageId": message_id, "batchReceipt": filler, "batchIndex": index,
                }, resource_id=message_id)
            filler_ids.extend(batch_ids)
            # Bound outstanding draft work before admitting the next batch.
            for message_id in batch_ids:
                wait_until(
                    lambda message_id=message_id: received_message(message_id),
                    "receiver commits seeded message", timeout=30,
                )
        self.report.runtime["search"]["resources"]["receiverFillerIds"] = sorted(
            received.intersection(filler_ids),
        )
        common.verify_scope()

    def upload(self) -> None:
        sender = self.clients["bob"]
        with tempfile.TemporaryDirectory(prefix="search-upload-") as directory:
            source = Path(directory) / f"附件计划-{self.token}.txt"
            source.write_text(f"Search real attachment {self.token}\n")
            native_path = self.runtime_binding.stage_native_file("bob", source)
            sent = async_harness(sender, "sendInteractionMessage", {
                "conversationId": self.conversation, "kind": "friend",
                "content": f"附件 {self.token}",
                "attachments": [{
                    "filePath": str(native_path), "filename": source.name,
                    "mimeType": "text/plain", "contentKind": "file", "durationMs": 0,
                }],
            }, timeout=90)
            if not sent.get("messageId") or len(sent.get("attachmentIds", [])) != 1:
                raise GateError("Search attachment requires a real Messaging upload")
            self.report.runtime["search"]["resources"].update({
                "attachmentMessageId": sent["messageId"],
                "attachmentIds": sent["attachmentIds"], "attachmentFilename": source.name,
            })
            self.submit("附件计划")
            try:
                self.wait_js(
                    f"document.querySelector('.pt-search-body')?.innerText.includes({json.dumps(source.name)})",
                    "received attachment filename in Search", timeout=90,
                )
            except (TimeoutException, GateError):
                diagnostic: dict[str, Any] = {
                    "messageId": sent["messageId"],
                    "attachmentIds": sent["attachmentIds"],
                    "filename": source.name,
                }
                self.report.runtime["search"]["attachmentFailure"] = diagnostic
                probes = (
                    ("surface", lambda: self.surface()),
                    ("presentation", lambda: async_harness(
                        self.receiver, "deviceSearchPresentation", {}, timeout=10,
                    )),
                    ("nativeState", lambda: async_harness(
                        self.receiver, "deviceSearchState", {}, timeout=10,
                    )),
                    ("receiverMessages", lambda: async_harness(
                        self.receiver, "messagePage",
                        {"conversationId": self.conversation, "limit": 100}, timeout=10,
                    )),
                    ("screenshot", lambda: self.save_screenshot(
                        self.receiver, "attachment-filename-failure",
                    )),
                    ("dom", lambda: self.save_dom(
                        self.receiver, "attachment-filename-failure",
                    )),
                )
                for key, probe in probes:
                    try:
                        diagnostic[key] = probe()
                    except Exception as error:
                        diagnostic[key + "ErrorType"] = type(error).__name__
                raise
            self.visible("attachment_filename", lambda: source.name in self.rows())

    def open_target(self, name: str, query: str, target: str, attribute: str) -> None:
        self.submit(query, replay_name="thread_open_search" if name == "thread_open" else None)
        row_key = self.receiver.find_element(".pt-search-row", 20).get_attribute("data-search-row-key")
        # Real roving input establishes the selected row before the original click.
        rows = self.receiver.find_elements(".pt-search-row")
        self.receiver.semantic_key_sequence(self.field(), *([Keys.ARROW_UP] * len(rows)), Keys.ARROW_DOWN)
        self.wait_js(
            "document.querySelector('.pt-search-row.is-active')?.dataset.searchRowKey"
            f" === {json.dumps(row_key)}", "selected original Chat row before Open",
        )
        context = self.report.runtime["search"].setdefault("returnContext", {}).setdefault(name, {})
        pending = self.replay.begin_open(name, row_key)
        context["before"] = pending["returnContext"]
        self.receiver.find_element(
            f'.pt-search-row[data-search-row-key={json.dumps(row_key)}]', 20,
        ).click()
        try:
            self.wait_js(
                f"document.activeElement?.getAttribute({json.dumps(attribute)}) === {json.dumps(target)}",
                "actual Chat anchor",
            )
        except (TimeoutException, GateError):
            diagnostic = {"assertion": name, "target": target, "attribute": attribute}
            self.report.runtime["search"]["openFailure"] = diagnostic
            try:
                diagnostic["frame"] = self.receiver.execute_script("""
                    const attribute = arguments[0], id = arguments[1];
                    const target = [...document.querySelectorAll('[' + attribute + ']')]
                        .find(node => node.getAttribute(attribute) === id);
                    const active = document.activeElement;
                    const attributes = node => node ? Object.fromEntries(
                        ['data-message-ulid', 'data-thread-message-id', 'data-action-id',
                         'data-chat-thread-root'].map(key => [key, node.getAttribute(key)])
                    ) : null;
                    const style = target ? getComputedStyle(target) : null;
                    return {
                        searchOpen: !!document.querySelector('.pt-search-field'),
                        threadRoot: document.querySelector('[data-chat-thread-root]')
                            ?.getAttribute('data-chat-thread-root'),
                        active: {tag: active?.tagName, className: active?.className,
                            attributes: attributes(active)},
                        target: target ? {attributes: attributes(target),
                            tabIndex: target.tabIndex, focused: target === active,
                            bounds: target.getBoundingClientRect().toJSON(),
                            display: style.display, visibility: style.visibility,
                            opacity: style.opacity} : null,
                    };
                """, attribute, target)
                diagnostic["screenshot"] = self.save_screenshot(
                    self.receiver, f"{name}-anchor-failure",
                )
                diagnostic["dom"] = self.save_dom(self.receiver, f"{name}-anchor-failure")
            except Exception as error:
                # Diagnosis must never replace the original failed assertion.
                diagnostic["diagnosticErrorType"] = type(error).__name__
            raise
        # The focused message row also owns its floating action toolbar.
        # Qualify the opened body itself; the toolbar can cover row metadata
        # while leaving the requested message fully readable.
        content_selector = f'[data-message-content="{target}"]' \
            if attribute == "data-message-ulid" else f'[{attribute}="{target}"]'
        self.visible(name, lambda: not self.receiver.find_elements(".pt-search-field"),
                      target_selector=content_selector,
                      observation=lambda deadline: self.replay.observe_open(pending, deadline))
        entry = self.replay.finish_open(pending, name)
        self.receiver.find_element("[data-search-return] button", 20).click()
        self.field()
        self.settled()
        try:
            self.visible(name + "_return", lambda: search_capture.search_return_context_matches(
                context["before"], self.receiver.execute_script(search_capture.SEARCH_RETURN_CONTEXT_JS),
            ), observation=self.replay.observe_frame)
        finally:
            context["after"] = self.receiver.execute_script(search_capture.SEARCH_RETURN_CONTEXT_JS)
        self.replay.record_return(entry, name + "_return")

    def prove_cache(self) -> None:
        self.submit(self.query, replay_name="chinese_search")
        self.visible("chinese_search", lambda: self.query in self.rows())
        self.step("search.presentation.results",
                  lambda: self.capture_presentation("chinese_search"), "alice")
        self.prove_space_returns_input()
        self.cached("repeat_cache", lambda: self.submit_input(replay_name="repeat_cache"))
        def reopen() -> None:
            self.press(Keys.ESCAPE)
            self.wait_js("!document.querySelector('.pt-search-field')", "Search closed")
            self.open_search()
        self.cached("reopen_cache", reopen)
        # Warm suggest separately; returning to the prefix reuses that frame.
        self.fill(self.query, replay_name="warm_suggest")
        self.prove_input_continuity()
        self.submit_input(replay_name="compact_message_metadata")
        self.visible("compact_message_metadata", lambda: (
            self.query in self.rows()
            and compact_search_rows(self.surface()["presentation"]["rows"])
        ))
        self.receiver.find_element(".pt-search-row", 20).click()
        self.wait_js("!document.querySelector('.pt-search-field')", "Chat open")
        self.cached("return_cache", lambda: (
            self.receiver.find_element("[data-search-return] button", 20).click(), self.field()
        ))

    def prove_space_returns_input(self) -> None:
        def keyboard_state() -> dict[str, Any]:
            return self.receiver.execute_script("""
                const input = document.querySelector('.pt-search-field input');
                const active = document.activeElement;
                return {
                    query: input?.value || '', searchOpen: !!input,
                    hash: location.hash, inputFocused: active === input,
                    resultFocused: !!active?.matches('.pt-search-row'),
                };
            """)

        pending = self.replay.begin_action("space_input", {
            "kind": "query", "value": self.query + " ", "admitted": True,
        })
        self.press(Keys.ARROW_DOWN)
        self.wait_js("document.activeElement?.matches('.pt-search-row')",
                     "real native Search result keyboard focus")
        before = keyboard_state()
        self.visible("keyboard_row_focus", lambda: (
            keyboard_state() == before and before["resultFocused"]
            and before["query"] == self.query and not before["inputFocused"]
        ), before)
        self.receiver.execute_script("""
            window.__PT_SPACE_OBSERVATION__ = [];
            window.__PT_SPACE_LISTENER__ = event => {
                const target = event.target;
                window.__PT_SPACE_OBSERVATION__.push({
                    eventType: event.type, character: event.key,
                    code: event.code, legacyCode: event.keyCode,
                    composing: event.isComposing, prevented: event.defaultPrevented,
                    targetRole: target?.matches('.pt-search-row') ? 'result'
                        : target?.matches('.pt-search-field input') ? 'input' : 'other',
                    query: document.querySelector('.pt-search-field input')?.value,
                });
            };
            for (const type of ['keydown', 'keyup', 'input', 'compositionend'])
                document.addEventListener(type, window.__PT_SPACE_LISTENER__);
        """)
        try:
            # press() intentionally focuses the field. Send Space directly to
            # the result, including key-up, and observe the delivered events.
            ActionChains(self.receiver.driver).send_keys(Keys.SPACE).perform()
            self.wait_js(
                "document.activeElement === document.querySelector('.pt-search-field input')"
                " && document.querySelector('.pt-search-field input')?.value"
                f" === {json.dumps(self.query + ' ')}",
                "native Space query acknowledgement and input focus",
            )
            self.settled()
            after = keyboard_state()
            self.replay.finish_action(pending)
        finally:
            events = self.receiver.execute_script("""
                for (const type of ['keydown', 'keyup', 'input', 'compositionend'])
                    document.removeEventListener(type, window.__PT_SPACE_LISTENER__);
                const events = window.__PT_SPACE_OBSERVATION__;
                delete window.__PT_SPACE_LISTENER__;
                delete window.__PT_SPACE_OBSERVATION__;
                return events;
            """)
            self.report.runtime["search"]["keyboard"] = {
                "before": before, "after": keyboard_state(), "events": events,
            }
        self.visible("space_returns_input", lambda: (
            keyboard_state() == after and after["searchOpen"]
            and after["inputFocused"] and not after["resultFocused"]
            and after["query"] == self.query + " " and after["hash"] == before["hash"]
            and self.query in self.rows()
        ), {"before": before, "after": after})
        # Restore the original query before the unchanged cache assertions.
        self.input_action(self.query, lambda: self.press(Keys.BACKSPACE),
                          replay_name="space_backspace")

    def next_search_page(self, before_count: int, after_count: int, timeout: int) -> None:
        self.settled()
        self.wait_js(
            "document.querySelector('.pt-search-more')"
            " && !document.querySelector('.pt-search-more').disabled"
            f" && document.querySelectorAll('.pt-search-row').length === {before_count}",
            "enabled next-page action on the completed Search page",
        )
        before = self.surface()
        pending = self.replay.begin_action(f"pagination_{before_count}_{after_count}", {
            "kind": "more",
        })
        self.receiver.find_element(".pt-search-more", 20).click()
        self.wait_js(
            f"document.querySelectorAll('.pt-search-row').length === {after_count}"
            " && document.querySelector('.pt-search-body')?.getAttribute('aria-busy') === 'false'",
            f"completed real Search page with {after_count} messages", timeout=timeout,
        )
        self.replay.finish_action(pending)
        self.report.runtime["search"].setdefault("paginationActions", []).append({
            "beforeCount": before_count, "afterCount": after_count,
            "before": before, "after": self.surface(),
        })

    def prove_input_continuity(self) -> None:
        self.receiver.execute_script("""
            window.__searchContinuity = {active: true, frames: []};
            const sample = () => {
                const trace = window.__searchContinuity;
                if (!trace.active || trace.frames.length >= 600) return;
                const body = document.querySelector('.pt-search-body');
                trace.frames.push({
                    draft: document.querySelector('.pt-search-field input')?.value,
                    displayed: body?.dataset.displayedQuery,
                    rows: [...document.querySelectorAll('.pt-search-row')].map(row => row.innerText),
                    marks: [...document.querySelectorAll('.pt-search-body mark')].map(mark => mark.textContent),
                    field: document.querySelector('.pt-search-field')?.getBoundingClientRect().toJSON(),
                    body: body?.getBoundingClientRect().toJSON(),
                    viewport: {width: innerWidth, height: innerHeight},
                    panel: document.querySelector('.pt-search-panel')?.getBoundingClientRect().toJSON(),
                    intents: document.querySelector('.pt-search-intents')?.getBoundingClientRect().toJSON(),
                    footer: document.querySelector('.pt-search-footer')?.getBoundingClientRect().toJSON(),
                    coverage: document.querySelector('.pt-search-coverage')?.getBoundingClientRect().toJSON(),
                    actions: document.querySelector('.pt-search-footer-actions')?.getBoundingClientRect().toJSON(),
                });
                requestAnimationFrame(sample);
            };
            sample();
        """)
        try:
            self.input_action(self.query + "z", lambda: self.field().send_keys("z"),
                              replay_name="continuity_suffix")
            self.cached("backspace_cache", lambda: self.input_action(
                self.query, lambda: self.press(Keys.BACKSPACE), replay_name="backspace_cache",
            ))
        finally:
            frames = self.receiver.execute_script(
                "window.__searchContinuity.active = false; return window.__searchContinuity.frames;",
            )
        baseline = frames[0]
        pending = [frame for frame in frames
                   if frame["draft"] == self.query + "z" and frame["displayed"] == self.query]
        retained = bool(pending) and all(
            frame["rows"] == baseline["rows"] and frame["marks"] == baseline["marks"]
            for frame in pending
        )
        geometry = stable_search_geometry(frames)
        self.report.runtime["search"]["continuity"] = {"frames": frames}
        self.visible("input_continuity", lambda: (
            retained and geometry and self.surface()["displayedQuery"] == self.query
            and self.query in self.rows()
        ), {"retained": retained, "geometry": geometry, "frameCount": len(frames)})

    def prove_mutations(self) -> None:
        self.submit(self.query)
        original = self.message_ref()
        forged = {**original, "authorityNamespace": "station:forged"}
        self.denied("forged_authority_denied", forged, 7)
        edited = f"{self.query} 更新正文"
        async_harness(self.clients["bob"], "editInteractionMessage", {
            "conversationId": self.conversation, "kind": "friend",
            "messageId": self.message, "plaintext": edited,
        }, timeout=60)
        self.wait_js(
            f"document.querySelector('.pt-search-body')?.innerText.includes({json.dumps(edited)})",
            "receiver Search real edit invalidation", timeout=90,
        )
        self.visible("edit_invalidation", lambda: "原始正文" not in self.rows() and edited in self.rows())
        self.denied("stale_content_denied", original, 8)
        fresh = self.message_ref()
        async_harness(self.receiver, "deleteLocalInteractionMessage", {
            "conversationId": self.conversation, "kind": "friend", "messageId": self.message,
        }, timeout=60)
        self.wait_js(
            "!document.querySelector('.pt-search-row') && !!document.querySelector('.pt-search-empty')",
            "actor-hidden Search result removal", timeout=90,
        )
        self.visible("hide_invalidation", lambda: edited not in self.rows())
        self.denied("hidden_reference_denied", fresh, 8)
        self.report.runtime["search"]["resources"]["hiddenRef"] = fresh

    def prove_responsive_geometry(self) -> None:
        driver = self.receiver.driver
        original = driver.get_window_rect()
        viewport = self.receiver.execute_script(
            "return {width: innerWidth, height: innerHeight, scale: devicePixelRatio};",
        )
        scale = viewport["scale"]
        chrome = {
            axis: original[axis] - round(viewport[axis] * scale)
            for axis in ("width", "height")
        }
        observations = []
        self.report.runtime["search"]["responsiveGeometry"] = observations
        try:
            for name, width, height in RESPONSIVE_VIEWPORTS:
                driver.set_window_size(round(width * scale) + chrome["width"],
                                       round(height * scale) + chrome["height"])
                self.wait_js(f"innerWidth === {width} && innerHeight === {height}",
                             f"actual {name} native viewport", timeout=10)
                self.submit(self.query)
                before = self.wait_surface()
                self.record_geometry(name + "_results", before)
                self.step(f"search.presentation.{name}_results",
                          lambda: self.capture_presentation(name + "_results"), "alice")
                self.fill(f"geometry-empty-{self.token}")
                after = self.wait_surface()
                self.record_geometry(name + "_empty", after)
                self.step(f"search.presentation.{name}_empty",
                          lambda: self.capture_presentation(name + "_empty"), "alice")
                observations.append({
                    "name": name, "results": before, "empty": after,
                    "screenshot": self.save_screenshot(self.receiver, name + "-geometry"),
                    "dom": self.save_dom(self.receiver, name + "-geometry"),
                })
                self.assert_condition("search_geometry_stability", (
                    self.query in before["resultText"]
                    and compact_search_rows(before["presentation"]["rows"])
                    and after["resultCount"] == 0
                    and "geometry-empty-" in after["bodyText"]
                ))
        finally:
            driver.set_window_rect(**original)
            self.wait_js(
                f"innerWidth === {viewport['width']} && innerHeight === {viewport['height']}",
                "restored original native viewport", timeout=10,
            )
        self.submit(self.query)
        self.visible("responsive_geometry", lambda: (
            len(observations) == len(RESPONSIVE_VIEWPORTS) and self.query in self.rows()
        ))

    def prove_states(self) -> None:
        self.fill(f"empty-{uuid.uuid4().hex}", replay_name="empty_state")
        self.visible("empty_state", lambda: bool(self.receiver.find_elements(".pt-search-empty")))
        self.step("search.presentation.empty",
                  lambda: self.capture_presentation("empty_state"), "alice")
        self.fill("...", replay_name="invalid_query")
        self.submit_input(replay_name="invalid_query_error")
        self.wait_js("!!document.querySelector('.pt-search-error')", "typed invalid-query UI")
        self.visible("invalid_query_error", lambda: bool(
            self.receiver.find_elements(".pt-search-error")
        ))
        self.step("search.presentation.error",
                  lambda: self.capture_presentation("invalid_query_error"), "alice")
        self.fill(f"线程 {self.token}", replay_name="invalid_query_recovery")
        self.visible("invalid_query_recovery", lambda: (
            self.token in self.rows() and not self.receiver.find_elements(".pt-search-error")
        ))
        self.fill("隐私", replay_name="functions_query")
        self.select_filter("functions", replay_name="functions_filter")
        row = self.receiver.find_element(".pt-search-row", 20)
        pending = self.replay.begin_function("functions_navigation", row.get_attribute("data-search-row-key"))
        row.click()
        self.wait_js("!!document.querySelector('[data-pt-section-host=\"security\"]')", "real Settings")
        self.visible("functions_navigation", lambda: not self.receiver.find_elements('[data-page="search"]'),
                      target_selector='[data-pt-section-host="security"]',
                      observation=lambda deadline: self.replay.observe_function(pending, deadline))
        self.replay.finish_function(pending, "functions_navigation")

    def prove_account_scope(self, observe_account: Callable[[], None] | None = None) -> None:
        client = self.receiver
        self.submit(f"线程 {self.token}")
        self.wait_js(
            f"document.querySelector('.pt-search-body')?.innerText.includes({json.dumps(self.token)})",
            "private Search result before logout",
        )
        cursor_query = f"filler-{self.token}"
        old_cursor = self.native_page(cursor_query).get("nextCursor")
        if not old_cursor:
            raise GateError("account isolation requires a real paging session")
        before = async_harness(client, "deviceSearchState", {})
        sender = self.clients["bob"]
        sender_before = async_harness(sender, "identityState", {})
        original_pid = client.process_id
        async_harness(client, "logout", {"actorPtid": self.ptids["alice"]}, timeout=30)
        self.client_lifecycles.mark_auth_revoked(client)
        self.wait_js("!document.querySelector('[data-pt-primary-nav=\"chat\"]')", "logout")
        self.visible("logout_clears_search", lambda: (
            not client.find_elements(".pt-search-field") and not client.find_elements("[data-search-return]")
        ), target_selector="[data-pt-login-card]")
        bob_account = str(self.actor_specs["bob"]["accountRef"]).removeprefix("station-account:")
        alice_account = str(self.actor_specs["alice"]["accountRef"]).removeprefix("station-account:")
        try:
            async_harness(client, "loginWithPassword", {
                "account": bob_account, "password": DEV_ACCOUNT_PASSWORD,
            }, timeout=45)
            identity = async_harness(client, "hydrateActiveActor", {}, timeout=45)

            def observe_sender_coexistence() -> None:
                # Product semantics: signing the same account in on another
                # installation must NOT revoke an existing installation.
                # CreateWithKick replaces only the same
                # Station+Actor+installation binding; other devices stay
                # active. Prove the original Bob installation is still the
                # same authenticated actor instead of expecting a kick.
                def surviving_identity() -> dict[str, Any] | None:
                    state = async_harness(sender, "identityState", {})
                    return state if (
                        state.get("authenticated") is True
                        and state.get("actorPtid") == self.ptids["bob"]
                    ) else None

                surviving = wait_until(
                    surviving_identity,
                    "original Bob native session survives same-account login",
                    timeout=30,
                )
                self.report.runtime["search"]["sessionCoexistence"] = {
                    "actor": "bob", "actorPtid": self.ptids["bob"],
                    "before": sender_before, "after": surviving,
                }
                self.assert_condition("sender_session_preserved", (
                    sender_before.get("authenticated") is True
                    and sender_before.get("actorPtid") == self.ptids["bob"]
                    and surviving.get("authenticated") is True
                    and surviving.get("actorPtid") == self.ptids["bob"]
                ))

            self.step("search.sender_session_preserved", observe_sender_coexistence, "bob")
            self.open_search()
            empty_query = self.field().get_attribute("value") == ""
            after = async_harness(client, "deviceSearchState", {})
            denied = async_harness(client, "deviceSearchPage", {
                "query": cursor_query, "cursor": old_cursor, "requestId": uuid.uuid4().hex,
            })
            self.report.runtime["search"].setdefault("denials", {})[
                "previous_session_cursor_denied"
            ] = denied
            self.assert_condition("previous_session_cursor_denied",
                                  denied.get("accepted") is False and denied.get("errorCode") == 5)
            if observe_account is not None:
                observe_account()
            # This Bob device has not restored the original sender's history.
            # Search must prove content acquired by its own Messaging owner.
            query = f"账号切换 {self.token}"

            def seed_current_device() -> str:
                sent = async_harness(client, "sendInteractionMessage", {
                    "conversationId": self.conversation, "kind": "friend",
                    "content": f"{query} Bob 当前设备正文",
                }, timeout=90)
                message_id = str(sent.get("messageId") or "")
                if not message_id:
                    raise GateError("account isolation requires a committed current-device message")
                return message_id

            message_id = self.step("search.account_scope_seed", seed_current_device, "alice")
            self.report.runtime["search"]["accountScope"] = {
                "identity": async_harness(client, "identityState", {}),
                "before": before, "after": after, "emptyQuery": empty_query,
                "originalPid": original_pid, "currentPid": client.process_id,
                "query": query, "messageId": message_id,
                "conversationId": self.conversation,
            }

            def observe_current_device() -> None:
                self.submit(query)
                self.wait_js(
                    "[...document.querySelectorAll('.pt-search-row')].some("
                    f"row => row.innerText.includes({json.dumps(query)}))",
                    "Bob current-device Search after same-window account switch", timeout=90,
                )

            self.step("search.account_scope_result", observe_current_device, "alice")
            self.visible("same_window_account_isolation", lambda: (
                empty_query and before["partition"] != after["partition"]
                and identity.get("actorPtid") == self.ptids["bob"]
                and client.process_id == original_pid and query in self.rows()
            ))
        finally:
            # Restore the allocated Actor before the shared lifecycle owner logs out.
            identity = async_harness(client, "identityState", {})
            if identity.get("actorPtid") == self.ptids["bob"]:
                async_harness(client, "logout", {"actorPtid": self.ptids["bob"]})
            async_harness(client, "loginWithPassword", {
                "account": alice_account, "password": DEV_ACCOUNT_PASSWORD,
            }, timeout=45)
            restored = async_harness(client, "hydrateActiveActor", {}, timeout=45)
            if restored.get("actorPtid") != self.ptids["alice"]:
                raise GateError("allocated Search Actor was not restored")
            self.client_lifecycles.mark_authenticated(client)

    def run(self) -> dict[str, Any]:
        try:
            version = self.step("station.identity", lambda: read_station_version(self.station_url))
            self.step("fixture.reset", self.verify_fixture_ready)
            for actor in ("alice", "bob"):
                self.step("client.authenticated", lambda actor=actor: self.start_client(actor), actor)
            self.step("runtime.source_identity", lambda: self.source_identity(version))
            self.assert_condition("native_runtime", all(
                is_native_tauri_url(client.get_current_url()) for client in self.clients.values()
            ))
            self.assert_condition("actor_isolation", len(set(self.ptids.values())) == 2
                                  and len(set(self.device_ids.values())) == 2)
            self.step("search.surface_ready", self.open_search, "alice")
            self.step("search.presentation.initial",
                      lambda: self.capture_presentation("surface_ready"), "alice")
            self.press(Keys.ESCAPE)
            self.wait_js("!document.querySelector('.pt-search-field')", "Search closed")
            self.conversation = self.step("conversation.open", self.open_conversation)
            self.step("message.seed", self.seed, "bob")
            try:
                self.submit(f"filler-{self.token}", replay_name="pagination_start")
                self.wait_js("document.querySelectorAll('.pt-search-row').length === 20",
                             "first real Search page", timeout=90)
                self.next_search_page(20, 40, 30)
                self.next_search_page(40, 55, 90)
            except GateError:
                self.retain_pagination_failure()
                raise
            self.visible("pagination", lambda: len(self.receiver.find_elements(".pt-search-row")) == 55)
            self.reconcile_continuity("pagination")
            self.prove_cache()
            self.prove_responsive_geometry()
            self.open_target("historical_open", self.query, self.message, "data-message-ulid")
            self.open_target("thread_open", f"线程 {self.token}", self.reply, "data-thread-message-id")
            # Keep the recorded input/Open/Return path continuous before the
            # original attachment and mutation steps change its result owner.
            self.prove_states()
            self.upload()
            self.prove_mutations()
            self.prove_account_scope()
            for actor in ("alice", "bob"):
                self.collect_client_evidence(actor)
        finally:
            self.report.runtime["cleanup"] = self.cleanup_clients()
        missing = REQUIRED_ASSERTIONS - {a.name for a in self.report.assertions if a.passed}
        if missing:
            raise GateError(f"Search required proof missing: {sorted(missing)}")
        return {"journey": JOURNEY_ID}


if __name__ == "__main__":
    gate: AcceptanceGate = DeviceSearchGate()
    raise SystemExit(gate.execute())
