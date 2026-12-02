"""Attach-only Settings controls; the caller owns login and process replacement."""
import json
import uuid
from datetime import datetime
from pathlib import Path

from selenium.webdriver.support.ui import WebDriverWait
from tooling.acceptance.core import call_async_harness
from tooling.acceptance.gates.desktop.settings_effects import read_account_profile


def click(session, selector):
    session.semantic_click(session.find_element(selector, 15))


def section(session, group, name):
    for selector in (
        '[data-action-id="primary-nav.settings"]',
        f'[data-settings-group="{group}"]',
        f'[data-settings-section="{name}"]',
    ):
        click(session, selector)
    WebDriverWait(session.driver, 20).until(lambda _: session.execute_script(
        "return !!document.querySelector(`[data-pt-section-host='${arguments[0]}']`)?.getClientRects().length",
        name,
    ))


def verify_logs_page(session, capture):
    marker = "settings-log-" + uuid.uuid4().hex[:12]
    result = {"assertions": {}, "screenshots": [], "inputMode": "semantic-nonintrusive"}
    status = session.execute_async_script("""
      const done=arguments[arguments.length-1];
      window.__TAURI_INTERNALS__.invoke('runtime_diagnostics_status').then(done);
    """)
    directory = Path(status["directory"])
    manifest = json.loads((directory / "manifest.json").read_text())
    if manifest.get("pid") != session.process_id:
        raise RuntimeError("log fixture belongs to a different process")
    logs_directory = directory.parent.parent

    def boot_finished():
        # Login returns after critical runtimes. Wait for this process's latest
        # login to finish idle installation and page prewarming before fixtures
        # compete with its startup records in the product's bounded log tail.
        phases = {}
        for path in logs_directory.glob("app.log*"):
            if not path.is_file() or path.is_symlink():
                continue
            for line in path.read_text(errors="replace").splitlines():
                try:
                    record = json.loads(line)
                    if record.get("tag") != "boot":
                        continue
                    timestamp = datetime.fromisoformat(record["timestamp"]).timestamp() * 1000
                    if timestamp < manifest["startedAtMs"]:
                        continue
                    message = record["message"]
                    if timestamp > phases.get(message, {}).get("timestamp", 0):
                        phases[message] = {
                            "timestamp": timestamp,
                            "data": json.loads(record.get("data") or "{}"),
                        }
                except (ValueError, KeyError, TypeError):
                    continue  # The live writer may have an incomplete final line.
        critical_start = phases.get("[frontend] runtime:critical:start")
        if critical_start is None:
            return False
        for phase in ("runtime:critical", "runtime:idle", "pages:prewarm"):
            start = phases.get(f"[frontend] {phase}:start")
            end = phases.get(f"[frontend] {phase}:end")
            if (start is None or end is None
                    or start["timestamp"] < critical_start["timestamp"]
                    or end["timestamp"] < start["timestamp"]):
                return False
        idle = phases["[frontend] runtime:idle:end"]["data"]
        critical = phases["[frontend] runtime:critical:end"]["data"]
        if (idle.get("cancelled") is not False or not critical.get("actorPtid")
                or idle.get("actorPtid") != critical["actorPtid"]):
            return False
        return {phase: phases[f"[frontend] {phase}:end"]["timestamp"]
                for phase in ("runtime:critical", "runtime:idle", "pages:prewarm")}

    result["fixtureBootCompletedAtMs"] = WebDriverWait(session.driver, 30).until(
        lambda _: boot_finished(), "current login startup did not finish before log fixtures")
    section(session, "advanced", "logs")
    search = session.find_element("input.sc-log-filter-input")
    session.semantic_replace_text(search, marker)

    def emit(level, suffix):
        emitted = session.execute_async_script("""
          const done=arguments[arguments.length-1];
          window.__TAURI_INTERNALS__.invoke('frontend_log', {input:{
            level:arguments[0],tag:'settings-functional-check',message:arguments[1],data:null
          }}).then(()=>done(true),()=>done(false));
        """, level, marker + "-" + suffix)
        if emitted is not True:
            raise RuntimeError(f"native log fixture emission failed: {level}/{suffix}")
        # Logging uses a nonblocking writer. Establish persisted fixture data
        # before asking the product page to read it.
        WebDriverWait(session.driver, 5).until(lambda _: any(
            marker + "-" + suffix in path.read_text(errors="replace")
            for path in logs_directory.glob("app.log*")
            if path.is_file() and not path.is_symlink()))

    def rows():
        return session.execute_script("""
          return [...document.querySelectorAll('.sc-log-line')].map(el=>({
            level:el.querySelector('.sc-log-line__level')?.innerText?.trim(),
            message:el.querySelector('.sc-log-line__message')?.innerText
          }));
        """)

    def suffixes():
        return [suffix for suffix in ("info", "warn", "error")
                if any(marker + "-" + suffix in row["message"] for row in rows())]

    for level in ("info", "warn", "error"):
        emit(level, level)
    click(session, '[data-action-id="logs-refresh"]')
    WebDriverWait(session.driver, 15).until(lambda _: len(suffixes()) == 3)
    if any(marker not in row["message"] for row in rows()):
        raise RuntimeError("log text filter included unrelated rows")
    result["assertions"]["logs_search_filters_real_native_records"] = True
    click(session, '[data-action-id="logs-only-warnings"]')
    WebDriverWait(session.driver, 5).until(lambda _: len(rows()) == 2)
    if any(row["level"] not in ("WARN", "ERROR", "FATAL") for row in rows()):
        raise RuntimeError(f"warning preset retained lower-severity log rows: {rows()}")
    result["assertions"]["logs_level_filter_matches_visible_severity"] = True
    result["screenshots"].append(capture("logs-filtered"))
    click(session, '[data-action-id="logs-toggle-pause"]')
    # Allow a request admitted before pause to finish across one poll interval.
    session.execute_async_script("const done=arguments[arguments.length-1];setTimeout(done,2100)")
    paused_rows = rows()
    emit("warn", "paused")
    session.execute_async_script("const done=arguments[arguments.length-1];setTimeout(done,3100)")
    if rows() != paused_rows:
        raise RuntimeError("paused log page continued polling")
    # A bounded tail can evict older records while other runtimes log. The
    # manual refresh must show a fresh persisted record, not retain an old one.
    emit("warn", "manual-refresh")
    click(session, '[data-action-id="logs-refresh"]')
    WebDriverWait(session.driver, 10).until(lambda _: any(
        marker + "-manual-refresh" in row["message"] for row in rows()))
    result["assertions"]["logs_pause_stops_polling_and_manual_refresh_works"] = True
    emit("error", "resumed")
    click(session, '[data-action-id="logs-toggle-pause"]')
    WebDriverWait(session.driver, 10).until(lambda _: any(
        marker + "-resumed" in row["message"] for row in rows()))
    result["assertions"]["logs_resume_reads_new_native_records"] = True
    click(session, '[data-action-id="logs-toggle-pause"]')
    expected = len(rows())
    session.execute_script("""
      const original=URL.createObjectURL;
      window.__PT_LOG_EXPORT_OBSERVATION__={};
      URL.createObjectURL=function(blob) {
        blob.text().then(text=>window.__PT_LOG_EXPORT_OBSERVATION__.text=text);
        return original.call(this,blob);
      };
      const observe=event=>{
        const a=event.target.closest?.('a[download]');
        if(a) window.__PT_LOG_EXPORT_OBSERVATION__.filename=a.download;
      };
      document.addEventListener('click',observe,true);
      window.__PT_RESTORE_LOG_EXPORT_OBSERVER__=()=>{
        URL.createObjectURL=original;document.removeEventListener('click',observe,true);
      };
    """)
    try:
        click(session, '[data-action-id="logs-export"]')
        exported = WebDriverWait(session.driver, 10).until(lambda _: session.execute_script("""
          const value=window.__PT_LOG_EXPORT_OBSERVATION__;
          return typeof value?.text==='string' && value.filename ? value : null;
        """))
        lines = [line for line in exported["text"].splitlines() if line.strip()]
        if len(lines) != expected or any(marker not in line for line in lines):
            raise RuntimeError(
                f"log export did not preserve visible record boundaries: {len(lines)} != {expected}"
            )
        result["assertions"]["logs_export_preserves_filtered_records_and_line_boundaries"] = True
        result["export"] = {"visibleRecords": expected, "exportedLines": len(lines),
                            "filename": exported["filename"], "bytes": len(exported["text"].encode())}
    finally:
        session.execute_script("""
          window.__PT_RESTORE_LOG_EXPORT_OBSERVER__?.();
          delete window.__PT_RESTORE_LOG_EXPORT_OBSERVER__;
          delete window.__PT_LOG_EXPORT_OBSERVATION__;
        """)
    result["screenshots"].append(capture("logs-exported"))
    click(session, '[data-action-id="logs-toggle-pause"]')
    session.semantic_replace_text(search, "")
    return result


def verify_local_preferences(session, capture, restart, login, *, first_account, second_account=None):
    result = {"assertions": {}, "screenshots": [], "inputMode": "semantic-nonintrusive"}

    def rendered():
        return session.execute_script("""
          const root=document.querySelector('[data-pt-section-host="general"]');
          return {
            language:root?.querySelector('[role="combobox"]')?.innerText?.trim(),
            shortcut:[...(root?.querySelectorAll('input[readonly]')||[])].map(el=>el.value),
            nav:document.querySelector('[data-action-id="primary-nav.settings"]')?.getAttribute('aria-label')
          };
        """)

    def open_general():
        section(session, "general", "general")
        WebDriverWait(session.driver, 15).until(lambda _: rendered()["language"])

    open_general()
    original = rendered()
    system_language = session.execute_script("return navigator.language")
    alternative = "English" if original["language"] != "English" else "简体中文"
    click(session, '[data-pt-section-host="general"] [role="combobox"]')
    options = session.find_elements('[role="listbox"] [role="option"]')
    target = next((el for el in options if el.text.strip() == alternative), None)
    if target is None:
        raise RuntimeError("local language control lacks the alternate bundled language")
    session.semantic_click(target)
    WebDriverWait(session.driver, 15).until(lambda _: rendered()["language"] == alternative)
    if rendered()["nav"] == original["nav"]:
        raise RuntimeError("language control changed without translating visible navigation")
    result["assertions"]["language_control_translates_product_navigation"] = True
    def native_registration_records():
        status = session.execute_async_script("""
          const done=arguments[arguments.length-1];
          window.__TAURI_INTERNALS__.invoke('runtime_diagnostics_flush')
            .then(()=>window.__TAURI_INTERNALS__.invoke('runtime_diagnostics_status')).then(done);
        """)
        directory = Path(status["directory"])
        manifest = json.loads((directory / "manifest.json").read_text())
        if manifest.get("pid") != session.process_id:
            raise RuntimeError("shortcut diagnostic records belong to a different process")
        records = []
        for path in directory.glob("timeline-*.jsonl"):
            for line in path.read_text().splitlines():
                try:
                    row = json.loads(line)
                except ValueError:
                    continue  # A live writer can have an incomplete final line.
                if row.get("fields", {}).get("command") == "chat_screenshot_shortcut_register":
                    records.append(row)
        return records

    previous_commands = {
        row["fields"]["commandId"] for row in native_registration_records()
        if row.get("kind") == "command_started"
    }
    click(session, '[data-action-id="shortcut-record"]')
    WebDriverWait(session.driver, 5).until(lambda _: session.execute_script(
        "return document.activeElement?.tagName==='INPUT' && document.activeElement.readOnly"))
    session.execute_script("""
      const field=document.activeElement;
      if(field?.tagName!=='INPUT') throw Error('shortcut recorder has no active input');
      field.dispatchEvent(new KeyboardEvent('keydown',{
        key:'K',code:'KeyK',ctrlKey:true,altKey:true,shiftKey:true,bubbles:true,cancelable:true
      }));
    """)
    WebDriverWait(session.driver, 10).until(lambda _: "Ctrl + Alt + Shift + K" in rendered()["shortcut"])
    if session.find_elements(".pt-search-overlay"):
        raise RuntimeError("shortcut recording unexpectedly opened a global overlay")
    result["assertions"]["shortcut_control_records_a_new_combination"] = True
    def registered(_):
        records = native_registration_records()
        admitted = {row["fields"]["commandId"] for row in records
                    if row.get("kind") == "native_command_admitted"}
        terminals = [row["fields"] for row in records
                     if row.get("kind") == "command_completed"
                     and row["fields"]["commandId"] not in previous_commands
                     and row["fields"]["commandId"] in admitted]
        if any(row.get("outcome") in ("rejected", "ipc_error") for row in terminals):
            raise RuntimeError("original shortcut registration failed at the native plugin")
        return next((row for row in terminals if row.get("outcome") == "completed"), False)

    # The original typed command reports rejection when AppResult.ok is false.
    # Its successful terminal follows the plugin's actual register() call.
    result["nativeRegistration"] = WebDriverWait(session.driver, 15).until(registered)
    result["assertions"]["shortcut_control_registers_with_native_plugin"] = True

    def key(shift=False, alt=False):
        session.execute_script("""
          document.body.dispatchEvent(new KeyboardEvent('keydown',{
            key:'K',code:'KeyK',ctrlKey:true,shiftKey:arguments[0],
            altKey:arguments[1],bubbles:true,cancelable:true
          }));
        """, shift, alt)

    key(shift=True, alt=True)
    if session.find_elements(".pt-search-overlay"):
        raise RuntimeError("extra Alt modifier incorrectly matched a global shortcut")
    key(shift=True)
    WebDriverWait(session.driver, 10).until(
        lambda _: session.find_elements(".pt-command-panel"))
    click(session, ".pt-search-scrim")
    WebDriverWait(session.driver, 5).until(
        lambda _: not session.find_elements(".pt-search-overlay"))
    key()
    WebDriverWait(session.driver, 10).until(
        lambda _: session.find_elements(".pt-search-intents"))
    click(session, ".pt-search-close")
    WebDriverWait(session.driver, 5).until(
        lambda _: not session.find_elements(".pt-search-overlay"))
    result["assertions"]["global_shortcuts_respect_exact_modifiers_and_still_open"] = True
    result["screenshots"].append(capture("local-preferences-saved"))
    old_pid = session.process_id
    session, replacement = restart()
    if replacement.get("oldProcessId") != old_pid or session.process_id in (None, old_pid):
        raise RuntimeError("local preferences require a complete native process replacement")
    open_general()
    WebDriverWait(session.driver, 15).until(lambda _: (
        rendered()["language"] == alternative
        and "Ctrl + Alt + Shift + K" in rendered()["shortcut"]
    ))
    result["assertions"]["local_preferences_survive_native_process_restart"] = True
    result["restart"] = replacement
    result["screenshots"].append(capture("local-preferences-restarted"))

    def logout():
        profile = read_account_profile(session)
        ptid = profile["id"]
        if not str(ptid).startswith("ptid:"):
            ptid = profile.get("peers_touch", {}).get("network_id")
        if not ptid:
            raise RuntimeError("local preferences logout lacks canonical actor")
        response = call_async_harness(session, "logout", {"actorPtid": ptid},
                                      namespace="chat", script_timeout=30)
        if response.get("status") != "logged_out":
            raise RuntimeError("original identity owner did not finish logout")

    expected_language = "简体中文" if str(system_language).startswith("zh") else "English"
    logout()
    if second_account is not None:
        login(second_account)
        open_general()
        WebDriverWait(session.driver, 15).until(lambda _: (
            rendered()["language"] == expected_language
            and "⌘/Ctrl + Shift + A" in rendered()["shortcut"]
        ))
        result["assertions"]["second_actor_sees_os_language_and_default_shortcut"] = True
        logout()
    login(first_account)
    open_general()
    WebDriverWait(session.driver, 15).until(lambda _: (
        rendered()["language"] == expected_language
        and "⌘/Ctrl + Shift + A" in rendered()["shortcut"]
    ))
    result["assertions"]["logout_deletes_first_actor_local_preferences"] = True
    result["screenshots"].append(capture("local-preferences-logout-deleted"))
    return result
