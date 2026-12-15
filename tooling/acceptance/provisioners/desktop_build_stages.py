"""Content identities for Desktop preparation, independent of native linking.

Windows calls this producer from its existing toolchain/lease entry. Receipts
qualify build stages only; they never qualify a binary or product evidence.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from typing import Any, Callable, Mapping


def sha256(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def fingerprint(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def inventory(directory: Path, *, links: bool = False) -> dict[str, str]:
    """Closed inventory, including link destinations and executable file bytes."""
    if not directory.is_dir() or directory.is_symlink():
        return {}
    result = {}
    for parent, directories, files in os.walk(directory, followlinks=False):
        for name in list(directories) + files:
            path = Path(parent) / name
            key = path.relative_to(directory).as_posix()
            if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
                if not links or not path.exists():
                    return {}
                result[key] = "link:" + str(path.resolve())
                if name in directories:
                    directories.remove(name)
                elif path.is_file():
                    result[key] += ":" + sha256(path)
            elif path.is_file():
                result[key] = sha256(path)
    return result


def source_names(root: Path) -> list[str]:
    result = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=root, check=True, capture_output=True,
    )
    return sorted(set(result.stdout.decode().split("\0")) - {""})


def source_files(root: Path, select: Callable[[str], bool]) -> dict[str, str]:
    return {
        name: sha256(root / name)
        for name in source_names(root)
        if select(name) and (root / name).is_file()
    }


def frontend_identity(
    root: Path, *, tools: dict[str, Any], applets: dict[str, Any],
    environment: dict[str, str], commit: str, branch: str,
    sources: dict[str, str] | None = None,
    dependencies: Any = None,
) -> dict[str, Any]:
    def selected(name: str) -> bool:
        path = Path(name)
        return (
            name in {"package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc"}
            or name.startswith(("packages/", "apps/applets/"))
            or (name.startswith("apps/desktop/") and not name.startswith("apps/desktop/src-tauri/"))
            or name.startswith("tooling/scripts/review/")
            or name == "tooling/acceptance/gates/desktop/startup_observer.js"
            or name == "tooling/acceptance/provisioners/desktop_build_stages.py"
        ) and not set(path.parts).intersection({
            "node_modules", "dist", "applets-dist", "target", ".peers-touch-build",
        }) and path.suffix not in {".rs", ".go"} and path.name not in {"Cargo.toml", "Cargo.lock"}

    inputs = source_files(root, selected) if sources is None else {
        name: value for name, value in sources.items() if selected(name)
    }
    # Vite also loads ignored .env files; generated protocol bytes are inputs.
    for directory in (root, root / "apps/desktop"):
        for path in sorted(directory.glob(".env*")):
            if path.is_file():
                inputs[path.relative_to(root).as_posix()] = sha256(path)
    inputs["generatedProto"] = inventory(root / "apps/desktop/src/gen/proto")
    frontend_environment = {
        name: value for name, value in environment.items()
        if name.startswith(("VITE_", "npm_config_", "PNPM_"))
        or name in {
            "PATH", "NODE_OPTIONS", "NODE_ENV", "PT_DESKTOP_E2E",
            "PEERS_STATION_URL", "PEERS_PROFILE_STATION_URL",
            "PEERS_TOUCH_EXTERNAL_LYNX_APPLETS",
        }
    }
    return {
        "version": 1, "worktree": str(root), "commit": commit, "branch": branch,
        "inputs": inputs, "tools": {key: tools[key] for key in ("node", "pnpm") if key in tools},
        "configurationDigest": fingerprint(frontend_environment),
        "appletInputs": applets, "dependencies": dependencies,
    }


# Content roots that can change the Desktop application or its native/shared
# build. Everything outside this closure (website, docs, unrelated tooling)
# must not invalidate a verified Desktop build. Toolchain/SDK bytes and build
# environment are hashed separately by the build owner; HEAD/branch stay in the
# key because vite.config injects them into the bundle.
DESKTOP_BUILD_CLOSURE_PREFIXES: tuple[str, ...] = (
    "apps/desktop",
    "packages",
    "model",
    "tooling/distribution",
)
DESKTOP_BUILD_CLOSURE_ROOT_FILES: tuple[str, ...] = (
    "Makefile",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".npmrc",
    "rust-toolchain",
    "rust-toolchain.toml",
)

# Bump when the REUSE key projection changes incompatibly. Old receipts without
# buildInputKey never match and force one deliberate cold rebuild.
DESKTOP_BUILD_INPUT_SCHEMA = "desktop-build-input/2"


def _within_desktop_closure(name: str) -> bool:
    normalized = name.replace("\\", "/").lstrip("./")
    if normalized in DESKTOP_BUILD_CLOSURE_ROOT_FILES:
        return True
    return any(
        normalized == prefix or normalized.startswith(prefix + "/")
        for prefix in DESKTOP_BUILD_CLOSURE_PREFIXES
    )


def _git_stdout(root: Path, arguments: list[str]) -> bytes | None:
    completed = subprocess.run(
        ["git", *arguments], cwd=root, capture_output=True, check=False,
    )
    if completed.returncode != 0:
        return None
    return completed.stdout


def closure_workspace_digest(root: Path) -> str:
    """Working-tree changes scoped to the Desktop build closure.

    Same semantics as ``evidence_store.source_workspace_digest`` (tracked diff
    plus non-ignored untracked file bytes) but limited to
    :data:`DESKTOP_BUILD_CLOSURE_PREFIXES`. Build outputs are git-ignored and
    therefore excluded. A git failure fails closed by delegating to the broad
    whole-workspace digest so an unreadable closure never enables a stale reuse.
    """
    pathspecs = [
        *DESKTOP_BUILD_CLOSURE_PREFIXES,
        *[name for name in DESKTOP_BUILD_CLOSURE_ROOT_FILES if (root / name).exists()],
    ]
    diff = _git_stdout(root, ["diff", "--binary", "HEAD", "--", *pathspecs])
    untracked_raw = _git_stdout(
        root, ["ls-files", "--others", "--exclude-standard", "-z", "--"],
    )
    if diff is None or untracked_raw is None:
        from tooling.acceptance.core.attestation import source_workspace_digest

        return source_workspace_digest(root)

    untracked = sorted(
        path.decode() for path in untracked_raw.split(b"\0")
        if path and _within_desktop_closure(path.decode())
    )
    if not diff and not untracked:
        return "clean"

    digest = hashlib.sha256()
    digest.update(diff)
    for name in untracked:
        path = root / name
        digest.update(name.encode())
        digest.update(b"\0")
        if path.is_file():
            digest.update(path.read_bytes())
        digest.update(b"\0")
    return "sha256:" + digest.hexdigest()


def build_input_key(identity: Mapping[str, Any]) -> dict[str, Any]:
    """Project full source identity onto the reusable build-input key.

    The whole-repo ``workspaceDigest`` is replaced by the closure-scoped
    ``closureDigest`` the owner already records. Every version, tool, SDK,
    configuration, byte and nested frontend/applet dimension is retained, so
    narrowing the key removes only irrelevant-repository noise.
    """
    key = {
        name: value for name, value in identity.items()
        if name != "workspaceDigest"
    }
    key["identitySchema"] = DESKTOP_BUILD_INPUT_SCHEMA
    return key


# Build-affecting ambient configuration that must enter the identity digest.
# Cache wrapper/dir variables (RUSTC_WRAPPER via the RUST prefix and SCCACHE_*)
# are deliberately included so an opt-in shared cache cannot change build
# behavior without changing the REUSE key.
BUILD_IDENTITY_ENV_PREFIXES: tuple[str, ...] = (
    "CARGO_", "RUST", "TAURI_", "VITE_", "npm_config_", "PNPM_",
    "CC_", "CXX_", "AR_", "CFLAGS_", "LDFLAGS_", "OPENSSL_",
    "SCCACHE_", "PROTOC", "GO",
)
BUILD_IDENTITY_ENV_NAMES: frozenset[str] = frozenset({
    "PATH", "NODE_OPTIONS", "NODE_ENV", "CC", "CXX", "AR",
    "CFLAGS", "CXXFLAGS", "LDFLAGS", "SDKROOT", "DEVELOPER_DIR",
    "MACOSX_DEPLOYMENT_TARGET", "RANLIB",
    "PT_BUILD_SOURCE_COMMIT", "PT_DESKTOP_E2E", "PEERS_STATION_URL",
    "PEERS_TOUCH_EXTERNAL_LYNX_APPLETS",
    "PT_NATIVE_RUNTIME_HELPER",
})


def build_identity_environment(environment: Mapping[str, str]) -> dict[str, str]:
    """Select the build-affecting ambient environment for identity hashing."""
    return {
        name: value
        for name, value in environment.items()
        if name.startswith(BUILD_IDENTITY_ENV_PREFIXES)
        or name in BUILD_IDENTITY_ENV_NAMES
    }


# ---------------------------------------------------------------------------
# Opt-in shared compile cache (MAT-T3)
# ---------------------------------------------------------------------------
#
# The cache is OFF unless PT_ACCEPTANCE_SHARED_COMPILE_CACHE is truthy, so the
# default build environment, identity and receipt verification are unchanged.
# sccache is the delivered backend: it is content-addressed and concurrency
# safe across worktrees, while each worktree keeps its own Cargo target dir and
# receipt flow. A shared writable CARGO_TARGET_DIR is rejected because cargo
# fingerprints/locks race across concurrent worktrees.

SHARED_COMPILE_CACHE_ENABLE_ENV = "PT_ACCEPTANCE_SHARED_COMPILE_CACHE"
SHARED_COMPILE_CACHE_BACKEND_ENV = "PT_ACCEPTANCE_SHARED_COMPILE_CACHE_BACKEND"
SHARED_SCCACHE_DIR_ENV = "PT_ACCEPTANCE_SCCACHE_DIR"
SHARED_CARGO_TARGET_DIR_ENV = "PT_ACCEPTANCE_SHARED_CARGO_TARGET_DIR"

CACHE_BACKEND_SCCACHE = "sccache"
CACHE_BACKEND_READONLY_TARGET = "readonly-cargo-target"
_SHARED_CACHE_TRUTHY = frozenset({"1", "true", "yes", "on", "enabled"})


class SharedCompileCacheConfigError(RuntimeError):
    """Typed fail-closed cache configuration error with a stable code."""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


def _env_truthy(value: Any) -> bool:
    return isinstance(value, str) and value.strip().lower() in _SHARED_CACHE_TRUTHY


def _probe_writable(directory: Path) -> bool:
    """Authoritative writability probe (mode bits are not enough for root)."""
    probe = directory / f".pt-cache-write-probe-{os.getpid()}"
    try:
        probe.write_bytes(b"probe")
        return True
    except OSError:
        return False
    finally:
        try:
            probe.unlink(missing_ok=True)
        except OSError:
            pass


def _resolve_cache_dir(raw: str, *, root: Path | None, home: Path) -> Path:
    path = Path(raw).expanduser()
    if not path.is_absolute():
        if root is None:
            raise SharedCompileCacheConfigError(
                "SHARED_COMPILE_CACHE_DIR_INVALID",
                f"relative cache directory {raw!r} requires a source root",
            )
        path = root / path
    return path


def validate_readonly_shared_target(
    value: str | Path,
    *,
    root: Path | None = None,
    writable_probe: Callable[[Path], bool] | None = None,
) -> dict[str, Any]:
    """Strict validation for a shared CARGO_TARGET_DIR candidate.

    A shared target must pre-exist as a directory and be non-writable by the
    current user. A writable shared target is rejected fail-closed because
    concurrent worktrees race on cargo fingerprints and locks.
    """
    path = Path(value).expanduser()
    if not path.is_absolute() and root is not None:
        path = root / path
    if not path.exists() or not path.is_dir():
        raise SharedCompileCacheConfigError(
            "SHARED_CARGO_TARGET_DIR_INVALID",
            f"shared cargo target must be an existing directory: {path}",
        )
    probe = writable_probe or _probe_writable
    if probe(path):
        raise SharedCompileCacheConfigError(
            "SHARED_CARGO_TARGET_WRITABLE_UNSAFE",
            f"shared cargo target is writable and unsafe across worktrees: {path}",
        )
    return {"path": str(path.resolve()), "readOnly": True}


def resolve_shared_compile_cache(
    environment: Mapping[str, str],
    *,
    root: Path | None = None,
    home: Path | None = None,
    which: Callable[[str], str | None] | None = None,
    writable_probe: Callable[[Path], bool] | None = None,
) -> dict[str, Any] | None:
    """Build the cache environment for an explicitly opt-in shared cache.

    Returns ``None`` when the feature is disabled (the default). When enabled
    every invalid/missing/unsafe configuration raises
    :class:`SharedCompileCacheConfigError` with a stable code. The returned
    ``environment`` mapping is meant to be merged into the build subprocess
    environment; because ``RUSTC_WRAPPER`` and ``SCCACHE_*`` are already part
    of the build identity digest, cache configuration cannot bypass exact-source
    identity or receipt verification.
    """
    if not _env_truthy(environment.get(SHARED_COMPILE_CACHE_ENABLE_ENV)):
        return None

    backend = str(environment.get(SHARED_COMPILE_CACHE_BACKEND_ENV, CACHE_BACKEND_SCCACHE)).strip().lower()
    target_knob = environment.get(SHARED_CARGO_TARGET_DIR_ENV)
    if target_knob and str(target_knob).strip():
        # The target route is only safe as a strictly read-only pre-populated
        # directory; the producer still needs a writable per-worktree target for
        # its receipt/binary publication, so a valid read-only target remains a
        # typed blocked backend rather than silently changing CARGO_TARGET_DIR.
        descriptor = validate_readonly_shared_target(
            str(target_knob).strip(), root=root, writable_probe=writable_probe,
        )
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_BACKEND_BLOCKED",
            "shared read-only cargo target is not a supported producer backend; "
            f"use sccache (validated target: {descriptor['path']})",
        )

    if backend == CACHE_BACKEND_READONLY_TARGET:
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_BACKEND_BLOCKED",
            "readonly-cargo-target backend cannot be proven safe for the "
            "receipt-producing build; use the content-addressed sccache backend",
        )
    if backend != CACHE_BACKEND_SCCACHE:
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_BACKEND_UNSUPPORTED",
            f"unsupported shared compile cache backend {backend!r}; expected 'sccache'",
        )

    resolver = which or (lambda name: shutil.which(name, path=environment.get("PATH")))
    sccache_executable = resolver("sccache")
    if not sccache_executable or not Path(sccache_executable).is_file():
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_SCCACHE_UNAVAILABLE",
            "PT_ACCEPTANCE_SHARED_COMPILE_CACHE requires an executable sccache on PATH",
        )
    sccache_path = Path(sccache_executable).resolve()
    if not os.access(sccache_path, os.X_OK):
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_SCCACHE_UNAVAILABLE",
            f"sccache is not executable: {sccache_path}",
        )

    cache_raw = environment.get(SHARED_SCCACHE_DIR_ENV) or environment.get("SCCACHE_DIR")
    home_dir = home or Path(environment.get("HOME") or Path.home())
    cache_dir = (
        _resolve_cache_dir(str(cache_raw).strip(), root=root, home=home_dir)
        if cache_raw and str(cache_raw).strip()
        else home_dir / ".cache" / "sccache"
    )
    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_DIR_INVALID",
            f"sccache directory cannot be created: {cache_dir} ({error})",
        ) from error
    if not cache_dir.is_dir():
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_DIR_INVALID",
            f"sccache cache path is not a directory: {cache_dir}",
        )
    probe = writable_probe or _probe_writable
    if not probe(cache_dir):
        raise SharedCompileCacheConfigError(
            "SHARED_COMPILE_CACHE_DIR_NOT_WRITABLE",
            f"sccache cache directory is not writable: {cache_dir}",
        )

    existing_wrapper = str(environment.get("RUSTC_WRAPPER") or "").strip()
    if existing_wrapper:
        existing_name = Path(existing_wrapper).name
        if existing_name != "sccache" and Path(existing_wrapper) != sccache_path:
            raise SharedCompileCacheConfigError(
                "SHARED_COMPILE_CACHE_WRAPPER_CONFLICT",
                f"RUSTC_WRAPPER={existing_wrapper!r} conflicts with the opt-in sccache backend",
            )

    resolved_cache_dir = cache_dir.resolve()
    return {
        "backend": CACHE_BACKEND_SCCACHE,
        "enabled": True,
        "sccachePath": str(sccache_path),
        "cacheDir": str(resolved_cache_dir),
        "environment": {
            "RUSTC_WRAPPER": str(sccache_path),
            "SCCACHE_DIR": str(resolved_cache_dir),
        },
    }


class WindowsDesktopStages:
    def __init__(self, root: Path, target: Path, protoc: Path) -> None:
        self.root, self.target, self.protoc = root.resolve(), target.resolve(), protoc.resolve()
        self.state = self.target / "desktop-preparation"
        self.state.mkdir(parents=True, exist_ok=True)
        self.events: list[dict[str, Any]] = []

    def run(self, argv: list[str], *, capture: bool = False) -> str:
        result = subprocess.run(
            argv, cwd=self.root, check=True, text=True, capture_output=capture,
        )
        return result.stdout if capture else ""

    def tool(self, name: str) -> dict[str, str]:
        executable = shutil.which(name)
        if not executable:
            raise RuntimeError(f"Desktop preparation tool is unavailable: {name}")
        path = Path(executable).resolve()
        return {"path": str(path), "sha256": sha256(path),
                "version": self.run([str(path), "--version"], capture=True).strip()}

    def stage(
        self, name: str, identity: Callable[[], Any],
        outputs: Callable[[], Any], build: Callable[[], None],
    ) -> Any:
        started = time.monotonic()
        path = self.state / f"{name}.json"
        current, produced = identity(), outputs()
        try:
            receipt = json.loads(path.read_text())
        except (OSError, ValueError):
            receipt = {}
        reason = "missing-receipt"
        if isinstance(receipt, dict) and receipt:
            reason = "inputs-changed" if receipt.get("identity") != current else "outputs-changed"
            if receipt.get("identity") == current and produced and receipt.get("outputs") == produced:
                self.event(name, "REUSE", "inputs-and-output-bytes-match", started)
                return produced
        path.unlink(missing_ok=True)
        self.event(name, "RUN", reason, started)
        try:
            build()
            produced = outputs()
            if not produced or identity() != current:
                raise RuntimeError(f"Desktop {name} inputs drifted or outputs are incomplete")
            receipt = {"identity": current, "outputs": produced}
            with tempfile.NamedTemporaryFile(mode="w", dir=self.state, delete=False) as stream:
                temporary = Path(stream.name)
                json.dump(receipt, stream, sort_keys=True)
            try:
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
        except BaseException:
            path.unlink(missing_ok=True)
            self.event(name, "FAILED", "stage-did-not-qualify", started)
            raise
        self.event(name, "BUILT", reason, started)
        return produced

    def event(self, stage: str, action: str, reason: str, started: float) -> None:
        event = {"stage": stage, "action": action, "reason": reason,
                 "durationSeconds": round(time.monotonic() - started, 6)}
        self.events.append(event)
        print(json.dumps(event, sort_keys=True), flush=True)

    def dependencies(self) -> dict[str, Any]:
        manifests = [name for name in source_names(self.root) if Path(name).name == "package.json"]
        directories = {self.root / "node_modules"}
        directories.update((self.root / name).parent / "node_modules" for name in manifests)
        result = {
            path.relative_to(self.root).as_posix(): inventory(path, links=True)
            for path in sorted(directories) if path.exists()
        }
        if not result.get("node_modules") or not (
            self.root / "apps/desktop/node_modules/.bin/protoc-gen-es.CMD"
        ).is_file():
            return {}
        return result

    def generate(self) -> None:
        destination = self.root / "apps/desktop/src/gen/proto"
        endings = {
            path.relative_to(destination): len(data) - len(data.rstrip(b"\n"))
            for path in destination.rglob("*_pb.ts") if path.is_file()
            for data in [path.read_bytes()]
        }
        # Generate beside the destination. A failed protoc retains original bytes.
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=destination.parent) as temporary:
            staged = Path(temporary) / "proto"
            staged.mkdir()
            for path in sorted((self.root / "model/domain").rglob("*.proto")):
                if path.relative_to(self.root / "model").as_posix() == "domain/ai_box/ai_box_message.proto":
                    continue
                self.run([
                    str(self.protoc),
                    f"--plugin=protoc-gen-es={self.root / 'apps/desktop/node_modules/.bin/protoc-gen-es.CMD'}",
                    f"--es_out={staged}", "--es_opt=target=ts", f"-I{self.root / 'model'}", str(path),
                ])
            for path in staged.rglob("*_pb.ts"):
                path.write_bytes(path.read_bytes().rstrip(b"\n") + b"\n" * endings.get(path.relative_to(staged), 1))
            if not inventory(staged):
                raise RuntimeError("Desktop protocol generation produced no bindings")
            if destination.exists():
                shutil.rmtree(destination)
            os.replace(staged, destination)

    def prepare(self) -> None:
        def dependency_identity() -> Any:
            inputs = source_files(self.root, lambda name:
                Path(name).name in {"package.json", ".npmrc", ".pnpmfile.cjs"}
                or name in {"pnpm-lock.yaml", "pnpm-workspace.yaml", "tooling/acceptance/provisioners/desktop_build_stages.py"}
            )
            inputs.update({
                str(path): sha256(path) for path in (self.root / ".npmrc", Path.home() / ".npmrc")
                if path.is_file()
            })
            return {"root": str(self.root), "inputs": inputs,
                    "tools": {name: self.tool(name) for name in ("node", "pnpm.cmd")},
                    "environment": fingerprint({
                        key: value for key, value in os.environ.items()
                        if key.startswith(("npm_config_", "PNPM_")) or key in {"PATH", "NODE_OPTIONS", "NODE_ENV"}
                    })}

        dependencies = self.stage("dependencies", dependency_identity, self.dependencies,
                                  lambda: self.run(["pnpm.cmd", "install", "--frozen-lockfile"]))

        def protocol_identity() -> Any:
            generator = {
                directory: {
                    name: value for name, value in files.items()
                    if "@bufbuild+" in name or name.endswith("protoc-gen-es.CMD")
                }
                for directory, files in dependencies.items()
            }
            return {
                "root": str(self.root), "inputs": {
                    path.relative_to(self.root).as_posix(): sha256(path)
                    for path in sorted((self.root / "model").rglob("*.proto")) if path.is_file()
                },
                "producer": sha256(Path(__file__)),
                "protoc": {"path": str(self.protoc), "sha256": sha256(self.protoc)},
                "node": self.tool("node"),
                "generator": generator,
            }

        self.stage("protocol", protocol_identity,
                   lambda: inventory(self.root / "apps/desktop/src/gen/proto"), self.generate)

        def frontend() -> Any:
            return frontend_identity(
                self.root, tools={name: self.tool(name if name == "node" else "pnpm.cmd") for name in ("node", "pnpm")},
                applets=json.loads(self.run(["node", "packages/applets/build.js", "--build-inputs"], capture=True)),
                environment=dict(os.environ), dependencies=fingerprint(dependencies),
                commit=self.run(["git", "rev-parse", "HEAD"], capture=True).strip(),
                branch=self.run(["git", "rev-parse", "--abbrev-ref", "HEAD"], capture=True).strip(),
            )

        self.stage("frontend", frontend, lambda: inventory(self.root / "apps/desktop/dist"),
                   lambda: self.run(["pnpm.cmd", "--dir", "apps/desktop", "run", "build"]))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--cargo-target-root", type=Path, required=True)
    parser.add_argument("--protoc", type=Path, required=True)
    args = parser.parse_args()
    WindowsDesktopStages(args.source_root, args.cargo_target_root, args.protoc).prepare()


if __name__ == "__main__":
    main()
