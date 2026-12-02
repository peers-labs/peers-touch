"""Fail-closed validator for the native device Search report."""
from __future__ import annotations

from html.parser import HTMLParser

from tooling.acceptance.core import ArtifactRef, ArtifactSession, EvidenceStore, REPO_ROOT
from tooling.acceptance.gates.chat.device_search_runner import (
    GATE_ID, JOURNEY_ID, REQUIRED_ASSERTIONS, REQUIRED_STEPS, RESULT_ASSERTIONS,
    UI_ASSERTIONS, RESPONSIVE_VIEWPORTS, compact_search_rows, read_counts, stable_search_geometry,
)
from tooling.acceptance.gates.chat.native_two_client_e2e import load_report, require, validate_report


class SearchResultDom(HTMLParser):
    def __init__(self, dom: str) -> None:
        super().__init__()
        self.result_count = 0
        self.feed(dom)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "button" and "pt-search-row" in (dict(attrs).get("class") or "").split():
            self.result_count += 1


def validate_result_frame(name: str, rendering: dict, dom: str) -> None:
    count = rendering.get("resultCount")
    require(
        isinstance(count, int) and count == SearchResultDom(dom).result_count,
        f"{name} result count must match the captured native DOM",
    )
    if name in RESULT_ASSERTIONS:
        query, text = rendering.get("query", "").strip(), rendering.get("resultText", "")
        require(
            count > 0 and bool(query) and query in text,
            f"{name} requires a real matching result row; empty-state query copy is not a hit",
        )


def validate_account_scope(search: dict) -> None:
    scope = search.get("accountScope", {})
    identity = scope.get("identity", {})
    before, after = scope.get("before", {}), scope.get("after", {})
    rendering = search["ui"]["same_window_account_isolation"]["rendering"]
    require(
        identity.get("authenticated") is True
        and identity.get("actorPtid") == search["sessionCoexistence"]["actorPtid"],
        "account isolation requires authoritative Bob identity in the receiving window",
    )
    require(
        scope.get("emptyQuery") is True and bool(before.get("partition"))
        and bool(after.get("partition")) and before["partition"] != after["partition"]
        and scope.get("originalPid") == scope.get("currentPid")
        and isinstance(scope.get("currentPid"), int) and scope["currentPid"] > 0,
        "account isolation must clear the query and replace scope in the same native process",
    )
    require(
        bool(scope.get("messageId"))
        and scope["messageId"] != search["resources"].get("messageId")
        and scope.get("conversationId") == search["resources"].get("conversationId")
        and bool(scope.get("query")) and rendering.get("query") == scope["query"]
        and scope["query"] in rendering.get("resultText", ""),
        "account isolation requires a real newly sent Bob current-device message and matching UI row",
    )

def validate_continuity(search: dict) -> None:
    frames = search.get("continuity", {}).get("frames")
    require(isinstance(frames, list) and 1 < len(frames) <= 600,
            "continuity requires a bounded rendered-frame trace")
    baseline = frames[0]
    query = search["ui"]["input_continuity"]["rendering"]["query"]
    require(baseline.get("displayed") == query and bool(baseline.get("rows")),
            "continuity starts with real readable rows")
    pending = [frame for frame in frames
               if frame.get("draft") == query + "z" and frame.get("displayed") == query]
    require(bool(pending) and all(
        frame.get("rows") == baseline["rows"] and frame.get("marks") == baseline["marks"]
        for frame in pending
    ), "pending draft must retain the prior rows and highlight query")
    require(stable_search_geometry(frames),
            "continuity must retain the panel, field, filters and list without a footer")


def validate_geometry(search: dict) -> None:
    samples = search.get("geometry")
    require(isinstance(samples, list) and 1 < len(samples) <= 200,
            "Search requires bounded initial and settled geometry observations")
    require(stable_search_geometry(samples), "Search geometry changed across native UI states")
    for name, evidence in search["ui"].items():
        rendering = evidence["rendering"]
        if rendering.get("searchOpen"):
            require({"name": name, **rendering.get("geometry", {})} in samples,
                    f"{name} geometry must match its captured native frame")
    responsive = search.get("responsiveGeometry")
    require(isinstance(responsive, list) and len(responsive) == len(RESPONSIVE_VIEWPORTS),
            "Search requires wide, short and narrow native-window observations")
    for observation, (name, width, height) in zip(responsive, RESPONSIVE_VIEWPORTS):
        require(observation.get("name") == name, "unexpected native resize observation")
        for state in ("results", "empty"):
            frame = observation.get(state, {})
            require(frame.get("painted") is True and frame.get("busy") is False
                    and frame.get("loading") is False,
                    f"{name} {state} requires a settled painted native frame")
            require(frame.get("geometry", {}).get("viewport") == {
                "width": width, "height": height,
            }, f"{name} must use the actual requested viewport")
            require({"name": f"{name}_{state}", **frame.get("geometry", {})} in samples,
                    f"{name} {state} must participate in geometry comparison")
        require(observation["results"]["resultCount"] > 0
                and observation["empty"]["resultCount"] == 0,
                f"{name} must compare real results with a completed empty query")
        require(compact_search_rows(observation["results"].get("presentation", {}).get("rows")),
                f"{name} must preserve 44px rows, proportional metadata and complete text")

def validate_ui_inventory(search: dict, source_ref: ArtifactRef, store: EvidenceStore) -> dict:
    """Keep original obligations and bind additional captures to the frozen journal."""
    ui = search.get("ui", {})
    require(isinstance(ui, dict) and UI_ASSERTIONS <= set(ui),
            "all Search UI obligations require evidence")
    record = search.get("originalReplay")
    if record is None:
        require(set(ui) == UI_ASSERTIONS, "unrecorded Search UI evidence")
        return ui

    def load(value: dict, kind: str) -> dict:
        ref = ArtifactRef.from_dict(value)
        require((ref.workspace_id, ref.gate_id, ref.run_id) ==
                (source_ref.workspace_id, source_ref.gate_id, source_ref.run_id),
                "Search replay capture requires the original current run")
        envelope = store.read_json(ref)
        require(envelope.get("artifactKind") == "search-replay-transport"
                and isinstance(envelope.get("payload"), dict)
                and envelope["payload"].get("artifactKind") == kind,
                "Search replay capture requires its original transport kind")
        return envelope["payload"]

    require(isinstance(record, dict) and record.get("kind") == "original-operation-observations"
            and record.get("state") == "recorded", "Search replay journal must be frozen")
    journal = load(record.get("journalRef"), "search-original-journal")
    frames, entries = journal.get("frames"), journal.get("entries")
    require(isinstance(frames, list) and 0 < len(frames) <= 64
            and isinstance(entries, list) and len(entries) <= 64
            and record.get("frameCount") == len(frames) and record.get("entryCount") == len(entries)
            and journal.get("gaps") == [] and record.get("gapCount") == 0
            and journal.get("fixture", {}).get("inputRef") == record.get("inputRef"),
            "Search replay capture inventory must be complete")
    captures = [(frame.get("name"), frame.get("frameRef"), "search-original-frame")
                for frame in frames]
    require(len({name for name, _, _ in captures}) == len(frames),
            "Search replay capture names must be unique")
    captures.extend((entry.get("name", "") + "_before_open", entry["beforeObservationRef"],
                     "search-original-operation-frame")
                    for entry in entries if entry.get("beforeObservationRef"))
    expected = UI_ASSERTIONS | {name for name, _, _ in captures}
    require(set(ui) == expected, "Search UI evidence must match the original capture inventory")
    for name, ref, kind in captures:
        require(isinstance(name, str) and bool(name), "Search replay capture requires its original name")
        frame = load(ref, kind)
        require(frame.get("inputRef") == record.get("inputRef")
                and all(frame.get(field) == ui[name].get(field) for field in ("screenshot", "dom")),
                f"{name} must retain its original screenshot and DOM")
    return ui


def validate_search_report(report: dict, source_ref: ArtifactRef, store: EvidenceStore) -> None:
    validate_report(
        report, source_ref=source_ref, store=store, gate_id=GATE_ID,
        required_assertions=REQUIRED_ASSERTIONS, required_steps=REQUIRED_STEPS,
        expected_journey=JOURNEY_ID,
    )
    search = report["runtime"].get("search")
    require(isinstance(search, dict), "Search evidence is required")
    ui = validate_ui_inventory(search, source_ref, store)
    for name in ui:
        require(ui[name].get("actor") == "alice", f"{name} must use the receiving native window")
        rendering = ui[name].get("rendering", {})
        require(rendering.get("painted") is True, f"{name} requires a painted native surface")
        require(
            rendering.get("loading") is False and rendering.get("busy") is False
            and rendering.get("assertionPassed") is True,
            f"{name} requires a settled assertion across native screenshot and DOM capture",
        )
        if rendering.get("searchOpen"):
            require(
                "prepare" not in rendering.get("modalClass", "")
                and rendering.get("motionActive") is False
                and float(rendering.get("opacity", "0")) >= 0.99,
                f"{name} cannot use an invisible or moving modal animation frame",
            )
        for suffix in ("screenshot", "dom"):
            ref = ArtifactRef.from_dict(ui[name].get(suffix))
            require(
                ref.workspace_id == source_ref.workspace_id and ref.gate_id == source_ref.gate_id
                and ref.run_id == source_ref.run_id, f"{name} requires current-run {suffix}",
            )
            path = store.resolve(ref)
            if suffix == "dom":
                validate_result_frame(name, rendering, path.read_text())
    keyboard = search.get("keyboard", {})
    before, after = keyboard.get("before", {}), keyboard.get("after", {})
    require(
        before.get("searchOpen") is True and before.get("resultFocused") is True
        and before.get("inputFocused") is False and bool(before.get("query"))
        and before["query"] == ui["keyboard_row_focus"]["rendering"].get("query"),
        "Space must start from a real focused native Search result",
    )
    require(
        after.get("searchOpen") is True and after.get("inputFocused") is True
        and after.get("resultFocused") is False and after.get("hash") == before.get("hash")
        and after.get("query") == before["query"] + " "
        and after["query"] == ui["space_returns_input"]["rendering"].get("query"),
        "Space key-up must return to the input, append one space and preserve navigation",
    )
    cache = search.get("cache", {})
    require(compact_search_rows(
        ui["compact_message_metadata"]["rendering"].get("presentation", {}).get("rows")),
        "native message metadata requires one sender and time in the compact shared row")
    names = {"repeat_cache", "reopen_cache", "backspace_cache", "return_cache"}
    require(set(cache) == names, "Search cache evidence is incomplete")
    log_ref = ArtifactRef.from_dict(report["evidence"]["alice-app-log"])
    lines = store.resolve(log_ref).read_text(errors="replace").splitlines()
    for name in names:
        observed = cache[name]
        for edge in ("before", "after"):
            counts = observed.get(edge)
            require(isinstance(counts, dict), f"{name} requires {edge} counters")
            length = counts.get("lineCount")
            require(isinstance(length, int) and 0 < length <= len(lines), "invalid final-log boundary")
            require(read_counts(lines[:length]) == counts, f"{name} counters differ from final native log")
        before, after = observed["before"], observed["after"]
        require(after["lineCount"] >= before["lineCount"], f"{name} log boundary is reversed")
        require(before["sourceReads"] > 0, "source-read tracing must actually observe source I/O")
        require(after["sourceReads"] == before["sourceReads"], f"{name} queried the source")
        require(after["hydrationReads"] == before["hydrationReads"], f"{name} rehydrated cached content")
    denials = search.get("denials", {})
    for name, code in (
        ("forged_authority_denied", 7), ("stale_content_denied", 8),
        ("hidden_reference_denied", 8), ("previous_session_cursor_denied", 5),
    ):
        result = denials.get(name, {})
        require(result.get("accepted") is False and result.get("errorCode") == code,
                f"{name} must provide the expected typed native denial")
    coexistence = search.get("sessionCoexistence", {})
    before, after = coexistence.get("before", {}), coexistence.get("after", {})
    require(
        coexistence.get("actor") == "bob"
        and str(coexistence.get("actorPtid", "")).startswith("ptid:")
        and before.get("authenticated") is True
        and before.get("actorPtid") == coexistence.get("actorPtid")
        and after.get("authenticated") is True
        and after.get("actorPtid") == coexistence.get("actorPtid"),
        "same-window account switch must preserve the original Bob installation session",
    )
    validate_account_scope(search)
    validate_continuity(search)
    validate_geometry(search)
    resources = search.get("resources", {})
    require(bool(resources.get("messageId")) and bool(resources.get("replyId")), "real message IDs required")
    require(len(set(resources.get("fillerIds", []))) == 55, "history must exceed the latest window")
    require(
        bool(resources.get("attachmentMessageId")) and len(resources.get("attachmentIds", [])) == 1
        and bool(resources.get("attachmentFilename")),
        "attachment filename evidence requires the real uploaded Messaging resource",
    )
    require(
        resources["attachmentFilename"] in ui["attachment_filename"]["rendering"].get("resultText", ""),
        "attachment filename must be present in the captured native Search frame",
    )


def main() -> int:
    store = EvidenceStore.from_environment(repo_root=REPO_ROOT, worktree=REPO_ROOT)
    report, source_ref = load_report(store, GATE_ID)
    validate_search_report(report, source_ref, store)
    reference = ArtifactSession(repo_root=REPO_ROOT, gate_id=GATE_ID).write_json(
        f"reports/{GATE_ID}-validation.json", {
            "artifactKind": "chat-device-search-validation", "gate": GATE_ID,
            "status": "pass", "completionStatus": "DONE", "proofStatus": "PROVEN",
            "sampleEmissionAllowed": False, "sourceArtifact": source_ref.to_dict(),
            "testedCommit": report["runtime"]["sourceIdentity"]["orchestrator"]["commit"],
            "assertionCount": len(REQUIRED_ASSERTIONS),
        }, role="validation",
    )
    print(f"PASS: {GATE_ID} validation {reference.path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
