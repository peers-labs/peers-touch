"""Native window topology assertions, attached to the Suite-owned client."""

from __future__ import annotations

import json
from typing import Any

from tooling.acceptance.drivers.native import NativeKey
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney,
    require,
    wait_until,
)


def capture_layout(runner: AgentNativeJourney, name: str) -> None:
    # Let the committed UI state schedule its transitions before testing them.
    runner.driver.execute_async_script(
        "const done = arguments[arguments.length - 1];"
        "requestAnimationFrame(() => requestAnimationFrame(() => done(true)));"
    )
    wait_until(
        lambda: runner.driver.execute_script(
            """
            return !document.getAnimations().some(animation =>
              (animation.pending || animation.playState === 'running')
              && animation.effect.getComputedTiming().iterations !== Infinity);
            """
        ),
        f"{name} layout transitions finished", timeout=10,
    )
    runner.driver.execute_async_script(
        "const done = arguments[arguments.length - 1];"
        "requestAnimationFrame(() => requestAnimationFrame(() => done(true)));"
    )
    runner.screenshots[name] = runner.driver.get_screenshot_as_png()


def topology(runner: AgentNativeJourney) -> dict[str, Any]:
    return runner.driver.execute_script(
        """
        const root = document.querySelector('[data-pt-agent-workbench]');
        if (!root) return null;
        const visible = selector => [...document.querySelectorAll(selector)]
          .filter(element => element.getClientRects().length > 0);
        const rails = selector => visible(selector).map(element => ({
          state: element.getAttribute(selector.includes('topic')
            ? 'data-pt-topic-rail' : 'data-pt-agent-rail'),
          width: element.getBoundingClientRect().width,
        }));
        return {
          layout: root.dataset.ptAgentLayout,
          left: root.getBoundingClientRect().left,
          width: root.getBoundingClientRect().width,
          agentRails: rails('[data-pt-agent-rail]'),
          topicRails: rails('[data-pt-topic-rail]'),
          composerVisible: visible('[data-pt-agent-composer]').length > 0,
          mobileTopics: visible('[data-pt-agent-mobile-topics]').length > 0,
          drawer: visible('.ant-drawer-content-wrapper').map(element => ({
            left: element.getBoundingClientRect().left,
            top: element.getBoundingClientRect().top,
            width: element.getBoundingClientRect().width,
          })),
          horizontalOverflow: document.documentElement.scrollWidth
            > document.documentElement.clientWidth + 1,
        };
        """
    )


def resize(runner: AgentNativeJourney, width: int, expected: str) -> dict[str, Any]:
    runner.driver.set_window_size(width, 900)
    observed = wait_until(
        lambda: (
            value if (value := topology(runner)) and value["layout"] == expected
            else None
        ),
        f"Native {expected} workbench topology",
    )
    require(not observed["horizontalOverflow"], "Native window horizontally overflows")
    return observed


def content_bounds(runner: AgentNativeJourney) -> dict[str, Any]:
    """Observe full recovery text and real quick-action hit targets."""
    observed = runner.driver.execute_script(
        """
        const conversation = document.querySelector('[data-pt-agent-conversation]');
        const warning = conversation.querySelector('[data-pt-agent-model-unavailable]');
        const within = (rect, bounds) => rect.left >= bounds.left - 1
          && rect.right <= bounds.right + 1 && rect.top >= bounds.top - 1
          && rect.bottom <= bounds.bottom + 1;
        const unclipped = (rect, element) => {
          const viewport = {left: 0, top: 0, right: innerWidth, bottom: innerHeight};
          if (!within(rect, viewport)) return false;
          for (let parent = element; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect();
            if (/(hidden|clip|auto|scroll)/.test(style.overflowX)
                && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) return false;
            if (/(hidden|clip|auto|scroll)/.test(style.overflowY)
                && (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)) return false;
          }
          return true;
        };
        const text = warning?.querySelector('[data-pt-agent-model-recovery-text]');
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        const lines = text ? [...range.getClientRects()] : [];
        const quickActions = [...conversation.querySelectorAll('[data-pt-agent-quick-action]')]
          .map(button => {
            const rect = button.getBoundingClientRect();
            const points = [[.5,.5],[.1,.5],[.9,.5],[.5,.1],[.5,.9]];
            return {
              text: button.innerText.trim(),
              bounds: {left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom},
              unclipped: unclipped(rect, button) && within(rect, conversation.getBoundingClientRect()),
              hit: points.every(([x,y]) => button.contains(document.elementFromPoint(
                rect.left + rect.width*x, rect.top + rect.height*y))),
            };
          });
        return {
          warning: {
            reason: warning?.dataset.ptAgentModelUnavailable,
            text: text?.textContent,
            lineCount: lines.length,
            readable: lines.length > 0 && lines.every(rect =>
              within(rect, warning.getBoundingClientRect()) && unclipped(rect, text)),
          },
          quickActions,
        };
        """
    )
    require(observed["warning"]["readable"], "full model recovery guidance is clipped")
    require(
        len(observed["quickActions"]) == 4
        and all(action["unclipped"] and action["hit"] for action in observed["quickActions"]),
        "quick actions are clipped or covered by another surface",
    )
    return observed


def wide(runner: AgentNativeJourney) -> dict[str, Any]:
    observed = resize(runner, 1440, "wide")
    require(
        len(observed["agentRails"]) == 1
        and observed["agentRails"][0]["state"] == "expanded"
        and len(observed["topicRails"]) == 1
        and observed["topicRails"][0]["state"] == "expanded"
        and observed["composerVisible"],
        "wide Native window does not expose roster, Topics and Chat",
    )
    capture_layout(runner, "layout-wide")
    return {
        "uiAction": "resize Native window to wide",
        "receiverAssertion": "roster, Topic rail and composer are visible",
        "topology": observed,
    }


def compact(runner: AgentNativeJourney) -> dict[str, Any]:
    observed = resize(runner, 880, "narrow")
    require(
        len(observed["agentRails"]) == 1
        and observed["agentRails"][0]["state"] == "collapsed"
        and len(observed["topicRails"]) == 1
        and observed["topicRails"][0]["state"] == "collapsed"
        and observed["composerVisible"],
        "compact Native window does not retain both collapsed rails",
    )
    capture_layout(runner, "layout-compact")
    compact_content = content_bounds(runner)
    runner.click_visible("[data-pt-agent-topics-expand]", "expand compact Topics")
    expanded = wait_until(
        lambda: (
            value if (value := topology(runner))["topicRails"][0]["state"] == "expanded"
            else None
        ),
        "expanded compact Topic rail",
    )
    require(expanded["composerVisible"], "compact rail expansion hides Chat")
    capture_layout(runner, "layout-compact-topics-expanded")
    expanded_content = content_bounds(runner)
    composer_selector = "[data-pt-agent-composer-input]"
    previous_draft = runner.driver.execute_script(
        "return document.querySelector(arguments[0]).value;", composer_selector,
    )
    for index, action in enumerate(expanded_content["quickActions"]):
        runner.click_visible(
            f"[data-pt-agent-quick-action]:nth-child({index + 1})",
            "fill composer from compact quick action",
        )
        wait_until(
            lambda action=action: runner.driver.execute_script(
                "return document.querySelector(arguments[0]).value === arguments[1];",
                composer_selector, action["text"],
            ),
            "quick action appears in the actual composer",
        )
    runner.set_input_value(composer_selector, previous_draft, "restore pre-layout composer draft")
    return {
        "uiAction": "resize Native window and expand Topic rail",
        "receiverAssertion": "compact rails retain Chat and Topics remain accessible",
        "topology": observed,
        "expandedTopology": expanded,
        "compactContent": compact_content,
        "expandedContent": expanded_content,
        "quickActionDraftsVerified": 4,
    }


def narrow(runner: AgentNativeJourney) -> dict[str, Any]:
    chat = resize(runner, 540, "ultra-narrow")
    require(
        not chat["agentRails"] and not chat["topicRails"] and chat["composerVisible"],
        "ultra-narrow window must initially expose Chat",
    )
    capture_layout(runner, "layout-narrow-chat")
    narrow_content = content_bounds(runner)
    runner.click_visible("[data-pt-agent-mobile-back]", "mobile Topic list")
    topics = wait_until(
        lambda: (
            value if (value := topology(runner))["mobileTopics"]
            and not value["composerVisible"] else None
        ),
        "full-height mobile Topic list",
    )
    capture_layout(runner, "layout-narrow-topics")
    runner.click_visible("[data-pt-agent-mobile-switch]", "mobile Agent drawer")
    drawer = wait_until(
        lambda: (
            value if (value := topology(runner))["drawer"]
            and value["drawer"][0]["left"] >= value["left"] - 1 else None
        ),
        "left Agent drawer",
    )
    require(
        drawer["drawer"][0]["width"] <= 320
        and bool(drawer["agentRails"]),
        "mobile Agent navigation is not a bounded left drawer",
    )
    capture_layout(runner, "layout-narrow-agent-drawer")
    menu_agent_id = runner.driver.execute_script(
        """
        const row = [...document.querySelectorAll('.ant-drawer [data-pt-agent-row]')]
          .find(element => element.getClientRects().length);
        return row?.dataset.ptAgentId ?? null;
        """
    )
    require(menu_agent_id, "mobile roster has no visible Agent row")
    menu_selector = f'.ant-drawer {runner.lifecycle_selector("menu", agent_id=menu_agent_id)}'
    runner.click_visible(menu_selector, "mobile Agent row menu")
    geometry = wait_until(lambda: runner.driver.execute_script(
        """
        const trigger = document.querySelector(arguments[0]);
        const menu = [...document.querySelectorAll('.ant-dropdown')]
          .find(element => element.getClientRects().length);
        if (!trigger || !menu) return null;
        const a = trigger.getBoundingClientRect(), b = menu.getBoundingClientRect();
        return {triggerY: a.y, menuY: b.y, left: b.left, right: b.right,
                viewport: document.documentElement.clientWidth};
        """, menu_selector,
    ), "mobile menu anchored to Agent row")
    require(abs(geometry["triggerY"] - geometry["menuY"]) < 100
            and geometry["left"] >= -1
            and geometry["right"] <= geometry["viewport"] + 1,
            "mobile Agent menu escaped its trigger or viewport")
    capture_layout(runner, "layout-narrow-agent-menu")
    runner.press_native_key(NativeKey.ESCAPE)
    runner.click_visible(".ant-drawer-close", "close Agent drawer")
    closed = wait_until(
        lambda: (
            value if not (value := topology(runner))["drawer"] else None
        ),
        "mobile drawer unmount",
    )
    require(closed["mobileTopics"], "closing drawer lost the Topic list")
    wait_until(lambda: runner.driver.execute_script(
        """
        return document.activeElement === document.querySelector(
          '[data-pt-agent-mobile-switch]');
        """
    ), "closed drawer restores focus to Switch Agent")
    capture_layout(runner, "layout-narrow-restored-focus")
    require(
        not any(value["horizontalOverflow"] for value in (chat, topics, drawer, closed)),
        "mobile navigation caused horizontal overflow",
    )
    return {
        "uiAction": "resize Native window, open Topics and left drawer, inspect row menu and close",
        "receiverAssertion": "menu stays anchored and closing restores Topics and trigger focus",
        "chat": chat, "topics": topics, "drawer": drawer, "closed": closed,
        "narrowContent": narrow_content,
        "menuGeometry": geometry,
        "operationIds": [
            "layout.mobile-chat", "layout.mobile-topic-list",
            "layout.mobile-left-drawer", "layout.mobile-no-bottom-sheet",
            "layout.mobile-menu-anchor", "layout.zero-horizontal-overflow",
            "layout.drawer.close-focus",
        ],
    }


def reduced_motion(
    runner: AgentNativeJourney, fixture: dict[str, str],
) -> dict[str, Any]:
    """Change the actual isolated Linux preference, never replace matchMedia."""
    from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner
    from tooling.acceptance.gates.agent.chat_conversation_scenarios import send_stop

    require(runner.runtime_binding is not None
            and runner.runtime_binding.cell_id == "desktop-linux-native",
            "reduced-motion scenario requires the declared isolated Linux cell")
    cell = NativeDesktopLinuxProvisioner()
    state = json.loads(cell.state_path.read_text())
    require(state["sourceCommit"] == runner.runtime_manifest["source"]["commit"],
            "motion preference target has different source identity")
    script = """
import json, os, pathlib, signal, sys
root = pathlib.Path('/workspace/run')
ready = json.loads((root / 'ready.json').read_text())
pid = int(ready['processes']['settings'])
if pid <= 0:
    raise ValueError('The original session has no XSettings process')
config = root / 'xsettings.conf'
lines = config.read_text().splitlines()
indices = [i for i, line in enumerate(lines) if line.startswith('Gtk/EnableAnimations ')]
if len(indices) != 1:
    raise ValueError('The original GTK animation setting is not unique')
index, = indices
if sys.argv[1] == 'set':
    value = sys.argv[2]
    if value not in ('0', '1'):
        raise ValueError('Invalid GTK animation preference')
    lines[index] = 'Gtk/EnableAnimations ' + value
    temporary = config.with_suffix('.tmp')
    temporary.write_text('\\n'.join(lines) + '\\n')
    temporary.replace(config)
    os.kill(pid, signal.SIGHUP)
print(lines[index].split()[1])
"""

    def preference(*args: str) -> str:
        return cell.transport.run_argv(
            ("docker", "exec", state["containerName"], "python3", "-c", script, *args),
            timeout=15, check=True,
        ).stdout.strip()

    previous = preference("get")
    observation = {"previous": previous}
    runner.dom_evidence["reducedMotionPreference"] = observation
    try:
        observation["requested"] = preference("set", "0")
        wait_until(lambda: runner.driver.execute_script(
            "return matchMedia('(prefers-reduced-motion: reduce)').matches;"
        ), "actual OS reduced-motion media preference")
        observation["webkitReducedMotion"] = True
        # Narrow navigation has its own complete Journey. Motion exercises
        # Send/Stop from the original desktop roster at its normal width.
        resize(runner, 1440, "wide")
        selected = runner.harness("getCoreLifecycleAgentState")["agent"]["id"]
        result = send_stop(runner, selected, fixture)
        capture_layout(runner, "layout-reduced-motion")
        result["osPreference"] = "Gtk/EnableAnimations=0"
        result["operationIds"] = ["motion.reduced"]
        return result
    finally:
        observation["restored"] = preference("set", previous)
