#!/usr/bin/env python3
"""Plugin conformance checker for the canonical ``peers.plugin/v1`` standard.

This is the executable entry point of the UEA M0/C0 Conformance Kit. It proves
that the schema checked into the peers-touch root is the single source of truth
and that every supported plugin kind has a manifest the schema accepts.

Checks
------
1. The canonical JSON Schema is itself a valid Draft 2020-12 schema.
2. Every ``examples/<type>.plugin.json`` validates, and the six supported
   ``type`` values (applet, storefront, skill, agent, mcp, provider) are all
   covered by an example.
3. Real official plugins in the external ``peers-plugins`` checkout validate
   (at minimum ``applets/peers.hello`` and ``storefront``; every discovered
   ``plugin.json`` is checked).
4. Drift guard: the canonical root schema must be semantically identical to the
   copy consumed by ``peers-plugins``. The external repo is the follower under
   UEA-D12; divergence fails this check.
5. Built-in negative self-test: invalid manifests MUST be rejected, proving the
   validator is fail-closed rather than a rubber stamp.

Plugins home resolution: ``--plugins-home`` > ``PEERS_PLUGINS_HOME`` >
sibling checkout ``../peers-plugins``. A missing external checkout makes the
external/real-sample/drift checks SKIP (root-only CI); pass
``--require-external`` to turn those into failures.

Exit codes: 0 pass (skips allowed), 2 conformance failure, 3 environment error.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# tooling/scripts/plugin-conformance/conformance.py -> repo root is parents[3]
REPO_ROOT = Path(__file__).resolve().parents[3]
CANONICAL_SCHEMA = REPO_ROOT / "model" / "domain" / "extensibility" / "schema" / "plugin.schema.json"
EXAMPLES_DIR = Path(__file__).resolve().parent / "examples"

SUPPORTED_TYPES = ["applet", "storefront", "skill", "agent", "mcp", "provider"]
REQUIRED_REAL_SAMPLES = [
    Path("applets/peers.hello/plugin.json"),
    Path("storefront/plugin.json"),
]

try:
    from jsonschema import Draft202012Validator
except ImportError:  # pragma: no cover - environment guard
    print("ERROR: python package 'jsonschema' is required (pip install jsonschema).", file=sys.stderr)
    sys.exit(3)


@dataclass
class Report:
    checks: list[tuple[str, str, str]] = field(default_factory=list)  # status, name, detail
    failures: int = 0
    skips: int = 0

    def add(self, status: str, name: str, detail: str = "") -> None:
        self.checks.append((status, name, detail))
        if status == "FAIL":
            self.failures += 1
        elif status == "SKIP":
            self.skips += 1

    def print(self) -> None:
        for status, name, detail in self.checks:
            marker = {"PASS": "PASS", "FAIL": "FAIL", "SKIP": "SKIP"}[status]
            line = f"[{marker}] {name}"
            if detail:
                line += f" — {detail}"
            print(line)
        print()
        print(f"plugin-conformance: {len(self.checks) - self.failures - self.skips} passed, "
              f"{self.failures} failed, {self.skips} skipped")


def load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def validator_for(schema: dict[str, Any]) -> Draft202012Validator:
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def validate_instance(validator: Draft202012Validator, instance: Any) -> list[str]:
    return sorted(
        f"{'/'.join(str(p) for p in err.absolute_path) or '<root>'}: {err.message}"
        for err in validator.iter_errors(instance)
    )


def semantic_diff(left: Any, right: Any, path: str = "") -> list[str]:
    """Return a compact list of semantic differences (order-insensitive keys)."""
    diffs: list[str] = []
    if type(left) is not type(right):
        return [f"{path or '<root>'}: type {type(left).__name__} != {type(right).__name__}"]
    if isinstance(left, dict):
        for key in sorted(set(left) | set(right)):
            if key not in left:
                diffs.append(f"{path}/{key}: only in follower schema")
            elif key not in right:
                diffs.append(f"{path}/{key}: only in canonical schema")
            else:
                diffs.extend(semantic_diff(left[key], right[key], f"{path}/{key}"))
    elif isinstance(left, list):
        if left != right:
            diffs.append(f"{path or '<root>'}: list differs ({len(left)} vs {len(right)} items)")
    elif left != right:
        diffs.append(f"{path or '<root>'}: {left!r} != {right!r}")
    return diffs


def resolve_plugins_home(explicit: str | None) -> Path | None:
    candidate = explicit or os.environ.get("PEERS_PLUGINS_HOME")
    if candidate:
        path = Path(candidate).expanduser()
    else:
        path = REPO_ROOT.parent / "peers-plugins"
    return path if path.is_dir() else None


def check_schema_self(report: Report) -> tuple[dict[str, Any], Draft202012Validator] | None:
    if not CANONICAL_SCHEMA.is_file():
        report.add("FAIL", "canonical schema present", f"missing {CANONICAL_SCHEMA.relative_to(REPO_ROOT)}")
        return None
    try:
        schema = load_json(CANONICAL_SCHEMA)
        validator = validator_for(schema)
    except Exception as exc:  # noqa: BLE001 - report any schema defect
        report.add("FAIL", "canonical schema is valid Draft 2020-12", str(exc))
        return None
    report.add("PASS", "canonical schema is valid Draft 2020-12", CANONICAL_SCHEMA.name)
    return schema, validator


def check_examples(report: Report, validator: Draft202012Validator) -> None:
    if not EXAMPLES_DIR.is_dir():
        report.add("FAIL", "examples directory present", str(EXAMPLES_DIR))
        return
    covered: set[str] = set()
    for path in sorted(EXAMPLES_DIR.glob("*.plugin.json")):
        expected_type = path.name.split(".", 1)[0]
        try:
            instance = load_json(path)
        except Exception as exc:  # noqa: BLE001
            report.add("FAIL", f"example {path.name} parses", str(exc))
            continue
        errors = validate_instance(validator, instance)
        if errors:
            report.add("FAIL", f"example {path.name} validates", "; ".join(errors[:4]))
            continue
        actual_type = instance.get("type")
        if actual_type != expected_type:
            report.add("FAIL", f"example {path.name} type matches filename",
                       f"filename={expected_type} payload={actual_type!r}")
            continue
        covered.add(actual_type)
        report.add("PASS", f"example {path.name}", f"type={actual_type}")

    missing = [t for t in SUPPORTED_TYPES if t not in covered]
    if missing:
        report.add("FAIL", "all six plugin kinds covered by examples", f"missing {missing}")
    else:
        report.add("PASS", "all six plugin kinds covered by examples")


def check_real_plugins(report: Report, validator: Draft202012Validator, home: Path | None, strict: bool) -> None:
    if home is None:
        status = "FAIL" if strict else "SKIP"
        report.add(status, "real peers-plugins samples", "peers-plugins checkout not found")
        return

    for rel in REQUIRED_REAL_SAMPLES:
        path = home / rel
        if not path.is_file():
            report.add("FAIL", f"required sample {rel}", "missing")
            continue
        try:
            errors = validate_instance(validator, load_json(path))
        except Exception as exc:  # noqa: BLE001
            report.add("FAIL", f"required sample {rel}", f"parse error: {exc}")
            continue
        report.add("FAIL" if errors else "PASS", f"required sample {rel}",
                   "; ".join(errors[:4]) if errors else "valid")

    # Stronger than the minimum: validate every checked-in plugin manifest.
    discovered = 0
    for path in sorted(home.rglob("plugin.json")):
        if any(part in {".git", "node_modules"} for part in path.parts):
            continue
        discovered += 1
        try:
            errors = validate_instance(validator, load_json(path))
        except Exception as exc:  # noqa: BLE001
            report.add("FAIL", f"real manifest {path.relative_to(home)}", f"parse error: {exc}")
            continue
        if errors:
            report.add("FAIL", f"real manifest {path.relative_to(home)}", "; ".join(errors[:4]))
    report.add("PASS", "all discovered peers-plugins manifests validated", f"{discovered} manifest(s)")


def check_drift(report: Report, home: Path | None, strict: bool) -> None:
    if home is None:
        status = "FAIL" if strict else "SKIP"
        report.add(status, "root vs peers-plugins schema drift", "peers-plugins checkout not found")
        return
    follower = home / "plugin.schema.json"
    if not follower.is_file():
        status = "FAIL" if strict else "SKIP"
        report.add(status, "follower schema present", str(follower))
        return
    try:
        canonical = load_json(CANONICAL_SCHEMA)
        external = load_json(follower)
    except Exception as exc:  # noqa: BLE001
        report.add("FAIL", "schema copies parse", str(exc))
        return
    diffs = semantic_diff(canonical, external)
    if diffs:
        report.add("FAIL", "root vs peers-plugins schema identical",
                   f"{len(diffs)} difference(s); e.g. {diffs[0]}")
    else:
        report.add("PASS", "root vs peers-plugins schema identical")


def check_negative_self_test(report: Report, validator: Draft202012Validator) -> None:
    base = load_json(EXAMPLES_DIR / "skill.plugin.json")
    bad_cases: list[tuple[str, dict[str, Any]]] = [
        ("bad id", {**base, "id": "NotDotted"}),
        ("unknown field", {**base, "unexpected": True}),
        ("bad version", {**base, "version": "1.0"}),
        ("unknown type", {**base, "type": "widget"}),
        ("missing required", {k: v for k, v in base.items() if k != "name"}),
        ("storefront id", {
            "schema": "peers.plugin/v1", "id": "peers.rogue-store", "type": "storefront",
            "name": "Rogue", "version": "0.1.0",
        }),
    ]
    for label, bad in bad_cases:
        if not validate_instance(validator, bad):
            report.add("FAIL", f"negative case rejected: {label}", "invalid manifest passed validation")
        else:
            report.add("PASS", f"negative case rejected: {label}")


def check_d17_trust_placeholder(report: Report, validator: Draft202012Validator) -> None:
    """D17 reserves a non-secret TrustGrant shape in the manifest schema.

    The full one-time-code/signature exchange is a later runtime increment and
    must never be authored into plugin.json, so secret-bearing fields are
    rejected by ``additionalProperties: false``.
    """
    base = load_json(EXAMPLES_DIR / "skill.plugin.json")
    reserved = {
        **base,
        "trust": {
            "grantId": "grant_peer_backend_1",
            "clientId": "cli_pre_registered_backend",
            "scopes": ["plugin:invoke", "capability:read"],
            "expiresAtUnixSeconds": 4_102_444_800,
            "revocable": True,
        },
        "runtimes": [
            {
                "runtimeId": "backend",
                "kind": "remote",
                "binding": "B2-process",
                "sourceDir": "backend",
                "backend": {"topology": "remote", "baseUrl": "https://backend.example", "hints": {"health": "/healthz"}},
            }
        ],
    }
    if validate_instance(validator, reserved):
        report.add("FAIL", "D17 TrustGrant placeholder validates", "reserved trust/backend manifest rejected")
    else:
        report.add("PASS", "D17 TrustGrant placeholder validates")

    secret_cases = [
        ("runtime code in trust", {**base, "trust": {"grantId": "g", "clientId": "c", "code": "one-time"}}),
        ("signature in trust", {**base, "trust": {"grantId": "g", "clientId": "c", "signature": "abc"}}),
        ("trust missing clientId", {**base, "trust": {"grantId": "g"}}),
    ]
    for label, bad in secret_cases:
        if not validate_instance(validator, bad):
            report.add("FAIL", f"D17 trust rejects {label}", "invalid trust block passed validation")
        else:
            report.add("PASS", f"D17 trust rejects {label}")


def check_projection(report: Report) -> None:
    """Ensure the generated TS contract projection matches schema/proto."""
    try:
        import importlib.util

        spec = importlib.util.spec_from_file_location(
            "project_contract", Path(__file__).with_name("project_contract.py")
        )
        module = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(module)
        stale = []
        for path, expected in module.projections():
            current = path.read_text(encoding="utf-8") if path.exists() else ""
            if current != expected:
                stale.append(path.name)
        if stale:
            report.add(
                "FAIL",
                "generated contract/atlas projections are up to date",
                "stale: " + ", ".join(stale) + "; run project_contract.py",
            )
        else:
            report.add("PASS", "generated contract/atlas projections are up to date")
    except Exception as exc:  # noqa: BLE001
        report.add("FAIL", "generated TS contract projection check", str(exc))


def check_public_site_projection(report: Report) -> None:
    """Ensure the bilingual official-site extensibility atlas matches the fragment."""
    import subprocess

    repo_root = Path(__file__).resolve().parents[3]
    generator = repo_root / "tooling/material-atlas/build-extensibility-public.mjs"
    try:
        result = subprocess.run(
            ["node", str(generator), "--check"],
            cwd=repo_root,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        if result.returncode == 0:
            report.add("PASS", "official-site extensibility atlas projection is up to date")
        else:
            detail = (result.stderr or result.stdout).strip().splitlines()
            report.add(
                "FAIL",
                "official-site extensibility atlas projection is up to date",
                detail[-1] if detail else "generator --check failed",
            )
    except FileNotFoundError:
        report.add("FAIL", "official-site extensibility atlas projection check", "node runtime unavailable")
    except Exception as exc:  # noqa: BLE001
        report.add("FAIL", "official-site extensibility atlas projection check", str(exc))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--plugins-home", help="path to the peers-plugins checkout")
    parser.add_argument("--require-external", action="store_true",
                        help="fail instead of skip when peers-plugins is unavailable")
    args = parser.parse_args(argv)

    report = Report()
    loaded = check_schema_self(report)
    if loaded is None:
        report.print()
        return 3
    _, validator = loaded

    check_examples(report, validator)
    check_negative_self_test(report, validator)
    check_d17_trust_placeholder(report, validator)

    home = resolve_plugins_home(args.plugins_home)
    check_real_plugins(report, validator, home, args.require_external)
    check_drift(report, home, args.require_external)
    check_projection(report)
    check_public_site_projection(report)

    report.print()
    return 2 if report.failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
