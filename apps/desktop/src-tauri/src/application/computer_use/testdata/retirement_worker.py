#!/usr/bin/python3
"""Finite pipe-only fixture: acknowledge setup, never acknowledge shutdown."""
import json
import os
from pathlib import Path
import sys
import time

Path(__file__).with_name("pid").write_text(str(os.getpid()))
for line in sys.stdin:
    request = json.loads(line)
    operation = request["operation"]
    if operation == "shutdown":
        time.sleep(5)
        break
    if operation == "initialize":
        result = {
            "ready": True,
            "pid": os.getpid(),
            "host_bundle_id": request["arguments"]["host_bundle_id"],
        }
    elif operation == "bind_session":
        result = {"session_handle": "fixture-session"}
    else:
        raise RuntimeError(f"Unexpected fixture operation: {operation}")
    print(json.dumps({
        "protocol_version": request["protocol_version"],
        "request_id": request["request_id"],
        "generation": request["generation"],
        "ok": True,
        "completion": "completed",
        "result": result,
    }), flush=True)
