#!/usr/bin/env python3
"""Physical-iOS device identity provisioning for test data mode.

The Station cannot inject a client messaging key: each device generates it on
first login. This driver automates that first login on a *physical* iPhone via
Appium XCUITest + WebDriverAgent (the same driver family as
``mobile_recovery_appium.cjs``).

This module currently provides:
  * ``--check``  : verify device, Appium/XCUITest driver and WDA readiness.
  * ``--login``   : drive the Peers login UI (only when the driver is ready).

It fails closed with a structured, actionable error instead of silently doing
nothing. Until the WDA login selectors are verified against the physical build,
``--login`` returns ``BLOCKED`` with the one-time manual fallback (log in
alice@p.t / 1 in the app).
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass


@dataclass
class CheckResult:
    udid: str
    device_visible: bool
    appium_cli: str | None
    xcuitest_driver: bool
    wda_runner_installed: bool
    ready: bool
    blockers: list[str]


def _run(cmd: list[str], timeout: int = 20) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)


def check_environment(udid: str) -> CheckResult:
    blockers: list[str] = []

    device_visible = False
    devicectl = shutil.which("xcrun")
    if devicectl:
        proc = _run(["xcrun", "devicectl", "list", "devices", "--verbose"])
        device_visible = udid in proc.stdout
        if not device_visible:
            blockers.append(f"device {udid} not visible to devicectl (unlocked/trusted/USB?)")
    else:
        blockers.append("xcrun not found (Xcode command line tools missing)")

    appium_cli = shutil.which("appium")
    if not appium_cli:
        blockers.append("appium CLI not on PATH (install appium + appium-xcuitest-driver)")

    xcuitest = False
    if appium_cli:
        proc = _run(["appium", "driver", "list", "--json"])
        xcuitest = "xcuitest" in proc.stdout.lower()
        if not xcuitest:
            blockers.append("appium-xcuitest-driver not installed")

    wda_installed = False
    if devicectl:
        proc = _run(["xcrun", "devicectl", "device", "info", "apps", "--device", udid])
        wda_installed = "com.peers.touch.acceptance.WebDriverAgentRunner" in proc.stdout
        if not wda_installed:
            blockers.append("WebDriverAgentRunner not installed on device")

    return CheckResult(
        udid=udid,
        device_visible=device_visible,
        appium_cli=appium_cli,
        xcuitest_driver=xcuitest,
        wda_runner_installed=wda_installed,
        ready=bool(device_visible and appium_cli and xcuitest and wda_installed),
        blockers=blockers,
    )


def login(udid: str, station_url: str, account: str, password: str) -> dict:
    check = check_environment(udid)
    if not check.ready:
        return {
            "status": "BLOCKED",
            "reason": "WDA environment not ready",
            "check": asdict(check),
            "manual_fallback": (
                f"On the iPhone open Peers, set Station to {station_url}, "
                f"log in as {account} / {password} (first login creates the device key)."
            ),
        }
    # The UI driving sequence (station field -> login form -> submit -> wait for
    # device registration) is enabled after selector verification on pipi.
    # Do not pretend success: return BLOCKED until that path is exercised.
    return {
        "status": "BLOCKED",
        "reason": "WDA login selectors not yet verified for the physical build",
        "check": asdict(check),
        "manual_fallback": f"Log in {account} / {password} once on the iPhone.",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Provision a physical iOS device identity.")
    parser.add_argument("--udid", required=True)
    parser.add_argument("--station-url", default="")
    parser.add_argument("--account", default="alice@p.t")
    parser.add_argument("--password", default="1")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--login", action="store_true")
    args = parser.parse_args(argv)

    if args.check or not args.login:
        result = asdict(check_environment(args.udid))
        print(json.dumps(result, indent=2))
        return 0 if result["ready"] else 1

    result = login(args.udid, args.station_url, args.account, args.password)
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "OK" else 2


if __name__ == "__main__":
    sys.exit(main())
