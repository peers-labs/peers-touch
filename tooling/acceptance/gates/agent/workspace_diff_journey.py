"""U04: the ordinary artifact entry shows device-verified changes."""
from __future__ import annotations

import json

from tooling.acceptance.drivers.native.element_click import NativeElementClick

from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    ARTIFACT_VIEW, WRITE_TOOL, _artifact_rows, _ensure_artifact_station_copy,
    _reveal_artifact_element,
    _save_download, _sha256, prepare_artifact_workspace,
    _stage_workspace, _native_download_target, _native_file_bytes,
)
from tooling.acceptance.gates.agent.workspace_diff_oracle import verify_file_change
from tooling.acceptance.gates.agent.workspace_read_journey import (
    DESKTOP_OWNER, SUCCEEDED, _has_file_bytes, _native_code_readback, _send_and_read,
    _workspace_ref,
)


EDIT_TOOL = "local_file_edit"

def _start_tool_motion_observation(runner):
    """Read actual mounted tool headers without altering product state."""
    runner.driver.execute_script("""
      const selector = '[data-pt-agent-tool-call]';
      const existing = new Set(Array.from(document.querySelectorAll(selector),
        root => root.getAttribute('data-pt-agent-tool-call')));
      const rows = [];
      const signatures = new Map();
      const sample = () => {
        for (const root of document.querySelectorAll(selector)) {
          const id = root.getAttribute('data-pt-agent-tool-call');
          if (existing.has(id)) continue;
          const counts = root.querySelector('[data-pt-tool-diff-stats]');
          const shimmer = root.querySelector('[data-shimmer="on"]');
          const row = {toolCallId: id, counts: counts?.textContent ?? '',
            reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
            shimmer: !!shimmer,
            shimmerAnimation: shimmer ? getComputedStyle(shimmer).animationName : '',
            valueAnimations: counts ? Array.from(counts.children).reduce(
              (total, value) => total + (value.getAnimations?.().length ?? 0), 0) : 0};
          const signature = JSON.stringify(row);
          if (signatures.get(id) === signature) continue;
          signatures.set(id, signature);
          if (rows.length < 128) rows.push(row);
        }
      };
      const observer = new MutationObserver(sample);
      observer.observe(document.body, {subtree:true, childList:true, characterData:true,
        attributes:true, attributeFilter:['data-shimmer']});
      window.__ptDiffMotionObservation = {observer, rows, sample};
    """)


def _finish_tool_motion_observation(runner):
    return runner.driver.execute_script("""
      const capture = window.__ptDiffMotionObservation;
      if (!capture) return [];
      capture.sample();
      capture.observer.disconnect();
      delete window.__ptDiffMotionObservation;
      return capture.rows;
    """)


def _verify_file_tool_header(runner, turn, call, counts, wait_until, require):
    """Observe the ordinary production disclosure, with counts on its header."""
    root = f'[data-pt-agent-tool-call="{call["toolCallId"]}"]'
    toggle = f"{root} [data-pt-agent-tool-call-toggle]"
    runner.driver.execute_script(
        "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", toggle,
    )
    wait_until(lambda: runner.visible_element_state(toggle), "file activity header")
    def read():
        return runner.driver.execute_script("""
          const root = document.querySelector(arguments[0]);
          const heading = root?.querySelector('.ptc-agent-tool-call-heading');
          const changes = heading?.querySelector('.ptc-agent-tool-call-changes');
          const rect = heading?.getBoundingClientRect();
          return {
            counts: changes?.textContent ?? '',
            height: rect?.height ?? 0,
            sameLine: heading ? Array.from(heading.children).every(e => {
              const r = e.getBoundingClientRect();
              return !r.width || Math.abs((r.top+r.bottom)/2-(rect.top+rect.bottom)/2) < 2;
            }) : false,
            shimmer: !!root?.querySelector('[data-shimmer="on"]'),
            expanded: root?.querySelector('[data-pt-agent-tool-call-toggle]')?.getAttribute('aria-expanded'),
          };
        """, root)
    before = read()
    expected = f"+{counts[0]}−{counts[1]}" if counts is not None else ""
    require(before["counts"] == expected and before["sameLine"] and before["height"] <= 28,
            f"File activity is not a compact header: {before}")
    require(not before["shimmer"], "Completed file activity still shimmers")
    require(before["expanded"] == "false"
            and not runner.visible_element_state(f"{root} [data-pt-agent-tool='workspace-file']"),
            "File activity must initially be collapsed with its patch hidden")
    runner.click_visible(toggle, "expand file activity")
    wait_until(lambda: runner.visible_element_state(f"{root} [data-pt-agent-tool='workspace-file']"),
               "actual patch detail below the header")
    expanded = read()
    require(expanded["counts"] == expected and expanded["sameLine"],
            "Expanding moved or changed the header counts")
    runner.screenshots[f'file-tool-expanded-{call["toolCallId"]}'] = runner.driver.get_screenshot_as_png()
    runner.click_visible(toggle, "collapse file activity")
    wait_until(lambda: read()["expanded"] == "false", "compact activity restored")
    runner.screenshots[f'file-tool-compact-{call["toolCallId"]}'] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence.setdefault("fileToolHeaders", []).append({
        "toolCallId": call["toolCallId"], "counts": expected,
        "collapsed": before, "expanded": expanded,
    })


def _verify_file_tool_motion(motion, require):
    require(bool(motion) and all(type(row.get("reducedMotion")) is bool for row in motion),
            "File activity motion observation has no actual media preference")
    reduced = [row for row in motion if row["reducedMotion"]]
    require(all(row["shimmerAnimation"] in ("", "none")
                and row["valueAnimations"] == 0 for row in reduced),
            "Reduced-motion file activity used an animation")
    animated = [row for row in motion if not row["reducedMotion"]]
    if animated:
        require(any(row["shimmerAnimation"] == "pt-text-shimmer" for row in animated),
                "No running file title used the shared shimmer")
        require(any(row["counts"] and row["valueAnimations"] > 0 for row in animated),
                "No actual file count arrival used the shared value entrance")
    else:
        require(any(row["counts"] for row in reduced),
                "Reduced-motion file activity has no actual count arrival")


def _verify_workbench_geometry(runner, require):
    observed = runner.driver.execute_script("""
      const root = document.querySelector('.pt-workbench-layout');
      const reading = root?.querySelector('.pt-workbench-reading');
      const frame = root?.querySelector('.pt-workbench-frame');
      if (!reading || !frame) return null;
      const rect = node => {
        const r = node.getBoundingClientRect();
        return {left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width};
      };
      return {mode:root.dataset.workbenchLayout, host:rect(root),
        reading:rect(reading), frame:rect(frame),
        readingRadius:getComputedStyle(reading).borderRadius,
        frameRadius:getComputedStyle(frame).borderRadius};
    """)
    require(observed is not None, "The right workbench cards are not mounted")
    host, reading, frame = (observed[key] for key in ("host", "reading", "frame"))
    require(abs(reading["top"] - frame["top"]) <= 1
            and abs(reading["bottom"] - frame["bottom"]) <= 1
            and abs(frame["top"] - host["top"] - 8) <= 1
            and abs(host["right"] - frame["right"] - 8) <= 1
            and observed["readingRadius"] == observed["frameRadius"],
            f"Right workbench cards have unequal alignment or insets: {observed}")
    if observed["mode"] == "split":
        require(abs(frame["left"] - reading["right"] - 8) <= 1 and reading["width"] >= 519,
                f"Right workbench split squeezed or touched the reading card: {observed}")
    return observed


def _verify_small_workbench_content(runner, wait_until, require):
    """Inspect the original rendered files and tools inside their native cards."""
    original_size = runner.driver.get_window_size()
    observations = []
    try:
        for width in (1200, 1000, 800):
            runner.driver.set_window_size(width, 800)
            wait_until(lambda: runner.driver.execute_script("""
              const root = document.querySelector('.pt-workbench-layout');
              const reading = root?.querySelector('.pt-workbench-reading');
              const frame = root?.querySelector('.pt-workbench-frame');
              if (!reading || !frame || Math.abs(innerWidth - arguments[0]) > 12) return false;
              const split = root.getBoundingClientRect().width >= 804;
              if (root.dataset.workbenchLayout !== (split ? 'split' : 'overlay')) return false;
              const readingWidth = reading.getBoundingClientRect().width;
              const frameWidth = frame.getBoundingClientRect().width;
              return split ? readingWidth >= 519 && !reading.inert
                : reading.inert && Math.abs(frameWidth - readingWidth) <= 1;
            """, width), "small workbench layout settled")
            geometry = _verify_workbench_geometry(runner, require)
            runner.driver.execute_script("""
              document.querySelector('.sc-artifacts')?.scrollIntoView({block:'start', behavior:'instant'});
            """)
            observed = runner.driver.execute_script("""
              const root = document.querySelector('.pt-workbench-layout');
              const reading = root.querySelector('.pt-workbench-reading');
              const rect = node => node.getBoundingClientRect();
              const fits = node => [...node.children].every(child =>
                rect(child).right <= rect(node).right + 1);
              const heads = [...reading.querySelectorAll('.sc-tool-item__heading')]
                .filter(node => rect(node).width > 0).map(node => ({
                  width: rect(node).width, height: rect(node).height,
                  fits: fits(node), counts: node.querySelector('[data-pt-tool-diff-stats]')?.textContent,
                }));
              const files = [...reading.querySelectorAll('.sc-artifacts__row')].map(node => ({
                height: rect(node).height, fits: fits(node),
                name: node.querySelector('.sc-artifacts__name')?.textContent,
                nowrap: getComputedStyle(node.querySelector('.sc-artifacts__location')).whiteSpace,
              }));
              const reads = [...reading.querySelectorAll('.sc-tool-location-head')].map(node => ({
                height: rect(node).height, fits: fits(node),
                pathWhiteSpace: getComputedStyle(node.querySelector('code')).whiteSpace,
                labelWhiteSpace: getComputedStyle(node.querySelector('.sc-tool-location-head__label')).whiteSpace,
              }));
              const code = [...reading.querySelectorAll('[data-pt-tool-read-content]')].map(node => ({
                width: rect(node).width,
                copyFits: rect(node.querySelector('[data-action-id="code.copy"]')).right <= rect(node).right + 1,
                scrollOwner: getComputedStyle(node.querySelector('pre')).overflowX,
              }));
              return {inert: reading.inert, heads, files, reads, code};
            """)
            if geometry["mode"] == "split":
                require(observed["heads"] and all(row["fits"] and row["height"] <= 32
                        for row in observed["heads"]), f"Tool names or counts clipped: {observed}")
                require(observed["files"] and all(row["fits"] and row["height"] <= 40
                        and row["nowrap"] == "nowrap" for row in observed["files"]),
                        f"Produced files broke their single reading row: {observed}")
                require(observed["reads"] and all(row["fits"]
                        and row["pathWhiteSpace"] == row["labelWhiteSpace"] == "nowrap"
                        for row in observed["reads"]), f"Read locations wrapped or clipped: {observed}")
                require(observed["code"] and all(row["copyFits"] and row["scrollOwner"] == "auto"
                        for row in observed["code"]), f"Read preview copy or scrolling clipped: {observed}")
            else:
                require(observed["inert"]
                        and abs(geometry["frame"]["width"] - geometry["reading"]["width"]) <= 1,
                        f"Narrow workbench left a cropped conversation strip: {geometry}")
            runner.screenshots[f"workbench-small-{width}"] = runner.driver.get_screenshot_as_png()
            observations.append({"width": width, "geometry": geometry, "content": observed})
    finally:
        runner.driver.set_window_size(original_size["width"], original_size["height"])
    runner.journey_evidence["smallWorkbenchReadability"] = observations


def _open_changed_file_board(runner, call, name, expected, wait_until, require):
    """Click the original changed-file title and inspect current native bytes."""
    root = f'[data-pt-agent-tool-call="{call["toolCallId"]}"]'
    title = f"{root} .pt-collapsible-title-action"
    runner.driver.execute_script(
        "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", title,
    )
    wait_until(lambda: runner.visible_element_state(title), "changed-file title action")
    runner.click_visible(title, f"open {name} in the right File board")
    viewer = "[data-pt-workspace-file-view]"
    try:
        wait_until(lambda: runner.visible_element_state(viewer), "right File board current reader")
    except Exception:
        runner.dom_evidence["fileBoardOpenFailure"] = runner.runtime_snapshot()
        runner.screenshots["file-board-open-failure"] = runner.driver.get_screenshot_as_png()
        raise
    def shown_source():
        return runner.driver.execute_script("""
          const code = document.querySelector(
            '[data-pt-workspace-file-content] .pt-code[data-appearance="editor"] pre code');
          if (!code) return null;
          const copy = code.cloneNode(true);
          copy.querySelectorAll('.pt-line-number').forEach(node => node.remove());
          return copy.textContent;
        """)
    wait_until(lambda: shown_source() == expected.decode(), "exact current file in the right editor")
    geometry = _verify_workbench_geometry(runner, require)
    require(not runner.visible_element_state(ARTIFACT_VIEW),
            "Clicking the file title incorrectly opened artifact detail")
    runner.screenshots[f"file-board-{name.replace('.', '-')}"] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence.setdefault("fileBoardLocations", []).append({
        "toolCallId": call["toolCallId"], "name": name,
        "sourceSha256": _sha256(shown_source().encode()), "geometry": geometry,
    })
    if name == "summary.md":
        _verify_small_workbench_content(runner, wait_until, require)
    runner.click_visible("[data-pt-workspace-file-back]", "return to the File board list")
    wait_until(lambda: not runner.visible_element_state(viewer), "File board list restored")
    runner.click_visible("[data-pt-workbench-fold]", "fold the right File board")
    wait_until(lambda: not runner.visible_element_state("[data-pt-workbench-panel]"), "reading width restored")


def _open_agent_url_board(runner, turn, url, wait_until, require):
    """Click the original user link in the same right frame and close its tab."""
    from tooling.acceptance.gates.agent.browser_dock_fixture import (
        browser_station_sessions, close_browser_tab,
    )
    messages = [
        row for row in turn["history"]["messages"]
        if row.get("turnId") == turn["turnId"] and row.get("role") == "user"
    ]
    require(len(messages) == 1 and messages[0].get("messageId")
            and url in (messages[0].get("content") or ""),
            "This turn has no unique original user reference")
    message_id = messages[0]["messageId"]
    link = f'[data-pt-agent-message-id="{message_id}"] a[href="{url}"]'
    runner.driver.execute_script(
        "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", link,
    )
    wait_until(lambda: runner.visible_element_state(link), "original user reference URL")
    runner.click_visible(link, "open the reference in the right Browser board")
    tab = runner.wait_visible_element(
        "[data-pt-browser-tab]", "right Browser board real tab",
        attributes=("data-pt-browser-tab",), timeout=30,
    )
    tab_id = tab["attributes"]["data-pt-browser-tab"]
    def page_loaded():
        return runner.driver.execute_script("""
          const image = document.querySelector('[data-pt-browser-frame-img]');
          const viewport = document.querySelector('[data-pt-wb-browser-viewport]');
          return viewport?.dataset.browserUrl === arguments[0]
            && image?.complete && image.naturalWidth > 0;
        """, url)
    wait_until(page_loaded, "reference page displayed in the native Browser board", timeout=30)
    geometry = _verify_workbench_geometry(runner, require)
    rows = browser_station_sessions(runner, turn["conversationId"])
    owner = next((row for row in rows if any(item["tabId"] == tab_id for item in row["tabs"])), None)
    require(owner is not None and owner["conversationId"] == turn["conversationId"],
            "The clicked reference belongs to a different Topic")
    snapshot = runner.invoke_readback_command("browser_snapshot", {
        "sessionId": owner["sessionId"], "tabId": tab_id,
    })
    require(snapshot["tab"]["url"] == url and bool(snapshot["text"].strip()),
            "The actual Browser page did not navigate to the reference")
    runner.screenshots["url-board-native"] = runner.driver.get_screenshot_as_png()
    runner.journey_evidence["browserBoardLocation"] = {
        "url": url, "tabId": tab_id, "sessionId": owner["sessionId"], "geometry": geometry,
        "sourceRole": "user", "sourceMessageId": message_id,
    }
    close_browser_tab(runner, turn["conversationId"], tab_id)
    runner.click_visible("[data-pt-workbench-fold]", "fold the right Browser board")
    runner.assertions.append({"id": "U04-right-file-and-url-board", "status": "pass"})


def _open_turn_file(runner, turn, artifact, wait_until, require):
    root = f'[data-pt-agent-turn-artifacts="{turn["turnId"]}"]'
    button = f'{root} [data-pt-agent-turn-artifact-open="{artifact["artifactId"]}"]'
    runner.driver.execute_script(
        "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", button,
    )
    wait_until(lambda: runner.visible_element_state(button), "real artifact row")
    runner.click_visible(button, f'open {artifact["name"]} from this turn')
    runner.wait_visible_element(ARTIFACT_VIEW, "artifact detail")


def _read_fixture_changes(runner, turn, expected_names, device_id, require):
    replay = turn["readback"]["diagnostics"]["replay"]["toolCalls"]
    require(turn["state"] == "completed" and all(
                call["executionOwner"] == DESKTOP_OWNER and call["targetDeviceId"] == device_id
                and call["status"] == SUCCEEDED for call in replay),
            "Every observed call must be a successful receipt from this Desktop")
    artifacts = _artifact_rows(runner, turn)
    require(sorted(row["name"] for row in artifacts) == sorted(expected_names),
            "Only this turn's writes should appear in its artifact collection")
    writes = {call["toolCallId"]: call for call in replay
              if call["toolName"] in {EDIT_TOOL, WRITE_TOOL} and call["sideEffectReceiptId"]}
    require(len(writes) == len(artifacts), "Every file must have a distinct applied write receipt")
    root = f'[data-pt-agent-turn-artifacts="{turn["turnId"]}"]'
    _reveal_artifact_element(runner, root, "this turn's produced files")
    shown = runner.driver.execute_script(
        "return Array.from(document.querySelectorAll(arguments[0] + "
        "' [data-pt-agent-turn-artifact]'), row => row.getAttribute('data-pt-agent-turn-artifact'))",
        root,
    )
    require(sorted(shown) == sorted(row["artifactId"] for row in artifacts),
            "The visible produced files include inspection snapshots or omit a write")
    runner.screenshots[f'produced-files-{turn["turnId"]}'] = runner.driver.get_screenshot_as_png()
    return {row["name"]: (row, writes[row["toolCallId"]]) for row in artifacts}


def _take_file_out(runner, turn, artifact, target, expected, wait_until, require):
    _ensure_artifact_station_copy(runner, turn, artifact, wait_until, require)
    received = _save_download(runner, target, f'saved-{target.name.replace(".", "-")}', wait_until)
    require(received == expected and _sha256(received) == artifact["sha256"],
            "Desktop's native Save did not preserve the delivered version bytes")
    runner.workspace_downloads[target.name] = received
    return _sha256(received)


def _stage_original_sides(runner, turn, artifact, wait_until, require):
    """Use original snapshot controls; do not send or stage through Harness."""
    from tooling.acceptance.gates.agent.chat_composer_scenarios import _composer_resources
    from tooling.acceptance.gates.agent.native_agent_runner import REPO_ROOT

    feedback = f'{ARTIFACT_VIEW} [data-pt-agent-snapshot-feedback="{artifact["artifactId"]}"]'
    _reveal_artifact_element(runner, feedback, "original before/after feedback")
    labels = json.loads((REPO_ROOT / "packages/locales/en/chat.json").read_text())
    runner.harness("setFoundationLocale", {"locale": "en"})
    draft = "Review the attached original lines. Do not call tools. Reply exactly: Snapshot received"
    runner.set_input_value("[data-pt-agent-composer-input]", draft, "snapshot feedback request")
    staged = {}
    for side in ("before", "after"):
        control = f'{feedback} [data-action-id="segment.{side}"]'
        _reveal_artifact_element(runner, control, f"original {side} selector")
        runner.click_visible(control, f"select original {side}")
        reader = f'{feedback} [data-pt-artifact-text-reader]'
        control = f'{reader} [data-action-id="segment.source"]'
        _reveal_artifact_element(runner, control, f"original {side} source selector")
        runner.click_visible(control, f"read original {side} source")
        _select_original_source_line(runner, reader, side, wait_until, require)
        comment = f"Review the {side} side of summary.md line 3."
        _reveal_artifact_element(runner, f"{feedback} textarea", f"{side} line comment field")
        runner.set_input_value(f"{feedback} textarea", comment, f"{side} line comment")
        previous = {row["id"] for row in _composer_resources(runner)}
        control = f'{feedback} [data-action-id="artifact.snapshot.feedback"]'
        _reveal_artifact_element(runner, control, f"{side} original feedback action")
        runner.click_visible(
            control,
            f"attach original {side} line to the existing request",
        )

        def ready():
            rows = [row for row in _composer_resources(runner) if row["id"] not in previous]
            require(len(rows) <= 1, "one line selection staged multiple inputs")
            return rows[0] if rows and rows[0]["status"] == "ready" else None

        staged[side] = wait_until(ready, f"{side} line uploaded to the original composer")
        chip = f'[data-pt-agent-composer-attachment="{staged[side]["id"]}"]'
        label = f'{chip} [data-pt-agent-attachment-source-side="AGENT_ATTACHMENT_SOURCE_SIDE_{side.upper()}"]'
        shown = _reveal_artifact_element(runner, label, f"staged original {side} label")
        require(shown["text"] == labels[f"chat.input.source{side.title()}"],
                f"The staged {side} selection is labeled as another source")
        draft += "\n" + comment
        wait_until(lambda: runner.driver.find_element(
            "css selector", "[data-pt-agent-composer-input]",
        ).get_attribute("value") == draft, f"{side} comment preserved with the existing draft")
        runner.screenshots[f"snapshot-feedback-{side}"] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-agent-portal-close]", "return from original snapshot feedback")
    submitted = _send_and_read(
        runner, draft, "snapshot-feedback-admitted", wait_until, require,
    )
    require(submitted["state"] == "completed" and submitted["finalResponse"].strip() == "Snapshot received",
            "Agent did not continue from the original snapshot feedback")
    user, = [row for row in submitted["history"]["messages"]
             if row.get("turnId") == submitted["turnId"] and row.get("role") == "user"]
    require(len(user.get("attachments", [])) == 2, "snapshot feedback lost or duplicated a selected side")
    original_rows = runner.harness("getWorkspaceArtifactEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })["artifacts"]
    for side, role, line in (("before", 4, b"Review: pending\n"), ("after", 5, b"Review: confirmed\n")):
        snapshot, = [row for row in original_rows if row["toolCallId"] == artifact["toolCallId"]
                     and (row.get("toolSource") or {}).get("role") in (
                         role, f"TOOL_ARTIFACT_ROLE_{side.upper()}",
                     )]
        selected, = [row for row in user["attachments"] if row["attachment_id"] == staged[side]["id"]]
        source = selected.get("source") or {}
        require(
            selected["object_ref"] == staged[side]["objectRef"]
            and selected["checksum"] == f"sha256:{_sha256(line)}"
            and selected["size_bytes"] == len(line)
            and source.get("workspace_relative_path") == "summary.md"
            and source.get("side") == f"AGENT_ATTACHMENT_SOURCE_SIDE_{side.upper()}"
            and source.get("source_artifact_id") == snapshot["artifactId"]
            and source.get("source_sha256") == snapshot["sha256"]
            and source.get("start_line") == source.get("end_line") == 3,
            f"admitted {side} feedback lost the original bytes, side or line identity",
        )
        runner.wait_visible_element(
            f'[data-pt-agent-message-attachment="{selected["attachment_id"]}"]',
            f"committed {side} selection on the user message",
        )
        runner.owned_workspace_object_refs.add(snapshot["locator"]["stationObjectRef"])
    runner.journey_evidence["snapshotFeedback"] = submitted
    runner.assertions.extend([
        {"id": "G02-original-selected-lines", "status": "pass"},
        {"id": "G09-original-before-after-feedback", "status": "pass"},
    ])


def _select_original_source_line(runner, reader, side, wait_until, require):
    """Drag real source glyphs; the original feedback owner resolves line 3."""
    selector = f'{reader} pre code > .pt-code-line:nth-child(3)'
    _reveal_artifact_element(runner, selector, f"original {side} source line")
    line = runner.driver.find_element("css selector", selector)
    adapter = runner.runtime_binding.native_adapter
    process_id = runner.tauri_driver.process_id
    NativeElementClick(adapter, lambda: process_id).target_point(runner.driver, line.id)
    script = """
      const line = document.querySelector(arguments[0]);
      if (!line?.isConnected) return null;
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, {
        acceptNode: node => node.parentElement.closest('[aria-hidden="true"]')
          || !node.textContent.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
      });
      const nodes = [];
      while (walk.nextNode()) nodes.push(walk.currentNode);
      if (!nodes.length) return null;
      const point = (node, offset) => {
        const range = document.createRange();
        range.setStart(node, offset); range.setEnd(node, offset + 1);
        const rect = range.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        return rect.width > 0 && rect.height > 0 && hit && line.contains(hit) ? {x, y} : null;
      };
      const first = nodes[0], last = nodes.at(-1);
      const lastOffset = last.textContent.trimEnd().length - 1;
      const start = point(first, 0), end = point(last, lastOffset);
      return start && end ? {start, end, dpr: devicePixelRatio} : null;
    """
    geometry = runner.driver.execute_script(script, selector)
    require(geometry is not None, "original selected source glyphs are not visible")
    origin = adapter.content_origin(process_id)
    require(origin is not None, "original source selection has no native content origin")
    points = [
        (origin[0] + geometry[edge]["x"] * geometry["dpr"],
         origin[1] + geometry[edge]["y"] * geometry["dpr"])
        for edge in ("start", "end")
    ]
    for point in points:
        stack = adapter.window_stack_at_point(point)
        require(not stack.error and stack.point_owned_by(process_id),
                "original source selection is not owned by this Desktop")
    require(runner.driver.execute_script(script, selector) == geometry,
            "original source selection moved before native input")
    adapter.drag_mouse(*points)

    def selected():
        value = runner.driver.execute_script("""
          const reader = document.querySelector(arguments[0]);
          const feedback = reader?.closest('[data-pt-agent-snapshot-feedback]');
          return feedback ? {
            lines: [...feedback.querySelectorAll('input[type="number"]')].map(field => field.value),
            text: getSelection()?.toString() ?? '',
          } : null;
        """, reader)
        runner.dom_evidence[f"snapshot-native-selection-{side}"] = value
        return value if value and value["text"] and value["lines"] == ["3", "3"] else None

    wait_until(selected, f"original {side} mouse selection updates both line fields", timeout=10)


def run_workspace_diff(runner, wait_until, require):
    workspace = runner.run_root / "u04-purchase"
    workspace.mkdir()
    before = b"# Purchase summary\n\nReview: pending\nTotal: 45.00\n"
    want = before.replace(b"Review: pending", b"Review: confirmed")
    csv = b"item,total\npaper,25.00\npens,12.00\nfolders,8.00\nall,45.00\n"
    brief = "The purchase was reviewed. Keep the total at 45.00.\n"
    (workspace / "summary.md").write_bytes(before)
    (workspace / "brief.md").write_text(brief, encoding="utf-8")
    workspace = _stage_workspace(runner, workspace)
    device = prepare_artifact_workspace(runner, workspace, wait_until, require, include_edit=True)
    _start_tool_motion_observation(runner)
    try:
        turn = _send_and_read(
            runner,
            'Call local_file_read with {"path":"brief.md"} first. In the next tool-call response, '
            'submit both independent changes together: local_file_edit with '
            '{"path":"summary.md","old_string":"Review: pending","new_string":"Review: confirmed"}, '
            'and local_file_write with {"path":"totals.csv","content":'
            f'{json.dumps(csv.decode())}}}. Keep the last newline. '
            'Do not narrate or send a final response until you receive both successful tool results. '
            'Then reply only Done. Do not call any other tools or produce other files.',
            "changed-files", wait_until, require, terminal_timeout=360,
        )
    finally:
        runner.journey_evidence["toolMotion"] = _finish_tool_motion_observation(runner)
    changes = _read_fixture_changes(runner, turn, {"summary.md", "totals.csv"}, device["device_id"], require)
    calls = {call["toolCallId"] for _, call in changes.values()}
    motion = [row for row in runner.journey_evidence["toolMotion"] if row["toolCallId"] in calls]
    _verify_file_tool_motion(motion, require)
    workspace_ref = _workspace_ref(workspace, runner.actor_ptid, device["device_id"])
    require(_has_file_bytes(turn, f"{workspace_ref}/brief.md", brief), "No proof of the requested read")
    details = {}
    for index, (name, source, expected) in enumerate([
        ("summary.md", before, want), ("totals.csv", None, csv),
    ]):
        actual = _native_file_bytes(runner, workspace / name)
        require(actual == expected, f"{name} is not the requested output")
        artifact, call = changes[name]
        receipt = json.loads(call["result"])["output"]
        expected_counts = (1, 1) if name == "summary.md" else (5, 0)
        require(receipt.get("diff_stats") == {"added": expected_counts[0], "deleted": expected_counts[1]},
                "Worker receipt did not count the complete real edit")
        _verify_file_tool_header(runner, turn, call, expected_counts, wait_until, require)
        _open_changed_file_board(runner, call, name, actual, wait_until, require)
        patch = verify_file_change(artifact, receipt, name, source, actual)
        _open_turn_file(runner, turn, artifact, wait_until, require)
        diff = f"{ARTIFACT_VIEW} [data-pt-agent-artifact-diff-state='complete']"
        wait_until(lambda: runner.visible_element_state(diff), "complete unified diff")
        shown = runner.driver.execute_script(
            "return document.querySelector(arguments[0] + ' pre code')?.textContent", diff,
        )
        require(shown == patch, f"{name}: the visible diff differs from the receipt")
        runner.click_visible(f"{diff} button", "copy the patch")
        wait_until(lambda: runner.runtime_binding.native_adapter.read_clipboard() == patch.encode(),
                   "copy retains exact patch bytes", timeout=15)
        runner.screenshots[f"diff-{name.replace('.', '-')}"] = runner.driver.get_screenshot_as_png()
        saved_hash = _take_file_out(
            runner, turn, artifact, _native_download_target(runner, name),
            actual, wait_until, require,
        )
        details[name] = {"beforeSha256": _sha256(source) if source else None, "afterSha256": saved_hash,
                         "visiblePatchSha256": _sha256(patch.encode()), "changeType": artifact["changeType"]}
        if name == "summary.md":
            runner.step("submit_original_before_after_feedback", lambda: _stage_original_sides(
                runner, turn, artifact, wait_until, require,
            ))
        else:
            runner.click_visible("[data-pt-agent-portal-close]", "dismiss artifact detail")
    runner.journey_evidence["changedFiles"] = details
    runner.assertions.append({"id": "U04-diff", "status": "pass"})

    # Use real changes to cross the presentation boundaries. A single long
    # adjacent context line is enough to cross the Desktop diff cap without
    # asking the model to generate a huge literal or print the fixture.
    long_context = "bounded-context:" + "x" * 17_100 + "\n"
    truncated_before = ("marker=old\n" + long_context).encode()
    truncated_after = ("marker=new\n" + long_context).encode()
    missing_before = b"\xff\xfe\x00\x90"
    missing_after = b"Text replacement\n"
    for name, content in (("long.md", truncated_before), ("converted.txt", missing_before)):
        runner.runtime_binding.create_native_fixture_file(runner.client["id"], workspace / name, content)
    reference_url = f"{runner.station_url}/sub-oss/healthz"
    limits = _send_and_read(
        runner,
        'Submit these independent changes in the same tool-call response: local_file_edit with '
        '{"path":"long.md","old_string":"marker=old","new_string":"marker=new"}, and '
        'local_file_write with {"path":"converted.txt","content":"Text replacement\\n"}. '
        'Keep the last newline. Do not narrate or reply until both tool calls succeed. '
        f'Then reply only Done. The reference for this request is [Reference]({reference_url}).',
        "diff-limits", wait_until, require, terminal_timeout=360,
    )
    rows = _read_fixture_changes(runner, limits, {"long.md", "converted.txt"}, device["device_id"], require)
    outcomes = {}
    for index, (name, source, expected, state) in enumerate([
        ("long.md", truncated_before, truncated_after, "truncated"),
        ("converted.txt", missing_before, missing_after, "missing"),
    ]):
        artifact, call = rows[name]
        actual = _native_file_bytes(runner, workspace / name)
        require(actual == expected and _sha256(actual) == artifact["sha256"]
                and _sha256(source) == artifact["beforeSha256"],
                f"{name} did not preserve the real before/after identities")
        if state == "truncated":
            # The diagnostic export caps its result as plain text. Bind the
            # full artifact readback to the persisted device receipt instead
            # of trying to decode a cut-off JSON string.
            recorded = call["result"]
            patch = artifact["unifiedDiff"]
            if recorded.endswith("\n...[truncated]"):
                require(artifact["sha256"] in recorded, "Diagnostic prefix has no matching result digest")
            else:
                receipt = json.loads(recorded)["output"]
                require(receipt["diff_truncated"] is True and receipt["unified_diff"] == patch,
                        "Complete device result disagrees with the artifact's bounded diff")
            require(
                artifact["diffTruncated"] is True
                and patch.startswith("--- a/long.md\n+++ b/long.md\n@@ -1,2 +1,2 @@\n-marker=old\n+marker=new\n bounded-context:")
                and patch.endswith("\n… diff truncated\n") and len(patch) < len(long_context),
                "The actual change did not have a bounded patch",
            )
        else:
            receipt = json.loads(call["result"])["output"]
            require(receipt["after_hash"] == artifact["sha256"]
                    and not artifact["unifiedDiff"] and not receipt["unified_diff"],
                    "Device synthesized a patch against a non-text predecessor")
        _verify_file_tool_header(runner, limits, call, (1, 1) if state == "truncated" else None,
                                 wait_until, require)
        _open_turn_file(runner, limits, artifact, wait_until, require)
        if state == "missing":
            # A binary predecessor cannot yield a text patch. Observe the
            # actual replacement text through the original snapshot reader.
            selector = f'{ARTIFACT_VIEW} [data-pt-artifact-text-reader]'
            replacement = _native_code_readback(
                runner, f"{selector} pre code",
                "replacement text visible without a synthesized binary diff",
            )
            require(replacement["text"] == expected.decode(),
                    "Binary replacement reader changed the original source bytes")
            require(not runner.driver.find_elements(
                "css selector", f"{ARTIFACT_VIEW} [data-pt-agent-artifact-diff-state]",
            ), "binary predecessor acquired a synthesized diff")
        else:
            selector = f"{ARTIFACT_VIEW} [data-pt-agent-artifact-diff-state='{state}']"
            wait_until(lambda: runner.visible_element_state(selector), f"visible {state} diff state")
        runner.screenshots[f"diff-{state}"] = runner.driver.get_screenshot_as_png()
        saved_hash = _take_file_out(
runner, limits, artifact, _native_download_target(runner, name),
            actual, wait_until, require,
        )
        outcomes[name] = {"state": state, "beforeSha256": _sha256(source), "downloadSha256": saved_hash}
        runner.click_visible("[data-pt-agent-portal-close]", "dismiss artifact detail")
    runner.journey_evidence["diffLimits"] = outcomes
    runner.assertions.append({"id": "U04-missing", "status": "pass"})
    _open_agent_url_board(runner, limits, reference_url, wait_until, require)
