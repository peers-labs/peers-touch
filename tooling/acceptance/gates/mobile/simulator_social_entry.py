"""CLI entry for the Mobile native Social and Chat suite."""

import argparse
import shlex
import subprocess

from tooling.acceptance.core import REPO_ROOT

from tooling.acceptance.gates.mobile.simulator_social_e2e import (
    SCENARIO_GATES,
    SimulatorSocialGate,
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", choices=sorted(SCENARIO_GATES), required=True)
    parser.add_argument("--check-command", action="append", default=[])
    args = parser.parse_args()
    for command in args.check_command:
        completed = subprocess.run(shlex.split(command), cwd=REPO_ROOT)
        if completed.returncode:
            return completed.returncode
    return SimulatorSocialGate(args.scenario).execute()


if __name__ == "__main__":
    raise SystemExit(main())
