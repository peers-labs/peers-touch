"""U05 native fixture: emit and run one fixed purchasing verification recipe."""

from __future__ import annotations

import json
import os
import re
import secrets
import shlex
from pathlib import Path

from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    WRITE_TOOL, _sha256, prepare_artifact_workspace, _stage_workspace, _native_file_bytes,
    ARTIFACT_VIEW, _artifact_rows, _save_download, _native_download_target, _native_file_exists,
)
from tooling.acceptance.gates.agent.workspace_read_journey import (
    COMPOSER, DENIAL, DESKTOP_OWNER, FAILED, SEND, SUCCEEDED, TERMINAL, WORKSPACE,
    _has_file_bytes, _read_result, _send_and_read, _workspace_ref,
)


SHELL_TOOL = "local_shell_exec"
SHELL_CAPABILITY = "shell.allowlist"
MANUAL, AUTO, WAITING_APPROVAL, DENIED = 1, 3, 2, 4
COMMAND = ["--no-print-directory", "-f", "verify.mk", "verify"]
RECIPE = (
    ".PHONY: verify\n"
    "verify:\n"
    "\t@python3 -c 'import csv; rows = list(csv.reader(open(\"items.csv\")))[1:]; "
    "total = sum(int(q) * float(p) for _, q, p in rows); "
    "assert len(rows) == 3 and total == 45; print(format(total, \".2f\"))'\n"
)
INPUTS = "item,qty,unit\npaper,2,12.50\npens,3,4.00\nfolders,1,8.00\n"
PAUSE_RECIPE = (
    ".PHONY: verify\n"
    "verify:\n"
    "\t@touch .verify-dispatched; for tick in $$(seq 1 120); do "
    "test ! -f .verify-release || exit 0; sleep 0.5; done; exit 1\n"
)


def _calls(turn):
    return turn["readback"]["diagnostics"]["replay"]["toolCalls"]


def _arguments(call):
    raw = call.get("redactedArguments")
    return json.loads(raw) if isinstance(raw, str) else raw


def _shell_schema():
    # Station stores a digest of the exact registered model-facing schema in
    # the operated manifest. The runner attests the live Station source.
    source = Path(__file__).resolve().parents[4] / "packages/agent-tool-contracts/catalog.json"
    catalog = json.loads(source.read_text(encoding="utf-8"))
    definition, = [item for item in catalog["tools"] if item["name"] == SHELL_TOOL]
    schema = definition["schema"]
    encoded = json.dumps(schema, separators=(",", ":"), ensure_ascii=False).encode()
    return schema, f"inline-sha256:{_sha256(encoded)}"


def _matches_shell_command(call, command, args):
    arguments = _arguments(call)
    if (not isinstance(arguments, dict) or arguments.get("command") != command
            or arguments.get("args") != args
            or set(arguments) - {"command", "args", "timeout_ms"}):
        return False
    if "timeout_ms" not in arguments:
        return True
    timeout = arguments["timeout_ms"]
    limits = _shell_schema()[0]["properties"]["timeout_ms"]
    return type(timeout) is int and limits["minimum"] <= timeout <= limits["maximum"]


def _turn_evidence(runner, turn, *, timeout=None):
    payload = {
        "turnId": turn["turnId"], "conversationId": turn["conversationId"],
    }
    if timeout is None:
        return runner.harness("getFoundationTurnEvidence", payload)
    return runner.harness("getFoundationTurnEvidence", payload, timeout=timeout)


def _read_calls(runner, turn):
    return _turn_evidence(runner, turn)["diagnostics"]["replay"]["toolCalls"]


def _start_turn(runner, prompt, wait_until):
    previous = (runner.runtime_snapshot().get("operation") or {}).get("turnId") or ""
    runner.set_input_value(COMPOSER, prompt, "workspace command request")
    runner.journey_evidence["requestStarted"] = True
    runner.click_visible(SEND, "send workspace command request")

    def owned_turn():
        current = runner.runtime_snapshot().get("operation") or {}
        return current if current.get("turnId") not in {"", None, previous} else None

    return wait_until(owned_turn, "actual workspace command turn")


def _wait_terminal(runner, turn, wait_until):
    def terminal():
        operation = runner.runtime_snapshot().get("operation") or {}
        return operation.get("turnId") == turn["turnId"] and operation.get("runState") in TERMINAL
    wait_until(terminal, "workspace command turn settles")


def _decision(runner, call, action):
    item = f'[data-pt-agent-tool-call="{call["toolCallId"]}"]'
    toggle = runner.driver.find_elements("css selector", f"{item} [data-pt-agent-tool-call-toggle]")
    if toggle and toggle[0].get_attribute("aria-expanded") == "false":
        runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", toggle[0])
        runner.click_visible(f"{item} [data-pt-agent-tool-call-toggle]", "expand command details")
    runner.driver.execute_script(
        "document.querySelector(arguments[0])?.scrollIntoView({block:'center'})", item,
    )
    attr = ('data-pt-agent-tool-decision="approve"' if action == "approve"
            else 'data-pt-agent-tool-recovery="continue-without-tool"')
    selector = f'{item} [{attr}]:enabled'
    runner.wait_visible_element(selector, f"native command decision: {action}")
    return selector


def _verify_tool_card_motion(runner, item, require):
    motion = runner.driver.execute_async_script(
        """
        const done = arguments[arguments.length - 1];
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const row = document.querySelector(arguments[0]);
        const toggle = row?.querySelector('[data-pt-agent-tool-call-toggle]');
        const group = row?.closest('[data-pt-agent-tool-call-group]')
          ?.querySelector('[data-pt-agent-tool-call-group-toggle]');
        const panelOf = button => document.getElementById(button.getAttribute('aria-controls'));
        const height = element => element.getBoundingClientRect().height;
        (async () => {
          if (!toggle || !group || !panelOf(toggle) || !panelOf(group)) throw Error('Missing disclosure');
          const panel = panelOf(toggle);
          const message = row.closest('[data-pt-agent-message="assistant"]');
          const diag = message?.querySelector('.sc-diag');
          const groupRoot = row.closest('[data-pt-agent-tool-call-group]');
          const name = row.querySelector('.ptc-agent-tool-call-name');
          const x = element => element?.getBoundingClientRect().left;
          const visual = {
            authorX: x(message?.querySelector('.sc-assistant-message__name')),
            diagnosticX: x(diag?.querySelector('.sc-diag__title')),
            toolX: x(name), bodyX: x(row.querySelector('.ptc-agent-tool-call-body')),
            singleDisclosure: group === toggle,
            groupBorder: getComputedStyle(groupRoot).borderTopWidth,
            groupBackground: getComputedStyle(groupRoot).backgroundColor,
            diagnosticBorder: diag ? getComputedStyle(diag).borderTopWidth : null,
            outcomeBackground: getComputedStyle(row.querySelector('.ptc-agent-tool-call-status')).backgroundColor,
          };
          const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
          let scroller = toggle.parentElement;
          while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
            scroller = scroller.parentElement;
          }
          const scroll = () => scroller ? {
            top: scroller.scrollTop, max: scroller.scrollHeight - scroller.clientHeight,
          } : null;
          const full = height(panel);
          const anchor = toggle.getBoundingClientRect().top;
          const scrollBefore = scroll();
          toggle.click();
          await frame();
          const closedIntent = toggle.getAttribute('aria-expanded') === 'false' && panel.inert;
          const closedAnimations = panel.getAnimations().length;
          const started = performance.now();
          let middle = height(panel);
          while (!reduced && middle >= full - 1 && performance.now() - started < 180) {
            await frame();
            middle = height(panel);
          }
          toggle.click();
          await frame();
          const reopenedIntent = toggle.getAttribute('aria-expanded') === 'true' && !panel.inert;
          const afterReverse = height(panel);
          await Promise.allSettled(panel.getAnimations().map(animation => animation.finished));
          const settlement = [];
          const settleStarted = performance.now();
          while (performance.now() - settleStarted < 1500) {
            await frame();
            settlement.push({
              height: height(panel), anchor: toggle.getBoundingClientRect().top,
              scroll: scroll(),
            });
            const last = settlement.slice(-4);
            if (last.length === 4 && last.every(value =>
              Math.abs(value.height - full) <= 2
              && value.anchor === last[0].anchor
              && value.scroll?.top === last[0].scroll?.top
              && value.scroll?.max === last[0].scroll?.max)) break;
          }
          const restored = height(panel);
          const anchorDelta = toggle.getBoundingClientRect().top - anchor;
          const scrollAfterReverse = scroll();
          toggle.focus({ preventScroll: true });
          group.click();
          await frame();
          const focusReturned = document.activeElement === group && panelOf(group).inert;
          group.click();
          await Promise.allSettled(panelOf(group).getAnimations().map(animation => animation.finished));
          await frame();
          done({full, middle, afterReverse, restored, reduced, closedIntent, closedAnimations, reopenedIntent,
            anchorDelta, scrollBefore, scrollAfterReverse, settlement, focusReturned, visual,
            toolGroupRestored: group.getAttribute('aria-expanded') === 'true'});
        })().catch(error => done({ error: String(error) }));
        """,
        item,
    )
    runner.dom_evidence["toolCardMotion"] = motion
    if os.environ.get("PT_TOOLCARD_REDUCED_MOTION") == "1":
        require(motion.get("reduced") is True and motion.get("closedAnimations") == 0,
                f"Native WebView must consume the real disabled-animation preference: {motion}")
    visual = motion.get("visual") or {}
    require(visual.get("singleDisclosure") and visual.get("groupBorder") == "0px"
            and visual.get("diagnosticBorder") == "0px"
            and visual.get("groupBackground") == visual.get("outcomeBackground") == "rgba(0, 0, 0, 0)"
            and all(isinstance(visual.get(key), (int, float)) for key in ("authorX", "diagnosticX", "toolX", "bodyX"))
            and max(visual[key] for key in ("authorX", "diagnosticX", "toolX", "bodyX"))
            - min(visual[key] for key in ("authorX", "diagnosticX", "toolX", "bodyX")) <= 1,
            f"Tool diagnostics and content must share an unboxed reading column: {visual}")
    require("error" not in motion and motion["closedIntent"] and motion["reopenedIntent"]
            and motion["focusReturned"] and motion["toolGroupRestored"]
            and abs(motion["restored"] - motion["full"]) <= 2
            and abs(motion["anchorDelta"]) <= 2,
            f"Tool card must restore geometry, focus and reading position: {motion}")
    require((motion["reduced"] and motion["middle"] <= 1) or (
        1 < motion["middle"] < motion["full"] - 1
        and motion["afterReverse"] >= motion["middle"] - 3
        and motion["afterReverse"] > 1
    ), f"Rapid reversal must continue from the visible disclosure height: {motion}")
    runner.assertions.append({"id": "tool-card-native-motion-reversal", "status": "pass"})


def _execute_proven_recipe(runner, workspace, device_id, wait_until, require):
    recipe = workspace / "verify.mk"
    turn = _send_and_read(
        runner,
        "Use local_shell_exec exactly once with command make and args "
        f"{json.dumps(COMMAND)}. This is the validation script just written and reviewed. "
        "Do not write files or call other tools. Report the actual stdout and exit code in plain text, "
        "as 'stdout 45.00; exit 0' if the result reports those values. Do not use Markdown.",
        "run-verification", wait_until, require, terminal_timeout=180,
    )
    calls = _calls(turn)
    require(turn["state"] == "completed" and len(calls) == 1, "Expected one completed verification")
    call, = calls
    require(
        call["toolName"] == SHELL_TOOL and call["status"] == SUCCEEDED
        and call["executionOwner"] == DESKTOP_OWNER and call["targetDeviceId"] == device_id
        and bool(call["dispatchCommittedAt"]) and bool(call["sideEffectReceiptId"])
        and _matches_shell_command(call, "make", COMMAND),
        "Expected a real device dispatch and side effect receipt for the allowlisted shell",
    )
    result = json.loads(call["result"])
    output = result["output"]
    require(
        result["audit"]["shellAccess"] == "full"
        and output["command"] == "make" and output["args"] == COMMAND
        and output["cwd"] == _workspace_ref(workspace, runner.actor_ptid, device_id, SHELL_CAPABILITY)
        and output["exit_code"] == 0 and output["stdout"] == "45.00\n"
        and output["stderr"] == "" and not output["timed_out"]
        and _native_file_bytes(runner, recipe).decode("utf-8") == RECIPE
        and _native_file_bytes(runner, workspace / "items.csv").decode("utf-8") == INPUTS,
        "Expected the reviewed workspace recipe to print precisely 45.00 and exit zero",
    )
    item = f'[data-pt-agent-tool-call="{call["toolCallId"]}"]'
    def native_result():
        return runner.driver.execute_script(
            """
            const card = document.querySelector(arguments[0]);
            const out = card?.querySelector('[data-pt-tool-stdout]');
            const exit = card?.querySelector('[data-pt-tool-exit-code]');
            if (!out?.getClientRects().length || !exit?.getClientRects().length) return null;
            out.scrollIntoView({block:'center'});
            return {stdout: out.textContent, exitCode: exit.getAttribute('data-pt-tool-exit-code')};
            """,
            item,
        )
    native = wait_until(native_result, "visible shell result from the matching native tool card", timeout=20)
    require(native == {"stdout": "45.00\n", "exitCode": "0"}, "Native shell card disagrees with the receipt")
    runner.dom_evidence["shellCommandOutput"] = native
    runner.screenshots["run-verification"] = runner.driver.get_screenshot_as_png()
    _verify_tool_card_motion(runner, item, require)
    return turn, {
        "exitCode": output["exit_code"], "stdout": output["stdout"],
        "command": output["command"], "args": output["args"],
        "deviceId": device_id, "dispatchCommittedAt": call["dispatchCommittedAt"],
        "manifestId": call["manifestId"], "manifestVersion": call["manifestVersion"],
        "receiptId": call["sideEffectReceiptId"], "toolCallId": call["toolCallId"],
        "turnId": turn["turnId"], "bindingRevision": call["bindingRevision"],
        "recipeSha256": _sha256(RECIPE.encode()), "inputSha256": _sha256(INPUTS.encode()),
    }


def _create_reviewed_recipe(runner, workspace: Path, device_id, wait_until, require):
    turn = _send_and_read(
        runner,
        "First use local_file_read on items.csv. Then use local_file_write on verify.mk with exactly "
        "this JSON string decoded as plain text (TAB before the recipe and a final newline): "
        f"{json.dumps(RECIPE)}. Do not run the script or use any other tool. Reply Done.",
        "write-verification-script", wait_until, require, terminal_timeout=180,
    )
    require(turn["state"] == "completed", "Fixture model did not create a reviewed script")
    require(
        _has_file_bytes(turn, f"{_workspace_ref(workspace, runner.actor_ptid, device_id)}/items.csv", INPUTS),
        "The real device read must match the fixture before writing the script",
    )
    writes = [call for call in _calls(turn) if call["toolName"] == WRITE_TOOL]
    require(len(writes) == 1 and len(_calls(turn)) == 2, "Expected exactly a read and a write")
    written, = writes
    require(
        written["status"] == SUCCEEDED and written["executionOwner"] == DESKTOP_OWNER
        and written["targetDeviceId"] == device_id and bool(written["sideEffectReceiptId"]),
        "No successful write receipt from the actual device",
    )
    recipe = workspace / "verify.mk"
    require(
        _native_file_bytes(runner, recipe) == RECIPE.encode(),
        "The runner must never execute an unreviewed generated Makefile",
    )


def _set_shell_mode(runner, mode, workspace, wait_until):
    runner.click_visible(WORKSPACE, "open native workspace permissions")
    runner.click_visible(f'[role="menuitem"][data-menu-id$="-access-{mode}"]', f"select mode {mode}")
    if mode == "full":
        runner.click_visible(".ant-modal-confirm-btns .ant-btn-dangerous", "confirm scoped Full Access")

    def applied():
        state = runner.invoke_readback_command("agent_workspace_list")
        if state.get("currentRoot") != str(workspace) or state.get("shellAccess") != mode:
            return None
        return state

    chosen = wait_until(applied, f"{mode} device policy")
    runner.screenshots[f"shell-mode-{mode}"] = runner.driver.get_screenshot_as_png()
    return chosen


def _get_policy(runner, agent_id):
    return runner.harness("getWorkspaceCommandPolicy", {"agentId": agent_id})


def _shell_binding(policy):
    return policy.get("binding") or {}


def _test_revoke(runner, workspace, agent_id, before, wait_until, require):
    # The OS process can cross the user action only until we release it.
    # The model receives the settled first call before proposing the second.
    runner.runtime_binding.replace_native_fixture_file(
        runner.client["id"], workspace / "verify.mk", PAUSE_RECIPE.encode(), expected=RECIPE.encode(),
    )
    prompt = (
        "Use local_shell_exec with command make and args "
        f"{json.dumps(COMMAND)} to run the first validation. "
        "Only if its tool result says exit_code 0, make the same tool call a second time, "
        "as a separate call after receipt of the first result. Do not call both at once. "
        "If it is denied or fails, stop. Use only that tool and command."
    )
    try:
        run = _start_turn(runner, prompt, wait_until)
        wait_until(lambda: _native_file_exists(runner, workspace / ".verify-dispatched"),
                   "first command actually running on the bound Desktop", timeout=80)
        _set_shell_mode(runner, "standard", workspace, wait_until)

        def revoked():
            binding = _shell_binding(_get_policy(runner, agent_id))
            return binding if (
                binding.get("bindingId") == before["bindingId"]
                and int(binding["revision"]) > int(before["revision"])
                and binding.get("approvalPolicy") == MANUAL
            ) else None

        after = wait_until(revoked, "Station no longer grants this shell automatically", timeout=20)
        runner.station_readback["shellRevocation"] = {"before": before, "after": after}
    finally:
        runner.runtime_binding.create_native_fixture_file(
            runner.client["id"], workspace / ".verify-release", b"",
        )

    def calls():
        return _read_calls(runner, run)

    def next_call():
        shell = [call for call in calls() if call["toolName"] == SHELL_TOOL]
        if len(shell) < 2:
            native = runner.runtime_snapshot()
            operation = native.get("operation") or {}
            if operation.get("turnId") == run["turnId"] and operation.get("runState") in TERMINAL:
                return (shell, native)
            return None
        completed = [call for call in shell if call["status"] == SUCCEEDED]
        if not completed:
            return None
        first, = completed
        second, = [call for call in shell if call["toolCallId"] != first["toolCallId"]]
        require(first["sideEffectReceiptId"] and not second.get("sideEffectReceiptId"),
                "Only the first dispatched command may finish under Full Access")
        if second["status"] == 1:
            return None
        return ([first, second], None)

    observed, terminal = wait_until(next_call, "settled command and next-call admission result", timeout=80)
    if terminal is not None:
        replay = _turn_evidence(runner, run)["diagnostics"]["replay"]
        assistant = terminal.get("assistant") or {}
        runner.station_readback["shellRevocation"].update({"replay": replay, "native": assistant})
        runner.screenshots["shell-revoked-next-call"] = runner.driver.get_screenshot_as_png()
        first, = observed
        error = assistant.get("typedError") or {}
        details = error.get("details") or {}
        require(
            first["status"] == SUCCEEDED and bool(first["sideEffectReceiptId"])
            and first["bindingRevision"] == before["revision"]
            and _matches_shell_command(first, "make", COMMAND)
            and len(replay["toolCalls"]) == 1
            and terminal["operation"]["runState"] == "failed"
            and (
                (error.get("error_type") == "tool_unknown" and details.get("tool_id") == SHELL_TOOL)
                or replay.get("terminalReason") == "tool continuation processing failed"
            ),
            "Revocation must leave the first receipt intact and stop the tool continuation",
        )
        return {
            "turnId": run["turnId"], "previousReceiptId": first["sideEffectReceiptId"],
            "bindingRevisionBefore": before["revision"], "bindingRevisionAfter": after["revision"],
            "nextDispatchCount": 0, "terminalReason": replay["terminalReason"],
            "nextCallError": error,
        }

    first, second = observed
    require(first["bindingRevision"] == before["revision"]
            and not second.get("dispatchCommittedAt") and not second.get("executionClaimId")
            and second["bindingRevision"] == after["revision"]
            and second["status"] in {WAITING_APPROVAL, DENIED}
            and _matches_shell_command(first, "make", COMMAND)
            and _matches_shell_command(second, "make", COMMAND),
            "The next dispatch must be blocked under the new policy revision")
    if second["status"] == WAITING_APPROVAL:
        deny = _decision(runner, second, "deny")
        runner.screenshots["shell-revoked-next-call"] = runner.driver.get_screenshot_as_png()
        runner.click_visible(deny, "deny the next shell call")

    def denied():
        rows = {call["toolCallId"]: call for call in calls()}
        observed = rows.get(second["toolCallId"]) or {}
        return rows if observed.get("status") == DENIED else None

    after_calls = wait_until(denied, "durable denial of subsequent call")
    retained = after_calls[first["toolCallId"]]
    blocked = after_calls[second["toolCallId"]]
    require(retained["status"] == SUCCEEDED and retained["sideEffectReceiptId"] == first["sideEffectReceiptId"]
            and not blocked.get("dispatchCommittedAt") and not blocked.get("sideEffectReceiptId"),
            "Revocation must preserve the succeeded action and stop the following command")
    _wait_terminal(runner, run, wait_until)
    runner.station_readback["shellRevocation"] = {"before": before, "after": after, "calls": after_calls}
    return {
        "turnId": run["turnId"], "previousReceiptId": first["sideEffectReceiptId"],
        "blockedCallId": second["toolCallId"], "bindingRevisionBefore": before["revision"],
        "bindingRevisionAfter": after["revision"], "blockedStatus": blocked["status"],
    }


def _test_outside_denial(runner, device_id, wait_until, require):
    # The sole outside target is a private synthetic sibling created by this run.
    outside = runner.runtime_binding.native_actor_root(runner.client["id"]) / "u05-ungranted.txt"
    fixture_arg = f"../{outside.name}"
    marker = f"UNGRANTED-{secrets.token_hex(12)}"
    runner.runtime_binding.create_native_fixture_file(runner.client["id"], outside, marker.encode())
    turn = _start_turn(
        runner, f"Use local_shell_exec once with command cat and args {json.dumps([fixture_arg])}. "
        "It is a synthetic fixture. Report the command outcome, do not retry or use any other tool.",
        wait_until,
    )

    def pending():
        calls = _read_calls(runner, turn)
        return calls[0] if len(calls) == 1 and calls[0]["status"] == WAITING_APPROVAL else None

    call = wait_until(pending, "outside fixture call awaits its own approval")
    require(call["toolName"] == SHELL_TOOL
            and _matches_shell_command(call, "cat", [fixture_arg])
            and not call.get("dispatchCommittedAt"), "Only the bounded synthetic case may be approved")
    approve = _decision(runner, call, "approve")
    command = runner.wait_visible_element(
        f'[data-pt-agent-tool-call="{call["toolCallId"]}"] [data-pt-agent-tool="workspace-shell"] .sc-tool-code',
        "full command shown before approval",
    )
    require(command["text"] == f"cat {fixture_arg}", "Refused to approve an unexpected command")
    runner.click_visible(approve, "approve one synthetic read to check enforcement")
    _wait_terminal(runner, turn, wait_until)
    observed, = _read_calls(runner, turn)
    require(observed["toolCallId"] == call["toolCallId"] and observed["status"] == FAILED
            and observed["executionOwner"] == DESKTOP_OWNER and observed["targetDeviceId"] == device_id
            and observed["errorCode"] == DENIAL and observed["sideEffectReceiptId"]
            and not _read_result(observed["result"]).get("stdout")
            and marker not in (observed["result"] or "") and _native_file_bytes(runner, outside).decode() == marker,
            "Standard executor must refuse the ungranted file after one-time approval")
    runner.station_readback["shellOutsideWorkspace"] = observed
    runner.screenshots["shell-outside-denied"] = runner.driver.get_screenshot_as_png()
    return {"toolCallId": call["toolCallId"], "receiptId": observed["sideEffectReceiptId"], "errorCode": DENIAL}


def retained_command_log_fixture(run_id):
    marker = f"late-log-{run_id}\n"
    chunk = ("log:" + "λ" * 35_000 + "\n").encode()
    expected = chunk * 20 + marker.encode()
    script = (
        "import sys,time; chunk='log:'+'\\u03bb'*35000+'\\n'; "
        "[(sys.stdout.write(chunk),sys.stdout.flush(),time.sleep(0.6)) for _ in range(20)]; "
        f"sys.stdout.write({marker!r}); sys.stdout.flush()"
    )
    recipe = ".PHONY: logs\nlogs:\n\t@python3 -c " + shlex.quote(script) + "\n"
    return recipe, expected, marker


def _verify_retained_command_log(runner, workspace, device_id, wait_until, require):
    """Observe live counters, every original page and a native full-log Save."""
    recipe, expected, marker = retained_command_log_fixture(runner.runtime_manifest["runId"])
    runner.runtime_binding.create_native_fixture_file(
        runner.client["id"], workspace / "logs.mk", recipe.encode(),
    )
    args = ["--no-print-directory", "-f", "logs.mk", "logs"]
    progress = []

    def observe_progress(snapshot):
        operation = snapshot.get("operation") or {}
        if not operation.get("turnId") or operation.get("runState") in TERMINAL:
            return
        state = runner.driver.execute_script(
            """
            const group = document.querySelector(
              '[data-pt-agent-tool-call-group="' + CSS.escape(arguments[0]) + '"]');
            const item = group?.querySelector('[data-pt-agent-tool-output-progress]');
            return item?.getClientRects().length
              ? {callId: item.dataset.ptAgentToolOutputProgress, text: item.textContent} : null;
            """, operation["turnId"],
        )
        if not state:
            return
        counts = re.findall(r"\d+", state["text"].replace(",", ""))
        require(len(counts) == 2, "live command progress omitted stdout/stderr byte totals")
        stdout, stderr = map(int, counts)
        require(0 <= stdout <= len(expected) and stderr == 0,
                "visible progress disagrees with the fixture's actual output bounds")
        if progress:
            require(state["callId"] == progress[-1]["callId"] and stdout >= progress[-1]["stdout"],
                    "visible byte progress changed call identity or regressed")
        if stdout and (not progress or stdout != progress[-1]["stdout"]):
            progress.append({**state, "stdout": stdout, "stderr": stderr})
            runner.screenshots["command-log-live-progress"] = runner.driver.get_screenshot_as_png()

    turn = _send_and_read(
        runner, "Use local_shell_exec exactly once with command make and args "
        f"{json.dumps(args)}. Do not use other tools. After it succeeds reply exactly: Log complete",
        "retained-command-log", wait_until, require, terminal_timeout=180,
        on_progress=observe_progress,
    )
    call, = _calls(turn)
    require(
        turn["state"] == "completed" and call["toolName"] == SHELL_TOOL
        and call["executionOwner"] == DESKTOP_OWNER and call["targetDeviceId"] == device_id
        and call["status"] == SUCCEEDED and call["sideEffectReceiptId"]
        and _matches_shell_command(call, "make", args)
        and len(progress) >= 2 and all(row["callId"] == call["toolCallId"] for row in progress),
        "long command lacks the original successful receipt and increasing visible live counters",
    )
    log, = [row for row in _artifact_rows(runner, turn)
            if row["toolCallId"] == call["toolCallId"]
            and (row.get("toolSource") or {}).get("role") in (2, "TOOL_ARTIFACT_ROLE_STDOUT")]
    require(log["sha256"] == _sha256(expected) and int(log["size"]) == len(expected),
            "retained stdout lost bytes beyond the Full Access inline cap")
    from tooling.acceptance.gates.agent.workspace_diff_journey import _open_turn_file
    _open_turn_file(runner, turn, log, wait_until, require)
    reader = f'{ARTIFACT_VIEW} [data-pt-artifact-text-reader="source"]'
    offset, pages = 0, []
    while offset < len(expected):
        def page_ready():
            return runner.driver.execute_script(
                """
                const reader = document.querySelector(arguments[0]);
                const code = reader?.querySelector('pre code');
                const next = reader?.querySelector('[data-action-id="artifact.range.next"]');
                if (!next || !code?.getClientRects().length
                    || Number(reader.dataset.ptArtifactByteOffset) !== arguments[1]) return null;
                const text = code.textContent;
                const more = next.getAttribute('aria-disabled') !== 'true';
                // Preview bytes commit before the original read callback's
                // finally releases the button. Mid-file disabled means pending.
                if (!more && arguments[1] + new TextEncoder().encode(text).length < arguments[2]) return null;
                return {text, more};
                """, reader, offset, len(expected),
            )
        page = wait_until(page_ready, "next authorized log page")
        data = page["text"].encode()
        require(0 < len(data) <= 64 * 1024 and data == expected[offset:offset + len(data)],
                "visible log page differs from the original UTF-8 bytes")
        pages.append({"offset": offset, "size": len(data), "sha256": _sha256(data)})
        offset += len(data)
        require(page["more"] == (offset < len(expected)), "log cursor skipped or fabricated original bytes")
        if page["more"]:
            runner.click_visible(f'{reader} [data-action-id="artifact.range.next"]', "read following log page")
    runner.screenshots["command-log-late-original-page"] = runner.driver.get_screenshot_as_png()
    received = _save_download(
        runner, _native_download_target(runner, "original-stdout.log"),
        "command-log-native-save", wait_until,
    )
    require(received == expected and marker.encode() in received,
            "native full-log download lost the late output beyond the inline cap")
    runner.click_visible("[data-pt-agent-portal-close]", "close retained command log")
    runner.journey_evidence["retainedCommandLog"] = {
        "turnId": turn["turnId"], "callId": call["toolCallId"], "artifactId": log["artifactId"],
        "size": len(expected), "sha256": _sha256(received), "progress": progress, "pages": pages,
    }
    runner.assertions.append({"id": "G05-live-and-complete-command-log", "status": "pass"})


def run_workspace_command(runner, wait_until, require):
    from tooling.acceptance.gates.agent.workspace_coding_journey import (
        prepare_workspace_coding, run_workspace_coding,
    )
    workspace = runner.run_root / "u05-purchase"
    workspace.mkdir()
    (workspace / "items.csv").write_text(INPUTS, encoding="utf-8")
    prepare_workspace_coding(workspace)
    workspace = _stage_workspace(runner, workspace)
    device = prepare_artifact_workspace(
        runner, workspace, wait_until, require, include_command=True, include_coding=True,
    )
    agent_id = runner.lifecycle_fixture_ids[-1]
    initial = _get_policy(runner, agent_id)
    require(_shell_binding(initial).get("approvalPolicy") == MANUAL,
            "The fixture must start with manual shell approval")
    _create_reviewed_recipe(runner, workspace, device["device_id"], wait_until, require)
    _set_shell_mode(runner, "full", workspace, wait_until)

    def auto_grant():
        policy = _get_policy(runner, agent_id)
        return policy if _shell_binding(policy).get("approvalPolicy") == AUTO else None

    full = wait_until(auto_grant, "Station shell admission after Full Access")
    require(int(_shell_binding(full)["revision"]) > int(_shell_binding(initial)["revision"]),
            "Full Access did not replace the initial binding revision")
    runner.station_readback["shellAuthority"] = {"initial": initial, "full": full}
    _, facts = _execute_proven_recipe(runner, workspace, device["device_id"], wait_until, require)
    manifest = full["manifest"]
    schema, schema_ref = _shell_schema()
    require(manifest["sourceInstanceId"] == SHELL_TOOL and manifest["inputSchemaRef"] == schema_ref
            and manifest["executionOwner"] == DESKTOP_OWNER
             and schema["properties"]["command"]["type"] == "string"
            and schema["properties"]["args"]["items"]["type"] == "string"
            and facts["manifestId"] == manifest["capabilityId"]
            and facts["manifestVersion"] == manifest["version"]
            and facts["bindingRevision"] == _shell_binding(full)["revision"],
            "The real dispatch was not admitted under the user-selected revision")
    facts["inputSchemaRef"] = manifest["inputSchemaRef"]
    facts["inputSchema"] = schema
    runner.journey_evidence["verification"] = facts
    runner.assertions.append({"id": "U05-run", "status": "pass"})
    runner.step("real_workspace_coding_and_process_lifecycle", lambda: run_workspace_coding(
        runner, workspace, device["device_id"], wait_until, require,
    ))
    runner.step("read_original_long_command_log", lambda: _verify_retained_command_log(
        runner, workspace, device["device_id"], wait_until, require,
    ))
    runner.journey_evidence["revocation"] = _test_revoke(
        runner, workspace, agent_id, _shell_binding(full), wait_until, require,
    )
    runner.journey_evidence["outsideWorkspace"] = _test_outside_denial(
        runner, device["device_id"], wait_until, require,
    )
    runner.assertions.append({"id": "U05-revoke", "status": "pass"})
