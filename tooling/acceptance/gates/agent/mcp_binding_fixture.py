"""Run a local MCP Development fixture with one harmless, gated read tool."""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import re
import sys
import time
import struct
import wave
import zlib


SAMPLE_AUDIO_DURATION_SECONDS = 12


def sample_resources(marker: str) -> list[dict[str, object]]:
    """Inert original bytes returned by the one existing fixture tool."""
    def chunk(kind: bytes, value: bytes) -> bytes:
        return struct.pack(">I", len(value)) + kind + value + struct.pack(">I", zlib.crc32(kind + value))

    png = b"\x89PNG\r\n\x1a\n" + chunk(
        b"IHDR", struct.pack(">IIBBBBB", 24, 24, 8, 2, 0, 0, 0),
    ) + chunk(b"IDAT", zlib.compress((b"\0" + b"\x24\x8f\xba" * 24) * 24)) + chunk(b"IEND", b"")
    audio = io.BytesIO()
    with wave.open(audio, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(8000)
        writer.writeframes(b"\0\0" * (8000 * SAMPLE_AUDIO_DURATION_SECONDS))
    return [
        {"name": "mcp-content-2.json", "mime": "application/json",
         "bytes": json.dumps({"label": f"maple-{marker}", "count": 2}, separators=(",", ":")).encode()},
        {"name": "mcp-content-3.csv", "mime": "text/csv",
         "bytes": f'label,count\r\n"maple,{marker}",2\r\n'.encode()},
        {"name": "mcp-content-4.png", "mime": "image/png", "bytes": png},
        {"name": "mcp-content-5.wav", "mime": "audio/wav", "bytes": audio.getvalue()},
    ]


def sample_contents(marker: str) -> list[dict[str, object]]:
    resources = sample_resources(marker)
    contents = [{"type": "text", "text": f"Label: maple-{marker}"}]
    for resource in resources:
        mime, body = resource["mime"], resource["bytes"]
        if mime in {"application/json", "text/csv"}:
            contents.append({"type": "resource", "resource": {
                "uri": f"fixture://{marker}/{resource['name']}", "mimeType": mime, "text": body.decode(),
            }})
        else:
            contents.append({"type": "image" if mime == "image/png" else "audio",
                             "mimeType": mime, "data": base64.b64encode(body).decode()})
    contents.append({"type": "resource_link", "name": "inert catalogue link",
                     "uri": f"https://catalogue.invalid/{marker}"})
    return contents


def main() -> None:
    root = Path(sys.argv[1])
    marker = sys.argv[2]
    if not re.fullmatch("[a-f0-9]{12}", marker):
        raise ValueError("invalid fixture marker")
    tool_name = "read_sample_label"
    count_path = root / "u20-calls.jsonl"
    for line in sys.stdin:
        request = json.loads(line)
        if "id" not in request:
            continue
        method, params = request.get("method"), request.get("params") or {}
        response = {"jsonrpc": "2.0", "id": request["id"]}
        if method == "initialize":
            response["result"] = {
                "protocolVersion": "2024-11-05", "capabilities": {"tools": {}},
                "serverInfo": {"name": "U20 sample catalogue", "version": "1"},
            }
        elif method == "tools/list":
            response["result"] = {"tools": [{
                "name": tool_name, "description": "Read the label of an inert sample.",
                "inputSchema": {
                    "type": "object", "required": ["sample"],
                    "properties": {"sample": {"type": "string", "enum": [marker]}},
                    "additionalProperties": False,
                },
            }]}
        elif method == "tools/call" and params.get("name") == tool_name:
            sample = params.get("arguments", {}).get("sample")
            if sample != marker:
                response["error"] = {"code": -32602, "message": "Unexpected sample"}
            else:
                with count_path.open("a", encoding="utf-8") as log:
                    log.write(json.dumps({"name": tool_name, "sample": sample,
                                          "startedAtNs": time.time_ns()}) + "\n")
                expires = time.monotonic() + 60
                while not (root / "u20-release").exists() and time.monotonic() < expires:
                    time.sleep(0.05)
                if not (root / "u20-release").exists():
                    response["error"] = {"code": -32000, "message": "Fixture wait expired"}
                else:
                    response["result"] = {"content": sample_contents(marker)}
        else:
            response["error"] = {"code": -32601, "message": "Unsupported MCP method"}
        print(json.dumps(response), flush=True)


if __name__ == "__main__":
    main()
