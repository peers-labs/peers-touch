"""Dev fixture checks for receipt-backed unified diff without trusting model prose."""
import hashlib
import re


def sha256(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def reconstruct_changed_lines(before: bytes, diff: str, filename: str) -> bytes:
    """Apply the device's line-oriented diff to a newline-terminated UTF-8 fixture.

    The current device format reports new-file start as 1 on a zero-length
    old hunk. A zero-length original has no context to consume.
    """
    lines = diff.splitlines()
    assert lines[:2] == [f"--- a/{filename}", f"+++ b/{filename}"]
    remaining = before.decode().splitlines()
    output = []
    consumed = 0
    i = 2
    while i < len(lines):
        hunk = re.fullmatch(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", lines[i])
        assert hunk is not None, f"Invalid unified hunk: {lines[i]}"
        old_start, old_count, new_start, new_count = (
            int(value) if value is not None else 1 for value in hunk.groups()
        )
        start = max(0, old_start - 1)
        assert start >= consumed
        output.extend(remaining[consumed:start])
        assert len(output) == max(0, new_start - 1)
        consumed = start
        emitted = 0
        i += 1
        while i < len(lines) and not lines[i].startswith("@@ "):
            tag, value = lines[i][0], lines[i][1:]
            assert tag in {" ", "-", "+"}
            if tag != "+":
                assert remaining[consumed] == value
                consumed += 1
            if tag != "-":
                output.append(value)
                emitted += 1
            i += 1
        assert consumed - start == old_count and emitted == new_count
    output.extend(remaining[consumed:])
    return ("\n".join(output) + ("\n" if output else "")).encode()


def verify_file_change(artifact, receipt, filename, before, after):
    assert artifact["name"] == filename and artifact["sha256"] == sha256(after)
    assert int(artifact["size"]) == len(after)
    assert receipt["after_hash"] == sha256(after)
    assert artifact["changeType"] == ("created" if before is None else "modified")
    assert (artifact.get("beforeSha256") or "") == ("" if before is None else sha256(before))
    patch = artifact.get("unifiedDiff") or ""
    assert patch == receipt["unified_diff"]
    assert not artifact.get("diffTruncated")
    assert reconstruct_changed_lines(before or b"", patch, filename) == after
    return patch
