#!/usr/bin/env python3
"""Build the official pinned Cua private worker for the Desktop bundle."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tomllib

ROOT = Path(__file__).resolve().parents[3]
DESKTOP_MANIFEST = ROOT / "apps/desktop/src-tauri/Cargo.toml"
OUTPUT = ROOT / ".local/tools/cua-driver"
CACHE = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "peers-touch/cua-driver"


def run(command, log, cwd=ROOT):
    result = subprocess.run(command, cwd=cwd, text=True, encoding="utf-8", stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, check=False)
    log.write_text(result.stdout + result.stderr, encoding="utf-8")
    if result.returncode:
        raise RuntimeError(f"command failed ({result.returncode}); full output: {log}")
    return result.stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["dev", "release"], default="dev")
    parser.add_argument("--cargo-config", action="append", default=[])
    args = parser.parse_args()
    cargo = ["cargo"]
    for configuration in args.cargo_config:
        cargo.extend(["--config", configuration])
    dependencies = tomllib.loads(DESKTOP_MANIFEST.read_text(encoding="utf-8"))["dependencies"]
    sdk = dependencies["cua-driver-sdk"]
    contract = dependencies["cua-driver-contract"]
    if sdk["git"] != "https://github.com/trycua/cua" or sdk != contract:
        raise RuntimeError("Desktop SDK and contract must use the same official pinned source")
    revision = sdk["rev"]
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise RuntimeError("Cua source must be pinned to a full commit")
    compiler = subprocess.run(["rustc", "-vV"], check=True, text=True, encoding="utf-8", capture_output=True).stdout
    target = next(line.removeprefix("host: ") for line in compiler.splitlines() if line.startswith("host: "))
    build = CACHE / f"{revision}-{target}-{args.profile}"
    build.mkdir(parents=True, exist_ok=True)
    executable_name = "cua-driver.exe" if "windows" in target else "cua-driver"
    destination = OUTPUT / executable_name
    manifest_path = OUTPUT / "manifest.json"
    if destination.is_file() and manifest_path.is_file():
        previous = json.loads(manifest_path.read_text(encoding="utf-8"))
        if (previous.get("sourceRevision"), previous.get("target"), previous.get("profile"),
            previous.get("compiler")) == (revision, target, args.profile, compiler):
            if hashlib.sha256(destination.read_bytes()).hexdigest() == previous.get("sha256"):
                print(f"Cua Driver already prepared: {destination}")
                return
    metadata = json.loads(run(
        [*cargo, "metadata", "--format-version", "1", "--manifest-path", str(DESKTOP_MANIFEST)],
        build / "metadata.log",
    ))
    packages = [package for package in metadata["packages"] if package["name"] == "cua-driver-sdk"]
    if len(packages) != 1 or not (packages[0].get("source") or "").endswith(f"#{revision}"):
        raise RuntimeError("resolved Cua SDK does not match the pinned official source")
    package = packages[0]
    if package["license"] != "MIT":
        raise RuntimeError("the selected Cua SDK must retain its MIT license")
    upstream = Path(package["manifest_path"]).parents[2]
    contract_source = upstream / "crates/cua-driver-contract/src/lib.rs"
    match = re.search(r'pub const CONTRACT_VERSION: &str = "([^"]+)";', contract_source.read_text(encoding="utf-8"))
    if not match:
        raise RuntimeError("official Cua contract version is unavailable")
    run([
        *cargo, "build", "--locked", "--manifest-path", str(upstream / "Cargo.toml"),
        "--package", "cua-driver", "--bin", "cua-driver",
        "--profile", args.profile, "--target", target, "--target-dir", str(build / "target"),
    ], build / "build.log")
    executable = build / "target" / target / ("debug" if args.profile == "dev" else "release") / executable_name
    if not executable.is_file():
        raise RuntimeError("official build did not produce its declared executable")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    staged = OUTPUT / f".{executable_name}.staged"
    shutil.copy2(executable, staged)
    staged.chmod(0o755)
    if sys.platform == "darwin":
        run(["codesign", "--force", "--sign", os.environ.get("APPLE_SIGNING_IDENTITY", "-"), str(staged)],
            build / "codesign.log")
    manifest = {
        "binary": executable_name, "sha256": hashlib.sha256(staged.read_bytes()).hexdigest(),
        "sourceRevision": revision, "driverVersion": package["version"],
        "contractVersion": match.group(1), "target": target, "profile": args.profile,
        "compiler": compiler, "license": "MIT",
    }
    staged.replace(destination)
    staged_manifest = OUTPUT / ".manifest.json.staged"
    staged_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    staged_manifest.replace(manifest_path)
    print(f"Prepared official Cua Driver {package['version']}: {destination}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"Cua Driver preparation failed: {error}", file=sys.stderr)
        raise SystemExit(1)
