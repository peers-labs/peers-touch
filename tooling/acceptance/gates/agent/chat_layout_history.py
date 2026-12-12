"""Long-history fixture and index Journey within the original Chat layout Suite."""

from __future__ import annotations

from contextlib import contextmanager
import hashlib
import os
import re
from typing import Any, Iterator

from tooling.acceptance.drivers.native import NativeKey
from tooling.acceptance.gates.agent.chat_layout_scenarios import capture_layout, resize, topology
from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic, topic
from tooling.acceptance.gates.agent.chat_layout_visual import history_visuals
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until
from tooling.acceptance.provisioners.remote_source_identity import reviewed_remote_transport


# OpenCode's web navigation regressions use 45/80 turns and its virtualizer
# fixture uses 100 rows. Exercise a comparable history without imposing an
# arbitrary thousand-task product requirement.
TASK_COUNT = 100
RAIL = ".pt-conversation-index-rail"
LIST = ".pt-conversation-index-list [role=listbox]"


def literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


@contextmanager
def history_fixture(runner: AgentNativeJourney) -> Iterator[dict[str, Any]]:
    """Seed only a new run-owned Topic; messages still load through Station/cache."""
    require(bool(os.environ.get("PT_ACCEPTANCE_RUN_ID")),
            "History fixture requires the original run identity")
    selected = runner.harness("getCoreLifecycleAgentState")
    agent_id = selected["agent"]["id"]
    original_topic = selected["selectedConversationKey"]
    transport, deployment = reviewed_remote_transport(runner.profile_env["PT_STATION_DEPLOY_ENV"])
    project = deployment.get("PT_ACCEPTANCE_COMPOSE_PROJECT", "")
    require(deployment.get("PT_ACCEPTANCE_DISPOSABLE") == "1"
            and re.fullmatch(r"[a-z0-9][a-z0-9_-]*", project) is not None,
            "History fixture requires the reviewed disposable Station")

    def sql(statement: str) -> str:
        return transport.run_argv(
            ["docker", "exec", "-i", f"{project}-postgres-1", "sh", "-c",
             'exec psql -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
            input_text=statement + "\n", timeout=30, check=True,
        ).stdout.strip()

    created = runner.invoke_readback_command("agent_conversation_create", {
        "agent_id": agent_id,
        "title": f"Task index {runner.runtime_manifest['runId']}",
    })["conversation"]
    topic_id = str(created["conversation_id"])
    require(re.fullmatch(r"[A-Za-z0-9_-]{1,36}", topic_id) is not None,
            "History fixture Topic identity is invalid")
    fixture = {"topicId": topic_id, "agentId": agent_id, "taskCount": TASK_COUNT,
               "evidenceRole": "supporting-profile-fixture"}
    runner.dom_evidence["conversationIndexFixture"] = fixture
    try:
        require(sql(
            "SELECT count(*) FROM agent_conversations WHERE "
            f"id={literal(topic_id)} AND agent_id={literal(agent_id)} "
            f"AND actor_ptid={literal(runner.actor_ptid)};"
        ) == "1", "History fixture Topic is not owned by this Suite actor")
        require(sql(f"SELECT count(*) FROM agent_messages WHERE conversation_id={literal(topic_id)};")
                == "0", "History fixture must begin with an empty Topic")
        sql(
            "BEGIN;\n"
            "INSERT INTO agent_messages "
            "(id,conversation_id,role,status,content,seq,parent_message_id,created_at,updated_at) "
            f"SELECT md5({literal(topic_id)} || ':' || n::text),{literal(topic_id)},"
            "CASE WHEN n%2=1 THEN 'user' ELSE 'assistant' END,'completed',"
            "CASE WHEN n%2=1 THEN 'Task ' || ((n+1)/2)::text || ': inspect original request — ' || "
            "repeat('保留原始任务内容与定位；',1+(n%5)) "
            "ELSE 'Reply ' || (n/2)::text || E'\\n\\n' || "
            "repeat(E'Variable-height reply keeps its original content.\\n\\n',1+(n%7)) END,"
            f"n,CASE WHEN n=1 THEN NULL ELSE md5({literal(topic_id)} || ':' || (n-1)::text) END,"
            "now()+n*interval '1 millisecond',now()+n*interval '1 millisecond' "
            f"FROM generate_series(1,{TASK_COUNT * 2}) AS n;\nCOMMIT;"
        )
        fixture["persistedMessages"] = int(sql(
            f"SELECT count(*) FROM agent_messages WHERE conversation_id={literal(topic_id)};"
        ))
        require(fixture["persistedMessages"] == TASK_COUNT * 2, "History fixture is incomplete")
        runner.harness("reconcileChatSuiteTopicProjection")
        select_topic(runner, topic_id)
        wait_until(lambda: runner.driver.execute_script(
            "return document.querySelector('[data-pt-conversation-index]')?.dataset.count === arguments[0];",
            str(TASK_COUNT),
        ), "all original history tasks loaded through the production cache", timeout=120)
        yield fixture
    finally:
        try:
            if original_topic:
                resize(runner, 1440, "wide")
                if topology(runner)["topicRails"][0]["state"] == "collapsed":
                    runner.click_visible("[data-pt-agent-topics-expand]", "restore expanded Topics")
                runner.harness("reconcileChatSuiteTopicProjection")
                select_topic(runner, original_topic)
        finally:
            current = topic(runner, topic_id)
            runner.invoke_readback_command("agent_conversation_delete_batch", {
                "targets": [{"conversation_id": topic_id, "expected_version": int(current["version"])}],
            })
            # Product deletion retains history. Erase only this fixture's inserted
            # rows after its Topic is tombstoned; never change deletion semantics.
            sql(
                "DELETE FROM agent_messages WHERE "
                f"conversation_id={literal(topic_id)} AND EXISTS "
                "(SELECT 1 FROM agent_conversations WHERE "
                f"id={literal(topic_id)} AND actor_ptid={literal(runner.actor_ptid)} "
                "AND status='deleted');"
            )
            fixture["cleanup"] = {
                "topicDeleted": topic(runner, topic_id)["status"] == "deleted",
                "messagesRemoved": sql(
                    f"SELECT count(*) FROM agent_messages WHERE conversation_id={literal(topic_id)};"
                ) == "0",
            }
            require(all(fixture["cleanup"].values()), "History fixture was not fully released")
            runner.harness("reconcileChatSuiteTopicProjection")


def open_index(runner: AgentNativeJourney) -> None:
    """Click the dot rail to open the stable choice card (click-to-select)."""
    runner.click_visible(RAIL, "open the task index choice card")
    runner.wait_visible_element(LIST, "task index choice card")
    wait_until(lambda: runner.driver.execute_script(
        "const list=document.querySelector(arguments[0]);"
        "return !!list && document.activeElement===list;",
        LIST,
    ), "choice card listbox owns focus after open", timeout=5)


def destination(runner: AgentNativeJourney, ordinal: int) -> dict[str, Any] | None:
    return runner.driver.execute_script(
        """
        const target = document.querySelector('[data-pt-agent-locator-target]');
        const message = target?.querySelector('[data-pt-agent-message="user"]');
        const active = document.activeElement;
        window.__ptIndexDestinationProbe = {ordinal:arguments[0],targetPresent:!!target,
          requestMatches:!!message?.textContent.includes(`Task ${arguments[0]}:`),
          focused:active===target,activeTag:active?.tagName,
          activeIndex:active?.getAttribute('data-index'),
          located:target?.hasAttribute('data-located')??false};
        if (!target || !message?.textContent.includes(`Task ${arguments[0]}:`)) return null;
        const scroll = target.parentElement.parentElement.parentElement;
        const r = target.getBoundingClientRect(), s = scroll.getBoundingClientRect();
        const delta = r.top-s.top;
        const end=Math.max(0,scroll.scrollHeight-scroll.clientHeight);
        const clampedEnd=Math.abs(scroll.scrollTop-end)<3 && delta>=-1
          && r.bottom<=s.bottom+1;
        Object.assign(window.__ptIndexDestinationProbe,{topError:delta,clampedEnd,
          scrollTop:scroll.scrollTop,end});
        if ((Math.abs(delta)>3 && !clampedEnd) || !target.hasAttribute('data-located')
            || document.activeElement!==target) return null;
        if (message.getAttribute('data-pt-agent-message-id')!==arguments[1]) return null;
        return {ordinal:arguments[0],messageId:arguments[1],topError:delta,clampedEnd,focused:document.activeElement===target,
          mountedRows:scroll.querySelectorAll('[data-index]').length};
        """, ordinal, hashlib.md5(
            f"{runner.dom_evidence['conversationIndexFixture']['topicId']}:{ordinal * 2 - 1}".encode()
        ).hexdigest(),
    )


def validate_destination(found: dict[str, Any]) -> None:
    require(found["focused"] and found["mountedRows"] < 40,
            "Task navigation lost destination focus or mounted the entire history")


def keyboard_list_selection(runner: AgentNativeJourney) -> dict[str, Any]:
    runner.driver.execute_script("document.querySelector(arguments[0]).focus();", RAIL)
    runner.press_native_key(NativeKey.ARROW_DOWN)
    runner.wait_visible_element(LIST, "keyboard opens the same request list")
    wait_until(lambda: runner.driver.execute_script(
        "const list=document.querySelector(arguments[0]);"
        "return !!list && document.activeElement===list;",
        LIST,
    ), "Keyboard task list did not receive product-owned focus", timeout=5)
    runner.press_native_key(NativeKey.HOME)
    selected = runner.driver.execute_script(
        """
        const l=document.querySelector('.pt-conversation-index-list [role=listbox]');
        const row=document.getElementById(l.getAttribute('aria-activedescendant'));
        return {text:row?.textContent,count:l.querySelectorAll('[role=option]').length,
          focused:document.activeElement===l};
        """
    )
    require(selected["focused"] and "Task 1:" in selected["text"]
            and selected["count"] == TASK_COUNT,
            "Keyboard task list lost selection or did not list every task")
    return selected


def conversation_index(runner: AgentNativeJourney, fixture: dict[str, Any]) -> dict[str, Any]:
    resize(runner, 1440, "wide")
    runner.driver.execute_script(
        """
        const probe={frames:[],last:performance.now(),phase:'interaction',
          lastPhase:'interaction',running:true,frame:null,
          timeOrigin:performance.timeOrigin,actions:[],mounts:[]};
        const root=document.querySelector('[data-pt-agent-conversation] [data-index]')?.parentElement;
        if(root){
          probe.mountObserver=new MutationObserver(records=>{
            if(probe.mounts.length>=1024) return;
            const indices=nodes=>[...nodes].filter(node=>node instanceof Element
              && node.hasAttribute('data-index')).map(node=>Number(node.getAttribute('data-index')));
            const added=records.flatMap(record=>indices(record.addedNodes));
            const removed=records.flatMap(record=>indices(record.removedNodes));
            if(added.length || removed.length) probe.mounts.push({
              at:performance.now(),added,removed,
              mounted:[...root.children].filter(node=>node.hasAttribute('data-index'))
                .map(node=>Number(node.getAttribute('data-index'))),
            });
          });
          probe.mountObserver.observe(root,{childList:true});
        }
        const sample=now=>{
          if (!probe.running) return;
          if(probe.frames.length<8192) probe.frames.push({duration:now-probe.last,
            phase:probe.lastPhase===probe.phase?probe.phase:'phase-transition',at:now});
          probe.last=now;probe.lastPhase=probe.phase;probe.frame=requestAnimationFrame(sample);
        };
        probe.frame=requestAnimationFrame(sample);
        window.__ptIndexFrameProbe=probe;
        """
    )

    def phase(value: str) -> None:
        runner.driver.execute_script("window.__ptIndexFrameProbe.phase=arguments[0];", value)

    def mark(action: str) -> None:
        runner.driver.execute_script(
            "const p=window.__ptIndexFrameProbe;"
            "p.actions.push({action:arguments[0],at:performance.now()});", action,
        )

    def capture(name: str) -> None:
        mark(f"capture:{name}")
        phase("screenshot")
        capture_layout(runner, name)
        phase("interaction")

    mark("open:index")
    open_index(runner)
    capture("task-index-reveal")
    preview = runner.driver.execute_script(
        """
        const p=document.querySelector('.pt-conversation-index-list');
        const nav=document.querySelector('[data-pt-conversation-index]');
        if (!p) return null;
        const r=p.getBoundingClientRect(), rail=nav.querySelector('.pt-conversation-index-rail');
        const ticks=[...nav.querySelectorAll('.pt-conversation-index-tick')];
        const dots=[...nav.querySelectorAll('.pt-conversation-index-dot')];
        const menu=p.querySelector('.pt-conversation-index-menu') || p;
        return {text:p.textContent,activeTarget:rail.dataset.ptConversationIndexTarget,
          count:Number(nav.dataset.count),
          ticks:ticks.length,dotHeights:dots.map(t=>t.offsetHeight),
          scrollable:menu.scrollHeight>menu.clientHeight+1,
          rows:[...p.querySelectorAll('[role=option]')].map(row=>({
            height:row.getBoundingClientRect().height,layoutHeight:row.offsetHeight,
            id:row.getAttribute('data-pt-conversation-index-item'),title:row.title})),
          obsolete:!!document.querySelector('.pt-conversation-index-tooltip,[data-action-id="conversation.index.list"]'),
          within:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight};
        """
    )
    require(preview and preview["within"] and preview["ticks"] == preview["count"] > 0
            and all(abs(height - 4) <= .5 for height in preview["dotHeights"])
            and not preview["obsolete"], "Compact request rail or revealed list is invalid")
    # The click card renders every task in one native scroll list (no hover
    # scrub window); each row keeps the fixed 34px geometry.
    require("Task " in preview["text"] and len(preview["rows"]) == preview["count"]
            and preview["scrollable"]
            and all(row["id"] and row["title"] and abs(row["height"] - 34) <= .5
                    and abs(row["layoutHeight"] - 34) <= .5 for row in preview["rows"]),
            "Choice list lost original requests, scrollability or 34px geometry")
    runner.driver.execute_script("document.querySelector(arguments[0]).focus();", LIST)
    runner.press_native_key(NativeKey.HOME)
    for _ in range(TASK_COUNT // 2 - 1):
        runner.press_native_key(NativeKey.ARROW_DOWN)
    middle_id = hashlib.md5(f"{fixture['topicId']}:{TASK_COUNT - 1}".encode()).hexdigest()
    wait_until(lambda: runner.driver.execute_script(
        "const row=document.querySelector('[data-pt-conversation-index-item=\"'+arguments[0]+'\"]');"
        "return row?.getAttribute('aria-selected')==='true';",
        middle_id,
    ), "keyboard cursor lands on the exact middle request")
    preview["ordinal"] = TASK_COUNT // 2
    mark("locate:middle")
    runner.click_visible(
        f'[data-pt-conversation-index-item="{middle_id}"]', "locate the original middle request",
    )
    try:
        middle = wait_until(lambda: destination(runner, preview["ordinal"]),
                            "middle task aligns to the original request", timeout=15)
    except Exception:
        runner.dom_evidence["conversationIndexDestinationFailure"] = runner.driver.execute_script(
            "return window.__ptIndexDestinationProbe;"
        )
        capture("task-index-destination-failure")
        raise
    validate_destination(middle)
    capture("task-index-middle")
    jumps = [middle]
    for key, ordinal in [(NativeKey.HOME, 1), (NativeKey.END, TASK_COUNT)] * 3:
        mark(f"locate:{ordinal}")
        open_index(runner)
        runner.driver.execute_script("document.querySelector(arguments[0]).focus();", LIST)
        runner.press_native_key(key)
        wait_until(lambda: runner.driver.execute_script(
            """
            const list=document.querySelector(arguments[0]);
            const row=list && document.getElementById(list.getAttribute('aria-activedescendant'));
            return !!row && row.textContent.includes(`Task ${arguments[1]}:`);
            """, LIST, ordinal,
        ), f"card cursor reaches Task {ordinal}")
        runner.press_native_key(NativeKey.ENTER)
        found = wait_until(lambda: destination(runner, ordinal), "exact variable-height destination",
                           timeout=15)
        validate_destination(found)
        jumps.append(found)
    capture("task-index-last")
    mark("list:open")
    selected = keyboard_list_selection(runner)
    capture("task-index-list")
    list_scrolls = []
    for key, ordinal in [(NativeKey.END, TASK_COUNT), (NativeKey.HOME, 1)] * 3:
        mark(f"list:scroll:{ordinal}")
        runner.press_native_key(key)
        scrolled = wait_until(lambda: runner.driver.execute_script(
            """
            const list=document.querySelector('.pt-conversation-index-list [role=listbox]');
            const row=list && document.getElementById(list.getAttribute('aria-activedescendant'));
            if (!row?.textContent.includes(`Task ${arguments[0]}:`)) return null;
            const r=row.getBoundingClientRect(), viewport=list.getBoundingClientRect();
            if (r.top<viewport.top-1 || r.bottom>viewport.bottom+1) return null;
            return {ordinal:arguments[0],scrollTop:list.scrollTop,
              transform:getComputedStyle(list.firstElementChild || list).transform,
              count:list.querySelectorAll('[role=option]').length,
              focused:document.activeElement===list,visible:true};
            """, ordinal,
        ), "native keyboard scroll reveals the selected original task", timeout=15)
        # The choice card is a native scroll list; the behavioral contract is
        # listbox focus, every task mounted, and the cursor row visible.
        require(scrolled["focused"] and scrolled["count"] == TASK_COUNT and scrolled["visible"],
                "Task list navigation lost focus, completeness or visibility")
        list_scrolls.append(scrolled)
        capture(f"task-index-scroll-{ordinal}-{len(list_scrolls)}")
    mark("list:select")
    runner.press_native_key(NativeKey.ENTER)
    first = wait_until(lambda: destination(runner, 1), "list restores original task focus", timeout=15)
    require(first["focused"], "Closing task list stole destination focus")
    phase("window-resize")
    resize(runner, 540, "ultra-narrow")
    phase("interaction")
    open_index(runner)
    wait_until(lambda: runner.driver.execute_script(
        """
        const p=document.querySelector('.pt-conversation-index-list');
        if (!p) return false;const r=p.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;
        """
    ), "narrow request list remains within the viewport")
    capture("task-index-narrow-list")
    runner.press_native_key(NativeKey.ESCAPE)
    wait_until(lambda: runner.driver.execute_script(
        "return !document.querySelector('.pt-conversation-index-list');",
    ), "narrow choice card closes before the theme review")
    phase("window-resize")
    resize(runner, 1440, "wide")
    performance = runner.driver.execute_script(
        """
        const p=window.__ptIndexFrameProbe;
        p.running=false;cancelAnimationFrame(p.frame);
        p.mountObserver?.disconnect();
        const frames=p.frames.filter(f=>f.phase==='interaction').map(f=>f.duration).sort((a,b)=>a-b);
        const phases=[...new Set(p.frames.map(f=>f.phase))].map(phase=>{
          const values=p.frames.filter(f=>f.phase===phase).map(f=>f.duration).sort((a,b)=>a-b);
          return {phase,samples:values.length,p95:values[Math.floor(values.length*.95)],
            maximum:values[values.length-1]};
        });
        delete window.__ptIndexFrameProbe;
        return {samples:frames.length,p95:frames[Math.floor(frames.length*.95)],
          maximum:frames[frames.length-1],phases,frames:p.frames,
          diagnostics:{timeOrigin:p.timeOrigin,actions:p.actions,mounts:p.mounts}};
        """
    )
    runner.dom_evidence["conversationIndexPerformance"] = performance
    require(performance["samples"] >= 30 and performance["p95"] < 80
            and performance["maximum"] < 250,
            "Task index interaction stalled the Native rendering loop")
    visuals = history_visuals(runner, open_index)
    return {
        "uiAction": "click to open, select and repeatedly locate original history requests",
        "receiverAssertion": f"{TASK_COUNT} tasks retain original request identity, aligned focus and a scrollable choice list",
        "operationIds": ["conversation.index.list", "conversation.index.reveal",
                         "conversation.index.locate", "conversation.index.scroll"],
        "history": fixture, "preview": preview, "list": selected,
        "listScrolls": list_scrolls, "jumps": jumps,
        "frameTiming": performance, "visuals": visuals,
    }
