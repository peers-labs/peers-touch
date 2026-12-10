#!/usr/bin/python3
"""Independent finite pipe receiver; no OS application or input is accessed."""
import json
import os
from pathlib import Path
import sys

root = Path(__file__).parent
(root / "pid").write_text(str(os.getpid()))
for line in sys.stdin:
    request = json.loads(line)
    operation = request["operation"]
    response = {
        "protocol_version": request["protocol_version"],
        "request_id": request["request_id"],
        "generation": request["generation"],
        "ok": True,
        "completion": "completed",
    }
    if operation == "initialize":
        response["result"] = {
            "ready": True, "pid": os.getpid(),
            "host_bundle_id": request["arguments"]["host_bundle_id"],
        }
    elif operation == "bind_session":
        response["result"] = {"session_handle": "executor-fixture-session"}
    elif operation == "call":
        assert request["session_handle"] == "executor-fixture-session"
        with (root / "calls.jsonl").open("a") as output:
            output.write(json.dumps(request) + "\n")
            output.flush()
            os.fsync(output.fileno())
        if request["name"] == "list_windows":
            response["result"] = {
                "isError": False, "content": [],
                "structuredContent": {"windows": [{
                    "pid": os.getpid(), "window_id": 17,
                    "app_name": "Pipe fixture", "title": "Original task window",
                }]},
            }
        else:
            assert request["name"] in ("list_apps", "type_text")
            response.update(
                ok=False, completion="unknown",
                error_code="fixture_completion_unknown",
                error="The original pipe received the call; its outcome is unknown.",
            )
    elif operation == "shutdown":
        response["result"] = {}
    else:
        raise RuntimeError(f"Unexpected fixture operation: {operation}")
    print(json.dumps(response), flush=True)
    if operation == "shutdown":
        break
