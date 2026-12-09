#!/usr/bin/env python3
"""Injection entry for Acceptance Journeys owned by external plugin repos.

The Peers-Touch main repository does not own provider/plugin-specific Journey
steps. Each plugin repository (for example ``peers-plugins/llmbox``) keeps its
own ``acceptance/journey.manifest.json`` plus runners and evidence. This gate is
the thin, generic injection entry:

1. resolve the external journey manifest (explicit flag,
   ``PEERS_PLUGIN_JOURNEY_MANIFEST``, ``PEERS_PLUGINS_HOME/<plugin>/...`` or a
   sibling checkout ``../peers-plugins/<plugin>/...``);
2. select a scenario and execute its declared runner with the manifest
   directory as cwd, streaming output to the Gate log;
3. bind the main-repo and plugin-repo source identities;
4. hand off the external evidence location with a small pointer record.

The adapter contains no LLMBox/product steps and never invents evidence. The
product PASS/FAIL semantics come from the external runner's source-bound
evidence and exit code (``0`` pass, ``2`` assertion/page failure, ``3``
blocked on missing environment/preconditions).
"""

from __future__ import annotations

import argparse
import json
import os
import shlex
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

# <repo-root>/tooling/acceptance/gates/agent/external_plugin_journey.py
REPO_ROOT = Path(__file__).resolve().parents[4]
DEFAULT_PLUGINS_HOME = REPO_ROOT.parent / "peers-plugins"
POINTER_DIR = REPO_ROOT / "tooling" / "acceptance" / "evidence" / "external"


def _emit(result: dict[str, Any], stream=sys.stdout) -> None:
    stream.write("EXTERNAL_JOURNEY_GATE_RESULT " + json.dumps(result, ensure_ascii=False) + "\n")
    stream.flush()


def _git_commit(path: Path) -> str:
    try:
        proc = subprocess.run(
            ["git", "-C", str(path), "rev-parse", "HEAD"],
            capture_output=True, text=True, timeout=10, check=False,
        )
        return proc.stdout.strip() if proc.returncode == 0 else "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def resolve_manifest(plugin: str, explicit: str | None) -> Path:
    if explicit:
        candidate = Path(explicit).expanduser()
        if not candidate.is_absolute():
            candidate = Path.cwd() / candidate
        return candidate.resolve()

    env_manifest = os.environ.get("PEERS_PLUGIN_JOURNEY_MANIFEST", "").strip()
    if env_manifest:
        return Path(env_manifest).expanduser().resolve()

    plugins_home = os.environ.get("PEERS_PLUGINS_HOME", "").strip()
    if plugins_home:
        return (Path(plugins_home).expanduser() / plugin / "acceptance" / "journey.manifest.json").resolve()

    return (DEFAULT_PLUGINS_HOME / plugin / "acceptance" / "journey.manifest.json").resolve()


def load_manifest(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise FileNotFoundError(f"external journey manifest not found: {path}")
    with path.open("r", encoding="utf-8") as handle:
        manifest = json.load(handle)
    if not isinstance(manifest, dict) or "journeyId" not in manifest or "scenarios" not in manifest:
        raise ValueError(f"invalid journey manifest: {path}")
    return manifest


def select_scenario(manifest: dict[str, Any], scenario_id: str) -> dict[str, Any]:
    scenarios = manifest.get("scenarios") or []
    for scenario in scenarios:
        if scenario.get("id") == scenario_id:
            return scenario
    available = [s.get("id") for s in scenarios]
    raise KeyError(f"scenario {scenario_id!r} not in manifest; available={available}")


def latest_run_dir(acceptance_dir: Path) -> Path | None:
    env_dir = os.environ.get("JOURNEY_EVIDENCE_DIR", "").strip()
    if env_dir:
        p = Path(env_dir).expanduser()
        return p if p.is_absolute() else (Path.cwd() / p)
    runs = acceptance_dir / "evidence" / "runs"
    if not runs.is_dir():
        return None
    run_dirs = [p for p in runs.iterdir() if p.is_dir()]
    return max(run_dirs, key=lambda p: p.stat().st_mtime) if run_dirs else None


def write_pointer(manifest: dict[str, Any], manifest_path: Path, scenario_id: str,
                  exit_code: int, evidence_dir: Path | None, main_commit: str,
                  plugin_commit: str, duration_s: float) -> Path | None:
    journey_id = str(manifest["journeyId"])
    pointer = {
        "journeyId": journey_id,
        "scenario": scenario_id,
        "manifest": str(manifest_path),
        "pluginRepository": (manifest.get("owner") or {}).get("repo"),
        "pluginSubpackage": (manifest.get("owner") or {}).get("subpackage"),
        "runnerExitCode": exit_code,
        "status": {0: "PASS", 2: "FAIL", 3: "BLOCKED"}.get(exit_code, "ERROR"),
        "evidenceDir": str(evidence_dir) if evidence_dir else None,
        "mainRepoCommit": main_commit,
        "pluginRepoCommit": plugin_commit,
        "durationSeconds": round(duration_s, 2),
        "recordedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    try:
        out_dir = POINTER_DIR / journey_id
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / "gate-result.json"
        out_path.write_text(json.dumps(pointer, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return out_path
    except OSError:
        return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plugin", default="llmbox", help="plugin subpackage name under peers-plugins")
    parser.add_argument("--manifest", help="explicit path to journey.manifest.json")
    parser.add_argument("--scenario", default="panel-lifecycle", help="manifest scenario id")
    parser.add_argument("--timeout", type=int, default=0, help="override scenario timeout seconds")
    parser.add_argument("--resolve-only", action="store_true",
                        help="resolve and print the injection plan without executing the runner")
    args = parser.parse_args(argv)

    started = time.monotonic()
    try:
        manifest_path = resolve_manifest(args.plugin, args.manifest)
        manifest = load_manifest(manifest_path)
    except (FileNotFoundError, ValueError, json.JSONDecodeError) as exc:
        result = {
            "journeyId": None, "plugin": args.plugin, "scenario": args.scenario,
            "status": "BLOCKED", "reason": str(exc),
            "resolutionOrder": [
                "--manifest", "PEERS_PLUGIN_JOURNEY_MANIFEST",
                "PEERS_PLUGINS_HOME/<plugin>/acceptance/journey.manifest.json",
                f"{DEFAULT_PLUGINS_HOME}/<plugin>/acceptance/journey.manifest.json",
            ],
        }
        _emit(result, sys.stderr)
        return 3

    acceptance_dir = manifest_path.parent
    plugin_repo_root = manifest_path.resolve().parents[2]
    main_commit = _git_commit(REPO_ROOT)
    plugin_commit = _git_commit(plugin_repo_root)

    try:
        scenario = select_scenario(manifest, args.scenario)
    except KeyError as exc:
        _emit({"status": "BLOCKED", "reason": str(exc), "manifest": str(manifest_path)}, sys.stderr)
        return 3

    runner = scenario.get("runner") or (manifest.get("entry") or {}).get("runner")
    if not runner:
        _emit({"status": "BLOCKED", "reason": "scenario declares no runner", "manifest": str(manifest_path)}, sys.stderr)
        return 3
    cmd = shlex.split(runner)
    timeout_s = args.timeout or int(scenario.get("timeoutSeconds")
                                    or (manifest.get("entry") or {}).get("timeoutSeconds") or 480)

    plan = {
        "journeyId": manifest.get("journeyId"),
        "plugin": args.plugin,
        "scenario": args.scenario,
        "manifest": str(manifest_path),
        "cwd": str(acceptance_dir),
        "argv": cmd,
        "timeoutSeconds": timeout_s,
        "mainRepoCommit": main_commit,
        "pluginRepoCommit": plugin_commit,
        "requiredEnv": (manifest.get("entry") or {}).get("requiredEnv", []),
    }
    if args.resolve_only:
        print(json.dumps(plan, ensure_ascii=False, indent=2))
        return 0

    child_env = os.environ.copy()
    child_env["PEERS_TOUCH_REPO_COMMIT"] = main_commit
    child_env["PEERS_PLUGIN_REPO_COMMIT"] = plugin_commit
    child_env["PEERS_PLUGIN_JOURNEY_ID"] = str(manifest.get("journeyId"))

    print(f"EXTERNAL_JOURNEY_START {json.dumps(plan, ensure_ascii=False)}", flush=True)
    try:
        proc = subprocess.run(
            cmd, cwd=str(acceptance_dir), env=child_env, timeout=timeout_s, check=False,
        )
        exit_code = proc.returncode
        timed_out = False
    except subprocess.TimeoutExpired:
        exit_code = 124
        timed_out = True
    except OSError as exc:
        _emit({"status": "BLOCKED", "reason": f"failed to launch runner {cmd[0]}: {exc}",
               "manifest": str(manifest_path)}, sys.stderr)
        return 3

    duration = time.monotonic() - started
    evidence_dir = latest_run_dir(acceptance_dir)
    pointer = write_pointer(manifest, manifest_path, args.scenario, exit_code,
                            evidence_dir, main_commit, plugin_commit, duration)
    status = {0: "PASS", 2: "FAIL", 3: "BLOCKED"}.get(exit_code, "ERROR")
    if timed_out:
        status = "TIMEOUT"
    result = {
        "journeyId": manifest.get("journeyId"),
        "plugin": args.plugin,
        "scenario": args.scenario,
        "status": status,
        "runnerExitCode": exit_code,
        "timedOut": timed_out,
        "manifest": str(manifest_path),
        "evidenceDir": str(evidence_dir) if evidence_dir else None,
        "pointer": str(pointer) if pointer else None,
        "mainRepoCommit": main_commit,
        "pluginRepoCommit": plugin_commit,
        "durationSeconds": round(duration, 2),
    }
    _emit(result)
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
