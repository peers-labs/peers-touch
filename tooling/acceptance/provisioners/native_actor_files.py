"""Bounded file observations and reversible faults inside one active actor."""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
from pathlib import Path


MAX_FILE_BYTES = 32 * 1024 * 1024


class ActorFilePathError(ValueError):
    """The shared security owner retains a reason for local Driver mapping."""

    def __init__(self, reason: str) -> None:
        super().__init__("Native file must remain inside its actor root without symlinks or junctions")
        self.reason = reason


def contained_actor_file(root: Path, value: str) -> Path:
    candidate = Path(value)
    if (
        not candidate.is_absolute() or candidate == root
        or root not in candidate.parents or ".." in candidate.parts
    ):
        raise ActorFilePathError("outside-root")
    if any(item.is_symlink() or getattr(item, "is_junction", lambda: False)()
           for item in (candidate, *candidate.parents)):
        raise ActorFilePathError("linked-path")
    return candidate


def actor_file_request(root: Path, operation: str, path: str, argument: str = "") -> dict:
    def contained(value: str) -> Path:
        return contained_actor_file(root, value)

    source = contained(path)
    if operation == "mkdir":
        source.mkdir(mode=0o700)
        return {"created": True}
    if operation == "list":
        if not source.is_dir():
            raise ValueError("Native directory is unavailable")
        entries = list(source.iterdir())
        if len(entries) > 10000:
            raise ValueError("Native directory exceeded its entry budget")
        return {"paths": sorted(str(contained(str(entry))) for entry in entries)}
    if operation in {"write", "replace"}:
        payload = json.loads(argument)
        content = base64.b64decode(payload["content"], validate=True)
        if len(content) > MAX_FILE_BYTES:
            raise ValueError("Native fixture exceeded its byte budget")
        if operation == "write":
            with source.open("xb") as stream:
                stream.write(content)
            source.chmod(0o600)
        else:
            if not source.is_file() or source.stat().st_size > MAX_FILE_BYTES:
                raise ValueError("Native replacement requires a bounded original file")
            before = source.read_bytes()
            if hashlib.sha256(before).hexdigest() != payload["beforeSha256"]:
                raise ValueError("Native fixture original changed before replacement")
            temporary = contained(str(source.with_name(
                f".{source.name}.{secrets.token_hex(12)}.replacement",
            )))
            try:
                with temporary.open("xb") as stream:
                    stream.write(content)
                temporary.chmod(source.stat().st_mode & 0o777)
                temporary.replace(source)
            finally:
                temporary.unlink(missing_ok=True)
        return {"sha256": hashlib.sha256(content).hexdigest()}
    if operation == "find":
        if not argument or Path(argument).name != argument or argument in {".", ".."}:
            raise ValueError("Native file search requires one exact basename")
        if not source.is_dir():
            raise ValueError("Native file search root is unavailable")
        matches = []
        # Do not follow symlinked subtrees or accept arbitrary glob patterns.
        pending = [source]
        inspected = 0
        while pending:
            directory = pending.pop()
            for entry in directory.iterdir():
                inspected += 1
                if inspected > 10000:
                    raise ValueError("Native file search exceeded its entry budget")
                if entry.is_symlink():
                    continue
                if entry.is_dir():
                    pending.append(entry)
                elif entry.is_file() and entry.name == argument:
                    matches.append(str(contained(str(entry))))
        return {"paths": sorted(matches)}
    if operation == "read":
        if not source.exists():
            return {"found": False}
        if not source.is_file() or source.stat().st_size > MAX_FILE_BYTES:
            raise ValueError("Native file is not a bounded regular file")
        with source.open("rb") as stream:
            content = stream.read(MAX_FILE_BYTES + 1)
        if len(content) > MAX_FILE_BYTES:
            raise ValueError("Native file exceeded its byte budget")
        return {
            "found": True, "content": base64.b64encode(content).decode("ascii"),
            "sha256": hashlib.sha256(content).hexdigest(),
        }
    if operation == "move":
        target = contained(argument)
        if not source.is_file() or target.exists():
            raise ValueError("Native file fault requires an existing file and an absent target")
        source.rename(target)
        return {"moved": True}
    raise ValueError("Unsupported native actor file operation")
