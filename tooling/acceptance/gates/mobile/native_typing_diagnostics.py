"""Bounded supporting observations of the existing Mobile native event path."""
from __future__ import annotations

import base64
import re
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path

from google.protobuf import descriptor_pb2, descriptor_pool, message_factory

from tooling.acceptance.core import DriverError, REPO_ROOT


START = r"""
const key = arguments[0], done = arguments[arguments.length - 1];
const internal = window.__TAURI_INTERNALS__;
if (!internal || typeof internal.invoke !== 'function'
  || typeof internal.transformCallback !== 'function'
  || typeof internal.unregisterCallback !== 'function' || window[key]) {
  done({started: false}); return;
}
const original = internal.invoke;
const records = [];
let overflow = false, bytes = 0;
const record = value => {
  const size = JSON.stringify(value).length;
  if (records.length >= 256 || bytes + size > 2097152) {
    overflow = true; return;
  }
  bytes += size;
  records.push({...value, observedAtMs: Date.now()});
};
const rejection = error => ({
  error: typeof error?.message === 'string' ? error.message : String(error),
  errorCode: typeof error?.code === 'string' ? error.code : null
});
const invoke = function(command, args, ...rest) {
  const input = command === 'messaging_submit_typing' ? args?.input : null;
  const scope = input ? {
    conversationId: input.conversationId, isTyping: input.isTyping
  } : null;
  if (scope) record({kind: 'submit', ...scope});
  let result;
  try { result = original.call(this, command, args, ...rest); }
  catch (error) {
    if (scope) record({kind: 'rejected', ...scope, ...rejection(error)});
    throw error;
  }
  if (scope) result.then(
    value => record({kind: 'submitted', ...scope, submitted: value?.submitted}),
    error => record({kind: 'rejected', ...scope, ...rejection(error)}));
  return result;
};
const state = {records, original, invoke, callback: null,
  snapshot: () => ({records, overflow})};
window[key] = state;
internal.invoke = invoke;
try {
state.callback = internal.transformCallback(event => {
  const payload = event?.payload;
  if (!payload || !['connected', 'chunk', 'closed', 'error'].includes(payload.kind)) return;
  record({kind: 'realtime', streamId: payload.streamId, state: payload.kind,
    chunkBytes: payload.kind === 'chunk' ? payload.chunkBytes : []});
});
original.call(internal, 'plugin:event|listen', {
  event: 'mobile:station-realtime', target: {kind: 'Any'}, handler: state.callback
}).then(eventId => {
  state.eventId = eventId; done({started: true});
}, () => { done({started: false}); });
} catch { done({started: false}); }
"""

STOP = r"""
const key = arguments[0], done = arguments[arguments.length - 1];
const state = window[key], internal = window.__TAURI_INTERNALS__;
if (!state) { done({records: [], overflow: false}); return; }
if (internal?.invoke !== state.invoke) {
  done({cleanupError: 'Typing diagnostic owner changed'}); return;
}
internal.invoke = state.original;
const finish = () => {
  if (state.callback !== null) internal.unregisterCallback(state.callback);
  const snapshot = state.snapshot();
  delete window[key];
  done(snapshot);
};
if (state.eventId === undefined) { finish(); return; }
window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(
  'mobile:station-realtime', state.eventId);
state.original.call(internal, 'plugin:event|unlisten', {
  event: 'mobile:station-realtime', eventId: state.eventId
}).then(finish, () => {
  done({...state.snapshot(), cleanupError: 'Native diagnostic unlisten failed'});
});
"""


@lru_cache(maxsize=1)
def stream_event_type():
    """Compile the current original schema; never duplicate wire field numbers."""
    with tempfile.TemporaryDirectory(prefix="pt-typing-schema-") as directory:
        target = Path(directory) / "event.pb"
        subprocess.run(
            ["protoc", f"--proto_path={REPO_ROOT / 'model'}",
             f"--descriptor_set_out={target}", "domain/realtime/event.proto"],
            check=True, capture_output=True, timeout=10,
        )
        descriptors = descriptor_pb2.FileDescriptorSet.FromString(target.read_bytes())
    pool = descriptor_pool.DescriptorPool()
    for file in descriptors.file:
        pool.Add(file)
    return message_factory.GetMessageClass(
        pool.FindMessageTypeByName("peers_touch.model.realtime.v1.StreamEvent"),
    )


def project_records(snapshot: dict, event_type) -> dict:
    """Retain typing frames and stream metadata, never other event payloads."""
    records, buffers = [], {}
    for row in snapshot["records"]:
        if row.get("kind") != "realtime":
            records.append({key: value for key, value in row.items() if key in {
                "kind", "conversationId", "isTyping", "submitted", "error",
                "errorCode", "observedAtMs",
            }})
            continue
        stream, state = row["streamId"], row["state"]
        records.append({
            "kind": "realtime", "streamId": stream, "state": state,
            "observedAtMs": row["observedAtMs"],
        })
        if state != "chunk":
            buffers.pop(stream, None)
            continue
        buffer = buffers.get(stream, b"") + bytes(row["chunkBytes"])
        chunks = re.split(rb"\r?\n\r?\n", buffer)
        buffers[stream] = chunks.pop()
        for chunk in chunks:
            for line in chunk.splitlines():
                if not line.startswith(b"data:"):
                    continue
                try:
                    event = event_type.FromString(
                        base64.b64decode(line[5:].strip(), validate=True),
                    )
                except Exception as error:
                    records.append({"kind": "decode-error", "errorType": type(error).__name__})
                    continue
                if event.WhichOneof("kind") == "typing":
                    records.append({
                        "kind": "typing-ingress", "streamId": stream,
                        "eventId": event.event_id, "emittedAtMs": event.ts_unix_ms,
                        "observedAtMs": row["observedAtMs"],
                        "conversationId": event.typing.session_ulid,
                        "fromActorPtid": event.typing.from_actor_ptid,
                        "isTyping": event.typing.typing,
                    })
    return {"records": records, "overflow": snapshot["overflow"], "supportingOnly": True}


class NativeTypingDiagnostics:
    """One bounded listener per existing client; no second Station connection."""

    def __init__(self, sessions) -> None:
        self.sessions = sessions
        self.active = []
        self.event_type = None
        self.key = "__pt_native_typing_diagnostics"

    def start(self) -> None:
        self.event_type = stream_event_type()
        for session in self.sessions:
            # Register before the async call so partial startup also closes.
            self.active.append(session)
            result = session.execute_async_script(START, self.key)
            if not isinstance(result, dict) or result.get("started") is not True:
                raise DriverError("Original native typing diagnostics did not start")

    def close(self) -> dict:
        result, failures = {}, []
        for session in reversed(self.active):
            client = str(session.client_id)
            try:
                snapshot = session.execute_async_script(STOP, self.key)
                result[client] = project_records(snapshot, self.event_type)
                if snapshot.get("cleanupError"):
                    failures.append({"client": client, "error": snapshot["cleanupError"]})
            except Exception as error:
                failures.append({"client": client, "errorType": type(error).__name__})
        self.active.clear()
        return {"clients": result, "cleanupFailures": failures, "supportingOnly": True}


def observe_native_typing(*, artifacts, sessions, path: str, exercise):
    """Keep diagnostics on every exit without replacing the primary failure."""
    diagnostic = NativeTypingDiagnostics(sessions)
    primary = None
    try:
        diagnostic.start()
        return exercise()
    except BaseException as error:
        primary = error
        raise
    finally:
        try:
            report = diagnostic.close()
            artifacts.write_json(path, report, role="supporting-native-typing")
            if report["cleanupFailures"]:
                raise DriverError("Original native typing diagnostic cleanup failed")
        except Exception as error:
            if primary is None:
                raise
            primary.add_note(f"Supporting typing diagnostics: {type(error).__name__}")
