"""Original Journey observations; never query, resolve, open or seed content."""
from __future__ import annotations

import copy
import json
import re
import time
from typing import Any

from tooling.acceptance import search_capture
from tooling.acceptance.core import GateError
from tooling.acceptance.core.harness import call_async_harness
from tooling.acceptance.gates.chat.device_search_fixture import (
    persist_fixture_artifact, search_transport, text_digest,
)
from tooling.acceptance.gates.chat.native_support import async_harness

MAX_ARTIFACT_BYTES = 8 * 1024 * 1024
MAX_REPLAY_BYTES = 32 * 1024 * 1024


def declared_public_social(source: dict[str, Any], resource: dict[str, Any]) -> bool:
    """Match the declared public owner admitted by Portal's requiresCommonRow."""
    namespace = resource.get("authorityNamespace")
    if (source.get("sourceId") != "station.social.public"
            or source.get("bindingId") != "social.station.public.read"
            or not isinstance(namespace, str)
            or not re.fullmatch(r"social:public:\S+", namespace)):
        return False
    anchor, parent = resource.get("anchor"), resource.get("parent")
    if resource.get("kind") == "social-post":
        return parent is None and (anchor is None or isinstance(anchor, dict)
                                   and anchor.get("kind") == "post"
                                   and anchor.get("id") == resource.get("id"))
    return (resource.get("kind") == "social-comment"
            and isinstance(anchor, dict) and anchor.get("kind") == "comment"
            and anchor.get("id") == resource.get("id")
            and isinstance(parent, dict) and parent.get("kind") == "social-post"
            and parent.get("authorityNamespace") == namespace)


def original_frame_transport(observation: dict[str, Any]) -> dict[str, Any]:
    """Retain complete displayed model/order, excluding private diagnostic text."""
    owner = observation["owner"]
    source = observation.get("presentation")
    if not isinstance(source, dict):
        raise GateError("Search replay has no original presentation frame")
    presentation = copy.deepcopy({key: source[key] for key in ("model", "labels", "theme")})
    model = presentation["model"]
    groups = model.get("groups") or []
    rows = [row for group in groups for row in group.get("rows", [])]
    rows += model.get("quickFunctions") or []
    rows += model.get("recentItems") or []
    displayed = observation["dom"]["rows"]
    content_rows = [row for row in rows if row.get("kind") != "function"]
    draft = owner.get("draft") or {field: owner[field] for field in ("query", "mode", "filter")}
    functions = draft["mode"] == "functions"
    if (len({row.get("rowKey") for row in rows}) != len(rows)
            or [row.get("rowKey") for row in content_rows]
            != [row.get("rowKey") for row in displayed]
            or model.get("query", "").strip() != draft["query"].strip()
            or model.get("displayedQuery") != (draft["query"] if functions else owner["query"])
            or model.get("status") != owner["status"] or model.get("isProgressive")
            or model.get("opening") or bool(model.get("functionsMode")) != functions
            or owner["status"] not in ("ready", "error", "idle")
            or (owner["status"] == "idle" and not functions)
            or [item.get("id") for item in model.get("filters", []) if item.get("active")]
            != ["functions" if functions else draft["filter"]]):
        raise GateError("Search replay presentation differs from its original owner")
    if content_rows and (owner["status"] != "ready" or functions or not owner.get("currentIntent")):
        raise GateError("Search replay cannot qualify retained rows from another intent")
    observation_rows = (owner.get("readObservation") or {}).get("rows", [])
    reads = (owner.get("readObservation") or {}).get("reads", [])
    for row in content_rows:
        association = next((item for item in observation_rows
                            if item["rowKey"] == row["rowKey"]), None)
        resource = row.get("resource") or {}
        if (not association or resource != {
                "id": association["resource"]["id"], "sourceId": association["sourceId"],
                "kind": association["resource"]["kind"],
        }):
            raise GateError("Search replay presentation has a different original resource")
        read = next(read for read in reads if read["requestId"] == association["requestId"])
        source_state = next(source for source in read["sources"]
                            if source["sourceId"] == association["sourceId"])
        if source_state.get("noStore") and not declared_public_social(
                source_state, association["resource"]):
            # Private and unknown sources need verified common sample text.
            # The declared public owner retains its original presentation.
            row["title"] = ""
            row.pop("snippet", None)
            row.pop("copyText", None)
            row["copyable"] = False
        elif row.get("copyable"):
            item = next(item for item in owner["page"].get("items", [])
                        if item["sourceId"] == association["sourceId"]
                        and item["resource"] == association["resource"])
            row["copyText"] = "\n".join(value for value in (item.get("title"), item.get("snippet")) if value)
    for group in groups:
        # Existing diagnosticPresentation consumes this public transport name.
        # The standard EvidenceStore must still apply its normal key redaction.
        group["groupId"] = group.pop("key")
    return presentation


def qualified_original_action(before: dict[str, Any], after: dict[str, Any],
                              intent: dict[str, Any]) -> dict[str, Any]:
    """Read the original bounded action vector, never derive calls from rows."""
    previous = before.get("actionObservation") or {}
    last = after.get("actionObservation") or {}
    floor, start, end = (after.get("actionHistoryFloor", 0),
                         previous.get("sequence", 0), last.get("sequence", 0))
    if (before.get("identity") != after.get("identity")
            or not all(isinstance(value, int) and not isinstance(value, bool)
                       for value in (floor, start, end))
            or end <= start or end - start > 65 or floor > start or last.get("intent") != intent
            or last.get("outcome") == "pending"):
        raise GateError("Search replay original action is missing, lost or superseded")
    actions = [action for action in [*(after.get("actionHistory") or []), last]
               if start < action.get("sequence", 0) <= end]
    if [action.get("sequence") for action in actions] != list(range(start + 1, end + 1)):
        raise GateError("Search replay has an incomplete original action interval")
    calls: list[dict[str, Any]] = []
    for action in actions:
        if (action.get("identity") != after["identity"] or action.get("truncated")
                or action.get("outcome") not in ("settled", "retryable", "denied", "cancelled")):
            raise GateError("Search replay has an unqualified original action")
        for call in action.get("calls", []):
            if (not call.get("requestId") or call.get("identity") != after["identity"]
                    or call.get("mode") not in ("suggest", "submit")
                    or not isinstance(call.get("cursor"), str)
                    or not isinstance(call.get("locale"), str)
                    or not isinstance(call.get("refresh"), bool)
                    or any(call.get(field) != action.get(field) for field in ("query", "mode", "filter"))
                    or call.get("outcome") not in ("pending", "succeeded", "failed")
                    or (call["outcome"] == "pending" and action["outcome"] != "cancelled")):
                raise GateError("Search replay call differs from its original action")
            response = call.get("responseRead")
            if call["outcome"] == "succeeded":
                if (not isinstance(response, dict) or not isinstance(response.get("partition"), str)
                        or not isinstance(response.get("sources"), list)
                        or any(response.get(field) != call.get(field) for field in
                               ("requestId", "identity", "query", "mode", "filter", "locale", "cursor", "refresh"))):
                    raise GateError("Search replay has no complete original call response")
            elif response is not None:
                raise GateError("Search replay failed call cannot supply a successful response")
            calls.append(call)
    if len({call["requestId"] for call in calls}) != len(calls):
        raise GateError("Search replay repeats an original started call")
    return copy.deepcopy({
        "fromSequence": start, "toSequence": end, "intent": intent,
        "actions": actions, "requestIds": [call["requestId"] for call in calls],
        "outcome": last["outcome"],
    })


def qualified_search_owner(owner: dict[str, Any]) -> dict[str, Any] | None:
    """Keep original reads; omit private and unknown no-store plaintext."""
    observation = owner.get("readObservation")
    if (not owner.get("open") or not owner.get("currentIntent")
            or owner.get("status") != "ready" or not observation):
        return None
    hashes = owner.get("textDigests") or {}
    if observation.get("missingRows") or not hashes.get("accepted"):
        return None
    reads = observation.get("reads") or []
    rows = observation.get("rows") or []
    items = (owner.get("page") or {}).get("items") or []
    response_read = observation.get("responseRead")
    if (len({read.get("requestId") for read in reads}) != len(reads)
            or len({row.get("rowKey") for row in rows}) != len(rows)
            or len(rows) != len(items) or not response_read
            or response_read not in reads or response_read.get("identity") != owner.get("identity")
            or any(response_read.get(field) != owner.get(field) for field in ("query", "mode", "filter"))
            or hashes.get("identity") != owner.get("identity")
            or [entry.get("rowRead") for entry in hashes.get("rows", [])] != rows):
        raise GateError("Search replay has duplicate or incomplete original reads")
    for row in rows:
        read = next((read for read in reads if read.get("requestId") == row.get("requestId")), None)
        if (not read or read.get("identity") != owner.get("identity")
                or row.get("stage") != "final"
                or any(read.get(field) != owner.get(field) for field in ("query", "mode", "filter"))
                or not any(source.get("sourceId") == row.get("sourceId")
                           for source in read.get("sources", []))
                or sum(item.get("sourceId") == row.get("sourceId")
                       and item.get("resource") == row.get("resource") for item in items) != 1):
            raise GateError("Search replay row has no matching complete original read")
    result = copy.deepcopy(owner)
    for item in result["page"].get("items", []):
        row = next(row for row in rows if row["sourceId"] == item["sourceId"]
                   and row["resource"] == item["resource"])
        read = next(read for read in reads if read["requestId"] == row["requestId"])
        source = next(source for source in read["sources"] if source["sourceId"] == row["sourceId"])
        if source.get("noStore") and not declared_public_social(source, row["resource"]):
            # Original DOM/screenshot diagnostics remain with the native Gate.
            # Only the pre-write common input can later supply replay plaintext.
            item.pop("title", None)
            item.pop("snippet", None)
    return result


def same_result_frame(frame: dict[str, Any], observed: dict[str, Any]) -> bool:
    """Selection is an interaction; content and its complete issuance are not."""
    current = original_frame_transport(observed)
    baseline = copy.deepcopy(frame["presentation"])
    current["model"].pop("selectedKey", None)
    baseline["model"].pop("selectedKey", None)
    before, after = frame["owner"], observed["owner"]
    return (current == baseline
            and all(before.get(field) == after.get(field) for field in
                    ("open", "currentIntent", "identity", "draft", "query", "mode", "filter", "status",
                     "readObservation", "textDigests", "page"))
            and frame["displayedRows"] == observed["dom"]["rows"]
            and frame["viewport"] == observed["presentation"]["geometry"]["viewport"]
            and frame["environment"] == observed["presentation"].get("environment"))


def qualify_original_open(before: dict[str, Any], row_key: str,
                          result: dict[str, Any], previous_id: str | None) -> dict[str, Any]:
    if not result.get("accepted"):
        raise GateError("Search replay cannot observe its original Open")
    opened = result.get("observation") or {}
    association = next((row for row in before["readObservation"]["rows"]
                        if row.get("rowKey") == row_key), None)
    read = next((read for read in before["readObservation"]["reads"]
                 if read.get("requestId") == (association or {}).get("requestId")), None)
    if (not opened.get("requestId") or opened["requestId"] == previous_id
            or opened.get("identity") != before.get("identity")
            or association is None or read is None
            or opened.get("rowRead") != association or opened.get("read") != read
            or opened.get("resource") != association.get("resource")
            or opened.get("sourceId") != association.get("sourceId")):
        raise GateError("Search replay Open does not consume this displayed original row")
    if opened.get("phase") != "original-target" or opened.get("outcome") != "opened":
        raise GateError("Search replay original target has not completed")
    resolved = opened.get("resolved") or {}
    if (not resolved.get("resource") or resolved.get("resolverBinding") not in (
            "messaging.device.open", "social.device.open", "social.station.public.open")):
        raise GateError("Search replay has no original resolved target binding")
    return copy.deepcopy(opened)


class DeviceSearchReplayRecorder:
    """One bounded journal owned by the existing Gate and common fixture."""

    def __init__(self, gate: Any) -> None:
        self.gate = gate
        self.entries: list[dict[str, Any]] = []
        self.frames: list[dict[str, Any]] = []
        self.transitions: list[dict[str, Any]] = []
        self.open_ids: set[str] = set()
        self.artifact_bytes = 0
        self.journal_ref: dict[str, Any] | None = None
        self.requirements = copy.deepcopy(
            getattr(gate.common_fixture, "scope", {}).get("replayRequirements"),
        )
        gate.report.runtime["search"]["originalReplay"] = {
            "kind": "original-operation-observations",
            "inputRef": gate.common_fixture.input_ref,
            "state": "recording",
        }

    def persist(self, name: str, payload: dict[str, Any]) -> dict[str, Any]:
        if self.journal_ref is not None:
            raise GateError("Search replay original journal is already frozen")
        # Count the original writer's JSON encoding before persistence. The
        # recorder shares the Portal limits; it cannot create an oversized
        # collection which only fails once the user opens the replay.
        size = len((json.dumps(search_transport(payload), indent=2, sort_keys=True, default=str) + "\n").encode("utf-8"))
        if size > MAX_ARTIFACT_BYTES or self.artifact_bytes + size > MAX_REPLAY_BYTES:
            raise GateError("Search replay original artifact budget exceeded")
        reference = persist_fixture_artifact(self.gate, name, payload)
        self.artifact_bytes += size
        return reference

    def publish_journal(self) -> dict[str, Any]:
        """Freeze original references once; missing operations remain gaps."""
        if self.journal_ref is not None:
            return self.journal_ref
        frames = [{
            "name": frame["name"], "frameRef": frame["frameRef"],
            "ownerObservationRef": frame["ownerObservationRef"],
            **({"viewport": frame["viewport"]} if "viewport" in frame else {}),
        } for frame in self.frames]
        requirements = self.requirements
        if (not isinstance(requirements, dict) or requirements.get("version") != 1
                or not requirements.get("operations") or not requirements.get("assertions")
                or requirements != self.gate.common_fixture.scope.get("replayRequirements")):
            raise GateError("Search replay has no frozen original script requirements")
        gaps = []
        previous_index = -1
        for step in requirements["operations"]:
            matches = [(index, entry) for index, entry in enumerate(self.entries) if entry["name"] == step["id"]]
            if len(matches) != 1:
                gaps.append({"stepId": step["id"], "reason": "missing-original-operation"})
                continue
            index, entry = matches[0]
            if index <= previous_index:
                gaps.append({"stepId": step["id"], "reason": "wrong-original-operation-order"})
            previous_index = index
            if step["kind"] == "function-navigation":
                valid = entry.get("kind") == step["kind"] and entry["rowKey"] == step["rowKey"]
            else:
                binding = self.gate.common_fixture.bindings.get(step["sampleKey"])
                frame = next((frame for frame in self.frames if frame["frameRef"] == entry["frameRef"]), None)
                reads = ((frame or {}).get("owner", {}).get("readObservation") or {}).get("rows", [])
                row = next((row for row in reads if row["rowKey"] == entry["rowKey"]), None)
                valid = bool(binding and row and row["resource"]["id"] == binding["resourceId"]
                             and entry.get("originalRequestId"))
            if not valid:
                gaps.append({"stepId": step["id"], "reason": "wrong-original-operation-target"})
        # Keep incomplete observed actions as gaps too; requirements never
        # transform another action's missing target/Return into a refusal.
        for entry in self.entries:
            if not entry.get("navigationRef") and not entry.get("targetObservationRef"):
                gaps.append({"stepId": entry["name"], "reason": "missing-original-target"})
            if entry.get("originalRequestId") and (
                    not entry.get("returnRef") or not entry.get("returnFrameRef")):
                gaps.append({"stepId": entry["name"], "reason": "missing-original-return"})
        evidence = self.gate.report.evidence
        fixture_refs = {
            "inputRef": self.gate.common_fixture.input_ref,
            "identityRef": evidence["common-identities"],
            "receiptRefs": [ref for name, ref in evidence.items()
                            if name.startswith("common-receipt-")],
            "readbackRefs": [ref for name, ref in evidence.items()
                             if name.startswith("common-readback-")],
            "referenceRefs": [ref for name, ref in evidence.items()
                              if name.startswith("common-reference-")],
        }
        observations = []
        for name, capture in self.gate.report.runtime["search"].get("ui", {}).items():
            rendering = capture.get("rendering") or {}
            if "originalObservation" not in rendering:
                continue
            reference = self.persist(f"replay-observation-{name}", {
                "artifactKind": "search-original-capture-observation",
                "inputRef": self.gate.common_fixture.input_ref,
                "captureName": name, "screenshot": capture["screenshot"], "dom": capture["dom"],
                "observation": copy.deepcopy(rendering["originalObservation"]),
            })
            observations.append((rendering, reference))
        self.journal_ref = self.persist("replay-journal", {
            "artifactKind": "search-original-journal",
            "fixture": fixture_refs, "frames": frames,
            "entries": copy.deepcopy(self.entries),
            "transitions": copy.deepcopy(self.transitions),
            "gaps": gaps,
        })
        # Live actions need the complete inline observation. Replace it only
        # after all original archives and the journal are safely persisted;
        # a failed write must leave the original report available to cleanup.
        for rendering, reference in observations:
            rendering["originalObservationRef"] = reference
            del rendering["originalObservation"]
        self.gate.report.runtime["search"]["originalReplay"] = {
            "kind": "original-operation-observations", "state": "recorded",
            "inputRef": self.gate.common_fixture.input_ref, "journalRef": self.journal_ref,
            "frameCount": len(frames), "entryCount": len(self.entries),
            "transitionCount": len(self.transitions), "gapCount": len(gaps),
            "artifactBytes": self.artifact_bytes,
        }
        return self.journal_ref

    @staticmethod
    def remaining(deadline: float) -> float:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise GateError("Search replay original capture deadline exhausted")
        return remaining

    def observe_search(self, deadline: float) -> dict[str, Any]:
        owner = async_harness(self.gate.receiver, "deviceSearchPresentation",
                              {"includeTextDigests": True}, timeout=self.remaining(deadline))
        expected = self.gate.common_fixture.actor_scope["alice"]["readIdentity"]
        if owner.get("identity") != expected:
            raise GateError("Search replay actor activation changed")
        qualified = qualified_search_owner(owner)
        if qualified is None:
            draft = owner.get("draft") or {}
            local = owner.get("open") and (
                (draft.get("mode") == "functions" and owner.get("status") == "idle")
                or owner.get("status") == "error"
            )
            # A terminal local/error frame has no content issuance. Do not
            # discard retained private rows to make it appear replayable.
            if not local or (owner.get("page") or {}).get("items"):
                return {"accepted": False, "owner": None}
            qualified = copy.deepcopy(owner)
        dom = self.gate.receiver.execute_script(
            "const context = (() => {" + search_capture.SEARCH_RETURN_CONTEXT_JS + "})();" + """
            const body = document.querySelector('.pt-search-body');
            return {
                displayedQuery: body?.dataset.displayedQuery,
                query: document.querySelector('.pt-search-field input')?.value.trim(),
                context,
                rows: [...document.querySelectorAll('.pt-search-row[data-resource-id]')].map(row => ({
                    rowKey: row.dataset.searchRowKey, sourceId: row.dataset.sourceId,
                    id: row.dataset.resourceId, kind: row.dataset.resourceKind,
                })),
            };
        """)
        expected_rows = [{
            "rowKey": row["rowKey"], "sourceId": row["sourceId"],
            "id": row["resource"]["id"], "kind": row["resource"]["kind"],
        } for row in (qualified.get("readObservation") or {}).get("rows", [])]
        # The original UI groups results by kind. Its DOM order is retained in
        # this observation; do not impose the fused response's interleaved order.
        same_rows = sorted(dom.get("rows", []), key=lambda row: row.get("rowKey", "")) \
            == sorted(expected_rows, key=lambda row: row["rowKey"])
        draft = qualified.get("draft") or {"query": qualified["query"]}
        displayed_query = draft["query"] if draft.get("mode") == "functions" else qualified["query"]
        return {"accepted": dom.get("query") == draft["query"].strip()
                and dom.get("displayedQuery") == displayed_query and same_rows,
                "owner": qualified, "dom": dom}

    def observe_frame(self, deadline: float) -> dict[str, Any]:
        observed = self.observe_search(deadline)
        if not observed["accepted"]:
            return observed
        observed["presentation"] = self.gate.presentation_frame()
        self.remaining(deadline)
        if not observed["presentation"]:
            return {"accepted": False, "reason": "missing-original-presentation"}
        if observed["owner"]["status"] == "idle":
            # DOM has no distinct idle marker for local functions. This value
            # comes from the original owner in the same capture transaction.
            observed["presentation"] = copy.deepcopy(observed["presentation"])
            observed["presentation"]["model"]["status"] = "idle"
        # Validate the exact complete model inside the same before/after
        # native screenshot transaction, not after another source publishes.
        try:
            original_frame_transport(observed)
        except GateError:
            return {"accepted": False, "reason": "original-owner-presentation-changed"}
        return observed

    def capture_frame(self, name: str) -> tuple[dict[str, Any], dict[str, Any]]:
        if self.journal_ref is not None:
            raise GateError("Search replay original journal is already frozen")
        if name in self.gate.report.runtime["search"].get("ui", {}):
            raise GateError("Search replay original capture identity already exists")
        self.gate.visible(name, lambda: bool(self.gate.receiver.find_elements(".pt-search-field")),
                          observation=self.observe_frame)
        capture = self.gate.report.runtime["search"]["ui"][name]
        observed = capture["rendering"]["originalObservation"]
        if not observed.get("accepted") or not capture["rendering"].get("assertionPassed"):
            raise GateError("Search replay has no stable original presentation capture")
        return capture, observed

    def record_frame(self, name: str) -> dict[str, Any]:
        if len(self.frames) >= 64 or any(frame["name"] == name for frame in self.frames):
            raise GateError("Search replay original frame budget or identity exceeded")
        capture, observed = self.capture_frame(name)
        return self.store_frame(name, capture, observed)

    def store_frame(self, name: str, capture: dict[str, Any],
                    observed: dict[str, Any]) -> dict[str, Any]:
        if len(self.frames) >= 64 or any(frame["name"] == name for frame in self.frames):
            raise GateError("Search replay original frame budget or identity exceeded")
        presentation = original_frame_transport(observed)
        owner = observed["owner"]
        owner_ref = self.persist("replay-owner-" + name, owner)
        frame_ref = self.persist("replay-frame-" + name, {
            "artifactKind": "search-original-frame",
            "inputRef": self.gate.common_fixture.input_ref,
            "ownerObservationRef": owner_ref, "presentation": presentation,
            "viewport": copy.deepcopy(observed["presentation"]["geometry"]["viewport"]),
            "environment": copy.deepcopy(observed["presentation"].get("environment")),
            "displayedRows": observed["dom"]["rows"], "context": observed["dom"]["context"],
            "screenshot": capture["screenshot"], "dom": capture["dom"],
        })
        frame = {
            "name": name, "frameRef": frame_ref, "ownerObservationRef": owner_ref,
            "owner": owner, "presentation": presentation,
            "displayedRows": observed["dom"]["rows"], "context": observed["dom"]["context"],
            "viewport": copy.deepcopy(observed["presentation"]["geometry"]["viewport"]),
            "environment": copy.deepcopy(observed["presentation"].get("environment")),
        }
        self.frames.append(frame)
        return frame

    def begin_action(self, name: str, intent: dict[str, Any]) -> dict[str, Any]:
        if len(self.transitions) >= 64:
            raise GateError("Search replay original transition budget exceeded")
        frame = self.record_frame(name + "_before_action")
        intent = copy.deepcopy(intent)
        if intent.get("kind") == "more":
            cursor = (frame["owner"].get("page") or {}).get("nextCursor")
            if not cursor or intent.get("continuation", cursor) != cursor:
                raise GateError("Search replay More has no matching original continuation")
            intent["continuation"] = cursor
        return {"name": name, "intent": intent, "frame": frame}

    def finish_action(self, pending: dict[str, Any]) -> dict[str, Any]:
        frame = self.record_frame(pending["name"] + "_after_action")
        observed = qualified_original_action(pending["frame"]["owner"], frame["owner"], pending["intent"])
        action_ref = self.persist("replay-action-" + pending["name"], {
            "artifactKind": "search-original-action",
            "inputRef": self.gate.common_fixture.input_ref,
            "beforeFrameRef": pending["frame"]["frameRef"], "afterFrameRef": frame["frameRef"],
            "beforeOwnerRef": pending["frame"]["ownerObservationRef"],
            "afterOwnerRef": frame["ownerObservationRef"], **observed,
        })
        transition = {
            "name": pending["name"], "fromFrameRef": pending["frame"]["frameRef"],
            "frameRefs": [frame["frameRef"]], "nativeActionRef": action_ref,
            "nativeObservationRefs": [frame["frameRef"]],
            "intent": observed["intent"], "requestIds": observed["requestIds"],
            "outcome": observed["outcome"],
        }
        self.transitions.append(transition)
        return transition

    def begin_function(self, name: str, row_key: str) -> dict[str, Any]:
        if len(self.entries) >= 64:
            raise GateError("Search replay original operation budget exceeded")
        self.gate.common_fixture.verify_scope()
        frame = self.record_frame(name + "_before_navigation")
        model = frame["presentation"]["model"]
        rows = [row for group in model.get("groups", []) for row in group.get("rows", [])]
        rows += model.get("quickFunctions") or []
        rows += model.get("recentItems") or []
        matches = [row for row in rows if row.get("rowKey") == row_key]
        if len(matches) != 1 or matches[0].get("kind") != "function":
            raise GateError("Search replay function is absent from the original displayed frame")
        return {
            "name": name, "rowKey": row_key, "frameRef": frame["frameRef"],
            "ownerObservationRef": frame["ownerObservationRef"], "owner": frame["owner"],
            "previousSequence": frame["owner"].get("functionNavigationSequence") or 0,
            "returnContext": frame["context"],
        }

    def observe_function(self, pending: dict[str, Any], deadline: float) -> dict[str, Any]:
        view = async_harness(self.gate.receiver, "deviceSearchPresentation", {},
                             timeout=self.remaining(deadline))
        sequence = view.get("functionNavigationSequence")
        if sequence is None or sequence == pending["previousSequence"]:
            return {"accepted": False, "reason": "original-function-not-observed"}
        result = async_harness(self.gate.receiver, "deviceSearchFunctionNavigation",
                               {"sequence": sequence}, timeout=self.remaining(deadline))
        observation = result.get("observation") or {}
        if (result.get("accepted") is not True or isinstance(sequence, bool)
                or not isinstance(sequence, int) or sequence != pending["previousSequence"] + 1
                or observation.get("sequence") != sequence
                or view.get("identity") != pending["owner"]["identity"]
                or observation.get("identity") != view.get("identity")
                or observation.get("rowKey") != pending["rowKey"] or view.get("open")):
            raise GateError("Search replay function belongs to another original operation")
        if observation.get("outcome") != "executed":
            return {"accepted": False, "reason": "original-function-not-executed"}
        target = self.gate.receiver.execute_script("""
            const destination = arguments[0];
            if (destination.page !== 'settings') return null;
            const hosts = [...document.querySelectorAll('[data-pt-section-host]')]
                .filter(node => node.getAttribute('data-pt-section-host') === destination.tab);
            const sections = [...document.querySelectorAll('[data-settings-section]')]
                .filter(node => node.getAttribute('data-settings-section') === destination.tab
                    && node.getAttribute('aria-current') === 'page');
            const groups = [...document.querySelectorAll('[data-settings-group]')]
                .filter(node => node.getAttribute('aria-pressed') === 'true');
            return hosts.length === 1 && sections.length === 1 && groups.length === 1
                ? {page: 'settings', tab: destination.tab,
                   group: groups[0].getAttribute('data-settings-group')} : null;
        """, observation.get("destination") or {})
        if target is None:
            return {"accepted": False, "reason": "original-function-target-not-observed"}
        after = async_harness(self.gate.receiver, "deviceSearchPresentation", {},
                              timeout=self.remaining(deadline))
        if (after.get("identity") != view.get("identity") or after.get("open")
                or after.get("functionNavigationSequence") != sequence):
            return {"accepted": False, "reason": "original-function-target-stale"}
        return {"accepted": True, "navigation": observation, "target": target}

    def finish_function(self, pending: dict[str, Any], capture_name: str) -> dict[str, Any]:
        capture = self.gate.report.runtime["search"]["ui"][capture_name]
        observed = capture["rendering"].get("originalObservation") or {}
        if not observed.get("accepted") or not capture["rendering"].get("assertionPassed"):
            raise GateError("Search replay has no captured original function target")
        reference = self.persist("replay-function-" + pending["name"], {
            "artifactKind": "search-original-function-navigation",
            "inputRef": self.gate.common_fixture.input_ref,
            "beforeFrameRef": pending["frameRef"],
            "beforeOwnerRef": pending["ownerObservationRef"],
            "action": "original-semantic-row-click", "rowKey": pending["rowKey"],
            "navigation": observed["navigation"], "target": observed["target"],
            "screenshot": capture["screenshot"], "dom": capture["dom"],
        })
        entry = {
            "name": pending["name"], "kind": "function-navigation", "rowKey": pending["rowKey"],
            "frameRef": pending["frameRef"], "ownerObservationRef": pending["ownerObservationRef"],
            "navigationRef": reference, "navigationSequence": observed["navigation"]["sequence"],
            "destination": observed["target"], "returnContext": pending["returnContext"],
        }
        self.entries.append(entry)
        return entry

    def begin_open(self, name: str, row_key: str,
                   *, frame: dict[str, Any] | None = None) -> dict[str, Any]:
        if len(self.entries) >= 64:
            raise GateError("Search replay original operation budget exceeded")
        self.gate.common_fixture.verify_scope()
        capture, observed = self.capture_frame(name + "_before_open")
        if frame is None:
            # Keep every click's actual capture below. A changed selection on
            # the same complete issued result is not another result state.
            frame = next((candidate for candidate in reversed(self.frames)
                          if same_result_frame(candidate, observed)), None)
            if frame is None:
                frame = self.store_frame(name + "_before_open", capture, observed)
        else:
            if not any(existing is frame for existing in self.frames):
                raise GateError("Search replay Open has no recorder-owned result frame")
        if not same_result_frame(frame, observed):
            raise GateError("Search replay result frame changed before original Open")
        owner, context = observed["owner"], observed["dom"]["context"]
        if sum(row.get("rowKey") == row_key
               for row in owner["readObservation"]["rows"]) != 1 \
                or context.get("selectedRowKey") != row_key:
            raise GateError("Search replay clicked row is absent from the original frame")
        before_owner_ref = self.persist("replay-before-owner-" + name, owner)
        before_ref = self.persist("replay-before-open-" + name, {
            "artifactKind": "search-original-operation-frame",
            "frameRef": frame["frameRef"], "inputRef": self.gate.common_fixture.input_ref,
            "ownerObservationRef": before_owner_ref, "presentation": original_frame_transport(observed),
            "displayedRows": observed["dom"]["rows"], "context": context,
            "viewport": observed["presentation"]["geometry"]["viewport"],
            "environment": observed["presentation"].get("environment"),
            "screenshot": capture["screenshot"], "dom": capture["dom"],
        })
        return {"name": name, "rowKey": row_key, "frameRef": frame["frameRef"], "owner": owner,
                "ownerObservationRef": frame["ownerObservationRef"],
                 "beforeObservationRef": before_ref,
                "previousOpenId": owner.get("openRequestId"),
                "returnContext": context}

    def observe_open(self, pending: dict[str, Any], deadline: float,
                     *, social: bool = False) -> dict[str, Any]:
        view = async_harness(self.gate.receiver, "deviceSearchPresentation", {},
                             timeout=self.remaining(deadline))
        request_id = view.get("openRequestId")
        if not request_id or request_id == pending["previousOpenId"]:
            return {"accepted": False, "reason": "original-open-not-observed"}
        result = async_harness(self.gate.receiver, "deviceSearchOpenObservation",
                               {"requestId": request_id}, timeout=self.remaining(deadline))
        if result.get("observation", {}).get("outcome") == "pending":
            return {"accepted": False, "reason": "original-open-pending"}
        opened = qualify_original_open(pending["owner"], pending["rowKey"],
                                       result, pending["previousOpenId"])
        if view.get("identity") != opened["identity"] or view.get("open"):
            raise GateError("Search replay original destination or activation changed")
        target = call_async_harness(
            self.gate.receiver, "observeSearchTarget", {"originalRequestId": request_id},
            namespace="moments", script_timeout=self.remaining(deadline),
        ) if social else async_harness(
            self.gate.receiver, "observeSearchTarget", {"originalRequestId": request_id},
            timeout=self.remaining(deadline),
        )
        if not target or not target.get("accepted"):
            return {"accepted": False, "reason": (target or {}).get("reason", "original-target-not-observed")}
        resolved = opened["resolved"]
        if (target.get("originalRequestId") != request_id
                or target.get("identity") != opened["identity"]
                or target.get("actorId") != self.gate.common_fixture.actor_scope["alice"]["actorId"]
                or target.get("sessionEpoch") != self.gate.common_fixture.actor_scope["alice"]["sessionEpoch"]
                or target.get("generation") != opened["generation"]
                or target.get("rowKey") != pending["rowKey"]
                or target.get("sourceId") != opened["sourceId"]
                or target.get("readRequestId") != opened["read"]["requestId"]
                or target.get("read") != opened["read"]
                or target.get("requested") != opened["resource"]
                or target.get("resolved") != resolved["resource"]
                or target.get("resolverBinding") != resolved["resolverBinding"]):
            raise GateError("Search replay target belongs to a different original operation")
        return {"accepted": True, "opened": opened, "target": target}

    def finish_open(self, pending: dict[str, Any], capture_name: str) -> dict[str, Any]:
        capture = self.gate.report.runtime["search"]["ui"][capture_name]
        observed = capture["rendering"]["originalObservation"]
        if not observed.get("accepted") or not capture["rendering"].get("assertionPassed"):
            raise GateError("Search replay has no captured original target")
        opened = observed["opened"]
        request_id = opened["requestId"]
        if request_id in self.open_ids:
            raise GateError("Search replay cannot reuse an original Open UUID")
        open_ref = self.persist("replay-open-" + pending["name"], {
            "artifactKind": "search-original-open", "frameRef": pending["frameRef"],
            "beforeObservationRef": pending["beforeObservationRef"],
            "action": "original-semantic-row-click", "rowKey": pending["rowKey"],
            "observation": opened, "screenshot": capture["screenshot"], "dom": capture["dom"],
        })
        target = observed["target"]
        target_ref = self.persist("replay-target-" + pending["name"], target) if target is not None else None
        bodies = (self.bind_message_bodies(target, target_ref)
                  if target and target["resolverBinding"] == "messaging.device.open"
                  else self.bind_bodies(target, target_ref) if target else [])
        entry = {
            "name": pending["name"], "rowKey": pending["rowKey"],
            "query": pending["owner"]["query"], "filter": pending["owner"]["filter"],
            "frameRef": pending["frameRef"], "originalRequestId": request_id,
            "beforeObservationRef": pending["beforeObservationRef"],
            "ownerObservationRef": pending["ownerObservationRef"],
            "originalOpenRef": open_ref, "targetObservationRef": target_ref, "bodies": bodies,
            "returnContext": pending["returnContext"],
        }
        self.open_ids.add(request_id)
        self.entries.append(entry)
        return entry

    def bind_message_bodies(self, target: dict[str, Any],
                            target_ref: dict[str, Any]) -> list[dict[str, Any]]:
        common = self.gate.common_fixture
        conversation_id = (target.get("destination") or {}).get("conversationId")
        if (not conversation_id or conversation_id != common.scope["conversationId"]
                or (target.get("conversation") or {}).get("conversationId") != conversation_id
                or not target.get("window", {}).get("loaded")):
            raise GateError("Search replay has no original loaded Messaging conversation")
        windows = [target.get("messages", []), (target.get("thread") or {}).get("replies", [])]
        if sum(len(window) for window in windows) > 2048:
            raise GateError("Search replay Messaging window budget exceeded")
        unique: dict[str, dict[str, Any]] = {}
        for window in windows:
            if len({body.get("id") for body in window}) != len(window):
                raise GateError("Search replay has duplicate Messaging window rows")
            for body in window:
                if not isinstance(body.get("id"), str) or not body["id"]:
                    raise GateError("Search replay message has no original ID")
                previous = unique.get(body.get("id"))
                if previous and previous != body:
                    raise GateError("Search replay has mixed Messaging body observations")
                unique[body.get("id")] = body
        if not unique:
            raise GateError("Search replay has no loaded Messaging bodies")
        result = []
        for resource_id, body in unique.items():
            matches = [binding for binding in common.bindings.values()
                       if binding["resourceIdSha256"] == text_digest(resource_id)["sha256"]]
            if len(matches) != 1:
                raise GateError("Search replay message has no unique pre-write receipt")
            binding = matches[0]
            sample = common.sample(binding["sampleKey"])
            parent_id = binding["parentId"]
            if (sample.kind != "message" or body.get("body") != binding["textDigest"]
                    or body.get("authorId") != common.actor_scope["bob"]["actorId"]
                    or body.get("conversationId") != conversation_id
                    or (body.get("threadRootUlid") or None) != (parent_id or None)
                    or (body.get("replyToUlid") or None) != (parent_id or None)
                    or sample.parent_key and common.bindings[sample.parent_key]["resourceId"] != parent_id
                    or not sample.parent_key and parent_id):
                raise GateError("Search replay loaded message differs from its original write")
            readback_ref = self.persist(
                f"replay-readback-{target['originalRequestId']}-{sample.key}", {
                    "inputRef": common.input_ref, "sampleKey": sample.key,
                    "originalRequestId": target["originalRequestId"], "targetObservationRef": target_ref,
                    "readback": {
                        "messageId": resource_id, "conversationId": conversation_id,
                        "authorPtidSha256": text_digest(body["authorId"])["sha256"],
                        "textSha256": body["body"]["sha256"], "textByteLength": body["body"]["byteLength"],
                        "threadRootMessageId": parent_id, "replyToMessageId": parent_id,
                    },
                },
            )
            result.append({
                "id": resource_id, "sampleKey": sample.key,
                "receiptRef": self.gate.report.evidence["common-receipt-" + sample.key],
                "readbackRef": readback_ref,
                **({"parentReceiptRef": self.gate.report.evidence["common-receipt-" + sample.parent_key]}
                   if sample.parent_key else {}),
            })
        return result

    def bind_bodies(self, target: dict[str, Any], target_ref: dict[str, Any]) -> list[dict[str, Any]]:
        common = self.gate.common_fixture
        bodies = [target["post"], *target["comments"]]
        if len(bodies) > 1025 or len({body["id"] for body in bodies}) != len(bodies):
            raise GateError("Search replay has an invalid original Social window")
        result = []
        for body in bodies:
            matches = [binding for binding in common.bindings.values()
                       if binding["resourceIdSha256"] == text_digest(body["id"])["sha256"]]
            if len(matches) != 1:
                raise GateError("Search replay body has no unique pre-write sample receipt")
            binding = matches[0]
            sample_key = binding["sampleKey"]
            sample = common.sample(sample_key)
            comment = body is not target["post"]
            if (sample.kind != ("social-comment" if comment else "social-post")
                    or body["body"] != binding["textDigest"]
                    or body["authorId"] != common.actor_scope["bob"]["actorId"]
                    or sample.audience != ("FRIENDS" if target["resolverBinding"] == "social.device.open" else "PUBLIC")
                    or comment and body.get("replyToCommentId")
                    or (body.get("postId") != target["post"]["id"] if comment
                        else sample.parent_key is not None)
                    or comment and binding["parentId"] != body["postId"]):
                raise GateError("Search replay loaded body differs from its original write")
            readback = {
                ("commentIdSha256" if comment else "postIdSha256"): binding["resourceIdSha256"],
                "textSha256": body["body"]["sha256"], "textByteLength": body["body"]["byteLength"],
                "authorPtidSha256": text_digest(body["authorId"])["sha256"],
                **({"postIdSha256": text_digest(body["postId"])["sha256"]} if comment else {}),
            }
            readback_ref = self.persist(
                f"replay-readback-{target['originalRequestId']}-{sample_key}", {
                    "inputRef": common.input_ref, "sampleKey": sample_key, "readback": readback,
                    "originalRequestId": target["originalRequestId"], "targetObservationRef": target_ref,
                },
            )
            receipt_ref = self.gate.report.evidence["common-receipt-" + sample_key]
            result.append({
                "id": body["id"], "sampleKey": sample_key, "receiptRef": receipt_ref,
                "readbackRef": readback_ref,
                **({"parentReceiptRef": self.gate.report.evidence["common-receipt-" + sample.parent_key]}
                   if comment else {}),
            })
        return result

    def record_return(self, entry: dict[str, Any], capture_name: str) -> None:
        if entry.get("returnRef"):
            raise GateError("Search replay original Return is already recorded")
        capture = self.gate.report.runtime["search"]["ui"][capture_name]
        observation = capture["rendering"].get("originalObservation") or {}
        owner = observation.get("owner") or {}
        if (not capture["rendering"].get("assertionPassed") or not capture["rendering"].get("searchOpen")
                or not observation.get("accepted") or owner.get("query") != entry["query"]
                or owner.get("filter") != entry["filter"]
                or not search_capture.search_return_context_matches(
                    entry["returnContext"], observation.get("dom", {}).get("context", {}),
                )):
            raise GateError("Search replay has no actual Search return capture")
        # Use the already completed stable Return transaction. Never issue an
        # extra query/capture or borrow the next click's before-frame.
        returned = self.store_frame(capture_name, capture, observation)
        entry["returnFrameRef"] = returned["frameRef"]
        entry["returnRef"] = self.persist("replay-return-" + entry["name"], {
            "artifactKind": "search-original-return", "originalRequestId": entry["originalRequestId"],
            "originalOpenRef": entry["originalOpenRef"],
            "frameRef": entry["frameRef"], "owner": owner,
            "beforeObservationRef": entry["beforeObservationRef"],
            "returnFrameRef": returned["frameRef"],
            "returnOwnerObservationRef": returned["ownerObservationRef"],
            "displayedRows": observation["dom"]["rows"],
            "context": {"before": entry["returnContext"], "after": observation["dom"]["context"]},
            "screenshot": capture["screenshot"], "dom": capture["dom"],
        })
