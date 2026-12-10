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
from typing import Any, Callable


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
