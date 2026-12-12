#!/usr/bin/env python3
"""Composition root for the single-Station same-Station Direct Chat Gate.

Both Native clients bind the one reviewed Station profile. The Station derives
the Direct Local scope from the matching Home Stations, so no Federation
context is selected or sent by either client.
"""

from __future__ import annotations

import os

from tooling.acceptance.core import AcceptanceGate, GateError
from tooling.acceptance.drivers.native import resolve_native_desktop_runtime
from tooling.acceptance.gates.chat.detail_panel_boundary import (
    DIRECT_DETAIL_BOUNDARY_ASSERTIONS,
    prove_detail_panel_boundary,
)
from tooling.acceptance.gates.chat.native_two_client_runner import (
    SINGLE_STATION_GATE_ID,
    NativeTwoClientGate,
    runtime_manifest,
)


class NativeSingleStationTwoClientEntrypoint(NativeTwoClientGate):
    """Run the Direct two-client journey against one same-Station profile."""

    gate_id = SINGLE_STATION_GATE_ID

    def __init__(self) -> None:
        cell_id = os.environ.get("PT_ACCEPTANCE_RUNTIME_CELL", "").strip()
        if not cell_id:
            raise GateError("PT_ACCEPTANCE_RUNTIME_CELL is required")
        manifest, actor_manifest = runtime_manifest(SINGLE_STATION_GATE_ID)
        source = manifest.get("source")
        source_commit = str(
            source.get("commit") if isinstance(source, dict) else ""
        )
        if not source_commit:
            raise GateError("runtime manifest source commit is required")
        runtime_binding = resolve_native_desktop_runtime(
            cell_id,
            gate_id=SINGLE_STATION_GATE_ID,
            source_commit=source_commit,
        )
        runtime_binding.set_runtime_manifest(manifest)
        super().__init__(
            manifest=manifest,
            actor_manifest=actor_manifest,
            runtime_binding=runtime_binding,
            gate_id=SINGLE_STATION_GATE_ID,
        )

    def configure_station_access(self, client, actor):
        from tooling.acceptance.gates.chat.drawer_layout import prove_auth_surface

        self.report.runtime.setdefault("authSurfaces", {})[actor] = prove_auth_surface(self, client, actor)
        return super().configure_station_access(client, actor)

    def prove_additional_journey_assertions(self) -> None:
        from tooling.acceptance.gates.chat.drawer_layout import prove_profile_layout

        prove_profile_layout(self)

        samples = self.step(
            "direct.details_boundary",
            lambda: prove_detail_panel_boundary(
                self, self.clients["alice"], kind="direct",
            ),
            "alice",
        )
        evidence = {
            "tooling/acceptance/gates/chat/native_single_station_two_client_entry.py"
            "#NativeSingleStationTwoClientEntrypoint.prove_additional_journey_assertions": {
                "passed": True, "evidenceClass": "UI",
                "assertionName": "direct_details_reopened_pixels",
                "artifactRefs": [sample["screenshot"] for sample in samples.values()],
            },
        }
        for name in DIRECT_DETAIL_BOUNDARY_ASSERTIONS:
            state = "reopened" if "_reopened_" in name else "opened"
            evidence[
                "tooling/acceptance/gates/chat/detail_panel_boundary.py"
                f"#DIRECT_DETAIL_BOUNDARY_ASSERTIONS:{name}"
            ] = {
                "passed": True, "evidenceClass": "UI", "assertionName": name,
                "artifactRefs": [samples[state]["screenshot"]],
            }
        self.report.runtime["requirementEvidence"] = evidence


def main() -> int:
    gate: AcceptanceGate = NativeSingleStationTwoClientEntrypoint()
    return gate.execute()


if __name__ == "__main__":
    raise SystemExit(main())
