#!/usr/bin/env python3
"""Fail-closed coverage of the shared native Agent projection and its consumers."""

from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


REQUIRED_PROTOS = (
    "domain/agent/agent.proto",
    "domain/agent/agent_config.proto",
    "domain/agent/agent_command.proto",
    "domain/agent/agent_search.proto",
    "domain/agent/browser_session.proto",
    "domain/agent/capability.proto",
    "domain/agent/evaluation.proto",
    "domain/agent/home.proto",
    "domain/agent/memory.proto",
    "domain/agent/package_catalog.proto",
    "domain/agent/provider.proto",
    "domain/agent/skill.proto",
    "domain/agent/terminal_session.proto",
    "domain/agent/turn_stream.proto",
)

CONST_PATTERN = re.compile(
    r"const\s+AGENT_PROTOS:\s*&\[&str\]\s*=\s*&\[(?P<body>.*?)\];",
    re.DOTALL,
)
PROTO_PATTERN = re.compile(r'"([^"]+\.proto)"')


class CoverageError(RuntimeError):
    pass


def parse_agent_v2_protos(build_source: str) -> tuple[str, ...]:
    match = CONST_PATTERN.search(build_source)
    if match is None:
        raise CoverageError("shared build.rs does not declare AGENT_PROTOS")
    names = tuple(PROTO_PATTERN.findall(match.group("body")))
    if any("/" in name or "\\" in name for name in names):
        raise CoverageError("Agent inputs must be names in the original Agent directory")
    protos = tuple(f"domain/agent/{name}" for name in names)
    if len(protos) != len(set(protos)):
        raise CoverageError("AGENT_PROTOS contains duplicate entries")
    return protos


def check_build_source(build_source: str) -> None:
    actual = parse_agent_v2_protos(build_source)
    if actual != REQUIRED_PROTOS:
        missing = sorted(set(REQUIRED_PROTOS) - set(actual))
        unexpected = sorted(set(actual) - set(REQUIRED_PROTOS))
        raise CoverageError(
            "AGENT_PROTOS must exactly match the native Agent projection; "
            f"missing={missing}, unexpected={unexpected}, order={list(actual)}"
        )
    for required in [
        "AGENT_PROTOS",
        '.join("domain/agent").join(name)',
        "for path in &protos",
        ".compile_protos(&protos,",
        '.extern_path(".peers_touch.model.actor.v1", "::messaging_core::proto::actor")',
    ]:
        if required not in build_source:
            raise CoverageError(f"shared build.rs omits required contract composition: {required}")
    if "path.is_file()" not in build_source:
        raise CoverageError("build.rs does not reject a missing required proto")


def check_native_consumer(build_source: str, model_source: str, manifest: str) -> None:
    if re.search(r'"[^"]*domain/agent/[^"]*\.proto"', build_source):
        raise CoverageError("native host still independently generates Agent types")
    if '.extern_path(".peers_touch.model.agent.v1", "::client_capability_core::proto")' not in build_source:
        raise CoverageError("native host does not compose the shared Agent projection")
    if "pub use client_capability_core::proto::*;" not in model_source:
        raise CoverageError("native host does not consume the shared Agent types")
    if '"/peers_touch.model.agent.v1.rs"' in model_source:
        raise CoverageError("native host retains another Agent generated package")
    if not re.search(r'(?m)^client-capability-core\s*=\s*\{[^}]*path\s*=\s*"\.\./\.\./\.\./packages/client-capability-core"', manifest):
        raise CoverageError("native host does not depend on the original shared package")


def compile_descriptor(repo_root: Path) -> None:
    protoc = shutil.which("protoc")
    if protoc is None:
        raise CoverageError("protoc is required to compile the Agent descriptor set")

    model_root = repo_root / "model"
    proto_paths = [model_root / proto for proto in REQUIRED_PROTOS]
    missing = [str(path.relative_to(repo_root)) for path in proto_paths if not path.is_file()]
    if missing:
        raise CoverageError(f"required proto files are missing: {missing}")

    with tempfile.TemporaryDirectory(prefix="agent-v2-proto-coverage-") as temp_dir:
        descriptor = Path(temp_dir) / "agent-v2.pb"
        command = [
            protoc,
            f"-I{model_root}",
            "--include_imports",
            f"--descriptor_set_out={descriptor}",
            *(str(path) for path in proto_paths),
        ]
        completed = subprocess.run(command, capture_output=True, text=True, check=False)
        if completed.returncode != 0:
            detail = completed.stderr.strip() or completed.stdout.strip()
            raise CoverageError(f"Agent descriptor compilation failed: {detail}")
        if not descriptor.is_file() or descriptor.stat().st_size == 0:
            raise CoverageError("protoc returned success without a non-empty descriptor set")


def run_self_test() -> None:
    entries = "\n".join(f'    "{Path(proto).name}",' for proto in REQUIRED_PROTOS)
    valid = f"""
const AGENT_PROTOS: &[&str] = &[
{entries}
];
fn compile() {{
    let protos = AGENT_PROTOS.iter().map(|name| proto_root.join("domain/agent").join(name));
    for path in &protos {{
        assert!(path.is_file());
    }}
    config.extern_path(".peers_touch.model.actor.v1", "::messaging_core::proto::actor")
        .compile_protos(&protos, &[proto_root]);
}}
"""
    check_build_source(valid)

    invalid_cases = (
        valid.replace(f'    "{Path(REQUIRED_PROTOS[-1]).name}",\n', ""),
        valid.replace(f'    "{Path(REQUIRED_PROTOS[0]).name}",\n', "") ,
        valid.replace(f'    "{Path(REQUIRED_PROTOS[0]).name}",\n', f'    "{Path(REQUIRED_PROTOS[0]).name}",\n' * 2),
        valid.replace(".compile_protos(&protos,", ".compile_protos(&[],"),
        valid.replace("for path in &protos", "for path in []"),
        valid.replace("path.is_file()", "true"),
    )
    for invalid in invalid_cases:
        try:
            check_build_source(invalid)
        except CoverageError:
            continue
        raise AssertionError("invalid build.rs fixture passed fail-closed coverage")

    host_build = '.extern_path(".peers_touch.model.agent.v1", "::client_capability_core::proto")'
    host_model = "pub use client_capability_core::proto::*;"
    host_manifest = 'client-capability-core = { path = "../../../packages/client-capability-core" }'
    check_native_consumer(host_build, host_model, host_manifest)
    for build, model, manifest in [
        ('"domain/agent/agent.proto";' + host_build, host_model, host_manifest),
        ("", host_model, host_manifest),
        (host_build, host_model + 'include!("/peers_touch.model.agent.v1.rs");', host_manifest),
        (host_build, "", host_manifest),
        (host_build, host_model, ""),
    ]:
        try:
            check_native_consumer(build, model, manifest)
        except CoverageError:
            continue
        raise AssertionError("invalid native consumer passed fail-closed coverage")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=Path(__file__).resolve().parents[2],
        help="repository root (defaults to the script's repository)",
    )
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    try:
        if args.self_test:
            run_self_test()
            print("agent-v2 proto coverage self-test: PASS")
            return 0

        repo_root = args.repo_root.resolve()
        build_rs = repo_root / "packages/client-capability-core/build.rs"
        check_build_source(build_rs.read_text(encoding="utf-8"))
        for host, model_path in [
            ("desktop", "src/model/mod.rs"),
            ("mobile", "src/runtime/reliability_proto.rs"),
        ]:
            root = repo_root / "apps" / host / "src-tauri"
            check_native_consumer(
                (root / "build.rs").read_text(encoding="utf-8"),
                (root / model_path).read_text(encoding="utf-8"),
                (root / "Cargo.toml").read_text(encoding="utf-8"),
            )
        compile_descriptor(repo_root)
        print(
            "agent-v2 proto coverage: PASS "
            f"({len(REQUIRED_PROTOS)}/{len(REQUIRED_PROTOS)} shared Rust inputs, both native consumers, descriptor compiled)"
        )
        return 0
    except (CoverageError, OSError) as error:
        print(f"agent-v2 proto coverage: FAIL: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
