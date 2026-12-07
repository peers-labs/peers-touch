"""Read-only mirror of runtime_authority_service.go's portable snapshot hash.

Production persists protobuf bytes but hashes its portable JSON projection.
The shared Go-owned golden fixtures guard this cross-language reader.
"""

from __future__ import annotations

import base64
import hashlib
import json
import math
from collections.abc import Mapping
from datetime import datetime, timezone
from decimal import Decimal

from google.protobuf.message import Message


def _go_proto_json(message: Message) -> dict:
    """Match encoding/json on generated Go structs, including optional zeros."""
    result = {}
    for field, value in message.ListFields():
        def scalar(item):
            if field.type == field.TYPE_MESSAGE:
                return _go_proto_json(item)
            if field.type == field.TYPE_BYTES:
                return base64.b64encode(item).decode("ascii")
            return item

        if field.is_repeated:
            if field.message_type and field.message_type.GetOptions().map_entry:
                result[field.name] = dict(value)
            else:
                result[field.name] = [scalar(item) for item in value]
        else:
            result[field.name] = scalar(value)
    return result


def _go_canonical_json(value) -> str:
    """Match Go's sorted UTF-8 JSON after its float64 normalization."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        text = json.dumps(value, ensure_ascii=False)
        for character, escaped in (
            ("<", "\\u003c"), (">", "\\u003e"), ("&", "\\u0026"),
            ("\u2028", "\\u2028"), ("\u2029", "\\u2029"),
        ):
            text = text.replace(character, escaped)
        return text
    if isinstance(value, (int, float)):
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("RuntimeSnapshot contains a non-finite JSON number")
        if number == 0:
            return "0"
        shortest = repr(number)
        if 1e-6 <= abs(number) < 1e21:
            fixed = format(Decimal(shortest), "f")
            return fixed.rstrip("0").rstrip(".") if "." in fixed else fixed
        mantissa, exponent = shortest.split("e")
        exponent = int(exponent)
        return mantissa.removesuffix(".0") + "e" + ("+" if exponent >= 0 else "") + str(exponent)
    if isinstance(value, Mapping):
        return "{" + ",".join(
            _go_canonical_json(key) + ":" + _go_canonical_json(value[key])
            for key in sorted(value)
        ) + "}"
    if isinstance(value, list):
        return "[" + ",".join(_go_canonical_json(item) for item in value) + "]"
    raise TypeError(f"Unsupported RuntimeSnapshot JSON type: {type(value).__name__}")


def _portable_capabilities(snapshot: Message) -> dict:
    if not snapshot.HasField("capabilities"):
        return {}
    capabilities = snapshot.capabilities
    result = {
        name: {
            field.json_name: getattr(getattr(capabilities, name), field.name)
            for field in capabilities.DESCRIPTOR.fields_by_name[name].message_type.fields
        }
        for name in ("input", "output", "runtime", "agentic", "limits")
    }
    resolution_names = {1: "native", 2: "bridged", 3: "degraded", 4: "rejected"}
    result["resolution"] = [{
        "capabilityId": item.capability_id,
        "resolution": resolution_names.get(item.resolution, "unspecified"),
        "reasonCode": item.reason_code,
    } for item in capabilities.resolution]
    provenance = capabilities.provenance
    observed_at = ""
    if provenance.HasField("observed_at"):
        timestamp = provenance.observed_at
        observed_at = (
            datetime.fromtimestamp(timestamp.seconds, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
            + f".{timestamp.nanos // 1_000_000:03d}Z"
        )
    result["provenance"] = {
        "discoverySource": provenance.discovery_source,
        "sourceVersion": provenance.source_version,
        "observedAt": observed_at,
    }
    return result


def runtime_snapshot_hash(snapshot: Message) -> str:
    portable = {
        "runtimeKind": {1: "direct_model", 2: "external_agent"}.get(snapshot.runtime_kind, "unspecified"),
        "providerId": snapshot.provider_id,
        "modelId": snapshot.model_id,
        "runtimeProfileId": snapshot.runtime_profile_id,
        "capabilities": _portable_capabilities(snapshot),
        "providerConfigVersion": snapshot.provider_config_version,
        "agentConfigVersion": snapshot.agent_config_version,
        "externalSessionId": snapshot.external_session_id,
        "externalSessionEpoch": snapshot.external_session_epoch,
        "thinkingMode": snapshot.thinking_mode,
        "budget": _go_proto_json(snapshot.budget) if snapshot.HasField("budget") else None,
    }
    for field, key in (
        ("tool_approval_recovery", "toolApprovalRecovery"), ("hook_snapshot", "hookSnapshot"),
    ):
        if snapshot.HasField(field):
            portable[key] = _go_proto_json(getattr(snapshot, field))
    if snapshot.provider_record_id:
        portable.update(
            providerRecordId=snapshot.provider_record_id,
            providerAdapterVersion=snapshot.provider_adapter_version,
            providerRuntimeKind=snapshot.provider_runtime_kind,
        )
    if snapshot.HasField("execution_selection"):
        selection = snapshot.execution_selection
        kind = selection.DESCRIPTOR.fields_by_name["kind"].enum_type.values_by_number.get(selection.kind)
        portable["executionSelection"] = {
            "kind": kind.name if kind else str(selection.kind),
            "recordId": selection.record_id,
            "modelId": selection.model_id,
            "targetId": selection.target_id,
        }
    return hashlib.sha256(_go_canonical_json(portable).encode("utf-8")).hexdigest()
