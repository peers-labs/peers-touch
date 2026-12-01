"""Pre-write Search samples and original write receipts, owned by the Journey."""
from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any

from tooling.acceptance.core import GateError, REPO_ROOT
from tooling.acceptance.core.evidence_store import (
    RUN_GATE_ENV, RUN_ID_ENV, RUN_WORKSPACE_ENV,
    current_artifact_ref, write_current_json,
)
from tooling.acceptance.gates.chat.native_support import async_harness

_TRANSPORT = json.loads((
    REPO_ROOT / "packages/prototypes/shared/ui-system/search/search-replay-transport.json"
).read_text(encoding="utf-8"))


def search_transport(payload: dict[str, Any]) -> dict[str, Any]:
    """Encode declared public identifiers, never rename arbitrary secret fields."""
    fields = _TRANSPORT["fields"]
    reserved = set(fields.values())
    group_model, group_wire = _TRANSPORT["groupIdentity"]

    def visit(value: Any, location: str = "", group: bool = False) -> Any:
        if isinstance(value, list):
            return [visit(item, location, group) for item in value]
        if not isinstance(value, dict):
            return value
        result = {}
        for field, child in value.items():
            if field in reserved:
                raise GateError(f"Search transport contains reserved field {field}")
            name = group_wire if group and field == group_model else fields.get(field, field)
            if name in result:
                raise GateError(f"Search transport has conflicting field {name}")
            if (field in fields or name != field) and child is not None and not isinstance(child, str):
                raise GateError(f"Search transport identifier {field} is not text")
            result[name] = visit(child, field, location == "model" and field == "groups")
        return result

    return {"artifactKind": _TRANSPORT["artifactKind"], "payload": visit(payload)}


def text_digest(text: str) -> dict[str, Any]:
    encoded = text.encode("utf-8")
    return {"sha256": hashlib.sha256(encoded).hexdigest(), "byteLength": len(encoded)}


@dataclass(frozen=True)
class SearchSample:
    key: str
    kind: str
    text: str
    parent_key: str | None = None
    audience: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "sampleKey": self.key, "kind": self.kind, "authorKey": "bob",
            "parentKey": self.parent_key, "audience": self.audience,
            "text": self.text, "textDigest": text_digest(self.text),
        }


def chat_samples(query: str, token: str, count: int) -> tuple[SearchSample, ...]:
    return (
        SearchSample("message", "message", f"{query} 原始正文"),
        SearchSample("reply", "message", f"线程 {token}", parent_key="message"),
        *(SearchSample(f"filler-{index}", "message", f"filler-{token}-{index:03d}")
          for index in range(1, count + 1)),
    )


def social_samples(query: str, token: str) -> tuple[SearchSample, ...]:
    return (
        SearchSample("public-post", "social-post", f"{query} 公开帖子", audience="PUBLIC"),
        SearchSample("private-post", "social-post", f"{query} 私密帖子", audience="FRIENDS"),
        SearchSample("public-comment", "social-comment", f"{query} 历史公开评论",
                     parent_key="public-post", audience="PUBLIC"),
        SearchSample("private-comment", "social-comment", f"{query} 历史私密评论",
                     parent_key="private-post", audience="FRIENDS"),
        *(SearchSample(f"new-{audience}-{index}", "social-comment",
                       f"new-{audience}-{token}-{index}", parent_key=f"{audience}-post",
                       audience="PUBLIC" if audience == "public" else "FRIENDS")
          for index in range(22) for audience in ("public", "private")),
    )


def persist_fixture_artifact(gate: Any, name: str, payload: dict[str, Any]) -> dict[str, Any]:
    path = f"evidence/{gate.gate_id}-common-{name}.json"
    transport = search_transport(payload)
    written = write_current_json(path, transport, repo_root=REPO_ROOT)
    # Redaction is mandatory; if it changed a synthetic input, it cannot be
    # advertised as the same sample that the original write will receive.
    if json.loads(written.read_text(encoding="utf-8")) != transport:
        raise GateError("Search common sample changed during evidence persistence")
    reference = current_artifact_ref(path, repo_root=REPO_ROOT).to_dict()
    gate.report.evidence[f"common-{name}"] = reference
    return reference


def observe_fixture_actors(gate: Any) -> dict[str, Any]:
    actors = {}
    for role in ("alice", "bob"):
        identity = async_harness(gate.clients[role], "identityState", {})
        search = async_harness(gate.clients[role], "deviceSearchPresentation", {})
        read_identity = search.get("identity")
        try:
            epoch, actor = json.loads(read_identity)
        except (ValueError, TypeError):
            raise GateError("Search common fixture has no original activation identity") from None
        if (identity.get("authenticated") is not True
                or identity.get("actorPtid") != gate.ptids[role] or actor != gate.ptids[role]
                or not isinstance(epoch, int) or isinstance(epoch, bool) or epoch < 0):
            raise GateError("Search common fixture actor or activation changed")
        actors[role] = {
            "actorId": actor, "sessionEpoch": epoch, "readIdentity": read_identity,
            "deviceId": gate.device_ids[role],
        }
    return actors


class DeviceSearchCommonFixture:
    """One immutable input; receipt bindings never become another content store."""

    def __init__(self, gate: Any, samples: tuple[SearchSample, ...]) -> None:
        self.gate = gate
        self.samples = MappingProxyType({sample.key: sample for sample in samples})
        if (len(self.samples) != len(samples) or any(
                sample.parent_key and sample.parent_key not in self.samples for sample in samples)):
            raise GateError("Search common fixture has duplicate samples or missing parents")
        self.bindings: dict[str, dict[str, Any]] = {}
        self.resource_hashes: set[str] = set()

    def prepare(self) -> None:
        if hasattr(self, "input_ref"):
            raise GateError("Search common fixture cannot replace its pre-write input")
        gate = self.gate
        self.actor_scope = observe_fixture_actors(gate)
        identity_ref = persist_fixture_artifact(gate, "identities", {
            "artifactKind": "search-common-fixture-identities", "actors": self.actor_scope,
        })
        self.scope = {
            "workspaceId": os.environ.get(RUN_WORKSPACE_ENV, ""),
            "gateId": os.environ.get(RUN_GATE_ENV, ""),
            "runId": os.environ.get(RUN_ID_ENV, ""),
            "suiteRunId": gate.manifest["runId"], "fixtureEpoch": gate.manifest["runId"],
            "source": json.loads(json.dumps(gate.manifest["source"])),
            "actorManifestRef": json.loads(json.dumps(gate.manifest["actorManifest"])),
            "actors": self.actor_scope, "identityRef": identity_ref,
            "conversationId": gate.conversation,
            # Original script scope is frozen before any sample write or Search
            # observation. Recorded entries cannot shrink these requirements.
            "replayRequirements": {
                "version": 1, "scriptId": gate.gate_id,
                "operations": json.loads(json.dumps(gate.replay_required_operations)),
                "assertions": sorted(gate.replay_required_assertions),
            },
        }
        if (any(not self.scope[key] for key in ("workspaceId", "gateId", "runId", "suiteRunId"))
                or self.scope["gateId"] != gate.gate_id or not gate.conversation):
            raise GateError("Search common fixture requires the original run and conversation scope")
        requirements = self.scope["replayRequirements"]
        operations = requirements["operations"]
        if (not operations or not requirements["assertions"]
                or len({step["id"] for step in operations}) != len(operations)
                or any(step.get("kind") not in ("content-open", "function-navigation")
                       or (step.get("sampleKey") not in self.samples if step["kind"] == "content-open"
                           else not step.get("rowKey")) for step in operations)):
            raise GateError("Search common fixture has no complete original script requirements")
        self.input_ref = persist_fixture_artifact(gate, "input", {
            "artifactKind": "search-common-fixture-input", "scope": self.scope,
            "samples": [sample.to_dict() for sample in self.samples.values()],
        })
        gate.report.runtime["search"]["commonFixture"] = {
            "inputRef": self.input_ref, "identityRef": identity_ref, "receipts": [],
        }

    def sample(self, key: str) -> SearchSample:
        return self.samples[key]

    def filler_batch(self, start: int, count: int) -> dict[str, Any]:
        prefix = self.sample(f"filler-{start}").text.removesuffix(f"-{start:03d}")
        if any(self.sample(f"filler-{index}").text != f"{prefix}-{index:03d}"
               for index in range(start, start + count)):
            raise GateError("Search common fixture cannot map its original message batch")
        return {"prefix": prefix, "count": count, "startIndex": start}

    def verify_scope(self) -> None:
        if (observe_fixture_actors(self.gate) != self.actor_scope
                or self.gate.manifest["source"] != self.scope["source"]
                or self.gate.manifest["actorManifest"] != self.scope["actorManifestRef"]
                or self.gate.manifest["runId"] != self.scope["suiteRunId"]
                or any(os.environ.get(variable) != self.scope[key] for variable, key in (
                    (RUN_WORKSPACE_ENV, "workspaceId"), (RUN_GATE_ENV, "gateId"), (RUN_ID_ENV, "runId")))):
            raise GateError("Search common fixture activation changed before its next write")

    def bind(self, key: str, receipt: dict[str, Any], *, resource_id: str = "",
             private: bool = False, parent_id: str = "") -> None:
        if not hasattr(self, "input_ref"):
            raise GateError("Search common fixture must be prepared before its first write")
        sample = self.sample(key)
        if key in self.bindings:
            raise GateError("Search common fixture cannot bind or resend the same sample twice")
        if sample.parent_key:
            parent = self.bindings.get(sample.parent_key)
            if not parent or parent["resourceId"] != parent_id:
                raise GateError("Search common fixture write has a different original parent")
        digest = text_digest(sample.text)
        id_hash_field = "commentIdSha256" if sample.kind == "social-comment" else "postIdSha256"
        native_hash = receipt.get(id_hash_field)
        if private:
            if (not isinstance(native_hash, str) or re.fullmatch(r"[0-9a-f]{64}", native_hash) is None
                    or sample.kind == "social-comment" and (
                        receipt.get("textSha256") != digest["sha256"]
                        or receipt.get("textByteLength") != digest["byteLength"])):
                raise GateError("Search private write receipt does not match the pre-write sample")
            if parent_id and receipt.get("postIdSha256") != text_digest(parent_id)["sha256"]:
                raise GateError("Search private comment receipt has a different original parent")
        if receipt.get("textSha256") and receipt["textSha256"] != digest["sha256"]:
            raise GateError("Search original write body disagrees with the pre-write sample")
        if receipt.get("authorPtidSha256") and receipt["authorPtidSha256"] != text_digest(
                self.actor_scope["bob"]["actorId"])["sha256"]:
            raise GateError("Search original write receipt has a different author")
        if resource_id:
            if native_hash and native_hash != text_digest(resource_id)["sha256"]:
                raise GateError("Search original resource ID disagrees with its write receipt")
            receipt_id_field = ("commentId" if sample.kind == "social-comment"
                                else "transientPostId" if sample.kind == "social-post" else "messageId")
            if not private and receipt.get(receipt_id_field) != resource_id:
                raise GateError("Search original resource ID is missing from its write receipt")
        elif not private:
            raise GateError("Search common fixture write did not return its original resource ID")
        resource_hash = native_hash or text_digest(resource_id)["sha256"]
        if resource_hash in self.resource_hashes:
            raise GateError("Search common fixture reused an original resource ID")
        binding = {
            "sampleKey": key, "inputRef": self.input_ref,
            "resourceId": resource_id or None, "resourceIdSha256": resource_hash,
            "parentId": parent_id or None, "textDigest": digest,
            "nativeTextDigest": {"sha256": receipt.get("textSha256"),
                                 "byteLength": receipt.get("textByteLength")},
            "receipt": receipt,
        }
        ref = persist_fixture_artifact(self.gate, f"receipt-{key}", binding)
        self.bindings[key] = binding
        self.resource_hashes.add(resource_hash)
        self.gate.report.runtime["search"]["commonFixture"]["receipts"].append(ref)

    def verify_readback(self, key: str, evidence: dict[str, Any]) -> None:
        binding = self.bindings[key]
        sample = self.sample(key)
        id_field = "commentIdSha256" if sample.kind == "social-comment" else "postIdSha256"
        if (evidence.get(id_field) != binding["resourceIdSha256"]
                or evidence.get("textSha256") != binding["textDigest"]["sha256"]
                or evidence.get("textByteLength") != binding["textDigest"]["byteLength"]
                or evidence.get("authorPtidSha256") != text_digest(self.actor_scope["bob"]["actorId"])["sha256"]):
            raise GateError("Search original readback does not match its sample and author")
        persist_fixture_artifact(self.gate, f"readback-{key}", {
            "inputRef": self.input_ref, "sampleKey": key, "readback": evidence,
        })

    def bind_private_reference(self, key: str, item: dict[str, Any]) -> None:
        binding = self.bindings[key]
        resource = item.get("resource") or {}
        resource_id = resource.get("id")
        parent = resource.get("parent") or {}
        if (not isinstance(resource_id, str) or not resource_id
                or text_digest(resource_id)["sha256"] != binding["resourceIdSha256"]
                or resource.get("kind") != self.sample(key).kind
                or parent.get("id") != binding["parentId"]
                or parent.get("kind") != "social-post"
                or resource.get("authorityNamespace") != "social"
                or not resource.get("contentRevision") or not item.get("sourceId")
                or resource.get("anchor") != {"kind": "comment", "id": resource_id}):
            raise GateError("Search private Query reference disagrees with its original write receipt")
        persist_fixture_artifact(self.gate, f"reference-{key}", {
            "inputRef": self.input_ref, "sampleKey": key, "resource": resource,
            "sourceId": item.get("sourceId"), "writeIdSha256": binding["resourceIdSha256"],
        })
        # Retain the verified Query ID for original-operation matching. The
        # already persisted write receipt still contains only its original hash.
        binding["resourceId"] = resource_id
