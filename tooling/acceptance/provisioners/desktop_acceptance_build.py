"""Canonical exact-source Desktop Acceptance binary producer."""

from __future__ import annotations

import contextlib
import fcntl
import hashlib
import json
import os
import platform
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Iterator

from tooling.acceptance.core.errors import (
    BlockedError, EphemeralLaunchCleanupFailed, EphemeralLaunchError,
    SuiteRuntimeError,
)
from tooling.acceptance.core.evidence_store import (
    current_artifact_ref,
    source_identity,
    write_current_artifact,
    write_current_json,
)
from tooling.acceptance.core.execution_budget import (
    ExecutionDeadline, deadline, digest, positive_seconds,
)
from tooling.acceptance.core.launch_context import GateLaunchSpec, GateProcessLauncher
from tooling.acceptance.core.redaction import redact_text, redact_value
from tooling.acceptance.core.resource_diagnostic import ResourceDiagnostic
from tooling.acceptance.input_owners.native_toolchain import macos_sdk_installation
from tooling.acceptance.input_owners.rust_toolchain import rust_installation
from tooling.acceptance.input_owners.installed_inputs import (
    application_bundle_input, verify_application_bundle,
)
from tooling.acceptance.provisioners.desktop_build_stages import (
    SharedCompileCacheConfigError,
    build_identity_environment,
    build_input_key,
    closure_workspace_digest,
    frontend_identity,
    resolve_shared_compile_cache,
)


# One cold request includes compilation and three complete installed-input
# observations. Explicit caller limits and earlier outer deadlines still win.
DEFAULT_BUILD_SECONDS = 600.0
BUILD_OWNER = "tooling/acceptance/provisioners/desktop_acceptance_build.py"
BUILD_RESOURCE = "desktop-acceptance-binary"
# Theme observation uses Tauri's actual per-window appearance. This permission
# is compiled only into the Acceptance executable, never the product capability.
TAURI_CONFIG = json.dumps({"app": {
    "withGlobalTauri": True,
    "security": {"capabilities": [
        "default",
        {"identifier": "native-ui-observation", "windows": ["main"],
         "permissions": ["core:window:allow-set-theme"]},
    ]},
}}, separators=(",", ":"))


def file_digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def hash_output_inventory(
    directory: Path,
    *,
    max_workers: int | None = None,
) -> dict[str, str]:
    """Hash every regular output file into a path->sha256 inventory.

    Semantics are identical to the historical sequential walk: any symlink in
    the output tree invalidates the inventory (returns ``{}``) so a receipt can
    never bind a linked/escaping output. Hashing is parallel because a cold
    Desktop ``dist`` is ~100 MiB across many large source maps; the returned map
    is order-independent and byte-identical to sequential hashing.
    """
    if not directory.is_dir() or directory.is_symlink():
        return {}
    paths = sorted(path for path in directory.rglob("*") if path.is_symlink() or path.is_file())
    if any(path.is_symlink() for path in paths):
        return {}
    files = [path for path in paths if path.is_file()]
    if not files:
        return {}

    workers = max_workers or min(8, (os.cpu_count() or 4))
    if workers <= 1 or len(files) < 8:
        return {str(path.relative_to(directory)): file_digest(path) for path in files}

    with ThreadPoolExecutor(max_workers=workers) as pool:
        digests = list(pool.map(file_digest, files))
    return {
        str(path.relative_to(directory)): digest
        for path, digest in zip(files, digests)
    }


class DesktopAcceptanceBuild:
    """Reuse a build only after source, configuration, tools and bytes match."""

    def __init__(
        self,
        source_root: Path,
        *,
        binary: Path | None = None,
        timeout_seconds: float = DEFAULT_BUILD_SECONDS,
    ) -> None:
        self.root = source_root.resolve()
        self.state = self.root / ".local" / "acceptance" / "desktop-build"
        self.binary = binary or self.root / ".local/acceptance/bin/peers-touch-desktop"
        if not self.binary.is_absolute():
            self.binary = self.root / self.binary
        self.binary = self.binary.resolve()
        if not self.binary.is_relative_to((self.root / ".local").resolve()):
            raise ValueError("Acceptance binary must be in worktree-local .local")
        self.timeout = positive_seconds(timeout_seconds, "Desktop build timeout")
        self.environment = dict(os.environ)
        self.environment.update(
            VITE_ACCEPTANCE_HARNESS="1", TAURI_CONFIG=TAURI_CONFIG,
        )
        # Opt-in shared compile cache (MAT-T3). Default off leaves the ambient
        # environment and therefore the default build identity untouched. Any
        # misconfiguration fails closed with a stable core typed error.
        try:
            self.shared_compile_cache = resolve_shared_compile_cache(
                self.environment, root=self.root,
            )
        except SharedCompileCacheConfigError as error:
            raise SuiteRuntimeError(error.code, error.detail) from error
        if self.shared_compile_cache is not None:
            self.environment.update(self.shared_compile_cache["environment"])
        self.observation: dict[str, Any] = {}
        self._ends = 0.0
        self._attempt: Path | None = None
        self.application_bundle: dict[str, Any] | None = None
        self.tauri_config = TAURI_CONFIG
        self.native_helper: dict[str, Any] | None = None

    def _blocked(self, reason: str) -> BlockedError:
        return BlockedError(
            reason=reason,
            resource=BUILD_RESOURCE,
            diagnostic=ResourceDiagnostic(
                owner=BUILD_OWNER,
                recovery_action=(
                    "Resolve the recorded build stage at its owner, then run "
                    "make acceptance-driver-build from the frozen candidate. "
                    "Keep the current Gate budget."
                ),
                resource_checks=[{
                    "resource": BUILD_RESOURCE,
                    "expected": "integrity-verified exact-source acceptance-webdriver binary",
                    "state": "OBSERVED",
                    "observed": dict(self.observation),
                }],
            ),
        )

    def _run(
        self, argv: tuple[str, ...], *, cwd: Path | None = None,
        stage: str | None = None,
    ) -> subprocess.CompletedProcess[str]:
        started = time.monotonic()
        remaining = self._ends - time.monotonic()
        if remaining <= 0:
            raise self._blocked("Desktop Acceptance build exhausted its deadline")

        def capture(stdout: str, stderr: str) -> None:
            if stage is not None and self._attempt is not None:
                for name, text in (("stdout", stdout), ("stderr", stderr)):
                    (self._attempt / f"{stage}-{name}.log").write_text(
                        redact_text(text), encoding="utf-8",
                    )
                    if self.environment.get("PT_ACCEPTANCE_RUN_ID"):
                        relative = (
                            f"runtime/desktop-build/{self._attempt.name}/{stage}-{name}.log"
                        )
                        write_current_artifact(
                            relative, text.encode("utf-8"),
                            repo_root=self.root, environment=self.environment,
                        )
                        self.observation.setdefault("logs", []).append(
                            current_artifact_ref(
                                relative, repo_root=self.root, environment=self.environment,
                            ).to_dict()
                        )

        launcher = GateProcessLauncher(
            cwd=str(cwd or self.root),
            environment=self.environment,
            termination_timeout_seconds=1.0,
        )
        try:
            try:
                completed = launcher.run(
                    GateLaunchSpec(argv, remaining, ()), None,
                    capture_output=capture if stage else None,
                )
            finally:
                launcher.cleanup()
        finally:
            if stage:
                self.observation.setdefault("stages", []).append({
                    "stage": stage,
                    "durationSeconds": round(time.monotonic() - started, 6),
                })
        if completed.returncode:
            self.observation["exitCode"] = completed.returncode
            raise self._blocked(
                f"Desktop Acceptance {stage or 'identity probe'} failed"
            )
        return completed

    def _identity(self) -> dict[str, Any]:
        source = source_identity(self.root)
        commit = source["commit"]
        tree = self._run(("git", "rev-parse", "HEAD^{tree}")).stdout.strip()
        projected_commit = self.environment.get("PT_BUILD_SOURCE_COMMIT")
        if projected_commit is not None and projected_commit != commit:
            self.observation["sourceProjection"] = {
                "expected": commit,
                "observedSha256": hashlib.sha256(projected_commit.encode()).hexdigest(),
            }
            raise self._blocked("Desktop build source projection conflicts with checked HEAD")
        self.environment["PT_BUILD_SOURCE_COMMIT"] = commit
        interpreter = self.environment.get("PT_ACCEPTANCE_PYTHON") or sys.executable
        if not Path(interpreter).is_absolute():
            interpreter = shutil.which(interpreter, path=self.environment.get("PATH")) or ""
        if not interpreter or not Path(interpreter).is_file() or not os.access(interpreter, os.X_OK):
            raise self._blocked("Selected Desktop build Python interpreter is unavailable")
        self.environment["PT_ACCEPTANCE_PYTHON"] = interpreter
        # Make owns the repository tool search path. Direct Cell callers use
        # that same exported path and selected Python environment. A policy
        # caller that already prepended that interpreter has identical inputs.
        exported = json.loads(self._run((
            "make", "--no-print-directory", "--silent",
            "acceptance-driver-build-environment",
        )).stdout)
        if not isinstance(exported, dict) or not isinstance(exported.get("path"), str):
            raise self._blocked("Make did not publish its build tool search path")
        self.environment["PATH"] = os.pathsep.join(
            dict.fromkeys((str(Path(interpreter).parent), *exported["path"].split(os.pathsep)))
        )
        self.observation["stage"] = "computer-use-worker"
        self._run((
            "node", "tooling/scripts/computer-use/prepare-driver.mjs",
            "--profile", "dev",
        ), stage="computer-use-worker")
        self.observation["stage"] = "native-runtime-helper"
        helper = json.loads(self._run((
            "node", "--input-type=module", "--eval",
            "import {prepareNativeRuntime} from './tooling/distribution/native-runtime.mjs';"
            "process.stdout.write(JSON.stringify(prepareNativeRuntime(process.cwd())));",
        ), stage="native-runtime-helper").stdout)
        if (
            not isinstance(helper, dict)
            or not isinstance(helper.get("output"), str)
            or not isinstance(helper.get("resources"), dict)
            or not helper.get("os") or not helper.get("arch")
        ):
            raise self._blocked("Native runtime owner did not publish its helper target")
        helper_path = Path(helper["output"])
        if (
            not helper_path.is_absolute()
            or not helper_path.resolve().is_relative_to(
                self.root / "tooling/distribution/build/native-runtime"
            )
            or not helper_path.is_file() or not os.access(helper_path, os.X_OK)
        ):
            raise self._blocked("Native runtime owner did not produce an executable helper")
        resource_name = f"native-runtime/{helper_path.name}"
        source_name = os.path.relpath(helper_path, self.root / "apps/desktop/src-tauri").replace(os.sep, "/")
        if helper["resources"] != {source_name: resource_name}:
            raise self._blocked("Native runtime resource mapping differs from its produced helper")
        self.native_helper = helper
        self.environment["PT_NATIVE_RUNTIME_HELPER"] = str(helper_path)
        configuration = json.loads(TAURI_CONFIG)
        configuration["bundle"] = {"resources": helper["resources"]}
        self.tauri_config = json.dumps(configuration, separators=(",", ":"))
        self.environment["TAURI_CONFIG"] = self.tauri_config
        tools = {}
        native_installations = {}
        if platform.system() == "Darwin":
            remaining = self._ends - time.monotonic()
            if remaining <= 0:
                raise self._blocked("Desktop build deadline expired before installed-input observation")
            with deadline(remaining, ExecutionDeadline(
                "desktop-acceptance-build", "installed-native-inputs", "work",
            )):
                self.observation["stage"] = "installed-rust-inputs"
                native_installations["rust"] = rust_installation(
                    self.root / "apps/desktop/src-tauri", self.environment,
                )
                self.observation["stage"] = "installed-sdk-inputs"
                native_installations["sdk"] = macos_sdk_installation(
                    self.root / "apps/desktop/src-tauri", self.environment,
                )
        for name, options in (
            ("python3", ("--version",)),
            ("node", ("--version",)), ("pnpm", ("--version",)),
            ("cargo", ("--version",)), ("rustc", ("-vV",)),
        ):
            if name in {"cargo", "rustc"} and "rust" in native_installations:
                tools[name] = native_installations["rust"]["tools"][name]
                continue
            executable = shutil.which(name, path=self.environment.get("PATH"))
            if not executable:
                self.observation["missingTool"] = name
                raise self._blocked(f"Desktop Acceptance tool {name} is unavailable")
            tools[name] = {
                "path": str(Path(executable).resolve()),
                "version": self._run((executable, *options)).stdout.strip(),
                "sha256": file_digest(Path(executable)),
            }
        for name in ("protoc", "sccache", "cc", "c++", "ar", "ranlib"):
            executable = shutil.which(name, path=self.environment.get("PATH"))
            if executable:
                tools[name] = {
                    "path": str(Path(executable).resolve()),
                    "sha256": file_digest(Path(executable)),
                }
        for name in ("PROTOC", "RUSTC_WRAPPER", "RUSTC_WORKSPACE_WRAPPER", "CC", "CXX", "AR", "RANLIB"):
            configured = self.environment.get(name)
            if configured:
                executable = shutil.which(configured, path=self.environment.get("PATH"))
                if executable is None:
                    self.observation["missingTool"] = name
                    raise self._blocked(f"Configured Desktop build tool {name} is unavailable")
                tools[name] = {
                    "path": str(Path(executable).resolve()),
                    "sha256": file_digest(Path(executable)),
                }
        if platform.system() == "Darwin":
            tools["xcode"] = self._run(("xcodebuild", "-version")).stdout.strip()
            tools["developerDirectory"] = self._run(("xcode-select", "-p")).stdout.strip()
            tools["codesign"] = {
                "path": "/usr/bin/codesign",
                "sha256": file_digest(Path("/usr/bin/codesign")),
            }
        # Build-affecting ambient configuration is hashed, never serialized.
        build_environment = build_identity_environment(self.environment)
        cargo_home = Path(self.environment.get("CARGO_HOME", str(Path.home() / ".cargo")))
        paths = {
            cargo_home / "config", cargo_home / "config.toml",
            self.root / ".npmrc",
            self.root / "node_modules/.modules.yaml",
            self.root / "node_modules/.pnpm/lock.yaml",
            helper_path,
        }
        paths.update((self.root / ".local/tools/cua-driver").glob("*"))
        for directory in (self.root, self.root / "apps/desktop", self.root / "apps/desktop/src-tauri"):
            paths.update(directory.glob(".env*"))
            paths.update((directory / ".cargo").glob("config*"))
        include_root = self.environment.get("PROTOC_INCLUDE")
        if include_root:
            include_path = Path(include_root)
            if not include_path.is_absolute():
                include_path = self.root / "apps/desktop/src-tauri" / include_path
            paths.update(include_path.resolve().rglob("*"))
        local_inputs = {
            str(path): file_digest(path) for path in sorted(paths)
            if path.is_file()
        }
        self.observation["stage"] = "applet-inputs"
        try:
            applet_inputs = json.loads(self._run((
                "node", "packages/applets/build.js", "--build-inputs",
            )).stdout)
        except ValueError as error:
            raise self._blocked("Applet build owner returned invalid source inputs") from error
        if (
            not isinstance(applet_inputs, dict)
            or not isinstance(applet_inputs.get("inputs"), dict)
            or not isinstance(applet_inputs.get("externalSources"), list)
        ):
            raise self._blocked("Applet build owner did not publish its source inputs")
        return {
            "worktree": str(self.root), "commit": commit, "tree": tree,
            "workspaceDigest": source["workspaceDigest"],
            "closureDigest": closure_workspace_digest(self.root),
            "canonicalWorktreeHash": source["canonicalWorktreeHash"],
            "platform": platform.platform(),
            "tools": tools, "configurationDigest": digest(build_environment),
            "nativeInstallations": native_installations,
            "localInputs": local_inputs, "binary": str(self.binary),
            "appletInputs": applet_inputs,
            "nativeRuntimeHelper": {
                **helper, "sha256": file_digest(helper_path),
            },
            "features": ["acceptance-webdriver"], "tauriConfig": self.tauri_config,
            "frontend": frontend_identity(
                self.root, tools=tools, applets=applet_inputs,
                environment=self.environment, commit=commit,
                branch=self._run(("git", "rev-parse", "--abbrev-ref", "HEAD")).stdout.strip(),
                dependencies={
                    name: value for name, value in local_inputs.items()
                    if "/node_modules/" in name or name.endswith("/.npmrc")
                },
            ),
        }

    @contextlib.contextmanager
    def _lock(self) -> Iterator[None]:
        self.state.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (self.state / "build.lock").open("a") as lock:
            while True:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() >= self._ends:
                        raise self._blocked("Desktop Acceptance build lock timed out")
                    time.sleep(min(0.05, max(0, self._ends - time.monotonic())))
            try:
                yield
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)

    def _frontend_outputs(self) -> dict[str, str]:
        return hash_output_inventory(self.root / "apps/desktop/dist")

    def _publish_receipt(self, path: Path, receipt: dict[str, Any]) -> None:
        temporary = self.state / f"{uuid.uuid4().hex}.tmp"
        try:
            temporary.write_text(json.dumps(receipt, sort_keys=True) + "\n")
            if time.monotonic() >= self._ends:
                raise self._blocked("Desktop build deadline expired before receipt publication")
            os.replace(temporary, path)
            if time.monotonic() >= self._ends:
                raise self._blocked("Desktop build deadline expired during receipt publication")
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        finally:
            temporary.unlink(missing_ok=True)

    def _write_observation(self) -> None:
        if self._attempt is not None and self._attempt.is_dir():
            self.observation.setdefault(
                "buildFinishedAt", datetime.now(timezone.utc).isoformat(),
            )
            (self._attempt / "observation.json").write_text(
                json.dumps(redact_value(self.observation), sort_keys=True) + "\n",
                encoding="utf-8",
            )
            self._mirror_build_timings()

    def _mirror_build_timings(self) -> None:
        """Publish canonical build stage timestamps into the current Gate run.

        material_gate_runner reads this optional document and projects it onto the
        whitelisted build-start/build-end timings consumed by the cost ledger.
        It is only mirrored inside a real acceptance run context.
        """
        if not self.environment.get("PT_ACCEPTANCE_RUN_ID"):
            return
        started = self.observation.get("buildStartedAt")
        finished = self.observation.get("buildFinishedAt")
        if not started or not finished:
            return
        write_current_json(
            "desktop-build-timings.json",
            {
                "artifactKind": "desktop-build-timings",
                "timings": {
                    "buildStartedAt": started,
                    "buildFinishedAt": finished,
                },
                "reuse": self.observation.get("reuse"),
                "stageDecisions": self.observation.get("stageDecisions", []),
            },
            repo_root=self.root,
            environment=self.environment,
        )

    def _ready(self, *, reuse: str, stage: str) -> Path:
        self.observation.update(status="READY", reuse=reuse, stage=stage)
        if self.application_bundle is not None:
            self.observation["applicationBundle"] = self.application_bundle
        self.observation["durationSeconds"] = round(
            self.timeout - (self._ends - time.monotonic()), 6,
        )
        self._write_observation()
        if time.monotonic() >= self._ends:
            raise self._blocked("Desktop build deadline expired during READY publication")
        return self.binary

    def _verified_bundle(self, receipt: dict[str, Any]) -> bool:
        if platform.system() != "Darwin":
            return True
        try:
            self.application_bundle = verify_application_bundle(
                receipt.get("applicationBundle"), self.binary,
            )
        except (OSError, ValueError):
            self.application_bundle = None
            return False
        return True

    def _reuse_verified(self, receipt: Any, input_key: dict[str, Any]) -> bool:
        """Single fail-closed reuse predicate shared by ensure() and the probe."""
        return (
            isinstance(receipt, dict)
            and receipt.get("buildInputKey") == input_key
            and self.binary.is_file()
            and os.access(self.binary, os.X_OK)
            and receipt.get("binarySha256") == file_digest(self.binary)
            and receipt.get("frontendOutputs") == self._frontend_outputs()
            and bool(receipt.get("frontendOutputs"))
            and self._verified_bundle(receipt)
        )

    def probe_reuse(self) -> dict[str, Any]:
        """Observe identity and the reuse decision without running a build.

        This is the builder-only half of the cold+warm evidence pair. It runs the
        same input observation as ensure() but never invokes pnpm/cargo, so a
        COLD_BUILD answer must not trigger compilation.
        """
        self._ends = time.monotonic() + self.timeout
        identity = self._identity()
        input_key = build_input_key(identity)
        receipt_path = self.state / "receipt.json"
        try:
            receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            receipt = {}
        matched = self._reuse_verified(receipt, input_key)
        return {
            "decision": "VERIFIED_BUILD" if matched else "COLD_BUILD",
            "commit": identity["commit"],
            "closureDigest": identity["closureDigest"],
            "workspaceDigest": identity["workspaceDigest"],
            "receiptPresent": isinstance(receipt, dict) and bool(receipt),
            "sharedCompileCache": (
                {
                    "backend": self.shared_compile_cache["backend"],
                    "cacheDir": self.shared_compile_cache["cacheDir"],
                }
                if self.shared_compile_cache is not None
                else None
            ),
        }

    def _bundle_application(self, executable: Path) -> dict[str, Any]:
        completed = self._run((
            "pnpm", "--dir", "apps/desktop", "exec", "tauri", "bundle",
            "--debug", "--features", "acceptance-webdriver", "--bundles", "app",
            "--config", self.tauri_config, "--ci", "--no-sign", "--no-binary-patching",
        ), stage="application-bundle")
        # Tauri publishes each actual artifact as `name.app (absolute/path.app)`.
        # Neither the product name nor Cargo's target layout supplies this path.
        paths = set(re.findall(
            r"\(([^()\r\n]+\.app)\)", completed.stdout + "\n" + completed.stderr,
        ))
        if len(paths) != 1:
            raise self._blocked("Tauri did not publish one unambiguous application bundle")
        produced = Path(paths.pop())
        descriptor = application_bundle_input(produced)
        config = json.loads((self.root / "apps/desktop/src-tauri/tauri.conf.json").read_text())
        expected_identifier = json.loads(TAURI_CONFIG).get("identifier", config.get("identifier"))
        if descriptor["identifier"] != expected_identifier:
            raise self._blocked("Tauri bundle identifier differs from its original configuration")
        if descriptor["executableSha256"] != file_digest(executable):
            raise self._blocked("Tauri bundle executable differs from Cargo's exact output")
        helper = self.native_helper
        if helper is None:
            raise self._blocked("Native runtime helper identity is missing before bundling")
        bundled_helper = produced / "Contents/Resources/native-runtime" / Path(helper["output"]).name
        if (
            not bundled_helper.is_file() or not os.access(bundled_helper, os.X_OK)
            or file_digest(bundled_helper) != file_digest(Path(helper["output"]))
        ):
            raise self._blocked("Tauri bundle did not retain the original native runtime helper bytes")
        # The linker's ad-hoc signature has no bound Info.plist. TCC can then
        # attribute child access to the executable path rather than this app.
        # Verify the original Cargo bytes before signing the complete package.
        self._sign_application(produced, expected_identifier)
        descriptor = application_bundle_input(produced)
        directory = self.root / ".local/acceptance/apps"
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        destination = directory / produced.name
        temporary = directory / f"{uuid.uuid4().hex}.app"
        try:
            shutil.copytree(produced, temporary, symlinks=True)
            copied = application_bundle_input(temporary)
            if copied["inventorySha256"] != descriptor["inventorySha256"]:
                raise self._blocked("Application bundle changed during publication")
            if destination.exists():
                if destination.is_symlink():
                    raise self._blocked("Application bundle publication destination is linked")
                shutil.rmtree(destination)
            os.replace(temporary, destination)
            return application_bundle_input(destination)
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)

    def _sign_application(self, bundle: Path, identifier: str) -> None:
        self._run((
            "/usr/bin/codesign", "--force", "--sign", "-", "--identifier",
            identifier, str(bundle),
        ), stage="application-signing")
        self._run((
            "/usr/bin/codesign", "--verify", "--deep", "--strict", str(bundle),
        ), stage="application-signature-verification")
        signature = self._run((
            "/usr/bin/codesign", "-d", "--verbose=4", str(bundle),
        ), stage="application-signature-identity")
        details = signature.stdout + "\n" + signature.stderr
        if (
            f"Identifier={identifier}" not in details.splitlines()
            or re.search(r"^Info\.plist entries=[1-9]\d*$", details, re.MULTILINE) is None
        ):
            raise self._blocked("Application signature does not bind its original bundle identity")

    def ensure(self) -> Path:
        started = time.monotonic()
        self._ends = started + self.timeout
        self.observation = {
            "artifactKind": "desktop-acceptance-build-observation",
            "owner": BUILD_OWNER, "stage": "lock", "status": "PREPARING",
            "deadlineSeconds": self.timeout,
            "buildStartedAt": datetime.now(timezone.utc).isoformat(),
            "sharedCompileCache": (
                {
                    "backend": self.shared_compile_cache["backend"],
                    "cacheDir": self.shared_compile_cache["cacheDir"],
                }
                if self.shared_compile_cache is not None
                else None
            ),
        }
        self._attempt = self.state / "attempts" / uuid.uuid4().hex
        cancellation = ExecutionDeadline(
            "desktop-acceptance-build", "build", "work",
            constraints=[{
                "kind": "owner-operation", "owner": BUILD_OWNER,
                "source": "DesktopAcceptanceBuild.timeout",
                "deadlineSeconds": self.timeout,
            }],
        )
        try:
            remaining = self._ends - time.monotonic()
            if remaining <= 0:
                raise cancellation
            with deadline(remaining, cancellation), self._lock():
                self._attempt.mkdir(mode=0o700, parents=True)
                self.observation["stage"] = "identity"
                identity = self._identity()
                input_key = build_input_key(identity)
                self.application_bundle = None
                self.observation["source"] = {
                    "commit": identity["commit"],
                    "workspaceDigest": identity["workspaceDigest"],
                    "closureDigest": identity.get("closureDigest"),
                }
                self.observation["inputDigest"] = digest(input_key)
                self.observation["identity"] = identity
                receipt_path = self.state / "receipt.json"
                try:
                    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    receipt = {}
                if self._reuse_verified(receipt, input_key):
                    self.observation["stageDecisions"] = [
                        {"stage": stage, "action": "REUSE", "reason": "complete-build-inputs-and-bytes-match"}
                        for stage in ("frontend", "native")
                    ]
                    # Full reuse already proved the frontend output inventory
                    # matches; record the stage verdict for observers that only
                    # read the per-stage field.
                    self.observation["frontendReuse"] = "VERIFIED_STAGE"
                    self.observation["frontendReuseReason"] = (
                        "complete-build-inputs-and-bytes-match"
                    )
                    return self._ready(reuse="VERIFIED_BUILD", stage="verified")
                self.observation["reuse"] = "COLD_BUILD"
                receipt_path.unlink(missing_ok=True)
                self.observation["stage"] = "frontend"
                frontend_receipt_path = self.state / "frontend-receipt.json"
                try:
                    frontend_receipt = json.loads(frontend_receipt_path.read_text())
                except (OSError, ValueError):
                    frontend_receipt = {}
                outputs = self._frontend_outputs()
                if (
                    isinstance(frontend_receipt, dict)
                    and frontend_receipt.get("artifactKind") == "desktop-frontend-build-receipt"
                    and frontend_receipt.get("qualification") in {
                        "VERIFIED", "PENDING_INPUT_RECHECK",
                    }
                    and frontend_receipt.get("identity") == identity.get("frontend")
                    and isinstance(frontend_receipt.get("producer"), dict)
                    and outputs
                    and frontend_receipt.get("outputs") == outputs
                ):
                    # This request has independently observed the complete
                    # current input identity and output bytes under the lock.
                    # A previous request may have expired while rechecking
                    # inputs after its successful compiler exit.
                    if frontend_receipt["qualification"] == "PENDING_INPUT_RECHECK":
                        frontend_receipt["qualification"] = "VERIFIED"
                        self._publish_receipt(frontend_receipt_path, frontend_receipt)
                    self.observation["frontendReuse"] = "VERIFIED_STAGE"
                    self.observation["frontendReuseReason"] = "inputs-and-output-bytes-match"
                    self.observation["frontendProducer"] = frontend_receipt["producer"]
                else:
                    self.observation["frontendReuseReason"] = (
                        "inputs-changed"
                        if frontend_receipt.get("identity") != identity.get("frontend")
                        else "outputs-or-receipt-invalid"
                    ) if isinstance(frontend_receipt, dict) else "invalid-receipt"
                    frontend_receipt_path.unlink(missing_ok=True)
                    self._run(
                        ("pnpm", "--dir", "apps/desktop", "run", "build"),
                        stage="frontend",
                    )
                    outputs = self._frontend_outputs()
                    if not outputs:
                        raise self._blocked("Desktop frontend produced no closed output inventory")
                    frontend_receipt = {
                        "artifactKind": "desktop-frontend-build-receipt",
                        "qualification": "PENDING_INPUT_RECHECK",
                        "identity": identity.get("frontend"), "outputs": outputs,
                        "producer": {
                            "attemptId": self._attempt.name,
                            "durationSeconds": self.observation["stages"][-1]["durationSeconds"],
                            "logs": self.observation.get("logs", []),
                        },
                    }
                    # Retain only a completed compiler's exact output
                    # inventory. This cannot qualify a binary, and reuse
                    # still requires a fresh full input/output observation.
                    self._publish_receipt(frontend_receipt_path, frontend_receipt)
                    if build_input_key(self._identity()) != input_key:
                        frontend_receipt_path.unlink(missing_ok=True)
                        raise self._blocked("Desktop source or build inputs changed during build")
                    frontend_receipt["qualification"] = "VERIFIED"
                    self._publish_receipt(frontend_receipt_path, frontend_receipt)
                    self.observation["frontendReuse"] = "BUILT_STAGE"
                self.observation["stageDecisions"] = [
                    {"stage": "frontend",
                     "action": "REUSE" if self.observation["frontendReuse"] == "VERIFIED_STAGE" else "RUN",
                     "reason": self.observation["frontendReuseReason"]},
                    {"stage": "native", "action": "RUN",
                     "reason": "native-receipt-invalid-use-incremental-cargo"},
                ]
                self.observation["stage"] = "rust"
                built = self._run((
                    "cargo", "build", "--locked", "--features", "acceptance-webdriver",
                    "--message-format=json-render-diagnostics",
                ), cwd=self.root / "apps/desktop/src-tauri", stage="rust")
                executable = None
                for line in built.stdout.splitlines():
                    try:
                        item = json.loads(line)
                    except ValueError:
                        continue
                    if (
                        isinstance(item, dict) and item.get("reason") == "compiler-artifact"
                        and item.get("target", {}).get("name") == "peers-touch-desktop"
                        and item.get("executable")
                    ):
                        executable = Path(item["executable"])
                if executable is None or not executable.is_file():
                    raise self._blocked("Cargo did not produce the Acceptance executable")
                if platform.system() == "Darwin":
                    self.observation["stage"] = "application-bundle"
                    self.application_bundle = self._bundle_application(executable)
                    # Signing is a producer-owned transformation. Launch and
                    # receipt consumers must compare the signed bytes, not
                    # the earlier linker-only executable.
                    executable = Path(self.application_bundle["executablePath"])
                self.observation["stage"] = "source-recheck"
                if build_input_key(self._identity()) != input_key:
                    raise self._blocked("Desktop source or build inputs changed during build")
                self.observation["stage"] = "output-recheck"
                if self._frontend_outputs() != outputs:
                    raise self._blocked("Desktop source or build inputs changed during build")
                self.observation["stage"] = "binary-publication"
                self.binary.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                temporary = self.binary.with_name(f"{self.binary.name}.{uuid.uuid4().hex}.tmp")
                try:
                    shutil.copyfile(executable, temporary)
                    temporary.chmod(0o755)
                    os.replace(temporary, self.binary)
                finally:
                    temporary.unlink(missing_ok=True)
                receipt = {
                    "artifactKind": "desktop-acceptance-build-receipt",
                    "identity": identity,
                    "buildInputKey": input_key,
                    "binarySha256": file_digest(self.binary),
                    "frontendOutputs": outputs,
                }
                if self.application_bundle is not None:
                    verify_application_bundle(self.application_bundle, self.binary)
                    receipt["applicationBundle"] = self.application_bundle
                    self.observation["applicationBundle"] = self.application_bundle
                self.observation["stage"] = "receipt-publication"
                self._publish_receipt(receipt_path, receipt)
                return self._ready(reuse="COLD_BUILD", stage="published")
        except BaseException as error:
            self.observation.update(status="FAILED", errorType=type(error).__name__)
            self.observation["durationSeconds"] = round(time.monotonic() - started, 6)
            if self.observation.get("reuse") == "COLD_BUILD":
                (self.state / "receipt.json").unlink(missing_ok=True)
            if isinstance(error, EphemeralLaunchCleanupFailed):
                raise
            if isinstance(error, ExecutionDeadline):
                self.observation["deadline"] = {
                    "gateId": error.gate_id, "stage": error.stage,
                    "phase": error.phase, "constraints": error.constraints,
                }
                if error is cancellation:
                    reason = (
                        "Desktop Acceptance build lock timed out"
                        if self.observation["stage"] == "lock" else str(error)
                    )
                    raise self._blocked(reason) from error
                error.resource = BUILD_RESOURCE
                error.diagnostic = self._blocked(str(error)).diagnostic
                raise
            if isinstance(error, (BlockedError, EphemeralLaunchError, OSError)):
                # Capture the terminal observation, including elapsed cost.
                raise self._blocked(
                    error.reason if isinstance(error, BlockedError) else str(error)
                ) from error
            raise
        finally:
            self.observation["durationSeconds"] = round(time.monotonic() - started, 6)
            if self.observation["status"] == "READY" and time.monotonic() >= self._ends:
                self.observation.update(status="FAILED", errorType="ExecutionDeadline")
                if self.observation["reuse"] == "COLD_BUILD":
                    (self.state / "receipt.json").unlink(missing_ok=True)
                self._write_observation()
                raise self._blocked("Desktop build deadline expired before returning READY")
            if self.observation["status"] != "READY":
                self._write_observation()
