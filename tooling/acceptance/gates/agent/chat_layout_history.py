"""Long-history fixture and index Journey within the original Chat layout Suite."""

from __future__ import annotations

from contextlib import contextmanager
import os
import re
from typing import Any, Iterator

from tooling.acceptance.drivers.native import MouseAction, NativeKey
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
TRIGGER = '[data-action-id="conversation.index.list"]'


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


def hover_rail(runner: AgentNativeJourney, fraction: float) -> None:
    """Use the equipped isolated pointer and verify the real hit before moving."""
    require(runner.runtime_binding is not None and runner.tauri_driver is not None,
            "Index pointer requires the original Native runtime")
    pid = runner.tauri_driver.process_id
    require(pid is not None, "Index pointer has no process owner")
    adapter = runner.runtime_binding.native_adapter
    origin = adapter.content_origin(pid)
    require(origin is not None, "Index pointer requires its qualified content origin")
    point = runner.driver.execute_script(
        """
        const rail = document.querySelector(arguments[0]), r = rail.getBoundingClientRect();
        const x = r.left + r.width/2, y = r.top + r.height*arguments[1];
        return {x,y,hit:rail.contains(document.elementFromPoint(x,y))};
        """, RAIL, fraction,
    )
    require(point["hit"], "Index pointer target is covered or clipped")
    target = (origin[0] + point["x"], origin[1] + point["y"])
    stack = adapter.window_stack_at_point(target)
    require(not stack.error and stack.point_owned_by(pid), "Index pointer is outside its native window")
    adapter.post_mouse((MouseAction.MOVE,), target)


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
        return {ordinal:arguments[0],topError:delta,clampedEnd,focused:document.activeElement===target,
          mountedRows:scroll.querySelectorAll('[data-index]').length};
        """, ordinal,
    )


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

    mark("hover:middle")
    hover_rail(runner, .5)
    preview = wait_until(lambda: runner.driver.execute_script(
        """
        const p=document.querySelector('.pt-conversation-index-tooltip');
        const nav=document.querySelector('[data-pt-conversation-index]');
        if (!p) return null;
        const r=p.getBoundingClientRect(), rail=nav.querySelector('.pt-conversation-index-rail');
        const ticks=[...nav.querySelectorAll('.pt-conversation-index-tick')];
        return {text:p.textContent,ordinal:Number(rail.getAttribute('aria-valuenow')),
          ticks:ticks.length,lens:ticks.filter(t=>t.hasAttribute('data-lens')).length,
          within:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight};
        """
    ), "real magnifier preview")
    require(preview["within"] and 0 < preview["lens"] < preview["ticks"] <= 64,
            "Magnifier preview or bounded tick rail is invalid")
    require("Task " in preview["text"] and "Reply " in preview["text"],
            "Magnifier lost original prompt or reply preview")
    capture("task-index-lens")
    mark("locate:middle")
    runner.click_visible(RAIL, "locate middle task from magnified rail")
    try:
        middle = wait_until(lambda: destination(runner, preview["ordinal"]),
                            "middle task aligns to the original request", timeout=15)
    except Exception:
        runner.dom_evidence["conversationIndexDestinationFailure"] = runner.driver.execute_script(
            "return window.__ptIndexDestinationProbe;"
        )
        capture("task-index-destination-failure")
        raise
    capture("task-index-middle")
    jumps = [middle]
    for key, ordinal in [(NativeKey.HOME, 1), (NativeKey.END, TASK_COUNT)] * 3:
        mark(f"locate:{ordinal}")
        runner.driver.execute_script("document.querySelector(arguments[0]).focus();", RAIL)
        runner.press_native_key(key)
        runner.press_native_key(NativeKey.ENTER)
        found = wait_until(lambda: destination(runner, ordinal), "exact variable-height destination",
                           timeout=15)
        require(found["focused"] and found["mountedRows"] < 40,
                "Task navigation lost destination focus or mounted the entire history")
        jumps.append(found)
    capture("task-index-last")
    mark("list:open")
    runner.driver.execute_script("document.querySelector(arguments[0]).focus();", TRIGGER)
    runner.press_native_key(NativeKey.ENTER)
    runner.wait_visible_element(".pt-conversation-index-list [role=listbox]", "keyboard task list")
    runner.press_native_key(NativeKey.HOME)
    selected = runner.driver.execute_script(
        """
        const l=document.querySelector('.pt-conversation-index-list [role=listbox]');
        const row=document.getElementById(l.getAttribute('aria-activedescendant'));
        return {text:row?.textContent,count:l.querySelectorAll('[role=option]').length,
          focused:document.activeElement===l};
        """
    )
    require(selected["focused"] and "Task 1:" in selected["text"] and selected["count"] < 20,
            "Keyboard task list is not bounded or lost selection")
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
              count:list.querySelectorAll('[role=option]').length,
              focused:document.activeElement===list,visible:true};
            """, ordinal,
        ), "native keyboard scroll reveals the selected original task", timeout=15)
        require(scrolled["focused"] and scrolled["count"] < 20
                and (scrolled["scrollTop"] > 0 if ordinal == TASK_COUNT else scrolled["scrollTop"] < 1),
                "Task list scrolling lost focus, visibility or bounded rendering")
        list_scrolls.append(scrolled)
        capture(f"task-index-scroll-{ordinal}-{len(list_scrolls)}")
    mark("list:select")
    runner.press_native_key(NativeKey.ENTER)
    first = wait_until(lambda: destination(runner, 1), "list restores original task focus", timeout=15)
    require(first["focused"], "Closing task list stole destination focus")
    phase("window-resize")
    resize(runner, 540, "ultra-narrow")
    phase("interaction")
    hover_rail(runner, .98)
    wait_until(lambda: runner.driver.execute_script(
        """
        const p=document.querySelector('.pt-conversation-index-tooltip');
        if (!p) return false;const r=p.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;
        """
    ), "narrow magnifier remains within the viewport")
    capture("task-index-narrow-lens")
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
    visuals = history_visuals(runner, hover_rail)
    return {
        "uiAction": "magnify, select and repeatedly locate original history tasks",
        "receiverAssertion": f"{TASK_COUNT} tasks retain their original prompt, preview, aligned focus and bounded rendering",
        "operationIds": ["conversation.index.list", "conversation.index.lens",
                         "conversation.index.locate", "conversation.index.bounded"],
        "history": fixture, "preview": preview, "list": selected,
        "listScrolls": list_scrolls, "jumps": jumps,
        "frameTiming": performance, "visuals": visuals,
    }
