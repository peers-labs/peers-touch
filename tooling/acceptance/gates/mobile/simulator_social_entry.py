"""CLI entry for the Mobile native Social and Chat suite."""

import argparse

from tooling.acceptance.gates.mobile.simulator_social_e2e import (
    SCENARIO_GATES,
    SimulatorSocialGate,
)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", choices=sorted(SCENARIO_GATES), required=True)
    return SimulatorSocialGate(parser.parse_args().scenario).execute()


if __name__ == "__main__":
    raise SystemExit(main())
