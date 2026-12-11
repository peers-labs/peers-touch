"""Domain-neutral static evidence gap reviewer (material acceptance enforcement).

This module is Acceptance Infra.  It reviews a Gate outcome / evidence bundle
against a declared technique card and the generic forbidden-proof rules from
``docs/architecture/engineering/material-atlas/acceptance-process.md``
§4 (injection rules) and §8 (enforcement).

The reviewer is intentionally **static and heuristic**:

* inputs are plain dicts or artifact directories (read-only);
* all patterns are domain-neutral keywords / structure, with no product
  selectors, business Gate ids or secrets;
* it never executes a Gate, shell, build or network call and never mutates
  business data.

Findings use stable codes.  Every code in :data:`HARD_CODES` invalidates a
formal PROVEN claim; soft codes are advisory.  A finding never repairs or
completes business injection -- missing business proof remains
``BUSINESS_INJECTION_REQUIRED`` owned by the business Domain.

Canonical bundle shape accepted (all fields optional and tolerant of envelopes)::

    {
      "status": "passed",
      "sourceCommit" | "commit" | "source": {"commit": ...} | "sourceIdentity": {...},
      "actualTechnique": {"driver": "...", "method": "..."} | "driver/method",
      "actions": [{"method": "real-input", "inputEvents": true, "events": [...]}],
      "readbacks": [{"channel": "receiver-ui-readback", "observed": true}],
      "observations": ["station-readback", ...],
      "evidence": [{"kind": "window-screenshot", "path": "..."}],
      "artifacts": [...], "assertions": [...],
      "mocks": ["fetch"], "storeMutations": [...], ...
    }
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Mapping, Sequence

from .technique_cards import DRIVER_IDS, METHOD_IDS, validate_technique_card

# ---------------------------------------------------------------------------
# Stable finding codes
# ---------------------------------------------------------------------------

SCREENSHOT_ONLY_PROOF = "SCREENSHOT_ONLY_PROOF"
MOCK_INJECTION = "MOCK_INJECTION"
STORE_STATE_MUTATION = "STORE_STATE_MUTATION"
INPUT_WITHOUT_EVENTS = "INPUT_WITHOUT_EVENTS"
NO_RECEIVER_READBACK = "NO_RECEIVER_READBACK"
COORDINATE_CLICK_WITHOUT_EXCEPTION = "COORDINATE_CLICK_WITHOUT_EXCEPTION"
STALE_SOURCE_EVIDENCE = "STALE_SOURCE_EVIDENCE"
TECHNIQUE_CARD_MISSING = "TECHNIQUE_CARD_MISSING"
TECHNIQUE_MISMATCH = "TECHNIQUE_MISMATCH"

# Additional generic structural codes (not part of the §8 minimum set).
TECHNIQUE_CARD_INVALID = "TECHNIQUE_CARD_INVALID"
SOURCE_BINDING_MISSING = "SOURCE_BINDING_MISSING"

SEVERITY_HARD = "hard"
SEVERITY_SOFT = "soft"

HARD_CODES: frozenset[str] = frozenset(
    {
        SCREENSHOT_ONLY_PROOF,
        MOCK_INJECTION,
        STORE_STATE_MUTATION,
        INPUT_WITHOUT_EVENTS,
        NO_RECEIVER_READBACK,
        COORDINATE_CLICK_WITHOUT_EXCEPTION,
        STALE_SOURCE_EVIDENCE,
        TECHNIQUE_CARD_MISSING,
        TECHNIQUE_MISMATCH,
        TECHNIQUE_CARD_INVALID,
    }
)

# Observation channels that constitute receiver / external-state readback.
RECEIVER_READBACK_IDS: frozenset[str] = frozenset(
    {
        "receiver-ui-readback",
        "station-readback",
        "event-frame-capture",
        "receiver-decode-readback",
        "cross-client-hash-readback",
        "receipt-state-readback",
        "attachment-bytes-readback",
        "file-bytes-readback",
        "file-path-readback",
        "process-state-readback",
        "storage-state-readback",
        "network-worker-receipt",
        "sse-event-chain-capture",
        "turn-readback",
        "queue-decision-readback",
        "idempotent-decision-readback",
        "audio-evidence-readback",
        "resource-state-readback",
        "media-track-readback",
        "permission-readback",
        "draft-hash-readback",
        "station-absence-readback",
        "input-state-readback",
        "typing-frame-readback",
        "index-readback",
        "window-ax-lineage-readback",
    }
)

VISUAL_TOKENS: tuple[str, ...] = (
    "screenshot", "window-screenshot", "device-screenshot", "screen-capture",
    "image", "png", "jpeg", "jpg", "webp", "gif", "visual", "pixel", "截图",
)
IMAGE_SUFFIXES: frozenset[str] = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"})

# Text patterns ----------------------------------------------------------------

_MOCK_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"mock(?:ed|ing)?[\s._-]*(?:fetch|websocket|web[_\s-]?socket|provider|"
        r"station|response|api|server|network|store|module|service|request|reply)",
        r"(?:fetch|websocket|web[_\s-]?socket|provider|station|response|api|server|"
        r"network|request)[\s._-]*(?:mock(?:ed|ing)?|stub(?:bed|bing)?)",
        r"stub(?:bed|bing)?[\s._-]*(?:response|fetch|websocket|provider|station|"
        r"api|server|network|reply|return)",
        r"\bjest\.mock\b",
        r"\bvi\.mock\b",
        r"\bvi\.fn\s*\(",
        r"\bsinon\.stub\b",
        r"\bmock-service-worker\b|\bmsw\b",
        r"(?:globalThis|window|global)\.fetch\s*=",
        r"mock(?:server|provider|station|websocket|fetch|api|response)\b",
        r"模拟(?:了|过)?(?:fetch|websocket|web socket|provider|station|接口|响应|服务|网络|数据|返回)",
        r"(?:fetch|websocket|provider|station|接口)[^\n]{0,12}模拟",
    )
)

_STORE_STRONG_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"zustand[^\n]{0,80}(?:setstate|\.set\b|getstate\(\)\.)",
        r"use[a-z0-9]*store\.(?:setstate|set|getstate)",
        r"\bstore\.setstate\s*\(",
        r"\bgetstate\(\)\.[a-z_$][\w$]*\s*=",
        r"(?:direct|directly)[^\n]{0,30}(?:store|zustand|react)[^\n]{0,30}mutat",
        r"(?:store|zustand|react)[^\n]{0,30}(?:direct|directly)[^\n]{0,30}mutat",
        r"mutat(?:e|ed|ion)[^\n]{0,40}(?:zustand|store state|react state)",
        r"(?:call|invoke|use)[^\n]{0,24}private[^\n]{0,32}(?:function|fn|method|handler|api)",
        r"private[^\n]{0,20}business[^\n]{0,20}function",
        r"\b__private[a-z0-9_]*\b",
        r"emulat(?:e|ed|ing)[^\n]{0,48}action[^\n]{0,48}(?:store|state|zustand|setstate)",
        r"bypass(?:ed|ing)?[^\n]{0,30}(?:real )?(?:action|driver|ui event|input event)",
    )
)

_STORE_WEAK_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"\bsetstate\s*\(\s*\{",
        r"direct(?:ly)?\s+(?:set|mutat\w*)\s+(?:the\s+)?(?:store|state)",
    )
)

_VALUE_INSERT_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"\.value\s*=",
        r"native(?:input)?value\s*setter",
        r"setvalue\s*\(",
        r"insert(?:ed|ing)?\s+value\b",
        r"value\s+insert(?:ed|ion)?\b",
        r"value\s*set(?:ter)?\b",
        r"set\s+input\s+value\b",
    )
)

_REAL_EVENT_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"real[_\s-]?(?:input|keystroke|keyboard|click|tap|event)",
        r"input\s+event",
        r"keydown",
        r"keyup",
        r"keypress",
        r"keyboardevent",
        r"beforeinput",
        r"sendkeys?",
        r"trusted\s+event",
        r"dispatch(?:ed)?\s+(?:a\s+)?(?:real|trusted)\s+event",
    )
)

_COORDINATE_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"coordinate[\s._-]*click",
        r"click\s+at\s+(?:coordinates?\s*)?\(?\s*\d+\s*,\s*\d+",
        r"clickat\s*\(",
        r"mouse\.click\s*\(\s*\d+",
        r"tap(?:at|coordinates)?\s*\(\s*\d+",
        r"clickpoint\s*\(",
        r"image[\s._-]*click",
        r"click\s+on\s+(?:the\s+)?image",
        r"coordinates?\s*[:=]\s*\[?\s*\d+\s*,\s*\d+",
        r"coordinate[\s._-]*interaction",
    )
)

_SEMANTIC_UNAVAILABLE_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"semantic\s+(?:access\s+)?(?:is\s+)?unavailable",
        r"no\s+semantic\s+(?:identifier|locator|access|element|id)",
        r"semantic\s+identifiers?\s+unavailable",
        r"without\s+semantic\s+(?:access|identifier|locator)",
    )
)

_FRESH_OBSERVABILITY_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"fresh\s+observability",
        r"fresh\s+observation",
        r"fresh\s+operability",
        r"freshly\s+observed",
        r"fresh\s+check",
    )
)

_NEGATION_RE = re.compile(
    r"(?:\bno\b|\bnot\b|\bwithout\b|\bnever\b|\bzero\b|\babsent\b|\bmissing\b|"
    r"\bdisabled\b|\bfree\b|未|无|没有|缺少)",
    re.IGNORECASE,
)

_SEND_INTENT_PATTERN = re.compile(
    r"send|message|chat|publish|deliver|receipt|agent[_\s-]?turn|\bturn\b|"
    r"queue|approval|race|file[_\s-]?save|photo|attachment|record|recovery|"
    r"dispatch|submit|command|share|post|发送|消息|投递|回执|草稿|附件|录音|保存",
    re.IGNORECASE,
)

_RECEIVER_TEXT_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"receiver[\s._-]?(?:ui|client|side|readback|decode)?",
        r"second[\s._-]?client",
        r"station[\s._-]?readback",
        r"event[\s._-]?frame",
        r"file[\s._-]?bytes",
        r"cross[\s._-]?client[\s._-]?hash",
        r"hash\s+match",
        r"process[\s._-]?state",
        r"delivery\s+receipt",
        r"receipt[\s._-]?state",
        r"turn[\s._-]?readback",
        r"queue[\s._-]?decision",
    )
)

_READBACK_TEXT_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"receiver[\s._-]?(?:ui|client|side|readback)?",
        r"second[\s._-]?client",
        r"station[\s._-]?readback",
        r"read\s*back",
        r"event[\s._-]?frame",
        r"file\s+bytes",
        r"cross[\s._-]?client[\s._-]?hash",
        r"hash\s+match",
        r"process[\s._-]?state",
        r"delivery\s+receipt",
        r"delivered",
        r"readback",
    )
)

_IMAGE_MIME_RE = re.compile(r"^image/", re.IGNORECASE)


class EvidenceInputError(ValueError):
    """The evidence path cannot be read or is malformed."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------------------
# Small structural helpers
# ---------------------------------------------------------------------------


def finding(code: str, message: str, evidence: Any = None, *, severity: str | None = None) -> dict[str, Any]:
    return {
        "code": code,
        "severity": severity or (SEVERITY_HARD if code in HARD_CODES else SEVERITY_SOFT),
        "message": message,
        "evidence": evidence if evidence is not None else [],
    }


def _is_mapping(value: Any) -> bool:
    return isinstance(value, Mapping)


def _as_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, tuple):
        return list(value)
    if value is None:
        return []
    return [value]


def _string_leaves(obj: Any, prefix: str = "", *, skip_keys: frozenset[str] | None = None) -> list[tuple[str, str]]:
    """Return ``(path, text)`` leaves in traversal order."""
    skip = skip_keys or frozenset()
    leaves: list[tuple[str, str]] = []
    if _is_mapping(obj):
        for key, value in obj.items():
            key_text = str(key)
            path = f"{prefix}.{key_text}" if prefix else key_text
            if key_text.startswith("_") or key_text in skip:
                continue
            leaves.extend(_string_leaves(value, path, skip_keys=skip))
    elif isinstance(obj, (list, tuple)):
        for index, value in enumerate(obj):
            leaves.extend(_string_leaves(value, f"{prefix}[{index}]", skip_keys=skip))
    elif isinstance(obj, str):
        if obj:
            leaves.append((prefix, obj))
    elif isinstance(obj, bool):
        leaves.append((prefix, "true" if obj else "false"))
    elif isinstance(obj, (int, float)):
        leaves.append((prefix, str(obj)))
    return leaves


def _has_negation_before(text: str, match_start: int, window: int = 32) -> bool:
    start = max(0, match_start - window)
    prefix_text = text[start:match_start]
    for neg in _NEGATION_RE.finditer(prefix_text):
        # Negation must be close enough to the matched concept.
        if match_start - start - neg.start() <= window:
            return True
    return False


def _pattern_hits(
    patterns: Sequence[re.Pattern[str]],
    leaves: Sequence[tuple[str, str]],
    *,
    negation_aware: bool = True,
) -> list[str]:
    """Return stable ``path: snippet`` hits for patterns across text leaves."""
    hits: set[str] = set()
    for path, text in leaves:
        for pattern in patterns:
            for match in pattern.finditer(text):
                if negation_aware and _has_negation_before(text, match.start()):
                    continue
                snippet = text[max(0, match.start() - 12): match.end() + 24].strip()
                snippet = re.sub(r"\s+", " ", snippet)[:160]
                hits.add(f"{path}: {snippet}")
    return sorted(hits)


def _deep_values(obj: Any, key_names: frozenset[str] | set[str]) -> list[tuple[str, Any]]:
    """Collect values for matching keys at any depth (deterministic order)."""
    found: list[tuple[str, Any]] = []

    def walk(value: Any, path: str) -> None:
        if _is_mapping(value):
            for key, item in value.items():
                key_text = str(key)
                child_path = f"{path}.{key_text}" if path else key_text
                if key_text in key_names:
                    found.append((child_path, item))
                walk(item, child_path)
        elif isinstance(value, (list, tuple)):
            for index, item in enumerate(value):
                walk(item, f"{path}[{index}]")

    walk(obj, "")
    return found


def _truthy_flag(obj: Any, names: Sequence[str]) -> tuple[bool, str]:
    if not _is_mapping(obj):
        return False, ""
    for name in names:
        if name in obj:
            value = obj[name]
            if value is True or (isinstance(value, str) and value.strip().lower() in {"true", "yes", "1", "required"}):
                return True, name
            if isinstance(value, (list, dict)) and value:
                return True, name
    return False, ""


# ---------------------------------------------------------------------------
# Technique comparison (shared with the executor)
# ---------------------------------------------------------------------------


def _card_action(card: Mapping[str, Any]) -> dict[str, Any]:
    action = card.get("action")
    return dict(action) if _is_mapping(action) else {}


def normalize_actual_technique(actual: Any) -> dict[str, str] | None:
    """Normalize an outcome-provided actual technique to ``{driver, method}``.

    Accepted forms: a mapping with ``driver``/``method`` (optionally nested
    under ``action``), or a string such as ``tauri-webdriver/real-input``.
    """
    if actual is None:
        return None
    if _is_mapping(actual):
        action = actual.get("action") if _is_mapping(actual.get("action")) else actual
        driver = action.get("driver") or action.get("actionDriver")
        method = action.get("method") or action.get("actionMethod")
        result: dict[str, str] = {}
        if isinstance(driver, str) and driver.strip():
            result["driver"] = driver.strip()
        if isinstance(method, str) and method.strip():
            result["method"] = method.strip()
        return result or None
    if isinstance(actual, str) and actual.strip():
        tokens = [token for token in re.split(r"[/|,;:>\s]+", actual.strip()) if token]
        result = {}
        for token in tokens:
            token_norm = token.lower()
            if token_norm in DRIVER_IDS and "driver" not in result:
                result["driver"] = token_norm
            elif token_norm in METHOD_IDS and "method" not in result:
                result["method"] = token_norm
        if not result and len(tokens) == 1:
            # A bare id may identify either dimension; keep it for comparison.
            result["id"] = tokens[0]
        return result or None
    return None


def compare_technique(card: Any, actual: Any) -> dict[str, Any] | None:
    """Compare declared card driver/method with the runtime actual technique.

    Returns ``{declared, actual, match}`` or ``None`` when no actual technique
    was provided.  A missing/invalid card yields ``match=False`` for any actual.
    """
    if not _is_mapping(card):
        return None
    declared_action = _card_action(card)
    declared = {
        "driver": declared_action.get("driver"),
        "method": declared_action.get("method"),
    }
    normalized = normalize_actual_technique(actual)
    if normalized is None:
        return None
    match = True
    if "driver" in normalized and declared.get("driver"):
        match &= normalized["driver"] == declared["driver"]
    if "method" in normalized and declared.get("method"):
        match &= normalized["method"] == declared["method"]
    if "id" in normalized:
        match = normalized["id"] in {declared.get("driver"), declared.get("method")}
    if not normalized:
        match = False
    return {"declared": declared, "actual": normalized, "match": bool(match)}


def extract_actual_technique(evidence: Mapping[str, Any]) -> Any:
    for key in ("actualTechnique", "actual_technique", "usedTechnique", "techniqueUsed", "runtimeTechnique"):
        if key in evidence and evidence[key] is not None:
            return evidence[key]
    technique = evidence.get("technique")
    if _is_mapping(technique):
        for key in ("actual", "actualTechnique", "used"):
            if key in technique and technique[key] is not None:
                return technique[key]
        if technique.get("driver") or technique.get("method"):
            return technique
    if "actual" in evidence and evidence["actual"] is not None:
        return evidence["actual"]
    return None


# ---------------------------------------------------------------------------
# Bundle loading (dict / artifact directory)
# ---------------------------------------------------------------------------

_MANIFEST_NAMES: tuple[str, ...] = (
    "evidence-bundle.json",
    "gate-result.json",
    "result.json",
    "evidence.json",
    "manifest.json",
    "report.json",
)
_TEXT_SUFFIXES: frozenset[str] = frozenset({".json", ".log", ".txt", ".md", ".xml", ".yaml", ".yml"})
_MAX_FILE_BYTES = 1_048_576
_MAX_FILES = 200


def load_evidence_bundle(path: str | Path) -> dict[str, Any]:
    """Load a JSON bundle file or an artifact directory into a review dict."""
    root = Path(path)
    if not root.exists():
        raise EvidenceInputError("EVIDENCE_PATH_MISSING", f"evidence path not found: {root}")

    if root.is_file():
        if root.suffix.lower() == ".json":
            try:
                payload = json.loads(root.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError) as error:
                raise EvidenceInputError(
                    "EVIDENCE_JSON_INVALID", f"malformed evidence JSON {root}: {error}"
                ) from error
            if isinstance(payload, Mapping):
                return dict(payload)
            if isinstance(payload, list):
                return {"records": payload, "_sourcePath": str(root)}
            return {"textArtifacts": [{"name": root.name, "content": str(payload)}]}
        text = root.read_text(encoding="utf-8", errors="replace")[:_MAX_FILE_BYTES]
        return {"textArtifacts": [{"name": root.name, "content": text}], "_sourcePath": str(root)}

    bundle: dict[str, Any] = {}
    for name in _MANIFEST_NAMES:
        candidate = root / name
        if candidate.is_file():
            try:
                payload = json.loads(candidate.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
            if isinstance(payload, Mapping):
                bundle = dict(payload)
                break

    text_artifacts: list[dict[str, str]] = []
    visual_artifacts: list[dict[str, str]] = []
    scanned = 0
    for file_path in sorted(root.rglob("*")):
        if not file_path.is_file() or scanned >= _MAX_FILES:
            continue
        scanned += 1
        suffix = file_path.suffix.lower()
        rel_name = str(file_path.relative_to(root))
        if suffix in IMAGE_SUFFIXES:
            visual_artifacts.append({"kind": suffix.lstrip("."), "path": rel_name, "mediaType": f"image/{suffix.lstrip('.')}"})
            continue
        if suffix in _TEXT_SUFFIXES:
            try:
                content = file_path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if len(content) > _MAX_FILE_BYTES:
                content = content[:_MAX_FILE_BYTES]
            text_artifacts.append({"name": rel_name, "content": content})

    if text_artifacts:
        existing = bundle.get("textArtifacts")
        bundle["textArtifacts"] = (list(existing) if isinstance(existing, list) else []) + text_artifacts
    if visual_artifacts:
        existing_evidence = bundle.get("evidence")
        evidence_list = list(existing_evidence) if isinstance(existing_evidence, list) else []
        evidence_list.extend(visual_artifacts)
        bundle["evidence"] = evidence_list
    bundle["_artifactDir"] = str(root)
    return bundle


def coerce_evidence(evidence: Any) -> dict[str, Any]:
    if isinstance(evidence, Mapping):
        return dict(evidence)
    if isinstance(evidence, (str, Path)):
        path = Path(evidence)
        if path.exists():
            return load_evidence_bundle(path)
        # A bare string is raw evidence text.
        return {"textArtifacts": [{"name": "<inline>", "content": str(evidence)}]}
    raise EvidenceInputError("EVIDENCE_UNSUPPORTED", f"unsupported evidence type: {type(evidence).__name__}")


# ---------------------------------------------------------------------------
# Signal extraction
# ---------------------------------------------------------------------------


def _artifact_entries(bundle: Mapping[str, Any]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for key in ("evidence", "artifacts", "screenshots", "attachments"):
        value = bundle.get(key)
        if isinstance(value, list):
            for item in value:
                if isinstance(item, Mapping):
                    entries.append(dict(item))
                elif isinstance(item, str):
                    entries.append({"path": item, "name": Path(item).name})
        elif isinstance(value, Mapping):
            # EvidenceReport.evidence is a key -> value map.
            for name, item in value.items():
                if isinstance(item, Mapping):
                    entry = dict(item)
                    entry.setdefault("key", name)
                    entries.append(entry)
                elif isinstance(item, str):
                    entries.append({"key": name, "path": item, "name": Path(item).name})
    files = bundle.get("files")
    if isinstance(files, Mapping):
        for name, content in files.items():
            if isinstance(content, Mapping):
                entry = dict(content)
                entry.setdefault("name", str(name))
                entries.append(entry)
            else:
                entries.append({"name": str(name), "content": str(content)})
    return entries


def _entry_blob(entry: Mapping[str, Any]) -> str:
    parts = []
    for key in ("kind", "type", "mediaType", "mimeType", "filename", "name", "path", "role", "technique", "id"):
        value = entry.get(key)
        if isinstance(value, str):
            parts.append(value)
    return " ".join(parts).lower()


def _action_nodes(bundle: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    nodes: list[Mapping[str, Any]] = []
    for key in ("actions", "steps", "interactions", "operations"):
        value = bundle.get(key)
        if isinstance(value, list):
            for item in value:
                if isinstance(item, Mapping):
                    nodes.append(item)
    single = bundle.get("action")
    if isinstance(single, Mapping):
        nodes.append(single)
    return nodes


def _is_visual_entry(entry: Mapping[str, Any]) -> bool:
    blob = _entry_blob(entry)
    mime = str(entry.get("mediaType") or entry.get("mimeType") or "").lower()
    if _IMAGE_MIME_RE.match(mime):
        return True
    if any(token in blob for token in VISUAL_TOKENS):
        return True
    path = str(entry.get("path") or entry.get("filename") or entry.get("name") or "")
    return Path(path).suffix.lower() in IMAGE_SUFFIXES


def _is_real_action_node(node: Mapping[str, Any]) -> bool:
    method = str(node.get("method") or node.get("actionMethod") or "").lower()
    driver = str(node.get("driver") or node.get("actionDriver") or "").lower()
    if method in METHOD_IDS or driver in DRIVER_IDS:
        return True
    if node.get("inputEvents") is True or node.get("realInput") is True or node.get("real_input") is True:
        return True
    events = node.get("events") or node.get("inputEventsList")
    if isinstance(events, list):
        for event in events:
            name = event.get("type") if isinstance(event, Mapping) else event
            if isinstance(name, str) and re.search(r"keydown|keyup|keypress|input|beforeinput", name, re.IGNORECASE):
                return True
    return False


def _has_structural_observation(bundle: Mapping[str, Any], entries: Sequence[Mapping[str, Any]]) -> bool:
    observations = bundle.get("observations") or bundle.get("observedTechniques")
    if isinstance(observations, list):
        for item in observations:
            if isinstance(item, str) and item:
                return True
            if isinstance(item, Mapping) and (item.get("technique") or item.get("id") or item.get("kind")):
                return True
    for entry in entries:
        blob = _entry_blob(entry)
        if "ax-tree" in blob or "accessibility" in blob or "dom-" in blob or "readback" in blob:
            return True
    return False


def _readback_present(bundle: Mapping[str, Any], leaves: Sequence[tuple[str, str]]) -> tuple[bool, list[str]]:
    evidence: set[str] = set()

    for key in ("readbacks", "readback", "receiverReadbacks", "observations"):
        value = bundle.get(key)
        items = value if isinstance(value, list) else [value] if value is not None else []
        for item in items:
            if isinstance(item, str) and item.strip():
                evidence.add(f"{key}: {item}")
            elif isinstance(item, Mapping):
                channel = item.get("channel") or item.get("technique") or item.get("id") or item.get("kind")
                if channel:
                    evidence.add(f"{key}: {channel}")
                elif item.get("observed") is True or item.get("ok") is True or item.get("passed") is True:
                    evidence.add(f"{key}: observed")

    for entry in _artifact_entries(bundle):
        blob = _entry_blob(entry)
        if "readback" in blob or "receipt" in blob or "hash" in blob or "bytes" in blob:
            evidence.add(f"evidence: {_entry_blob(entry)[:80]}")

    # Text corroboration (negation-aware).
    text_hits = _pattern_hits(_READBACK_TEXT_PATTERNS, leaves, negation_aware=True)
    for hit in text_hits[:12]:
        evidence.add(hit)

    return bool(evidence), sorted(evidence)


def _receiver_readback_present(bundle: Mapping[str, Any], leaves: Sequence[tuple[str, str]]) -> tuple[bool, list[str]]:
    """Receiver/external-state readback specifically (not sender-side DOM)."""
    evidence: set[str] = set()

    readback_lists = []
    for key in ("readbacks", "readback", "receiverReadbacks"):
        value = bundle.get(key)
        if isinstance(value, list):
            readback_lists.extend(value)
        elif value is not None:
            readback_lists.append(value)
    for item in readback_lists:
        if isinstance(item, str):
            if item in RECEIVER_READBACK_IDS or re.search(
                r"receiver|second|station|event|file|process|hash|receipt|turn|queue", item, re.IGNORECASE
            ):
                evidence.add(f"readback: {item}")
        elif isinstance(item, Mapping):
            channel = str(item.get("channel") or item.get("technique") or item.get("id") or item.get("kind") or "")
            if channel in RECEIVER_READBACK_IDS or re.search(
                r"receiver|second|station|event|file|process|hash|receipt|turn|queue", channel, re.IGNORECASE
            ):
                evidence.add(f"readback: {channel}")
            elif item.get("observed") is True or item.get("ok") is True:
                evidence.add("readback: observed")

    observations = bundle.get("observations") or bundle.get("observedTechniques")
    if isinstance(observations, list):
        for item in observations:
            channel = item if isinstance(item, str) else (
                item.get("technique") or item.get("id") or item.get("kind") if isinstance(item, Mapping) else ""
            )
            if isinstance(channel, str) and channel in RECEIVER_READBACK_IDS:
                evidence.add(f"observation: {channel}")

    for entry in _artifact_entries(bundle):
        blob = _entry_blob(entry)
        if any(token in blob for token in (
            "receiver", "station-readback", "event-frame", "file-bytes", "process-state",
            "cross-client", "receipt", "hash",
        )):
            evidence.add(f"evidence: {blob[:80]}")

    for hit in _pattern_hits(_RECEIVER_TEXT_PATTERNS, leaves, negation_aware=True)[:12]:
        evidence.add(hit)
    return bool(evidence), sorted(evidence)


def _commit_matches(actual: str, expected: str) -> bool:
    a, b = actual.strip().lower(), expected.strip().lower()
    if not a or not b:
        return False
    if a == b:
        return True
    if len(a) >= 7 and len(b) >= 7 and (a.startswith(b) or b.startswith(a)):
        return True
    return len(a) >= 4 and len(b) >= 4 and (a.startswith(b) or b.startswith(a))


def _digest_matches(actual: str, expected: str) -> bool:
    a, b = actual.strip().lower(), expected.strip().lower()
    if not a or not b:
        return False
    if a == b:
        return True
    return len(a) >= 12 and len(b) >= 12 and (a.startswith(b) or b.startswith(a))


def _extract_source_identity(bundle: Mapping[str, Any]) -> dict[str, str]:
    commit = ""
    digest = ""

    direct_commit_keys = (
        "sourceCommit", "evidenceCommit", "candidateCommit", "commit", "gitCommit",
        "revision", "sourceCommitHash", "headCommit",
    )
    direct_digest_keys = ("sourceDigest", "evidenceDigest", "digest", "sourceBomDigest")
    for key in direct_commit_keys:
        value = bundle.get(key)
        if isinstance(value, str) and value.strip():
            commit = value.strip()
            break
    for key in direct_digest_keys:
        value = bundle.get(key)
        if isinstance(value, str) and value.strip():
            digest = value.strip()
            break

    for nested_key in ("source", "sourceIdentity", "candidate", "sourceInfo"):
        nested = bundle.get(nested_key)
        if _is_mapping(nested):
            commit = commit or str(
                nested.get("commit") or nested.get("commitHash") or nested.get("sha") or ""
            ).strip()
            digest = digest or str(
                nested.get("digest") or nested.get("sha256") or nested.get("contentDigest") or ""
            ).strip()

    # Deep fallback for envelopes such as result.sourceIdentity.
    if not commit or not digest:
        for path, value in _deep_values(bundle, {"commit", "commitHash", "sha", "digest", "sha256"}):
            if not isinstance(value, str) or not value.strip():
                continue
            lowered_path = path.lower()
            if not commit and ("commit" in lowered_path or "sha" in lowered_path):
                commit = value.strip()
            if not digest and ("digest" in lowered_path or "sha256" in lowered_path):
                digest = value.strip()
    return {"commit": commit, "digest": digest}


def _normalize_candidate(source_identity: Any) -> dict[str, str]:
    if source_identity is None:
        return {}
    if isinstance(source_identity, str):
        return {"commit": source_identity.strip()}
    if _is_mapping(source_identity):
        return {
            "commit": str(
                source_identity.get("commit")
                or source_identity.get("commitHash")
                or source_identity.get("sourceCommit")
                or ""
            ).strip(),
            "digest": str(
                source_identity.get("digest")
                or source_identity.get("sourceDigest")
                or source_identity.get("sha256")
                or ""
            ).strip(),
        }
    return {}


# ---------------------------------------------------------------------------
# Main review
# ---------------------------------------------------------------------------


def evaluate_evidence(
    evidence: Any,
    card: Mapping[str, Any] | None,
    source_identity: Any = None,
) -> list[dict[str, Any]]:
    """Review one evidence bundle against ``card`` and return stable findings.

    The returned list is deterministically sorted by ``(code, message)``.
    """
    bundle = coerce_evidence(evidence)
    findings: list[dict[str, Any]] = []

    leaves = _string_leaves(bundle)
    entries = _artifact_entries(bundle)
    actions = _action_nodes(bundle)

    # 1. Technique card presence / validity --------------------------------
    if card is None or not _is_mapping(card) or not card:
        findings.append(
            finding(
                TECHNIQUE_CARD_MISSING,
                "evidence review has no declared technique card; the Gate cannot prove "
                "it used the mandated real-user technique",
                ["card: <missing>"],
            )
        )
    else:
        card_errors = validate_technique_card(card)
        if card_errors:
            findings.append(
                finding(
                    TECHNIQUE_CARD_INVALID,
                    f"declared technique card is invalid: {len(card_errors)} schema error(s)",
                    [f"{error.code}@{error.path}: {error.message}" for error in card_errors[:10]],
                )
            )

    # 2. Technique mismatch -------------------------------------------------
    actual = extract_actual_technique(bundle)
    if card is not None and actual is not None:
        comparison = compare_technique(card, actual)
        if comparison is not None and not comparison["match"]:
            findings.append(
                finding(
                    TECHNIQUE_MISMATCH,
                    "runtime actual technique does not match the declared card driver/method",
                    {
                        "declared": comparison["declared"],
                        "actual": comparison["actual"],
                    },
                )
            )

    # 3. Screenshot-only proof ---------------------------------------------
    visual_entries = [entry for entry in entries if _is_visual_entry(entry)]
    explicit_screenshot_only = (
        bundle.get("screenshotOnly") is True
        or bundle.get("onlyScreenshots") is True
        or str(bundle.get("proofBasis") or "").lower().replace("_", "-") == "screenshot-only"
    )
    has_real_action = any(_is_real_action_node(node) for node in actions)
    if not has_real_action:
        has_real_action = bool(
            _pattern_hits(_REAL_EVENT_PATTERNS, leaves)
            or _truthy_flag(bundle, ("realInput", "realInteraction", "realDriver"))[0]
        )
    has_readback, readback_evidence = _readback_present(bundle, leaves)
    has_structural = _has_structural_observation(bundle, entries)
    if visual_entries and not (has_real_action or has_readback or has_structural):
        findings.append(
            finding(
                SCREENSHOT_ONLY_PROOF,
                "bundle contains visual evidence but no real action, readback or structural "
                "observation; screenshots are evidence-only and cannot be the proof authority",
                sorted({_entry_blob(entry)[:120] for entry in visual_entries})[:10],
            )
        )
    elif explicit_screenshot_only and not (has_real_action or has_readback):
        findings.append(
            finding(
                SCREENSHOT_ONLY_PROOF,
                "bundle explicitly declares a screenshot-only proof basis",
                ["proofBasis=screenshot-only"],
            )
        )

    # 4. Mock injection ------------------------------------------------------
    mock_evidence: set[str] = set()
    for key in ("mocks", "mockInjections", "mock_injections", "stubs", "stubbedResponses"):
        value = bundle.get(key)
        if isinstance(value, list) and value:
            mock_evidence.add(f"{key}: {len(value)} entry/entries")
        elif isinstance(value, Mapping) and value:
            mock_evidence.add(f"{key}: {len(value)} key(s)")
        elif value is True:
            mock_evidence.add(f"{key}: true")
    for key in ("mocked", "mockInjection", "mockedNetwork", "usingMocks"):
        if bundle.get(key) is True:
            mock_evidence.add(f"{key}: true")
    mock_evidence.update(_pattern_hits(_MOCK_PATTERNS, leaves))
    if mock_evidence:
        findings.append(
            finding(
                MOCK_INJECTION,
                "bundle contains mocked/stubbed fetch, WebSocket, Provider, Station or other "
                "response injection; formal proof requires the real Provider/Station path",
                sorted(mock_evidence)[:12],
            )
        )

    # 5. Direct store / React state mutation --------------------------------
    store_evidence: set[str] = set()
    for key in ("storeMutations", "stateMutations", "storeWrites", "directStoreMutations"):
        value = bundle.get(key)
        if isinstance(value, list) and value:
            store_evidence.add(f"{key}: {len(value)} entry/entries")
        elif value is True:
            store_evidence.add(f"{key}: true")
    for key in ("directStoreMutation", "directStateMutation", "storeMutation"):
        if bundle.get(key) is True:
            store_evidence.add(f"{key}: true")
    store_evidence.update(_pattern_hits(_STORE_STRONG_PATTERNS, leaves))
    weak_hits = _pattern_hits(_STORE_WEAK_PATTERNS, leaves)
    emulation_context = bool(
        _pattern_hits(
            (re.compile(r"emulat|bypass|direct|without\s+real|test\s+(?:shortcut|hook)", re.IGNORECASE),),
            leaves,
        )
    )
    if weak_hits and emulation_context:
        store_evidence.update(weak_hits)
    if store_evidence:
        findings.append(
            finding(
                STORE_STATE_MUTATION,
                "bundle drives Zustand/Store/React state or calls private business functions to "
                "emulate an action instead of using a real input owner",
                sorted(store_evidence)[:12],
            )
        )

    # 6. Value insertion without real input events ---------------------------
    insertion_hits = _pattern_hits(_VALUE_INSERT_PATTERNS, leaves)
    structured_insertion = False
    for node in actions:
        method = str(node.get("method") or node.get("actionMethod") or "").lower()
        if method in {"set-value", "setvalue", "insert-value", "native-value-setter", "value-setter", "fill-value"}:
            structured_insertion = True
        if node.get("valueInsertion") is True or (
            node.get("insertedValue") is not None and not isinstance(node.get("insertedValue"), bool)
        ):
            structured_insertion = True
    # Declaration paths (technique/actualTechnique/card) describe intent, not
    # observed events, and must not mask a value-insertion shortcut.
    event_leaves = [
        (path, text)
        for path, text in leaves
        if not re.search(r"actualtechnique|technique|card|declared", path, re.IGNORECASE)
    ]
    real_event_hits = _pattern_hits(_REAL_EVENT_PATTERNS, event_leaves)
    structured_real_events = any(_is_real_action_node(node) for node in actions)
    # A bare real driver/method action is itself the event authority.
    if (insertion_hits or structured_insertion) and not (real_event_hits or structured_real_events):
        findings.append(
            finding(
                INPUT_WITHOUT_EVENTS,
                "input value was inserted/assigned without real keyboard/input events or a real "
                "input driver; the action is not a real-user action",
                sorted(set(insertion_hits))[:10]
                or ["structured value insertion action without input events"],
            )
        )

    # 7. Coordinate / image interaction without the recorded exception ------
    coordinate_hits = _pattern_hits(_COORDINATE_PATTERNS, leaves)
    coordinate_nodes: list[Mapping[str, Any]] = []
    for node in actions:
        key_blob = " ".join(str(key) for key in node.keys())
        value_blob = " ".join(
            str(value) for value in node.values() if isinstance(value, (str, int, float, bool))
        )
        blob = f"{key_blob} {value_blob}".lower()
        has_xy = isinstance(node.get("x"), (int, float)) and isinstance(node.get("y"), (int, float))
        for key in ("coordinate", "coordinates", "coords", "position"):
            nested = node.get(key)
            if isinstance(nested, Mapping) and {"x", "y"} <= set(nested):
                has_xy = True
            elif isinstance(nested, (list, tuple)) and len(nested) >= 2:
                has_xy = True
        flag_coord = (
            node.get("coordinateClick") is True
            or node.get("imageClick") is True
            or node.get("usingImage") is True
        )
        keyword_coord = bool(re.search(r"coordinate|image[\s._-]*click|clickat|clickpoint", blob))
        if flag_coord or (keyword_coord and (has_xy or re.search(r"\d", blob))):
            coordinate_nodes.append(node)
    if coordinate_hits or coordinate_nodes:
        semantic_ok = any(
            _truthy_flag(node, ("semanticUnavailable", "semanticAccessUnavailable", "semantic_unavailable"))[0]
            for node in coordinate_nodes
        )
        fresh_ok = any(
            _truthy_flag(node, ("freshObservability", "freshObservation", "freshlyObserved", "freshOperability"))[0]
            for node in coordinate_nodes
        )
        exception_obj = bundle.get("coordinateException") or bundle.get("coordinate_exception")
        if _is_mapping(exception_obj):
            semantic_ok = semantic_ok or exception_obj.get("semanticUnavailable") is True
            fresh_ok = fresh_ok or exception_obj.get("freshObservability") is True
        semantic_text = bool(_pattern_hits(_SEMANTIC_UNAVAILABLE_PATTERNS, leaves))
        fresh_text = bool(_pattern_hits(_FRESH_OBSERVABILITY_PATTERNS, leaves))
        missing: list[str] = []
        if not (semantic_ok or semantic_text):
            missing.append("semantic-unavailable exception")
        if not (fresh_ok or fresh_text):
            missing.append("fresh observability/operability check")
        if missing:
            evidence_items = sorted(set(coordinate_hits))[:8]
            if coordinate_nodes:
                evidence_items.append(f"actions: {len(coordinate_nodes)} coordinate/image action node(s)")
            findings.append(
                finding(
                    COORDINATE_CLICK_WITHOUT_EXCEPTION,
                    "coordinate/image interaction is only allowed when semantic access is "
                    "unavailable AND the exception is recorded with fresh observability; missing: "
                    + ", ".join(missing),
                    evidence_items,
                )
            )

    # 8. Receiver readback for send/action requirements ---------------------
    meta_blob = " ".join(
        str(bundle.get(key)) for key in ("requirementId", "requirement", "title", "techniqueClass", "technique_class", "kind", "type")
        if bundle.get(key) is not None
    ).lower()
    send_intent = bool(_SEND_INTENT_PATTERN.search(meta_blob))
    explicit_required = _truthy_flag(bundle, ("requiresReceiverReadback", "receiverReadbackRequired", "expectsReceiverReadback"))[0]
    card_requires_receiver = False
    if _is_mapping(card):
        observations = card.get("observation")
        if isinstance(observations, list):
            card_requires_receiver = any(
                isinstance(item, str) and item in RECEIVER_READBACK_IDS for item in observations
            )
    has_action_intent = bool(actions) or send_intent or has_real_action
    receiver_required = explicit_required or send_intent or card_requires_receiver
    has_receiver_readback, _receiver_evidence = _receiver_readback_present(bundle, leaves)
    if receiver_required and has_action_intent and not has_receiver_readback:
        findings.append(
            finding(
                NO_RECEIVER_READBACK,
                "send/action requirement has no second-client/Station/event/file/process readback; "
                "sender-side state or a screenshot alone cannot prove receiver-visible delivery",
                ["no receiver/station/event/file/process readback record found"],
            )
        )

    # 9. Source identity binding / staleness --------------------------------
    candidate = _normalize_candidate(source_identity)
    if candidate:
        evidence_identity = _extract_source_identity(bundle)
        mismatches: list[dict[str, str]] = []
        if candidate.get("commit") and evidence_identity["commit"]:
            if not _commit_matches(evidence_identity["commit"], candidate["commit"]):
                mismatches.append(
                    {"dimension": "commit", "candidate": candidate["commit"], "evidence": evidence_identity["commit"]}
                )
        if candidate.get("digest") and evidence_identity["digest"]:
            if not _digest_matches(evidence_identity["digest"], candidate["digest"]):
                mismatches.append(
                    {"dimension": "digest", "candidate": candidate["digest"], "evidence": evidence_identity["digest"]}
                )
        if mismatches:
            findings.append(
                finding(
                    STALE_SOURCE_EVIDENCE,
                    "evidence source identity does not match the candidate source; evidence is stale "
                    "or bound to a different revision",
                    mismatches,
                )
            )
        elif not evidence_identity["commit"] and not evidence_identity["digest"]:
            findings.append(
                finding(
                    SOURCE_BINDING_MISSING,
                    "evidence bundle carries no commit/digest binding to the candidate source",
                    ["sourceIdentity missing"],
                    severity=SEVERITY_SOFT,
                )
            )

    # Deterministic ordering + de-duplication.
    deduped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for item in findings:
        key = (item["code"], item["message"], json.dumps(item["evidence"], sort_keys=True, ensure_ascii=False, default=str))
        deduped[key] = item
    return sorted(deduped.values(), key=lambda item: (item["code"], item["message"]))


def has_hard_findings(findings: Sequence[Mapping[str, Any]]) -> bool:
    return any(item.get("severity") == SEVERITY_HARD for item in findings)


def summarize_findings(findings: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    counts: dict[str, int] = {}
    hard = 0
    for item in findings:
        code = str(item.get("code", "UNKNOWN"))
        counts[code] = counts.get(code, 0) + 1
        if item.get("severity") == SEVERITY_HARD:
            hard += 1
    return {
        "total": len(findings),
        "hard": hard,
        "soft": len(findings) - hard,
        "byCode": dict(sorted(counts.items())),
        "formalProvenInvalidated": hard > 0,
    }
