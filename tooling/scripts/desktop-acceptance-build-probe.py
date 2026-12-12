#!/usr/bin/env python3
"""Read-only Desktop build reuse probe (MAT-T1).

Computes the current build-input key and reports whether the verified build
receipt can be reused, without running pnpm/cargo or any product action. It is
the warm half of the cold+warm cost evidence pair used by MAT-T4.

Examples:
  python3 tooling/scripts/desktop-acceptance-build-probe.py --json
  python3 tooling/scripts/desktop-acceptance-build-probe.py --json --expect VERIFIED_BUILD
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.provisioners.desktop_acceptance_build import (  # noqa: E402
    DesktopAcceptanceBuild,
)

EXPECTED_DECISIONS = ("VERIFIED_BUILD", "COLD_BUILD")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=REPO_ROOT)
    parser.add_argument("--json", action="store_true", help="emit a JSON report")
    parser.add_argument(
        "--expect",
        choices=EXPECTED_DECISIONS,
        help="exit 0 only when the observed decision equals this value",
    )
    args = parser.parse_args(argv)

    build = DesktopAcceptanceBuild(args.root)
    try:
        report = build.probe_reuse()
    except Exception as error:  # noqa: BLE001 - CLI boundary must be typed output
        payload = {"ok": False, "errorType": type(error).__name__, "message": str(error)}
        if args.json:
            print(json.dumps(payload, sort_keys=True))
        else:
            print(f"desktop build probe failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 2

    payload = {"ok": True, **report}
    if args.json:
        print(json.dumps(payload, sort_keys=True))
    else:
        print(report["decision"])

    if args.expect is not None and report["decision"] != args.expect:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
