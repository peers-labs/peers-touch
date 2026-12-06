#!/usr/bin/env python3
"""Transport original integration evidence externally, never as source commits."""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import re
import selectors
import stat
import subprocess
import sys
import tempfile
import time
import zipfile
import zlib
from pathlib import Path

from integration_review import IntegrationError, load, require

MAX_DECODED = 20 * 1024 * 1024
MAX_CHUNK = 60000
MAX_PARTS = 16
MAX_DISPATCH = 65535
MAX_PART_JSON = 64 * 1024
MAX_PART_ZIP = 128 * 1024
INPUT_KEYS = {"pr", "mode", "bundle", "chunk", "index", "total", "bundle_sha256"}
PART_KEYS = {"repository", "pr", "head", "base", "transportRevision",
             "index", "total", "bundleSha256", "chunk"}


def validate_bundle(value: dict) -> dict:
    require(isinstance(value, dict) and set(value) == {"plan", "results", "review"}
            and all(isinstance(item, dict) for item in value.values()),
            "INVALID_EVIDENCE", "exact plan/results/review objects required")
    require(all(value[key].get("phase", "delivery") == "delivery"
                for key in ("results", "review")),
            "DELIVERY_PROOF_REQUIRED", "checkpoint evidence cannot be published")
    return value


def decode(encoded: str, *, multipart: bool = False) -> dict:
    limit = MAX_CHUNK * MAX_PARTS if multipart else MAX_CHUNK
    require(isinstance(encoded, str) and encoded.isascii() and len(encoded) <= limit,
            "EVIDENCE_TOO_LARGE", "encoded evidence exceeds transport bound")
    compressed = base64.b64decode(encoded, validate=True)
    inflater = zlib.decompressobj()
    raw = inflater.decompress(compressed, MAX_DECODED + 1)
    require(len(raw) <= MAX_DECODED and inflater.eof and not inflater.unused_data,
            "INVALID_EVIDENCE", "truncated or oversized archive")
    value = json.loads(raw)
    return validate_bundle(value)


def canonical_integer(value: str, minimum: int, maximum: int) -> int:
    require(isinstance(value, str) and bool(re.fullmatch(r"0|[1-9][0-9]{0,9}", value)),
            "INVALID_EVIDENCE", "canonical decimal input required")
    number = int(value)
    require(minimum <= number <= maximum, "INVALID_EVIDENCE", "integer out of range")
    return number


def validate_dispatch(inputs: dict) -> str:
    require(isinstance(inputs, dict) and not (set(inputs) - INPUT_KEYS)
            and all(isinstance(value, str) for value in inputs.values()),
            "INVALID_DISPATCH", "unexpected keys or non-string inputs")
    require(len(json.dumps(inputs).encode()) <= MAX_DISPATCH,
            "EVIDENCE_TOO_LARGE", "complete dispatch inputs exceed 65535 bytes")
    canonical_integer(inputs.get("pr", ""), 1, 9999999999)
    mode = inputs.get("mode", "legacy")
    populated = {key for key, value in inputs.items() if value != ""}
    expected = {
        "legacy": {"pr", "mode", "bundle"},
        "stage": {"pr", "mode", "chunk", "index", "total", "bundle_sha256"},
        "finalize": {"pr", "mode", "total", "bundle_sha256"},
    }
    require(mode in expected and populated == (expected[mode] - (
        {"mode"} if "mode" not in inputs else set())),
        "INVALID_DISPATCH", "exact mutually exclusive mode inputs required")
    if mode == "legacy":
        decode(inputs["bundle"])
    else:
        total = canonical_integer(inputs["total"], 1, MAX_PARTS)
        require(bool(re.fullmatch(r"[0-9a-f]{64}", inputs["bundle_sha256"])),
                "INVALID_EVIDENCE", "whole payload SHA-256 required")
        if mode == "stage":
            canonical_integer(inputs["index"], 0, total - 1)
            validate_chunk(inputs["chunk"])
    return mode


def validate_chunk(chunk: str) -> None:
    require(isinstance(chunk, str) and 0 < len(chunk) <= MAX_CHUNK
            and bool(re.fullmatch(r"[A-Za-z0-9+/=]+", chunk)),
            "INVALID_EVIDENCE", "nonempty bounded Base64 chunk required")


def binding(repository: str, pr: int, head: str, base: str, revision: str,
            total: int, sha256: str) -> dict:
    require(isinstance(repository, str) and bool(re.fullmatch(
        r"[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}", repository))
        and not any(part in (".", "..") for part in repository.split("/")),
        "INVALID_EVIDENCE", "repository owner/name required")
    require(type(pr) is int and 1 <= pr <= 9999999999
            and type(total) is int and 1 <= total <= MAX_PARTS,
            "INVALID_EVIDENCE", "PR and part count required")
    require(all(isinstance(sha, str) and bool(re.fullmatch(r"[0-9a-f]{40}", sha))
                for sha in (head, base, revision))
            and isinstance(sha256, str) and bool(re.fullmatch(r"[0-9a-f]{64}", sha256)),
            "INVALID_EVIDENCE", "parents, transport revision and digest required")
    return {"repository": repository, "pr": pr, "head": head, "base": base,
            "transportRevision": revision, "total": total, "bundleSha256": sha256}


def part_name(trusted: dict, index: int) -> str:
    token = hashlib.sha256(json.dumps(trusted, sort_keys=True).encode()).hexdigest()
    return f"integration-evidence-part-{token}-{index}"


def stage(inputs: dict, trusted: dict, output: Path) -> str:
    require(validate_dispatch(inputs) == "stage", "INVALID_DISPATCH", "stage required")
    require(int(inputs["pr"]) == trusted["pr"] and int(inputs["total"]) == trusted["total"]
            and inputs["bundle_sha256"] == trusted["bundleSha256"],
            "INVALID_EVIDENCE", "stage binding mismatch")
    record = {**trusted, "index": int(inputs["index"]), "chunk": inputs["chunk"]}
    data = json.dumps(record).encode()
    require(len(data) <= MAX_PART_JSON, "EVIDENCE_TOO_LARGE", "part record")
    require(output.is_dir(), "EVIDENCE_DIRECTORY_REQUIRED", str(output))
    (output / "part.json").write_bytes(data)
    return part_name(trusted, record["index"])


def read_part(data: bytes, trusted: dict, index: int) -> str:
    require(len(data) <= MAX_PART_ZIP, "EVIDENCE_TOO_LARGE", "part ZIP")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        require(len(members) == 1, "INVALID_EVIDENCE", "exactly one part member required")
        item = members[0]
        mode = item.external_attr >> 16
        require(item.filename == "part.json" and not item.is_dir()
                and (not stat.S_IFMT(mode) or stat.S_ISREG(mode))
                and not (item.flag_bits & 1)
                and item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                "INVALID_EVIDENCE", "regular unencrypted part.json required")
        require(item.file_size <= MAX_PART_JSON, "EVIDENCE_TOO_LARGE", "part member")
        with archive.open(item) as stream:
            raw = stream.read(MAX_PART_JSON + 1)
        require(len(raw) <= MAX_PART_JSON, "EVIDENCE_TOO_LARGE", "actual part member")
        record = json.loads(raw)
    require(isinstance(record, dict) and set(record) == PART_KEYS
            and type(record["index"]) is int and record["index"] == index
            and type(record["pr"]) is int and type(record["total"]) is int
            and all(record.get(key) == value for key, value in trusted.items()),
            "INVALID_EVIDENCE", "part metadata differs from live binding")
    validate_chunk(record["chunk"])
    return record["chunk"]


def assemble(chunks: list[str], trusted: dict) -> dict:
    require(len(chunks) == trusted["total"], "EVIDENCE_UNAVAILABLE", "missing part")
    for chunk in chunks:
        validate_chunk(chunk)
    encoded = "".join(chunks)
    require(hashlib.sha256(encoded.encode()).hexdigest() == trusted["bundleSha256"],
            "INVALID_EVIDENCE", "complete payload digest mismatch")
    return decode(encoded, multipart=True)


def pack_parts(value: dict, pr: int) -> list[dict]:
    encoded = base64.b64encode(zlib.compress(json.dumps(validate_bundle(value)).encode())).decode()
    decode(encoded, multipart=True)
    chunks = [encoded[start:start + MAX_CHUNK] for start in range(0, len(encoded), MAX_CHUNK)]
    metadata = {"pr": str(pr), "total": str(len(chunks)),
                "bundle_sha256": hashlib.sha256(encoded.encode()).hexdigest()}
    dispatches = [{**metadata, "mode": "stage", "index": str(index), "chunk": chunk}
                  for index, chunk in enumerate(chunks)]
    dispatches.append({**metadata, "mode": "finalize"})
    for inputs in dispatches:
        validate_dispatch(inputs)
    return dispatches


def write_bundle(value: dict, output: Path) -> None:
    require(output.is_dir(), "EVIDENCE_DIRECTORY_REQUIRED", str(output))
    (output / "bundle.json").write_text(json.dumps(value) + "\n")
    for key in ("plan", "results", "review"):
        (output / f"{key}.json").write_text(json.dumps(value[key]) + "\n")


def gh(*args: str) -> bytes:
    result = subprocess.run(["gh", *args], capture_output=True, timeout=60)
    require(result.returncode == 0, "EVIDENCE_UNAVAILABLE", result.stderr.decode())
    return result.stdout


def part_download(repository: str, artifact: dict) -> bytes:
    require(type(artifact.get("size_in_bytes")) is int
            and 0 < artifact["size_in_bytes"] <= MAX_PART_ZIP,
            "EVIDENCE_TOO_LARGE", "part API size")
    argv = ["gh", "api", f"repos/{repository}/actions/artifacts/{artifact['id']}/zip"]
    deadline = time.monotonic() + 60
    with tempfile.TemporaryFile() as errors, selectors.DefaultSelector() as selector:
        process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=errors)
        try:
            selector.register(process.stdout, selectors.EVENT_READ)
            data = bytearray()
            while True:
                remaining = deadline - time.monotonic()
                require(remaining > 0 and selector.select(remaining),
                        "EVIDENCE_UNAVAILABLE", "part download deadline exceeded")
                chunk = os.read(process.stdout.fileno(), min(65536, MAX_PART_ZIP + 1 - len(data)))
                if not chunk:
                    break
                data.extend(chunk)
                require(len(data) <= MAX_PART_ZIP, "EVIDENCE_TOO_LARGE", "actual part ZIP")
            code = process.wait(timeout=max(0.001, deadline - time.monotonic()))
            errors.seek(0)
            require(code == 0, "EVIDENCE_UNAVAILABLE", errors.read(4096).decode(errors="replace"))
            return bytes(data)
        finally:
            if process.poll() is None:
                process.kill()
            process.wait(timeout=5)
            process.stdout.close()


def finalize(trusted: dict, output: Path) -> None:
    repository = trusted["repository"]
    workflow = json.loads(gh("api", f"repos/{repository}/actions/workflows/integration-evidence.yml"))
    names = {part_name(trusted, index): index for index in range(trusted["total"])}
    artifacts = []
    # Bound metadata listing independently from the at-most-16 part downloads.
    for page in range(1, 101):
        response = json.loads(gh("api", f"repos/{repository}/actions/artifacts?per_page=100&page={page}"))
        batch = response["artifacts"]
        require(isinstance(batch, list), "INVALID_EVIDENCE", "artifact list required")
        artifacts.extend(item for item in batch if item.get("name") in names)
        if len(batch) < 100:
            break
    else:
        require(False, "EVIDENCE_TOO_LARGE", "artifact inventory exceeds 100 pages")
    require(len(artifacts) == trusted["total"]
            and len({item["name"] for item in artifacts}) == trusted["total"],
            "EVIDENCE_UNAVAILABLE", "missing or duplicated parts")
    chunks = [""] * trusted["total"]
    for artifact in artifacts:
        require(artifact.get("expired") is False, "INVALID_EVIDENCE_ORIGIN", "expired part")
        run_id = artifact["workflow_run"]["id"]
        run = json.loads(gh("api", f"repos/{repository}/actions/runs/{run_id}"))
        require(run["id"] == run_id and run["workflow_id"] == workflow["id"]
                and run["event"] == "workflow_dispatch" and run["status"] == "completed"
                and run["conclusion"] == "success"
                and run["head_sha"] == trusted["transportRevision"]
                and run["repository"]["full_name"] == repository,
                "INVALID_EVIDENCE_ORIGIN", "successful pinned workflow dispatch required")
        index = names[artifact["name"]]
        chunks[index] = read_part(part_download(repository, artifact), trusted, index)
    write_bundle(assemble(chunks, trusted), output)


def recheck_parents(repository: str, pr: int, head: str, base: str) -> None:
    live = json.loads(gh("api", f"repos/{repository}/pulls/{pr}"))
    require(live["head"]["sha"] == head and live["base"]["sha"] == base,
            "STALE_SOURCE", "live PR parents moved before publication")


def download(repository: str, head: str, base: str, output: Path) -> None:
    workflow = json.loads(gh("api", f"repos/{repository}/actions/workflows/integration-evidence.yml"))
    pages = json.loads(gh("api", "--paginate", "--slurp",
                         f"repos/{repository}/actions/artifacts?per_page=100"))
    name = f"integration-review-{head}-{base}"
    artifacts = sorted((artifact for page in pages for artifact in page["artifacts"]
                        if artifact["name"] == name and not artifact["expired"]),
                       key=lambda artifact: artifact["id"], reverse=True)
    require(bool(artifacts), "EVIDENCE_UNAVAILABLE",
            "publish external evidence using integration-evidence.yml, then rerun this check")
    artifact = artifacts[0]
    run = json.loads(gh("api", f"repos/{repository}/actions/runs/"
                       f"{artifact['workflow_run']['id']}"))
    require(run["workflow_id"] == workflow["id"] and run["event"] == "workflow_dispatch"
            and run["conclusion"] == "success",
            "INVALID_EVIDENCE_ORIGIN", "successful evidence workflow required")
    data = gh("api", f"repos/{repository}/actions/artifacts/{artifact['id']}/zip")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        item = archive.getinfo("bundle.json")
        require(item.file_size <= MAX_DECODED, "EVIDENCE_TOO_LARGE", "artifact")
        value = json.loads(archive.read(item))
    require(set(value) == {"plan", "results", "review"},
            "INVALID_EVIDENCE", "artifact members")
    write_bundle(value, output)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("pack", "pack-parts", "unpack", "download",
                                          "validate-dispatch", "stage", "finalize", "recheck"))
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--results", type=Path)
    parser.add_argument("--review", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--repository")
    parser.add_argument("--head")
    parser.add_argument("--base")
    parser.add_argument("--pr", type=int)
    parser.add_argument("--transport-revision")
    args = parser.parse_args()
    try:
        if args.action in ("pack", "pack-parts"):
            require(args.pr is not None and args.pr > 0, "PR_REQUIRED", "--pr")
            require(all((args.plan, args.results, args.review)), "EVIDENCE_REQUIRED", "three inputs")
            value = {key: load(getattr(args, key)) for key in ("plan", "results", "review")}
            require(args.output is not None, "EVIDENCE_DIRECTORY_REQUIRED", "--output")
            if args.action == "pack":
                encoded = base64.b64encode(zlib.compress(json.dumps(validate_bundle(value)).encode())).decode()
                inputs = {"pr": str(args.pr), "bundle": encoded}
                validate_dispatch(inputs)
                args.output.write_text(json.dumps(inputs) + "\n")
            else:
                dispatches = pack_parts(value, args.pr)
                require(args.output.is_dir() and not any(args.output.iterdir()),
                        "EVIDENCE_DIRECTORY_REQUIRED", "fresh empty output directory")
                for index, inputs in enumerate(dispatches):
                    name = "finalize.json" if inputs["mode"] == "finalize" else f"stage-{index}.json"
                    (args.output / name).write_text(json.dumps(inputs) + "\n")
            print("Evidence dispatch inputs prepared; publish only with authorized gh workflow run")
        elif args.action == "unpack":
            require(args.output is not None, "EVIDENCE_DIRECTORY_REQUIRED", "--output")
            write_bundle(decode(os.environ["INTEGRATION_EVIDENCE_BUNDLE"]), args.output)
        elif args.action == "download":
            require(args.repository and args.head and args.base, "SOURCE_REQUIRED", "repository/parents")
            require(args.output is not None, "EVIDENCE_DIRECTORY_REQUIRED", "--output")
            download(args.repository, args.head, args.base, args.output)
        elif args.action == "recheck":
            recheck_parents(args.repository, args.pr, args.head, args.base)
        else:
            inputs = json.loads(os.environ["INTEGRATION_EVIDENCE_INPUTS"])
            mode = validate_dispatch(inputs)
            if args.action == "validate-dispatch":
                print(f"mode={mode}")
            else:
                require(mode == args.action, "INVALID_DISPATCH", "action differs from inputs")
                trusted = binding(args.repository, int(inputs["pr"]), args.head, args.base,
                                  args.transport_revision, int(inputs["total"]),
                                  inputs["bundle_sha256"])
                require(args.output is not None, "EVIDENCE_DIRECTORY_REQUIRED", "--output")
                if mode == "stage":
                    print(f"name={stage(inputs, trusted, args.output)}")
                else:
                    finalize(trusted, args.output)
        return 0
    except (IntegrationError, OSError, ValueError, KeyError, TypeError,
            subprocess.TimeoutExpired, zlib.error, zipfile.BadZipFile) as error:
        print(f"integration-evidence: BLOCKED: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
