"""Native output capture shared by the existing simulator session owners."""
from __future__ import annotations

import json
import shutil
import subprocess
from collections.abc import Callable, Sequence
from datetime import datetime
from pathlib import Path
from typing import Any

from tooling.acceptance.core import DriverError
from tooling.acceptance.core.redaction import redact_text


def ios_native_output_callbacks(
    *, directory: Path, client_id: str, device: str, application_id: str,
    writer: Any, sensitive_values: Sequence[str] = (),
    execution_guard: Callable[[], float] | None = None,
    capture_guard: Callable[[], None] | None = None,
    cancel_native_io: Callable[[], None] | None = None,
) -> tuple[Callable[[], None], Callable[[], None]]:
    generation = 0
    captured_generation = 0
    launches: dict[int, tuple[Path, str, int]] = {}

    def run(command: Sequence[str], *, timeout: float, **kwargs: Any):
        if execution_guard is not None:
            timeout = min(timeout, execution_guard())
        try:
            return subprocess.run(command, timeout=timeout, **kwargs)
        except subprocess.TimeoutExpired:
            if cancel_native_io is not None:
                cancel_native_io()
            raise
        finally:
            if execution_guard is not None:
                execution_guard()

    def launch() -> None:
        nonlocal generation
        generation += 1
        directory.mkdir(parents=True, exist_ok=True)
        resources = run(
            ("xcrun", "simctl", "getenv", device, "SIMULATOR_SHARED_RESOURCES_DIRECTORY"),
            capture_output=True, text=True, timeout=15, check=False,
        )
        device_root = Path(resources.stdout.strip())
        if resources.returncode or not device_root.is_absolute() or not device_root.is_dir():
            raise DriverError("Owned iOS native output requires the device data directory")
        # simctl interprets output paths inside the simulator filesystem.
        native_directory = device_root / directory.absolute().relative_to("/")
        started = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S")
        result = run(
            (
                "xcrun", "simctl", "launch", "--terminate-running-process",
                f"--stdout={directory / f'{generation}-stdout.log'}",
                f"--stderr={directory / f'{generation}-stderr.log'}",
                device, application_id,
            ),
            capture_output=True, text=True, timeout=30, check=False,
        )
        if result.returncode:
            raise DriverError("Owned iOS native launch failed: " + redact_text(result.stderr or result.stdout))
        process_id = result.stdout.strip().rsplit(": ", 1)[-1]
        if not process_id.isdigit():
            raise DriverError("Owned iOS native launch did not report its process identity")
        launches[generation] = (native_directory, started, int(process_id))

    def capture() -> None:
        nonlocal captured_generation
        if capture_guard is not None:
            capture_guard()
        for index in range(captured_generation + 1, generation + 1):
            if index not in launches:
                continue
            native_directory, started, process_id = launches[index]
            unified_path = directory / f"{index}-unified.log"
            with unified_path.open("w") as destination:
                result = run(
                    (
                        "xcrun", "simctl", "spawn", device, "log", "show",
                        "--style", "compact", "--debug", "--info",
                        "--start", started,
                        "--end", datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S"),
                        "--predicate",
                        f"processID == {process_id} AND subsystem == {json.dumps(application_id)}",
                    ),
                    stdout=destination, stderr=subprocess.PIPE,
                    text=True, timeout=30, check=False,
                )
            if result.returncode:
                raise DriverError("Owned iOS unified log capture failed: " + redact_text(result.stderr))
            paths = {stream: native_directory / f"{index}-{stream}.log"
                     for stream in ("stdout", "stderr")}
            paths["unified"] = unified_path
            for stream, path in paths.items():
                if capture_guard is not None:
                    capture_guard()
                if execution_guard is not None:
                    execution_guard()
                if not path.is_file():
                    raise DriverError(f"Owned iOS native {stream} output is missing")
                with path.open("rb") as source:
                    source.seek(max(0, path.stat().st_size - 8 * 1024 * 1024))
                    value = source.read().decode("utf-8", errors="replace")
                for sensitive in sensitive_values:
                    if sensitive:
                        value = value.replace(sensitive, "<redacted>")
                writer.write_bytes(
                    f"runtime/mobile-simulator/native-output/{client_id}/{index}-{stream}.log",
                    redact_text(value).encode("utf-8"), media_type="text/plain",
                    role=f"mobile-native-{stream}/{client_id}/{index}",
                )
            if capture_guard is not None:
                capture_guard()
            if execution_guard is not None:
                execution_guard()
            writer.write_json(
                f"runtime/mobile-simulator/native-output/{client_id}/{index}-identity.json",
                {"device": device, "applicationId": application_id,
                 "processId": process_id, "started": started},
                role=f"mobile-native-output-identity/{client_id}/{index}",
            )
            shutil.rmtree(native_directory)
        captured_generation = generation

    return launch, capture
