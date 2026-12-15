"""Compile injected requirements into one Runner-owned, fixed execution scope.

Feature contracts own applicability, roles and relations. Registry/behavior
rules own impact selection. This module neither authors product semantics nor
turns a capability consumption cycle into an execution cycle.
"""

from __future__ import annotations

import ast
import fnmatch
from pathlib import Path
from typing import Any, Mapping, Sequence

from .execution_budget import ExecutionBudgetError, digest
from .execution_graph import compile_graph


GROUPS = ("auto", "single-station", "cross-station", "multi-federation")
COUNTS = ("stations", "federations", "relays", "desktop", "mobile", "actors")
SCALE_HINTS = {
    "auto": {},
    "single-station": {"stations": 1, "desktop": 1, "mobile": 1},
    "cross-station": {"stations": 2, "federations": 1, "desktop": 2, "mobile": 2},
    "multi-federation": {"stations": 3, "federations": 2, "desktop": 2, "mobile": 2},
    "global": {"stations": 4, "federations": 2, "desktop": 4, "mobile": 4},
}


def _refs(value: Any, field: str, *, empty: bool = True) -> list[str]:
    if (
        not isinstance(value, list)
        or (not value and not empty)
        or any(not isinstance(item, str) or not item for item in value)
        or len(set(value)) != len(value)
    ):
        raise ExecutionBudgetError(f"{field}: expected unique non-empty references")
    return value


def _index(items: Sequence[Mapping[str, Any]], label: str) -> dict[str, Any]:
    if not isinstance(items, (list, tuple)):
        raise ExecutionBudgetError(f"{label}: expected an object list")
    result: dict[str, Any] = {}
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
            raise ExecutionBudgetError(f"{label}: missing id")
        if item["id"] in result:
            raise ExecutionBudgetError(f"{label}: duplicate id {item['id']}")
        result[item["id"]] = item
    return result


def _matches(paths: Sequence[str], patterns: Sequence[str]) -> bool:
    return any(fnmatch.fnmatch(path, pattern) for path in paths for pattern in patterns)


def validate_topology(value: Any, label: str) -> dict[str, Any]:
    """Validate concrete role bindings, including overlapping Federation contexts."""
    fields = {"stations", "federations", "relays", "actors", "clients"}
    if not isinstance(value, dict) or set(value) != fields:
        raise ExecutionBudgetError(f"{label}: topology requires {sorted(fields)}")
    stations = _refs(value["stations"], f"{label}.stations")
    actors = _refs(value["actors"], f"{label}.actors")
    relays = _refs(value["relays"], f"{label}.relays")
    federations = _index(value["federations"], f"{label}.federations")
    for federation in federations.values():
        if set(federation) != {"id", "members"} or not isinstance(federation["members"], dict):
            raise ExecutionBudgetError(f"{label}: Federation requires id and members")
        for station, state in federation["members"].items():
            if station not in stations or state not in ("active", "pending", "removed"):
                raise ExecutionBudgetError(f"{label}: invalid Federation member {station}")
    clients = _index(value["clients"], f"{label}.clients")
    devices: set[str] = set()
    for client in clients.values():
        if set(client) != {"id", "kind", "platform", "deviceKind", "device", "actor", "station"}:
            raise ExecutionBudgetError(f"{label}: incomplete client role binding")
        if (
            client["kind"] not in ("desktop", "mobile")
            or client["platform"] not in (
                ("macos", "linux", "windows") if client["kind"] == "desktop"
                else ("ios", "android")
            )
            or client["deviceKind"] not in ("native", "simulator", "physical")
            or client["actor"] not in actors or client["station"] not in stations
            or not isinstance(client["device"], str) or not client["device"]
            or client["device"] in devices
        ):
            raise ExecutionBudgetError(f"{label}: invalid or duplicate client/device binding")
        devices.add(client["device"])
    return {
        "stations": len(stations), "federations": len(federations),
        "relays": len(relays), "actors": len(actors),
        "desktop": sum(client["kind"] == "desktop" for client in clients.values()),
        "mobile": sum(client["kind"] == "mobile" for client in clients.values()),
    }


def execution_contracts(features: Sequence[Mapping[str, Any]],
                        definitions: Mapping[str, Any], *,
                        repo_root: Path | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """Strictly validate the authored extension; missing extension is a gap, not a default."""
    feature_by_id = _index(features, "Feature")
    cases: dict[str, Any] = {}
    for feature_id, feature in feature_by_id.items():
        execution = feature.get("execution")
        if execution is None:
            continue
        if not isinstance(execution, dict) or set(execution) != {"consumes", "cases"}:
            raise ExecutionBudgetError(f"{feature_id}: execution requires consumes and cases")
        _refs(execution["consumes"], f"{feature_id}.consumes")
        for local_id, case in _index(execution["cases"], f"{feature_id}.cases").items():
            required = {
                "id", "producerGate", "sourcePaths", "steps", "assertions", "dependencies",
                "variants", "unitVariants", "minimumSeconds",
            }
            if set(case) != required or case["producerGate"] not in definitions:
                raise ExecutionBudgetError(f"{feature_id}/{local_id}: invalid Case contract")
            for field in ("sourcePaths", "steps", "assertions", "unitVariants"):
                _refs(case[field], f"{feature_id}/{local_id}.{field}",
                      empty=field == "sourcePaths")
            if repo_root is not None:
                for reference in case["steps"] + case["assertions"]:
                    validate_source_reference(reference, repo_root)
            if (
                not isinstance(case["minimumSeconds"], (int, float))
                or isinstance(case["minimumSeconds"], bool) or case["minimumSeconds"] < 0
                or case["minimumSeconds"] == float("inf")
                or case["minimumSeconds"] != case["minimumSeconds"]
            ):
                raise ExecutionBudgetError(f"{feature_id}/{local_id}: invalid minimumSeconds")
            dependencies = case["dependencies"]
            if not isinstance(dependencies, list):
                raise ExecutionBudgetError(f"{feature_id}/{local_id}: invalid dependencies")
            for edge in dependencies:
                if (
                    not isinstance(edge, dict) or set(edge) != {"kind", "case"}
                    or edge["kind"] not in ("temporal", "spatial", "proof")
                    or not isinstance(edge["case"], str) or not edge["case"]
                ):
                    raise ExecutionBudgetError(f"{feature_id}/{local_id}: invalid typed dependency")
            variants = _index(case["variants"], f"{feature_id}/{local_id}.variants")
            if not variants or set(case["unitVariants"]) - set(variants):
                raise ExecutionBudgetError(f"{feature_id}/{local_id}: missing unit variant")
            for variant_id, variant in variants.items():
                if set(variant) != {"id", "runtimeCell", "topology", "conditions", "evidenceClass"}:
                    raise ExecutionBudgetError(f"{feature_id}/{local_id}/{variant_id}: invalid variant")
                _refs(variant["conditions"], f"{feature_id}/{local_id}.conditions")
                if not all(isinstance(variant[key], str) and variant[key]
                           for key in ("runtimeCell", "evidenceClass")):
                    raise ExecutionBudgetError(f"{feature_id}/{local_id}: missing evidence/cell")
                validate_topology(variant["topology"], f"{feature_id}/{local_id}/{variant_id}")
            case_id = f"{feature_id}/{local_id}"
            cases[case_id] = {**case, "featureId": feature_id, "caseRef": case_id}
    for feature_id, feature in feature_by_id.items():
        if feature.get("execution"):
            unknown = set(feature["execution"]["consumes"]) - set(feature_by_id)
            if unknown:
                raise ExecutionBudgetError(f"{feature_id}: unknown consumed Features {sorted(unknown)}")
    for case_id, case in cases.items():
        for edge in case["dependencies"]:
            if edge["case"] not in cases:
                raise ExecutionBudgetError(f"{case_id}: unknown Case {edge['case']}")
    return feature_by_id, cases


def validate_source_reference(reference: str, repo_root: Path) -> None:
    """Resolve authored Python contracts without importing product implementations."""
    relative, separator, anchor = reference.partition("#")
    path = (repo_root / relative).resolve()
    if not separator or not anchor or not path.is_relative_to(repo_root.resolve()) or not path.is_file():
        raise ExecutionBudgetError(f"unresolved Step/assertion reference {reference!r}")
    if path.suffix != ".py":
        raise ExecutionBudgetError(f"unsupported contract reference {reference!r}; use a Python symbol")
    symbol, _, member = anchor.partition(":")
    nodes = ast.parse(path.read_text()).body
    for part in symbol.split("."):
        node = next((node for node in nodes if getattr(node, "name", None) == part or (
            isinstance(node, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id == part for target in node.targets
            )
        )), None)
        if node is None:
            raise ExecutionBudgetError(f"missing contract symbol {reference!r}")
        nodes = getattr(node, "body", [])
    if member:
        value = node.value if isinstance(node, ast.Assign) else None
        if isinstance(value, ast.Call) and isinstance(value.func, ast.Name) and value.func.id in (
            "frozenset", "set", "tuple", "list",
        ) and len(value.args) == 1:
            value = value.args[0]
        try:
            members = ast.literal_eval(value)
        except (ValueError, TypeError):
            raise ExecutionBudgetError(f"assertion contract is not static {reference!r}") from None
        if member not in members:
            raise ExecutionBudgetError(f"missing original assertion {reference!r}")


def merge_topologies(topologies: Sequence[Mapping[str, Any]], label: str) -> dict[str, Any]:
    """Union live roles within one producer; reject incompatible role rebinding."""
    result: dict[str, Any] = {key: [] for key in ("stations", "actors", "relays")}
    federations: dict[str, Any] = {}
    clients: dict[str, Any] = {}
    for topology in topologies:
        for key in result:
            if key in ("stations", "actors", "relays"):
                result[key] = sorted(set(result[key]) | set(topology[key]))
        for federation in topology["federations"]:
            members = federations.setdefault(federation["id"], {})
            for station, state in federation["members"].items():
                if station in members and members[station] != state:
                    raise ExecutionBudgetError(f"{label}: conflicting Federation membership role")
                members[station] = state
        for client in topology["clients"]:
            if client["id"] in clients and clients[client["id"]] != client:
                raise ExecutionBudgetError(f"{label}: conflicting client role {client['id']}")
            clients[client["id"]] = dict(client)
    result["federations"] = [{"id": key, "members": members} for key, members in sorted(federations.items())]
    result["clients"] = [clients[key] for key in sorted(clients)]
    validate_topology(result, label)
    return result


def parse_limits(values: Sequence[str]) -> dict[str, int]:
    limits: dict[str, int] = {}
    for value in values:
        key, separator, raw = value.partition("=")
        if not separator or key not in COUNTS or not raw.isdigit() or key in limits:
            raise ExecutionBudgetError(f"invalid/duplicate resource limit {value!r}")
        limits[key] = int(raw)
    return limits


def compile_requirement_scope(
    definitions: Mapping[str, Any], catalog: Mapping[str, Any], impact: Mapping[str, Any],
    *, mode: str = "unit", group: str = "auto", feature_ids: Sequence[str] = (),
    gate_ids: Sequence[str] = (), platform_cells: Sequence[str] = (),
    limits: Mapping[str, int] | None = None, request_seconds: float = 900,
    repo_root: Path | None = None,
) -> dict[str, Any]:
    """Bounded fixed-point selection, followed by authored topology minimization.

    A legacy producer is atomic: selecting one of its Cases selects its whole
    declared Case set. Only a separately authored producer may execute a slice.
    """
    if mode not in ("unit", "global") or group not in GROUPS:
        raise ExecutionBudgetError("unknown coverage mode or topology group")
    limits = dict(limits or {})
    if any(key not in COUNTS or not isinstance(value, int) or isinstance(value, bool)
           or value < 0 for key, value in limits.items()):
        raise ExecutionBudgetError("invalid resource limits")
    features, cases = execution_contracts(catalog["features"], definitions, repo_root=repo_root)
    unknown = set(feature_ids) - set(features)
    if unknown or set(gate_ids) - set(definitions):
        raise ExecutionBudgetError(f"unknown scope selectors: {sorted(unknown | (set(gate_ids)-set(definitions)))}")
    paths = impact.get("changed_paths", [])
    targets = set(feature_ids) or set(impact.get("impacted_features", []))
    if mode == "global":
        targets = set(feature_ids) if feature_ids else set(features)
        if not feature_ids:
            for capability in catalog["capabilities"]:
                targets.update(capability.get("features", []))
    targets.update(case["featureId"] for case in cases.values() if
                   case["producerGate"] in gate_ids or _matches(paths, case["sourcePaths"]))
    impacted = set(targets)
    # Reverse impact propagates only from changed/explicit targets. Expanding
    # forward prerequisites first would make every consumer of shared auth an
    # affected target and accidentally turn a unit request into global scope.
    changed = True
    while changed:
        before = set(impacted)
        for feature_id, feature in features.items():
            consumes = set(feature.get("execution", {}).get("consumes", []))
            if consumes & impacted:
                impacted.add(feature_id)
        changed = before != impacted
    selected_features = set(impacted)
    changed = True
    while changed:
        before = set(selected_features)
        for feature_id, feature in features.items():
            consumes = set(feature.get("execution", {}).get("consumes", []))
            if feature_id in selected_features:
                selected_features.update(consumes)
        changed = before != selected_features
    selected_gates = set(gate_ids) | {
        gate["id"] for gate in impact.get("selected_gates", [])
    }
    if mode == "global" and not feature_ids:
        for capability in catalog["capabilities"]:
            selected_gates.update(capability.get("required_gates", []))
    for feature_id in selected_features:
        selected_gates.update(features.get(feature_id, {}).get("required_gates", []))
    selected_cases = {case_id for case_id, case in cases.items()
                      if case["featureId"] in selected_features}
    # Whole Gate execution remains the fallback until a business owner injects
    # a smaller producer. This cannot silently weaken an existing Gate PASS.
    changed = True
    while changed:
        before = (set(selected_cases), set(selected_gates))
        selected_gates.update(cases[case_id]["producerGate"] for case_id in selected_cases)
        for case_id, case in cases.items():
            if case["producerGate"] in selected_gates:
                selected_cases.add(case_id)
        for case_id in tuple(selected_cases):
            selected_cases.update(edge["case"] for edge in cases[case_id]["dependencies"])
        changed = before != (selected_cases, selected_gates)
    gaps: list[dict[str, Any]] = []

    def gap(owner: str, slot: str, detail: Any) -> None:
        gaps.append({"code": "BUSINESS_INJECTION_REQUIRED", "owner": owner,
                     "slot": slot, "detail": detail})

    for feature_id in sorted(selected_features):
        feature = features.get(feature_id)
        if feature is None:
            gap(feature_id, "feature", "Capability/impact references an unregistered Feature")
            continue
        selected_gates.update(feature.get("required_gates", []))
        if not feature.get("execution"):
            gap(feature.get("domain", feature.get("product_area", feature_id)),
                f"{feature_id}.execution", "Case, applicability, typed dependencies and resource roles")
    matched_paths = {path for rule in impact.get("matched_rules", []) for path in rule.get("paths", [])}
    matched_paths.update(path for path in paths if any(
        _matches([path], case["sourcePaths"]) for case in cases.values()
    ))
    if mode == "unit" and not feature_ids and not gate_ids:
        for path in sorted(set(paths) - matched_paths):
            gap("impact-mapping", "sourcePaths", path)
    unknown_gates = selected_gates - set(definitions)
    if unknown_gates:
        raise ExecutionBudgetError(f"Features reference missing Gates {sorted(unknown_gates)}")
    # Only temporal/proof edges become dispatch edges. Same-producer temporal
    # edges remain private Case order and never wait for formal publication.
    projected = {gate_id: dict(value) for gate_id, value in definitions.items()}
    private_edges: dict[str, list[str]] = {}
    for case_id in selected_cases:
        case = cases[case_id]
        private_edges[case_id] = []
        for edge in case["dependencies"]:
            if edge["kind"] == "spatial":
                continue
            producer = cases[edge["case"]]["producerGate"]
            if producer == case["producerGate"]:
                if edge["kind"] == "proof":
                    raise ExecutionBudgetError(f"{case_id}: formal proof cannot depend on its unsealed Suite")
                private_edges[case_id].append(edge["case"])
            else:
                if edge["kind"] == "temporal":
                    gap(case["featureId"], f"{case_id}.dependencies",
                        "cross-producer temporal state requires a shared Suite owner")
                    continue
                target = projected[case["producerGate"]]
                target["dependsOn"] = sorted(set(target.get("dependsOn", [])) | {producer})
    order: list[str] = []
    active: set[str] = set()

    def visit(case_id: str) -> None:
        if case_id in active:
            raise ExecutionBudgetError(f"temporal Case dependency cycle at {case_id}")
        if case_id in order:
            return
        active.add(case_id)
        for previous in sorted(private_edges[case_id]):
            visit(previous)
        active.remove(case_id)
        order.append(case_id)

    for case_id in sorted(selected_cases):
        visit(case_id)
    graph = compile_graph(projected, sorted(selected_gates)) if selected_gates else None
    matrix: list[dict[str, Any]] = []
    scale = {key: 0 for key in COUNTS}
    requested_cells = set(platform_cells)
    seen_cells: set[str] = set()
    for case_id in order:
        case = cases[case_id]
        variants = case["variants"]
        if mode == "unit":
            variants = [variant for variant in variants if variant["id"] in case["unitVariants"]]
        if requested_cells:
            variants = [variant for variant in case["variants"] if variant["runtimeCell"] in requested_cells]
        if not variants:
            gap(case["featureId"], f"{case_id}.variants", "no applicable requested platform cell")
        for variant in variants:
            seen_cells.add(variant["runtimeCell"])
            counts = validate_topology(variant["topology"], f"{case_id}/{variant['id']}")
            relation_ok = (
                group == "auto" or group == "single-station" and counts["stations"] == 1
                or group == "cross-station" and counts["stations"] >= 2
                or group == "multi-federation" and counts["federations"] >= 2
            )
            violations = [{"resource": key, "required": count, "maximum": limits[key],
                           "shortfall": count-limits[key]}
                          for key, count in counts.items() if key in limits and count > limits[key]]
            if not relation_ok:
                violations.append({"relation": group, "requiredTopology": variant["topology"]})
            matrix.append({
                "id": f"{case_id}/{variant['id']}", "featureId": case["featureId"],
                "caseRef": case_id, "producerGate": case["producerGate"],
                "steps": case["steps"], "assertions": case["assertions"],
                "dependencies": case["dependencies"], **variant,
                # Restore globally unique matrix ID after merging the variant.
                "variantId": variant["id"], "counts": counts, "violations": violations,
            })
            matrix[-1]["id"] = f"{case_id}/{variant['id']}"
    if requested_cells - seen_cells:
        gap("platform", "runtimeCell", sorted(requested_cells-seen_cells))
    units: dict[tuple[str, str], dict[str, Any]] = {}
    for item in matrix:
        key = (item["producerGate"], item["runtimeCell"])
        units.setdefault(key, {"producerGate": key[0], "runtimeCell": key[1], "rows": []})["rows"].append(item)
    execution_units = []
    for key, unit in units.items():
        topology = merge_topologies([row["topology"] for row in unit["rows"]], "/".join(key))
        counts = validate_topology(topology, "/".join(key))
        violations = [{"resource": name, "required": count, "maximum": limits[name],
                       "shortfall": count - limits[name]}
                      for name, count in counts.items() if name in limits and count > limits[name]]
        for row in unit["rows"]:
            row["violations"].extend(value for value in violations if value not in row["violations"])
        for name in COUNTS:
            scale[name] = max(scale[name], counts[name])
        execution_units.append({
            "producerGate": key[0], "runtimeCell": key[1], "topology": topology,
            "counts": counts, "matrixIds": [row["id"] for row in unit["rows"]],
        })
    for unit in execution_units:
        prerequisites = []
        for producer in graph["dependencies"][unit["producerGate"]]:
            candidates = [value for value in execution_units if value["producerGate"] == producer]
            matching = [value for value in candidates if value["runtimeCell"] == unit["runtimeCell"]]
            prerequisites.extend(
                {"gateId": producer, "runtimeCell": value["runtimeCell"]}
                for value in matching or candidates
            )
            if not candidates:
                prerequisites.append({"gateId": producer, "runtimeCell": None})
        unit["prerequisiteUnits"] = prerequisites
    # Serial Gate dispatch is the current owner. A producer's cases run once,
    # hence aggregate necessary windows without multiplying its consumers.
    minimum_seconds = sum(
        sum(cases[case_id]["minimumSeconds"] for case_id in {row["caseRef"] for row in unit["rows"]})
        for unit in units.values()
    )
    infeasible = [item["id"] for item in matrix if item["violations"]]
    if minimum_seconds > request_seconds:
        infeasible.append("mandatory-observation-window")
    value = {
        "artifactKind": "acceptance-requirement-scope", "coverageMode": mode,
        "topologyGroup": group, "targetFeatureIds": sorted(targets),
        "consumerFeatureIds": sorted(impacted-targets),
        "prerequisiteFeatureIds": sorted(selected_features-impacted),
        "changedPaths": list(paths), "platformSelection": sorted(requested_cells),
        "topologyConstraints": limits, "scaleHint": SCALE_HINTS["global" if mode == "global" else group],
        "resolvedScale": scale, "scaleStatus": "DECLARED" if matrix else "NOT_DECLARED",
        "executionGraph": graph, "caseOrder": order, "matrix": matrix,
        "executionUnits": execution_units,
        "minimumSeconds": minimum_seconds, "requestSeconds": request_seconds,
        "gaps": gaps, "infeasible": infeasible,
        "ready": bool(graph) and not gaps and not infeasible,
        "granularity": "complete-producer-contract",
    }
    value["digest"] = digest(value)
    return value


def coverage_report(
    scope: Mapping[str, Any], results: Sequence[Mapping[str, Any]], *,
    store: Any = None, source: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Freeze N; blocked accounting never increases execution or valid proof."""
    from .evidence_store import ArtifactRef
    from .errors import EvidenceError
    from .proof import read_gate_proof

    by_id = {(result["id"], result.get("runtimeCell")): result for result in results}
    rows = []
    proofs = {}
    for item in scope["matrix"]:
        result = by_id.get((item["producerGate"], item["runtimeCell"]))
        accounted = result is not None
        status = result.get("status") if result else "not-run"
        matches_cell = bool(result and result.get("runtimeCell") == item["runtimeCell"])
        executed = bool(matches_cell and result.get("status") in ("passed", "failed", "error")
                        and not result.get("reusedOriginal") and not result.get("originRunId"))
        proven = False
        reason = "original producer proof is unavailable"
        if result and matches_cell and store is not None and source is not None:
            key = (item["producerGate"], item["runtimeCell"])
            if key not in proofs:
                try:
                    manifest = read_gate_proof(
                        store, item["producerGate"], source, result=result,
                        runtime_cell=item["runtimeCell"],
                    )
                    expected_unit = next(
                        unit for unit in scope["executionUnits"]
                        if unit["producerGate"] == item["producerGate"]
                        and unit["runtimeCell"] == item["runtimeCell"]
                    )
                    if manifest["result"].get("requirementUnit") != expected_unit:
                        raise ExecutionBudgetError("original proof has a different topology or Case scope")
                    report = store.read_json(ArtifactRef.from_dict(
                        manifest["result"]["sourceArtifact"],
                    ))
                    proofs[key] = (manifest, report)
                except (EvidenceError, ExecutionBudgetError, KeyError, TypeError, ValueError, OSError):
                    proofs[key] = None
            if proofs[key] is not None:
                manifest, report = proofs[key]
                observations = report.get("runtime", {}).get("requirementEvidence", {})
                assertions = {
                    value.get("name") for value in report.get("assertions", [])
                    if isinstance(value, dict) and value.get("passed") is True
                }
                required = item["steps"] + item["assertions"]
                valid = isinstance(observations, dict)
                for reference in required:
                    observation = observations.get(reference, {}) if valid else {}
                    refs = observation.get("artifactRefs", [])
                    valid = bool(
                        valid and observation.get("passed") is True
                        and observation.get("evidenceClass") == item["evidenceClass"]
                        and observation.get("assertionName") in assertions
                        and isinstance(refs, list) and refs
                        and all(ref in manifest["artifacts"].values() for ref in refs)
                    )
                proven = valid
                reason = (
                    "complete original Step/assertion evidence verified" if valid
                    else "original Step/assertion evidence is missing or has the wrong evidence class"
                )
        rows.append({"id": item["id"], "status": status, "executed": executed,
                      "proven": proven, "accounted": accounted, "reason": reason})
    return {
        "scopeDigest": scope["digest"], "N": len(rows),
        "NStatus": "INCOMPLETE_INJECTION" if scope["gaps"] else "FROZEN",
        "E": sum(row["executed"] for row in rows),
        "V": sum(row["proven"] for row in rows),
        "K": sum(row["accounted"] for row in rows), "rows": rows,
        "gaps": scope["gaps"], "productProof": "original-producer-proof-required",
    }


def scoped_dispatch(gates: Sequence[Mapping[str, Any]], scope: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Expand serial platform obligations while retaining each original Gate identity."""
    dispatched = []
    for gate in gates:
        units = [unit for unit in scope["executionUnits"] if unit["producerGate"] == gate["id"]]
        if not units:
            dispatched.append(dict(gate))
        for unit in units:
            dispatched.append({
                **gate, "dispatchId": f"{gate['id']}::{unit['runtimeCell']}",
                "requirementUnit": unit,
            })
    return dispatched


def dispatch_id(item: Mapping[str, Any]) -> str:
    return str(item.get("dispatchId") or item.get("id") or "")
