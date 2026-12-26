"""Dashboard operator identity resolution for acceptance provisioners.

The Dashboard control plane authenticates Station actor identity plus an owner
roster (D15); the dashboard-local username/password JWT plane is retired.
Cells supply an already-minted platform owner actor token through
``PT_DASHBOARD_TOKEN``, or the owner actor credentials through
``PT_OWNER_ACTOR_EMAIL`` / ``PT_OWNER_ACTOR_PASSWORD``; the canonical Access
client then mints a fresh three-part actor JWT. Provisioners fail closed when
no owner identity is available.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from typing import Any, Callable

from tooling.acceptance.core._paths import REPO_ROOT

# PT_DASHBOARD_TOKEN carries a Station actor JWT for an owner PTID. It is the
# preferred identity and must be a compact three-part JWT.
ENV_DASHBOARD_TOKEN = "PT_DASHBOARD_TOKEN"

# Owner actor credentials used to mint a platform token through the canonical
# Access client when no pre-minted token is injected. The account's PTID must be
# on the Station owner roster (admin seed or durable catalog).
ENV_OWNER_ACTOR_EMAIL = "PT_OWNER_ACTOR_EMAIL"
ENV_OWNER_ACTOR_PASSWORD = "PT_OWNER_ACTOR_PASSWORD"

# Optional prebuilt Access client binary. When unset the helper runs
# ``go run ./tests/access_client`` from apps/station/app, matching preset_actor.
ENV_ACCESS_CLIENT_BIN = "PT_ACCESS_CLIENT_BIN"

# Access client environment contract.
_ACCESS_STATION = "PT_ACCESS_CLIENT_STATION"
_ACCESS_EMAIL = "PT_ACCESS_CLIENT_EMAIL"
_ACCESS_PASSWORD = "PT_ACCESS_CLIENT_PASSWORD"

_ACCESS_CLIENT_ROOT = REPO_ROOT / "apps" / "station" / "app"


class DashboardAuthUnavailable(RuntimeError):
    """Raised when configured owner actor credentials cannot produce a token."""


def is_platform_token(token: str | None) -> bool:
    """Return true for a non-empty compact three-part JWT."""
    return bool(token) and token.strip().count(".") == 2


def platform_owner_token(environ: dict[str, str] | None = None) -> str | None:
    """Return the injected platform owner token when present and well-formed."""
    env = os.environ if environ is None else environ
    token = env.get(ENV_DASHBOARD_TOKEN, "").strip()
    if not is_platform_token(token):
        return None
    return token


def owner_actor_credentials(
    environ: dict[str, str] | None = None,
) -> tuple[str, str] | None:
    """Return the configured owner actor email/password pair, or None."""
    env = os.environ if environ is None else environ
    email = env.get(ENV_OWNER_ACTOR_EMAIL, "").strip()
    password = env.get(ENV_OWNER_ACTOR_PASSWORD, "")
    if not email or not password:
        return None
    return email, password


def _default_runner(command: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
    return subprocess.run(command, check=False, **kwargs)


def mint_owner_actor_token(
    station_url: str,
    email: str,
    password: str,
    *,
    environ: dict[str, str] | None = None,
    run: Callable[..., subprocess.CompletedProcess[str]] | None = None,
) -> str:
    """Mint an owner actor JWT via the canonical Access client.

    The runner is injectable for tests; production uses :func:`subprocess.run`.
    A configured ``PT_ACCESS_CLIENT_BIN`` is used directly, otherwise ``go run``
    from the Station app module root. Failures raise
    :class:`DashboardAuthUnavailable` rather than returning a partial identity.
    """
    env = dict(os.environ if environ is None else environ)
    env.update(
        {
            _ACCESS_STATION: station_url.rstrip("/"),
            _ACCESS_EMAIL: email,
            _ACCESS_PASSWORD: password,
        }
    )
    binary = env.get(ENV_ACCESS_CLIENT_BIN, "").strip()
    cwd: str | None
    if binary:
        command = [binary]
        cwd = None
    else:
        go = shutil.which("go")
        if not go:
            raise DashboardAuthUnavailable("canonical Access client requires Go on PATH")
        command = [go, "run", "./tests/access_client"]
        cwd = str(_ACCESS_CLIENT_ROOT)

    runner = run or _default_runner
    try:
        completed = runner(
            command,
            cwd=cwd,
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise DashboardAuthUnavailable(f"Access client could not start: {error}") from error

    if completed.returncode != 0:
        detail = (getattr(completed, "stderr", "") or "").strip()[-1000:]
        raise DashboardAuthUnavailable(
            f"Access client login for owner actor {email} failed: {detail or 'non-zero exit'}"
        )
    try:
        session = json.loads(completed.stdout)
    except (json.JSONDecodeError, TypeError) as error:
        raise DashboardAuthUnavailable("Access client returned invalid JSON") from error
    if not isinstance(session, dict):
        raise DashboardAuthUnavailable("Access client returned a non-object session")
    token = str(session.get("token") or "").strip()
    if not is_platform_token(token):
        raise DashboardAuthUnavailable("Access client returned no three-part actor JWT")
    return token


def resolve_platform_token(
    station_url: str,
    *,
    environ: dict[str, str] | None = None,
    run: Callable[..., subprocess.CompletedProcess[str]] | None = None,
) -> str | None:
    """Resolve a platform owner token from injection or owner credentials.

    Returns None when neither ``PT_DASHBOARD_TOKEN`` nor owner actor
    credentials are configured. Explicit credentials that fail to mint raise
    :class:`DashboardAuthUnavailable` so a misconfigured cell fails loud.
    """
    injected = platform_owner_token(environ)
    if injected:
        return injected
    credentials = owner_actor_credentials(environ)
    if credentials is None:
        return None
    email, password = credentials
    return mint_owner_actor_token(
        station_url, email, password, environ=environ, run=run
    )
