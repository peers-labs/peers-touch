"""Material-driven acceptance planner (new architecture brain, phase 1).

The planner selects WHAT to verify from the material graph + requirement
evidence mapping, resolves the correct verification technique per function
class (:mod:`tooling.acceptance.core.technique_cards`) and emits a deterministic
plan that a future runner can execute.

This module is Acceptance Infra: it is domain-neutral in mechanism and never
invokes a native Gate, build or host action.  All inputs are read-only and
injectable so synthetic unit tests never touch the real ledger or hosts.

Gap vocabulary (stable codes):

* ``NO_FEATURE``                -- requirement has no feature mapping.
* ``NO_GATE``                   -- no resolvable Gate in the catalog.
* ``UNMAPPED_REQUIREMENT``      -- ledger ``mappingStatus`` is ``unmapped``.
* ``PROCESS_OR_EVIDENCE_ITEM``  -- merge/evidence/denominator/prototype process.
* ``EXTERNAL_CREDENTIAL_REQUIRED`` -- Lark/JAuth or other external credentials.
* ``PLATFORM_PENDING``          -- declared device platform has no covering Gate.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

from .readiness import CAPABILITY_CONNECT, CAPABILITY_RESET, normalize_requested_capabilities
from .technique_cards import (
    classify_technique,
    is_external_credential_required,
    is_process_or_evidence_item,
    validate_technique_card,
)

SCHEMA_VERSION = "material-plan/1"
GENERATED_BY = "tooling.acceptance.core.material_planner"

REQUIREMENT_FILES: tuple[str, ...] = ("chat", "agent", "mobile", "channel")
DOMAIN_ORDER: tuple[str, ...] = ("chat", "agent", "mobile", "channel")
PRIORITY_ORDER: tuple[str, ...] = ("P0", "P1", "P2", "P3")
PRIORITY_RANK: Mapping[str, int] = {priority: index for index, priority in enumerate(PRIORITY_ORDER)}

DEFAULT_GRAPH_REL = Path("apps/official-site/src/data/product-atlas-graph.zh.json")
GATES_REL = Path("tooling/acceptance/gates.yaml")
REQUIREMENTS_DIR_REL = Path("tooling/acceptance/requirements")
ENVIRONMENTS_DIR_REL = Path("tooling/acceptance/environments")

# Gap codes.
GAP_NO_FEATURE = "NO_FEATURE"
GAP_NO_GATE = "NO_GATE"
GAP_UNMAPPED = "UNMAPPED_REQUIREMENT"
GAP_PROCESS = "PROCESS_OR_EVIDENCE_ITEM"
GAP_CREDENTIAL = "EXTERNAL_CREDENTIAL_REQUIRED"
GAP_PLATFORM_PENDING = "PLATFORM_PENDING"
GAP_DANGLING_GATE = "DANGLING_GATE_REFERENCE"

# Gaps that keep an item out of the executable plan.
BLOCKING_GAP_CODES: frozenset[str] = frozenset(
    {GAP_UNMAPPED, GAP_NO_GATE, GAP_PROCESS}
)

_RESET_RE = re.compile(r"\breset\b", re.IGNORECASE)


class MaterialPlanInputError(RuntimeError):
    """A required read-only input is missing or malformed."""

    def __init__(self, code: str, message: str, *, path: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.path = path


# ---------------------------------------------------------------------------
# Loaders (read-only)
# ---------------------------------------------------------------------------


def _load_yaml(path: Path) -> Any:
    try:
        import yaml  # type: ignore[import-untyped]
    except ImportError as error:  # pragma: no cover - environment guard
        raise MaterialPlanInputError(
            "YAML_UNAVAILABLE",
            "PyYAML is required to read gates.yaml; run with the project Python 3.13",
            path=str(path),
        ) from error
    try:
        return yaml.safe_load(path.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise MaterialPlanInputError("INPUT_MISSING", f"input not found: {path}", path=str(path)) from error
    except yaml.YAMLError as error:
        raise MaterialPlanInputError("GATES_YAML_INVALID", f"malformed YAML in {path}: {error}", path=str(path)) from error


def default_root() -> Path:
    return Path(__file__).resolve().parents[3]


def load_requirements(root: Path | str) -> list[dict[str, Any]]:
    """Load the four canonical requirement ledgers in fixed domain order."""
    root_path = Path(root)
    requirements: list[dict[str, Any]] = []
    for domain in REQUIREMENT_FILES:
        path = root_path / REQUIREMENTS_DIR_REL / f"{domain}.json"
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError as error:
            raise MaterialPlanInputError(
                "REQUIREMENT_LEDGER_MISSING", f"requirement ledger not found: {path}", path=str(path)
            ) from error
        except json.JSONDecodeError as error:
            raise MaterialPlanInputError(
                "REQUIREMENT_LEDGER_INVALID",
                f"malformed JSON in {path}: {error.msg} at line {error.lineno}",
                path=str(path),
            ) from error
        if not isinstance(payload, Mapping) or not isinstance(payload.get("requirements"), list):
            raise MaterialPlanInputError(
                "REQUIREMENT_LEDGER_INVALID",
                f"{path} must contain a 'requirements' list",
                path=str(path),
            )
        for record in payload["requirements"]:
            if not isinstance(record, Mapping):
                raise MaterialPlanInputError(
                    "REQUIREMENT_LEDGER_INVALID",
                    f"{path} contains a non-object requirement",
                    path=str(path),
                )
            normalized = dict(record)
            normalized.setdefault("domain", domain)
            normalized["_ledgerDomain"] = domain
            requirements.append(normalized)
    return requirements


def load_gate_catalog(root: Path | str) -> dict[str, dict[str, Any]]:
    """Load the top-level ``gates`` map from gates.yaml."""
    path = Path(root) / GATES_REL
    payload = _load_yaml(path)
    if not isinstance(payload, Mapping) or not isinstance(payload.get("gates"), Mapping):
        raise MaterialPlanInputError(
            "GATES_CATALOG_INVALID", "gates.yaml must contain a top-level 'gates' map", path=str(path)
        )
    catalog: dict[str, dict[str, Any]] = {}
    for gate_id, definition in payload["gates"].items():
        if isinstance(gate_id, str) and isinstance(definition, Mapping):
            catalog[gate_id] = dict(definition)
    return catalog


def load_material_graph(root: Path | str) -> dict[str, Any] | None:
    """Load the optional product-atlas graph; missing file means graph absent."""
    path = Path(root) / DEFAULT_GRAPH_REL
    if not path.is_file():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise MaterialPlanInputError(
            "MATERIAL_GRAPH_INVALID",
            f"malformed JSON in {path}: {error.msg} at line {error.lineno}",
            path=str(path),
        ) from error
    if not isinstance(payload, Mapping) or not isinstance(payload.get("nodes"), list):
        raise MaterialPlanInputError(
            "MATERIAL_GRAPH_INVALID", f"{path} must contain a 'nodes' list", path=str(path)
        )
    return payload


def graph_gate_index(graph: Mapping[str, Any] | None) -> dict[str, list[str]]:
    """Index requirement id -> gate ids from ``requirement:* --verifiedBy--> gate:*``."""
    index: dict[str, list[str]] = {}
    if not graph:
        return index
    for edge in graph.get("edges", []) or []:
        if not isinstance(edge, Mapping) or edge.get("type") != "verifiedBy":
            continue
        source = str(edge.get("from", ""))
        target = str(edge.get("to", ""))
        prefix = "requirement:"
        gate_prefix = "gate:"
        if not source.startswith(prefix) or not target.startswith(gate_prefix):
            continue
        requirement_id = source[len(prefix):]
        gate_id = target[len(gate_prefix):]
        index.setdefault(requirement_id, []).append(gate_id)
    for requirement_id, gate_ids in index.items():
        index[requirement_id] = sorted(set(gate_ids))
    return index


# ---------------------------------------------------------------------------
# Capability + platform derivation
# ---------------------------------------------------------------------------


def _env_contract_loader(root: Path | None) -> Callable[[str], Mapping[str, Any] | None]:
    cache: dict[str, Mapping[str, Any] | None] = {}

    def load(environment: str) -> Mapping[str, Any] | None:
        if environment in cache:
            return cache[environment]
        contract: Mapping[str, Any] | None = None
        if root is not None and environment:
            path = root / ENVIRONMENTS_DIR_REL / f"{environment}.yaml"
            if path.is_file():
                try:
                    payload = _load_yaml(path)
                except MaterialPlanInputError:
                    payload = None
                if isinstance(payload, Mapping):
                    contract = payload
        cache[environment] = contract
        return contract

    return load


def _contract_requires_station(contract: Mapping[str, Any] | None) -> bool:
    if not contract:
        return False
    services = contract.get("services")
    if isinstance(services, Mapping) and isinstance(services.get("station"), Mapping):
        station = services["station"]
        if station.get("required", True):
            return True
    return False


def derive_requested_capabilities(
    requirement: Mapping[str, Any],
    gate_ids: Sequence[str],
    gate_catalog: Mapping[str, Mapping[str, Any]],
    *,
    environment_contracts: Mapping[str, Mapping[str, Any]] | None = None,
    environment_loader: Callable[[str], Mapping[str, Any] | None] | None = None,
) -> list[str]:
    """Derive coarse Station capabilities from gate environment contracts.

    Reuses :func:`readiness.normalize_requested_capabilities` so scoped reset
    tokens collapse to the same coarse grants the readiness layer understands.
    """
    tokens: list[str] = []
    connect = False
    reset = str(requirement.get("domain") or "").lower() == "chat"

    for gate_id in gate_ids:
        gate = gate_catalog.get(gate_id)
        if not isinstance(gate, Mapping):
            continue
        for field in ("runtimeCellCapabilities", "ephemeralCapabilities", "capabilities"):
            values = gate.get(field)
            if isinstance(values, list):
                tokens.extend(str(value) for value in values if isinstance(value, str))
        blob = f"{gate_id} {gate.get('description', '')}".lower()
        if _RESET_RE.search(blob):
            reset = True
        environment = str(gate.get("environment") or "").strip()
        if environment:
            contract = None
            if environment_contracts is not None:
                contract = environment_contracts.get(environment)
            elif environment_loader is not None:
                contract = environment_loader(environment)
            if _contract_requires_station(contract):
                connect = True
            if "station" in environment.lower():
                connect = True

    coarse = normalize_requested_capabilities(tokens)
    capabilities = set(coarse)
    if gate_ids:
        # Every resolved runtime Gate in this ledger exercises a Station-backed
        # path; the env contract above refines rather than replaces this coarse
        # default, matching the task's generic fallback rule.
        capabilities.add(CAPABILITY_CONNECT)
        if connect:
            capabilities.add(CAPABILITY_CONNECT)
    if reset and gate_ids:
        capabilities.add(CAPABILITY_RESET)
    return sorted(capabilities)


def gate_platform_tags(
    gate_id: str,
    gate: Mapping[str, Any] | None,
    environment_contract: Mapping[str, Any] | None = None,
) -> set[str]:
    """Derive generic platform tags (desktop/ios/android) from structured contracts.

    Uses gate id/environment/runtime-cell identifiers plus the environment
    contract client runtimes.  Long free-text descriptions are intentionally
    excluded because they mention every platform in passing.
    """
    structured_parts = [gate_id]
    if isinstance(gate, Mapping):
        structured_parts.append(str(gate.get("environment", "")))
        cells = gate.get("requiredRuntimeCells")
        if isinstance(cells, list):
            structured_parts.extend(str(cell) for cell in cells)
    if isinstance(environment_contract, Mapping):
        if environment_contract.get("platform"):
            structured_parts.append(str(environment_contract["platform"]))
        clients = environment_contract.get("clients")
        if isinstance(clients, list):
            for client in clients:
                if isinstance(client, Mapping):
                    structured_parts.append(str(client.get("runtime", "")))
    blob = " ".join(structured_parts).lower()

    tags: set[str] = set()
    explicit_mobile = False
    if "android" in blob:
        tags.add("android")
        explicit_mobile = True
    if "ios" in blob:
        tags.add("ios")
        explicit_mobile = True
    if not explicit_mobile and any(token in blob for token in ("mobile", "appium", "simulator")):
        # Generic mobile runtime family covers both phone platforms.
        tags.update({"ios", "android"})
    if any(token in blob for token in ("desktop", "macos", "windows", "linux", "appkit", "coregraphics")):
        tags.add("desktop")
    elif re.search(r"(?<![a-z0-9])tauri(?![a-z0-9])", blob) and not (
        "ios" in blob or "android" in blob
    ):
        # Bare Tauri runtime (not tauri-ios/tauri-android) is the Desktop shell.
        tags.add("desktop")
    return tags


def platform_pending(
    platforms: Sequence[str],
    gate_ids: Sequence[str],
    gate_catalog: Mapping[str, Mapping[str, Any]],
    *,
    environment_loader: Callable[[str], Mapping[str, Any] | None] | None = None,
) -> bool:
    declared = {str(platform).lower() for platform in platforms or ()}
    phone_platforms = declared & {"ios", "android"}
    if not phone_platforms:
        return False
    covered: set[str] = set()
    for gate_id in gate_ids:
        gate = gate_catalog.get(gate_id)
        contract = None
        if environment_loader is not None and isinstance(gate, Mapping):
            environment = str(gate.get("environment") or "")
            if environment:
                contract = environment_loader(environment)
        covered |= gate_platform_tags(gate_id, gate, contract)
    return not phone_platforms <= covered


# ---------------------------------------------------------------------------
# Gap classification
# ---------------------------------------------------------------------------


def _gap(code: str, message: str, *, blocking: bool) -> dict[str, Any]:
    return {"code": code, "message": message, "blocking": blocking}


def classify_requirement_gaps(
    requirement: Mapping[str, Any],
    *,
    status: str,
    linked_gate_ids: Sequence[str],
    resolved_gate_ids: Sequence[str],
    dangling_gate_ids: Sequence[str],
    feature_ids: Sequence[str],
    process_item: bool,
    credential_required: bool,
    platform_pending_flag: bool,
) -> list[dict[str, Any]]:
    gaps: list[dict[str, Any]] = []
    if status == "unmapped":
        gaps.append(
            _gap(
                GAP_UNMAPPED,
                "ledger mappingStatus is unmapped; no material mapping closure",
                blocking=True,
            )
        )
    if not resolved_gate_ids:
        if dangling_gate_ids:
            detail = ", ".join(dangling_gate_ids)
            message = f"linked gate ids are absent from gates.yaml: {detail}"
        else:
            message = "no Gate is linked and resolved in gates.yaml"
        gaps.append(_gap(GAP_NO_GATE, message, blocking=True))
    elif dangling_gate_ids:
        gaps.append(
            _gap(
                GAP_DANGLING_GATE,
                f"linked gate ids absent from gates.yaml: {', '.join(dangling_gate_ids)}",
                blocking=False,
            )
        )
    if not feature_ids:
        gaps.append(_gap(GAP_NO_FEATURE, "no featureIds mapping for material traceability", blocking=False))
    if process_item:
        gaps.append(
            _gap(
                GAP_PROCESS,
                "merge/evidence/denominator/prototype-process material; not a user-feature journey",
                blocking=True,
            )
        )
    if credential_required:
        gaps.append(
            _gap(
                GAP_CREDENTIAL,
                "external account/credential contract required (Lark/JAuth); readiness must supply it",
                blocking=False,
            )
        )
    if platform_pending_flag:
        gaps.append(
            _gap(
                GAP_PLATFORM_PENDING,
                "declared device platform has no covering runtime Gate/cell",
                blocking=False,
            )
        )
    return gaps


# ---------------------------------------------------------------------------
# Plan construction
# ---------------------------------------------------------------------------


def _as_str_list(value: Any) -> list[str]:
    if isinstance(value, Sequence) and not isinstance(value, (str, bytes)):
        return [str(item) for item in value if isinstance(item, (str, int))]
    return []


def _ordered_requirements(requirements: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    def sort_key(record: Mapping[str, Any]) -> tuple[int, int, str]:
        domain = str(record.get("domain") or record.get("_ledgerDomain") or "")
        domain_rank = DOMAIN_ORDER.index(domain) if domain in DOMAIN_ORDER else len(DOMAIN_ORDER)
        priority = str(record.get("priority") or "P9").upper()
        priority_rank = PRIORITY_RANK.get(priority, len(PRIORITY_ORDER))
        return (domain_rank, priority_rank, str(record.get("id") or ""))

    return sorted((dict(record) for record in requirements), key=sort_key)


def build_plan(
    requirements: Sequence[Mapping[str, Any]],
    gate_catalog: Mapping[str, Mapping[str, Any]],
    graph: Mapping[str, Any] | None = None,
    *,
    domains: Sequence[str] | None = None,
    priorities: Sequence[str] | None = None,
    environment_contracts: Mapping[str, Mapping[str, Any]] | None = None,
    environment_loader: Callable[[str], Mapping[str, Any] | None] | None = None,
) -> dict[str, Any]:
    """Pure planner: derive the deterministic material plan from injected data."""
    domain_filter = {value.lower() for value in domains or () if value}
    priority_filter = {value.upper() for value in priorities or () if value}

    graph_index = graph_gate_index(graph)
    items: list[dict[str, Any]] = []

    def resolve_contract(environment: str) -> Mapping[str, Any] | None:
        if environment_contracts is not None:
            return environment_contracts.get(environment)
        if environment_loader is not None:
            return environment_loader(environment)
        return None

    for raw in _ordered_requirements(requirements):
        domain = str(raw.get("domain") or raw.get("_ledgerDomain") or "")
        priority = str(raw.get("priority") or "").upper()
        if domain_filter and domain.lower() not in domain_filter:
            continue
        if priority_filter and priority not in priority_filter:
            continue

        requirement_id = str(raw.get("id") or "")
        links = raw.get("links") if isinstance(raw.get("links"), Mapping) else {}
        links = links or {}
        feature_ids = _as_str_list(links.get("featureIds"))
        capability_ids = _as_str_list(links.get("capabilityIds"))
        ledger_gate_ids = _as_str_list(links.get("gateIds"))

        graph_gate_ids = graph_index.get(requirement_id, [])
        # Ledger order first, then graph-only ids in sorted order (stable merge).
        linked_gate_ids: list[str] = []
        for gate_id in [*ledger_gate_ids, *graph_gate_ids]:
            if gate_id not in linked_gate_ids:
                linked_gate_ids.append(gate_id)
        resolved_gate_ids = [gid for gid in linked_gate_ids if gid in gate_catalog]
        dangling_gate_ids = [gid for gid in linked_gate_ids if gid not in gate_catalog]

        status_value = str(raw.get("mappingStatus") or "unmapped").lower()
        status = status_value if status_value in {"mapped", "partial", "unmapped"} else "unmapped"
        platforms = [str(p) for p in _as_str_list(raw.get("platforms"))]

        resolution = classify_technique(raw, gate_catalog)
        card_errors = validate_technique_card(resolution.card)
        card_valid = not card_errors

        process_item = is_process_or_evidence_item(raw)
        credential_required = is_external_credential_required(raw)
        pending_platform = platform_pending(
            platforms,
            resolved_gate_ids,
            gate_catalog,
            environment_loader=resolve_contract,
        )
        requested_capabilities = derive_requested_capabilities(
            raw,
            resolved_gate_ids,
            gate_catalog,
            environment_loader=resolve_contract,
        )

        gaps = classify_requirement_gaps(
            raw,
            status=status,
            linked_gate_ids=linked_gate_ids,
            resolved_gate_ids=resolved_gate_ids,
            dangling_gate_ids=dangling_gate_ids,
            feature_ids=feature_ids,
            process_item=process_item,
            credential_required=credential_required,
            platform_pending_flag=pending_platform,
        )

        planned_execution = (
            bool(resolved_gate_ids)
            and card_valid
            and status in {"mapped", "partial"}
            and not process_item
        )

        items.append(
            {
                "requirementId": requirement_id,
                "domain": domain,
                "priority": priority,
                "platforms": platforms,
                "status": status,
                "featureIds": feature_ids,
                "gateIds": linked_gate_ids,
                "capabilityIds": capability_ids,
                "techniqueClass": resolution.technique_class,
                "techniqueCard": resolution.card,
                "readiness": {"requestedCapabilities": requested_capabilities},
                "gaps": gaps,
                "plannedExecution": planned_execution,
            }
        )

    gap_backlog: list[dict[str, Any]] = []
    gap_counts: dict[str, int] = {}
    class_counts: dict[str, int] = {}
    status_counts = {"mapped": 0, "partial": 0, "unmapped": 0}
    planned_count = 0
    blocked_no_gate = 0

    for item in items:
        status_counts[item["status"]] = status_counts.get(item["status"], 0) + 1
        if item["plannedExecution"]:
            planned_count += 1
        if not item["gateIds"] or not any(
            gate_id in gate_catalog for gate_id in item["gateIds"]
        ):
            blocked_no_gate += 1
        class_counts[item["techniqueClass"]] = class_counts.get(item["techniqueClass"], 0) + 1
        codes = [gap["code"] for gap in item["gaps"]]
        for code in codes:
            gap_counts[code] = gap_counts.get(code, 0) + 1
        if not item["plannedExecution"]:
            blocking_codes = [
                gap["code"] for gap in item["gaps"] if gap.get("blocking")
            ] or codes
            gap_backlog.append(
                {
                    "requirementId": item["requirementId"],
                    "domain": item["domain"],
                    "priority": item["priority"],
                    "status": item["status"],
                    "gapCodes": codes,
                    "blockingGapCodes": blocking_codes,
                    "plannedExecution": False,
                }
            )

    plan = {
        "schemaVersion": SCHEMA_VERSION,
        "generatedBy": GENERATED_BY,
        "totals": {
            "requirements": len(items),
            "planned": planned_count,
            "mapped": status_counts["mapped"],
            "partial": status_counts["partial"],
            "unmapped": status_counts["unmapped"],
            "blockedNoGate": blocked_no_gate,
            "gapCounts": dict(sorted(gap_counts.items())),
            "techniqueClassCounts": dict(sorted(class_counts.items())),
        },
        "items": items,
        "gapBacklog": gap_backlog,
    }
    return plan


def build_material_plan(
    root: Path | str | None = None,
    *,
    domains: Sequence[str] | None = None,
    priority: str | Sequence[str] | None = None,
    requirements: Sequence[Mapping[str, Any]] | None = None,
    gate_catalog: Mapping[str, Mapping[str, Any]] | None = None,
    graph: Mapping[str, Any] | None = None,
    environment_contracts: Mapping[str, Mapping[str, Any]] | None = None,
    load_graph: bool = True,
) -> dict[str, Any]:
    """Load canonical inputs from ``root`` (default repository root) and plan.

    All data inputs may be injected for pure synthetic tests.  When explicit
    ``requirements``/``gate_catalog`` are supplied, disk loading is skipped for
    those inputs.
    """
    root_path = Path(root) if root is not None else default_root()
    if requirements is None:
        requirements = load_requirements(root_path)
    if gate_catalog is None:
        gate_catalog = load_gate_catalog(root_path)
    if graph is None and load_graph:
        graph = load_material_graph(root_path)

    priorities: list[str] | None
    if priority is None:
        priorities = None
    elif isinstance(priority, str):
        priorities = [item.strip() for item in priority.split(",") if item.strip()]
    else:
        priorities = list(priority)

    environment_loader = _env_contract_loader(root_path if environment_contracts is None else None)
    return build_plan(
        requirements,
        gate_catalog,
        graph,
        domains=domains,
        priorities=priorities,
        environment_contracts=environment_contracts,
        environment_loader=environment_loader,
    )


def plan_to_json(plan: Mapping[str, Any]) -> str:
    """Serialize a plan with stable key order and trailing newline."""
    return json.dumps(plan, ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def summary_text(plan: Mapping[str, Any]) -> str:
    totals = plan["totals"]
    lines = [
        "Material Acceptance Plan",
        f"schema: {plan['schemaVersion']} generatedBy: {plan['generatedBy']}",
        (
            "totals: "
            f"requirements={totals['requirements']} planned={totals['planned']} "
            f"mapped={totals['mapped']} partial={totals['partial']} "
            f"unmapped={totals['unmapped']} blockedNoGate={totals['blockedNoGate']}"
        ),
        "gapCounts: " + json.dumps(totals.get("gapCounts", {}), ensure_ascii=False, sort_keys=True),
        "techniqueClasses: "
        + json.dumps(totals.get("techniqueClassCounts", {}), ensure_ascii=False, sort_keys=True),
        f"gapBacklog: {len(plan.get('gapBacklog', []))} item(s)",
    ]
    return "\n".join(lines) + "\n"
