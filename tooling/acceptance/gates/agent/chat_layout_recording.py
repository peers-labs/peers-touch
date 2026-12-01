"""Bounded screen recording owned by the original layout Scenario."""

from __future__ import annotations

import base64
from contextlib import contextmanager
import hashlib
from io import BytesIO
import json
from typing import Any, Iterator
import zipfile

from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require
from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner


RECORDER = """
import json, os, pathlib, signal, subprocess, sys, time
root = pathlib.Path(sys.argv[1])
running = True
def stop(*_):
    global running
    running = False
signal.signal(signal.SIGTERM, stop)
frames = []
started = time.monotonic()
try:
    while running and time.monotonic() - started < 240:
        path = root / ('frame-%04d.png' % len(frames))
        subprocess.run(['scrot', '--overwrite', str(path)], check=True, timeout=5)
        frames.append({'file': path.name, 'at': time.monotonic() - started})
        if len(frames) == 1:
            (root / 'ready').write_text('ready')
        time.sleep(.25)
    (root / 'frames.json').write_text(json.dumps(frames))
except Exception as error:
    (root / 'error').write_text(str(error))
"""

CONTROL = """
import base64, json, os, pathlib, select, shutil, signal, subprocess, sys, time, zipfile
from io import BytesIO
root = pathlib.Path('/workspace/run') / sys.argv[1]
if sys.argv[2] == 'start':
    root.mkdir(exist_ok=False)
    (root / 'recorder.py').write_text(sys.stdin.read())
    with (root / 'recorder.log').open('w') as log:
        child = subprocess.Popen(['python3', str(root / 'recorder.py'), str(root)],
          stdout=log, stderr=log, start_new_session=True)
    (root / 'pid').write_text(str(child.pid))
    for _ in range(50):
        if (root / 'ready').exists():
            print(json.dumps({'started': True}))
            raise SystemExit(0)
        if child.poll() is not None:
            raise RuntimeError((root / 'recorder.log').read_text())
        time.sleep(.1)
    child.terminate()
    child.wait(timeout=10)
    raise RuntimeError('Native recording did not become ready')
pid = int((root / 'pid').read_text())
process = pathlib.Path('/proc') / str(pid)
if process.exists():
    args = (process / 'cmdline').read_bytes().split(b'\\0')
    if str(root / 'recorder.py').encode() not in args:
        raise RuntimeError('Recorder process identity changed')
    descriptor = os.pidfd_open(pid)
    try:
        signal.pidfd_send_signal(descriptor, signal.SIGTERM)
        if not select.select([descriptor], [], [], 15)[0]:
            raise RuntimeError('Owned recorder did not stop')
    finally:
        os.close(descriptor)
if (root / 'error').exists():
    raise RuntimeError((root / 'error').read_text())
frames = json.loads((root / 'frames.json').read_text())
if len(frames) < 2:
    raise RuntimeError('Native recording has fewer than two frames')
archive = BytesIO()
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_STORED) as output:
    output.write(root / 'frames.json', 'frames.json')
    for frame in frames:
        output.write(root / frame['file'], frame['file'])
print(base64.b64encode(archive.getvalue()).decode())
shutil.rmtree(root)
"""


@contextmanager
def record_layout(runner: AgentNativeJourney) -> Iterator[dict[str, Any]]:
    """Sample actual isolated desktop pixels; frame timing uses its own probe."""
    require(runner.runtime_binding is not None
            and runner.runtime_binding.cell_id == "desktop-linux-native",
            "Layout recording requires its isolated Native cell")
    cell = NativeDesktopLinuxProvisioner()
    state = json.loads(cell.state_path.read_text())
    require(state["sourceCommit"] == runner.runtime_manifest["source"]["commit"],
            "Layout recording source differs from its Native cell")
    token = hashlib.sha256(runner.runtime_manifest["runId"].encode()).hexdigest()[:16]
    root = f"layout-recording-{token}"

    def control(action: str, *, body: str = "") -> str:
        return cell.transport.run_argv(
            ("docker", "exec", "-i", "-e", f"DISPLAY={cell.profile.display}",
             state["containerName"], "python3", "-c", CONTROL, root, action),
            input_text=body, timeout=60, check=True,
        ).stdout.strip()

    control("start", body=RECORDER)
    recording: dict[str, Any] = {"evidenceRole": "supporting-native-interaction-recording"}
    runner.dom_evidence["layoutRecording"] = dict(recording)
    try:
        yield recording
    finally:
        from PIL import Image

        data = base64.b64decode(control("stop"), validate=True)
        with zipfile.ZipFile(BytesIO(data)) as archive:
            frames = json.loads(archive.read("frames.json"))
            images = []
            for frame in frames:
                with Image.open(BytesIO(archive.read(frame["file"]))) as image:
                    image.thumbnail((960, 540))
                    images.append(image.convert("P", palette=Image.Palette.ADAPTIVE))
        durations = [max(10, round((b["at"] - a["at"]) * 1000))
                     for a, b in zip(frames, frames[1:])] + [250]
        output = BytesIO()
        images[0].save(output, format="GIF", save_all=True, append_images=images[1:],
                       duration=durations, loop=0)
        recording.update({"frameCount": len(frames), "durationSeconds": frames[-1]["at"],
                          "sampleIntervalSeconds": .25, "stopped": True})
        runner.dom_evidence["layoutRecording"].update(recording)
        # Raw bytes stay out of JSON diagnostics and are consumed by ArtifactSession.
        recording["content"] = output.getvalue()
