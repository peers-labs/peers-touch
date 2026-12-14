"""Domain-neutral pre-execution readiness evaluation.

This is the cheap, read-only layer that catches workspace binding, Profile
policy, Station reachability/commit and equipment-budget problems ONCE before
the runner spends time on builds, GUI launches or heavy provisioning.

It deliberately does not replace the existing E2E preflight or the owner
qualification: heavy resources keep ``QUALIFY_AT_OWNER`` in the catalog.  Each
check is independent and fail-closed on concrete evidence; unavailable inputs
produce ``skip`` instead of crashing the preparation chain.

All external side effects are injectable (``registry_reader`` /
``station_probe``) so synthetic tests never touch a real registry or host.
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence
from urllib.parse import urlsplit

from .attestation import commits_match

READINESS_ARTIFACT_KIND = "acceptance-readiness"

CAPABILITY_CONNECT = "station.connect"
CAPABILITY_DEPLOY = "station.deploy"
CAPABILITY_RESET = "station.reset"
STATION_CAPABILITIES: tuple[str, ...] = (
    CAPABILITY_CONNECT, CAPABILITY_DEPLOY, CAPABILITY_RESET,
)
RESET_CAPABILITY_PREFIX = "station.reset:"

STATUS_PASS = "pass"
STATUS_FAIL = "fail"
STATUS_WARN = "warn"
STATUS_SKIP = "skip"

SEVERITY_BLOCKER = "blocker"
SEVERITY_WARNING = "warning"
SEVERITY_INFO = "info"

DEFAULT_PROBE_TIMEOUT_SECONDS = 3.0
DEFAULT_REGISTRY_TIMEOUT_SECONDS = 8.0
DEFAULT_EQUIPMENT_TIMEOUT_SECONDS = 150.0
# A cold remote Go deploy commonly exceeds the legacy fixed 150s equipment
# budget; this is an advisory diagnostic floor, not a provisioning change.
COLD_REMOTE_DEPLOY_BUDGET_FLOOR_SECONDS = 300.0

# Authoritative Machine Dev binding contradictions: the CLI answered with a
# concrete code, so readiness fails closed instead of skipping.
CONCRETE_BINDING_CODES = frozenset({
    "WORKSPACE_CAPABILITY_MISSING",
    "WORKSPACE_UNREGISTERED",
    "WORKSPACE_BINDING_MISSING",
    "WORKTREE_IDENTITY_MISMATCH",
    "PROFILE_UNAVAILABLE",
})

VERSION_PATH = "/app-meta/version"

RegistryReader = Callable[[], Mapping[str, Any]]
StationProbe = Callable[[str, float], Mapping[str, Any]]


class ReadinessInputUnavailable(RuntimeError):
    """A readiness input could not be read; the affected check may skip."""

    def __init__(self, reason: str, *, code: str = "READINESS_INPUT_UNAVAILABLE",
                 detail: Mapping[str, Any] | None = None) -> None:
        super().__init__(reason)
        self.code = code
        self.detail = dict(detail or {})


def coarse_station_capability(token: Any) -> str | None:
    """Map a requested token to a coarse machine-dev Station capability.

    Scoped reset references (``station.reset:<scope>``) all authorize the same
    coarse ``station.reset`` workspace grant.  Non-Station tokens (for example
    ephemeral chat capabilities) are not part of the machine registry.
    """
    if not isinstance(token, str) or not token.strip():
        return None
    value = token.strip()
    if value in STATION_CAPABILITIES:
        return value
    if value.startswith(RESET_CAPABILITY_PREFIX) and len(value) > len(RESET_CAPABILITY_PREFIX):
        return CAPABILITY_RESET
    return None


def normalize_requested_capabilities(tokens: Sequence[Any]) -> list[str]:
    """Return the sorted unique coarse Station capabilities requested."""
    normalized = {
        coarse
        for token in tokens or ()
        if (coarse := coarse_station_capability(token)) is not None
    }
    return sorted(normalized)


def is_stable_profile(profile_name: Any) -> bool:
    return isinstance(profile_name, str) and profile_name.strip().lower().endswith("stable")


def profile_reset_policy(profile: Mapping[str, Any] | None) -> str | None:
    """Resolve the machine registry reset policy for a Profile mapping."""
    if not profile:
        return None
    policy = profile.get("resetPolicy")
    if isinstance(policy, str) and policy.strip():
        return policy.strip()
    name = profile.get("profile") or profile.get("name")
    if is_stable_profile(name):
        return "stable-protected"
    if isinstance(name, str) and name.strip():
        return "agent-resettable"
    return None


def station_origin(url: str) -> str:
    """Return a credential-free ``scheme://host[:port]`` origin for evidence."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return "<unparseable-station-url>"
    host = parts.hostname or ""
    port = parts.port
    if port and not (
        (parts.scheme == "http" and port == 80)
        or (parts.scheme == "https" and port == 443)
    ):
        host = f"{host}:{port}"
    return f"{parts.scheme}://{host}" if parts.scheme and host else "<station-url>"


def read_machine_dev_binding(
    repo_root: Path | str,
    *,
    env_repo: Path | str | None = None,
    target_profile: str | None = None,
    timeout_seconds: float = DEFAULT_REGISTRY_TIMEOUT_SECONDS,
    runner: Callable[..., subprocess.CompletedProcess[str]] | None = None,
) -> dict[str, Any]:
    """Read the workspace binding through the canonical read-only machine-dev CLI.

    The CLI remains the single authority for registry path resolution, identity
    checks and Profile reset policy.  This helper never mutates the registry.
    """
    root = Path(repo_root).resolve()
    machine_dev = root / "tooling" / "scripts" / "local-dev" / "machine-dev.mjs"
    if not machine_dev.is_file():
        raise ReadinessInputUnavailable(
            f"machine-dev CLI is unavailable under {root}",
            code="MACHINE_DEV_CLI_UNAVAILABLE",
        )
    resolved_env_repo = env_repo
    if resolved_env_repo is None:
        configured = os.environ.get("PT_ENV_REPO", "").strip()
        resolved_env_repo = Path(configured).expanduser().resolve() if configured else root.parent / "env"
    argv = [
        "node", str(machine_dev), "check",
        "--workspace-root", str(root),
        "--env-repo", str(Path(resolved_env_repo)),
    ]
    if target_profile:
        argv.extend(["--target-profile", target_profile])
    try:
        run = runner or subprocess.run
        completed = run(
            argv, cwd=str(root), capture_output=True, text=True,
            check=False, timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as error:
        raise ReadinessInputUnavailable(
            "machine-dev check timed out",
            code="MACHINE_DEV_CHECK_TIMEOUT",
        ) from error
    except OSError as error:
        raise ReadinessInputUnavailable(
            f"machine-dev check could not be started: {type(error).__name__}",
            code="MACHINE_DEV_CHECK_UNAVAILABLE",
        ) from error
    if completed.returncode != 0:
        payload = _parse_cli_error(completed.stderr or completed.stdout)
        raise ReadinessInputUnavailable(
            payload.get("message") or "machine-dev check rejected the workspace binding",
            code=str(payload.get("code") or "MACHINE_DEV_CHECK_FAILED"),
            detail=payload.get("detail") if isinstance(payload.get("detail"), Mapping) else {},
        )
    try:
        report = json.loads(completed.stdout)
    except (json.JSONDecodeError, TypeError) as error:
        raise ReadinessInputUnavailable(
            "machine-dev check returned invalid JSON",
            code="MACHINE_DEV_CHECK_INVALID_OUTPUT",
        ) from error
    if not isinstance(report, Mapping) or not isinstance(report.get("binding"), Mapping):
        raise ReadinessInputUnavailable(
            "machine-dev check output lacks a binding",
            code="MACHINE_DEV_CHECK_INVALID_OUTPUT",
        )
    return dict(report)


def _parse_cli_error(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    try:
        payload = json.loads(text)
    except (json.JSONDecodeError, TypeError):
        return {"code": "MACHINE_DEV_CHECK_FAILED", "message": text[:500]}
    if isinstance(payload, Mapping):
        return dict(payload)
    return {"code": "MACHINE_DEV_CHECK_FAILED", "message": text[:500]}


def probe_station_version(
    url: str,
    timeout_seconds: float = DEFAULT_PROBE_TIMEOUT_SECONDS,
    *,
    opener: urllib.request.OpenerDirector | None = None,
) -> dict[str, Any]:
    """Probe ``/app-meta/version`` directly, bypassing ambient HTTP proxies.

    The corporate proxy breaks intranet Python urllib requests; an opener with
    an empty ``ProxyHandler`` guarantees a direct connection.  Returns a plain
    result mapping instead of raising so the caller can classify the failure.
    """
    base = (url or "").rstrip("/")
    if not base or not urlsplit(base).scheme:
        return {"reachable": False, "errorType": "InvalidUrl", "message": "empty Station URL"}
    request = urllib.request.Request(
        f"{base}{VERSION_PATH}",
        headers={"Accept": "application/json", "User-Agent": "peers-touch-acceptance-readiness"},
        method="GET",
    )
    # An explicit empty proxy handler disables HTTP(S)_PROXY inheritance.
    direct_opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        response = direct_opener.open(request, timeout=timeout_seconds)
        try:
            body = response.read(64 * 1024)
        finally:
            response.close()
    except urllib.error.HTTPError as error:
        return {
            "reachable": False, "statusCode": error.code,
            "errorType": "HttpError", "message": f"HTTP {error.code}",
        }
    except (urllib.error.URLError, OSError, socket.timeout) as error:
        return {
            "reachable": False, "errorType": type(error).__name__,
            "message": str(error)[:300],
        }
    except Exception as error:  # noqa: BLE001 - probe must never crash readiness
        return {
            "reachable": False, "errorType": type(error).__name__,
            "message": str(error)[:300],
        }
    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        payload = {}
    build_commit = payload.get("build_commit") if isinstance(payload, Mapping) else None
    return {
        "reachable": True,
        "statusCode": 200,
        "buildCommit": build_commit if isinstance(build_commit, str) else None,
        "version": payload.get("build_label") if isinstance(payload, Mapping) else None,
    }


def _check(
    check_id: str,
    *,
    status: str,
    severity: str,
    code: str,
    message: str,
    action: str = "",
    evidence: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "id": check_id,
        "status": status,
        "severity": severity,
        "code": code,
        "message": message,
        "action": action,
        "evidence": dict(evidence or {}),
    }


def _skip(check_id: str, code: str, message: str, **evidence: Any) -> dict[str, Any]:
    return _check(
        check_id, status=STATUS_SKIP, severity=SEVERITY_INFO, code=code,
        message=message, evidence=evidence,
    )


def evaluate_readiness(
    context: Mapping[str, Any],
    *,
    registry_reader: RegistryReader | None = None,
    station_probe: StationProbe | None = None,
    probe_timeout_seconds: float = DEFAULT_PROBE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Evaluate one resolved gate/runtime cell context.

    ``context`` keys: mode, requested_capabilities, source_commit, profile,
    station_url, target_profile, repo_root, env_repo,
    equipment_timeout_seconds, commit_match_required, deploy_expected.
    """
    ctx = dict(context or {})
    mode = ctx.get("mode") if ctx.get("mode") in {"development", "acceptance"} else "acceptance"
    requested = normalize_requested_capabilities(ctx.get("requested_capabilities", ()))
    reset_requested = CAPABILITY_RESET in requested
    source_commit = ctx.get("source_commit")
    if not isinstance(source_commit, str) or not source_commit.strip():
        source_commit = None
    else:
        source_commit = source_commit.strip()
    commit_match_required = bool(ctx.get("commit_match_required", True))
    equipment_timeout = ctx.get("equipment_timeout_seconds")
    try:
        equipment_timeout = (
            float(equipment_timeout)
            if equipment_timeout is not None
            else DEFAULT_EQUIPMENT_TIMEOUT_SECONDS
        )
    except (TypeError, ValueError):
        equipment_timeout = DEFAULT_EQUIPMENT_TIMEOUT_SECONDS

    checks: list[dict[str, Any]] = []
    registry_cache: dict[str, Any] = {"loaded": False, "report": None, "error": None}
    probe_cache: dict[str, Any] = {"loaded": False, "result": None, "url": None}

    def load_registry() -> Mapping[str, Any] | None:
        if registry_cache["loaded"]:
            return registry_cache["report"]
        registry_cache["loaded"] = True
        reader = registry_reader
        if reader is None and ctx.get("repo_root"):
            reader = lambda: read_machine_dev_binding(  # noqa: E731
                ctx["repo_root"], env_repo=ctx.get("env_repo"),
                target_profile=ctx.get("target_profile"),
            )
        if reader is None:
            registry_cache["error"] = ReadinessInputUnavailable(
                "no registry reader configured", code="REGISTRY_READER_UNAVAILABLE",
            )
            return None
        try:
            report = reader()
        except Exception as error:  # noqa: BLE001 - classified per check
            registry_cache["error"] = error
            return None
        registry_cache["report"] = report
        return report

    def resolve_profile() -> dict[str, Any]:
        profile = dict(ctx.get("profile") or {})
        report = load_registry()
        if report is not None and isinstance(report.get("profile"), Mapping):
            # Context-provided values win; registry fills the canonical rest.
            merged = dict(report["profile"])
            merged.update({k: v for k, v in profile.items() if v not in (None, "")})
            profile = merged
        return profile

    def resolve_station_url(profile: Mapping[str, Any]) -> str | None:
        url = ctx.get("station_url") or profile.get("stationUrl") or profile.get("station_url")
        return url if isinstance(url, str) and url.strip() else None

    def load_probe(url: str) -> Mapping[str, Any]:
        if probe_cache["loaded"] and probe_cache["url"] == url:
            return probe_cache["result"]
        probe_cache["loaded"] = True
        probe_cache["url"] = url
        probe = station_probe or (lambda probe_url, timeout: probe_station_version(probe_url, timeout))
        try:
            result = probe(url, probe_timeout_seconds)
        except Exception as error:  # noqa: BLE001 - probe must never crash
            result = {
                "reachable": False, "errorType": type(error).__name__,
                "message": str(error)[:300], "probeRaised": True,
            }
        if not isinstance(result, Mapping):
            result = {"reachable": False, "errorType": "InvalidProbeResult"}
        probe_cache["result"] = result
        return result

    # 1. Workspace capability binding -------------------------------------
    def check_workspace_capabilities() -> dict[str, Any]:
        if not requested:
            return _skip(
                "workspace_capabilities", "WORKSPACE_CAPABILITIES_NOT_REQUESTED",
                "resolved cell requests no coarse Station capabilities",
            )
        report = load_registry()
        if report is None:
            error = registry_cache["error"]
            code = getattr(error, "code", "WORKSPACE_REGISTRY_UNAVAILABLE")
            detail = getattr(error, "detail", {}) or {}
            if code in CONCRETE_BINDING_CODES:
                action = (
                    "Reconcile the Machine Dev workspace binding for this worktree "
                    "(register/select the current identity and Profile via "
                    "machine-dev or make profile), then rerun readiness."
                )
                if code == "WORKSPACE_CAPABILITY_MISSING":
                    missing = detail.get("missingCapabilities") or requested
                    desired = sorted(set(requested) | set(missing))
                    action = (
                        "Grant the missing capabilities with the canonical Machine Dev "
                        f"CLI (run from the repository root): node "
                        f"tooling/scripts/local-dev/machine-dev.mjs update "
                        f"--capabilities {','.join(desired)}"
                    )
                return _check(
                    "workspace_capabilities",
                    status=STATUS_FAIL, severity=SEVERITY_BLOCKER, code=code,
                    message="machine-dev workspace binding rejects the resolved cell",
                    action=action,
                    evidence={
                        "requestedCapabilities": requested,
                        "errorType": type(error).__name__ if error is not None else "Unavailable",
                        "detail": detail,
                    },
                )
            return _skip(
                "workspace_capabilities", code,
                "workspace binding could not be read; capability comparison skipped",
                requestedCapabilities=requested,
                errorType=type(error).__name__ if error is not None else "Unavailable",
                detail=detail,
            )
        binding = report.get("binding") if isinstance(report, Mapping) else None
        if not isinstance(binding, Mapping):
            return _skip(
                "workspace_capabilities", "WORKSPACE_BINDING_INVALID",
                "machine-dev check returned no workspace binding",
                requestedCapabilities=requested,
            )
        allowed = binding.get("allowedCapabilities")
        allowed_list = [item for item in allowed if isinstance(item, str)] if isinstance(allowed, Sequence) else []
        allowed_coarse = normalize_requested_capabilities(allowed_list) or sorted(set(allowed_list))
        missing = [cap for cap in requested if cap not in allowed_coarse]
        evidence = {
            "requestedCapabilities": requested,
            "allowedCapabilities": sorted(allowed_list),
            "missingCapabilities": missing,
            "workspaceId": binding.get("workspaceId"),
            "boundProfile": binding.get("profile"),
        }
        if missing:
            desired = sorted(set(allowed_list) | set(requested))
            command = (
                "node tooling/scripts/local-dev/machine-dev.mjs update "
                f"--capabilities {','.join(desired)}"
            )
            return _check(
                "workspace_capabilities",
                status=STATUS_FAIL, severity=SEVERITY_BLOCKER,
                code="WORKSPACE_CAPABILITY_MISSING",
                message="workspace binding does not allow requested Station capabilities",
                action=(
                    "Grant the missing capabilities with the canonical Machine Dev CLI "
                    f"(run from the repository root): {command}"
                ),
                evidence={**evidence, "remediationCommand": command},
            )
        return _check(
            "workspace_capabilities", status=STATUS_PASS, severity=SEVERITY_INFO,
            code="WORKSPACE_CAPABILITIES_OK",
            message="workspace binding allows every requested Station capability",
            evidence=evidence,
        )

    # 2. Profile reset protection -----------------------------------------
    def check_profile_reset_policy() -> dict[str, Any]:
        if not reset_requested:
            return _skip(
                "profile_reset_policy", "PROFILE_RESET_NOT_REQUESTED",
                "resolved cell does not request Station reset",
            )
        profile = resolve_profile()
        policy = profile_reset_policy(profile)
        profile_name = profile.get("profile") or profile.get("name") or ctx.get("target_profile")
        if policy is None:
            return _skip(
                "profile_reset_policy", "PROFILE_POLICY_UNAVAILABLE",
                "Profile reset policy could not be resolved; stable protection not verified",
                profile=profile_name,
            )
        evidence = {"profile": profile_name, "resetPolicy": policy}
        if policy == "stable-protected":
            return _check(
                "profile_reset_policy",
                status=STATUS_FAIL, severity=SEVERITY_BLOCKER,
                code="PROFILE_RESET_PROTECTED",
                message="stable Profiles cannot grant autonomous Station reset",
                action=(
                    "Select a reviewed non-stable Profile (id not ending in 'stable') "
                    "via the Profile pipeline or --station-profile, then grant "
                    "station.reset to that workspace binding."
                ),
                evidence=evidence,
            )
        return _check(
            "profile_reset_policy", status=STATUS_PASS, severity=SEVERITY_INFO,
            code="PROFILE_RESET_POLICY_OK",
            message="Profile permits agent-owned reset", evidence=evidence,
        )

    # 3. Station reachability ---------------------------------------------
    def check_station_reachable() -> dict[str, Any]:
        profile = resolve_profile()
        url = resolve_station_url(profile)
        if not url:
            return _skip(
                "station_reachable", "STATION_URL_UNAVAILABLE",
                "resolved Profile exposes no PT_STATION_URL; reachability not checked",
            )
        result = load_probe(url)
        evidence = {"origin": station_origin(url)}
        if result.get("reachable"):
            return _check(
                "station_reachable", status=STATUS_PASS, severity=SEVERITY_INFO,
                code="STATION_REACHABLE",
                message="Station /app-meta/version responded",
                evidence={**evidence, "statusCode": result.get("statusCode")},
            )
        if result.get("probeRaised"):
            return _skip(
                "station_reachable", "STATION_PROBE_UNAVAILABLE",
                "Station probe could not be executed",
                evidence={**evidence, "errorType": result.get("errorType")},
            )
        return _check(
            "station_reachable",
            status=STATUS_FAIL, severity=SEVERITY_BLOCKER,
            code="STATION_UNREACHABLE",
            message="Station version endpoint is not reachable through a direct connection",
            action="Verify the Profile PT_STATION_URL and network path, then start/repair "
                   "Station through the canonical Profile pipeline before running Acceptance.",
            evidence={
                **evidence,
                "errorType": result.get("errorType"),
                "statusCode": result.get("statusCode"),
                "detail": result.get("message"),
            },
        )

    # 4. Source commit match ----------------------------------------------
    def check_station_commit_match() -> dict[str, Any]:
        profile = resolve_profile()
        url = resolve_station_url(profile)
        if not url:
            return _skip(
                "station_commit_match", "STATION_URL_UNAVAILABLE",
                "resolved Profile exposes no PT_STATION_URL; commit not compared",
            )
        if not source_commit:
            return _skip(
                "station_commit_match", "SOURCE_COMMIT_UNAVAILABLE",
                "runner source commit is unavailable; commit not compared",
            )
        result = load_probe(url)
        live_commit = result.get("buildCommit")
        if not result.get("reachable"):
            return _skip(
                "station_commit_match", "STATION_VERSION_UNAVAILABLE",
                "Station version endpoint did not respond; commit not compared",
                origin=station_origin(url),
            )
        if not live_commit:
            return _skip(
                "station_commit_match", "STATION_COMMIT_UNAVAILABLE",
                "Station version payload has no build_commit; commit not compared",
                origin=station_origin(url),
            )
        evidence = {
            "expectedCommit": source_commit,
            "liveCommit": live_commit,
            "origin": station_origin(url),
        }
        if commits_match(live_commit, source_commit):
            return _check(
                "station_commit_match", status=STATUS_PASS, severity=SEVERITY_INFO,
                code="STATION_COMMIT_MATCH",
                message="live Station commit matches runner source",
                evidence=evidence,
            )
        status = STATUS_FAIL if commit_match_required else STATUS_WARN
        severity = SEVERITY_BLOCKER if commit_match_required else SEVERITY_WARNING
        return _check(
            "station_commit_match",
            status=status, severity=severity,
            code="STATION_COMMIT_MISMATCH",
            message="live Station build commit differs from the runner source commit",
            action=(
                "Deploy the current source through the canonical Profile/make station "
                "pipeline so the live Station matches the selected source; readiness "
                "never deploys on its own."
            ),
            evidence=evidence,
        )

    # 5. Equipment deployment budget / log capture diagnostic -------------
    def check_deployment_budget() -> dict[str, Any]:
        profile = resolve_profile()
        remote_deploy = bool(
            ctx.get("deploy_expected")
            or profile.get("stationDeployEnvironment")
            or profile.get("stationDeployEnv")
            or profile.get("stationMode") == "remote"
        )
        likely_exceeds = bool(
            remote_deploy and equipment_timeout < COLD_REMOTE_DEPLOY_BUDGET_FLOOR_SECONDS
        )
        evidence = {
            "equipmentTimeoutSeconds": equipment_timeout,
            "coldRemoteDeploy": remote_deploy,
            "coldDeployBudgetFloorSeconds": COLD_REMOTE_DEPLOY_BUDGET_FLOOR_SECONDS,
            "likelyExceedsBudget": likely_exceeds,
            "childLogCaptureRequirement": (
                "the equipment launcher must persist child stdout/stderr to the "
                "artifact log even when the launch times out"
            ),
        }
        if likely_exceeds:
            return _check(
                "deployment_budget",
                status=STATUS_WARN, severity=SEVERITY_WARNING,
                code="EQUIPMENT_BUDGET_COLD_DEPLOY_RISK",
                message=(
                    "equipment timeout budget is shorter than the cold remote Go "
                    "deploy floor; a cold deploy may time out and leave an empty log"
                ),
                action=(
                    "Derive/increase the Station equipment timeout for cold remote "
                    "deployments and ensure timeout child output is captured."
                ),
                evidence=evidence,
            )
        return _check(
            "deployment_budget", status=STATUS_PASS, severity=SEVERITY_INFO,
            code="EQUIPMENT_BUDGET_REPORTED",
            message="equipment deployment budget recorded",
            evidence=evidence,
        )

    for builder in (
        check_workspace_capabilities,
        check_profile_reset_policy,
        check_station_reachable,
        check_station_commit_match,
        check_deployment_budget,
    ):
        try:
            checks.append(builder())
        except Exception as error:  # noqa: BLE001 - one check must not kill readiness
            checks.append(_skip(
                builder.__name__.removeprefix("check_"),
                "READINESS_CHECK_ERROR",
                "readiness check failed and was skipped",
                errorType=type(error).__name__,
                detail=str(error)[:300],
            ))

    blockers = [check for check in checks if check["status"] == STATUS_FAIL]
    warnings = [check for check in checks if check["status"] == STATUS_WARN]
    if blockers:
        summary = (
            f"readiness not ready: {len(blockers)} blocker(s): "
            + ", ".join(check["code"] for check in blockers)
        )
    elif warnings:
        summary = f"readiness ready with {len(warnings)} warning(s)"
    else:
        summary = "readiness ready"
    report: dict[str, Any] = {
        "artifactKind": READINESS_ARTIFACT_KIND,
        "mode": mode,
        "ready": not blockers,
        "checks": checks,
        "blockers": blockers,
        "summary": summary,
    }
    target = ctx.get("target")
    if isinstance(target, str) and target:
        report["target"] = target
    return report


def evaluate_readiness_many(
    contexts: Sequence[Mapping[str, Any]],
    *,
    registry_reader: RegistryReader | None = None,
    station_probe: StationProbe | None = None,
    probe_timeout_seconds: float = DEFAULT_PROBE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Aggregate readiness for several resolved cells without duplicate chains."""
    reports = [
        evaluate_readiness(
            context,
            registry_reader=registry_reader,
            station_probe=station_probe,
            probe_timeout_seconds=probe_timeout_seconds,
        )
        for context in contexts
    ]
    if len(reports) == 1:
        return reports[0]
    checks: list[dict[str, Any]] = []
    blockers: list[dict[str, Any]] = []
    for report in reports:
        target = report.get("target")
        for check in report["checks"]:
            tagged = dict(check)
            if target:
                tagged["target"] = target
            checks.append(tagged)
            if check["status"] == STATUS_FAIL:
                blockers.append(tagged)
    ready = not blockers
    return {
        "artifactKind": READINESS_ARTIFACT_KIND,
        "mode": reports[0]["mode"] if reports else "acceptance",
        "ready": ready,
        "checks": checks,
        "blockers": blockers,
        "summary": (
            f"readiness not ready: {len(blockers)} blocker(s) across "
            f"{len(reports)} resolved cell(s)"
            if not ready else f"readiness ready across {len(reports)} resolved cell(s)"
        ),
    }
