"""Prepare private Social through the real Mobile recovery commit path."""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping
from typing import Any

from tooling.acceptance.core import GateError


def prepare_mobile_backup(
    call_action: Callable[[str], Any],
    *,
    timeout_seconds: float = 120.0,
) -> dict[str, int | str]:
    """Only the native confirmation provider is a fixture; re-read live inventory."""
    deadline = time.monotonic() + timeout_seconds
    expected: tuple[str, int] | None = None
    while True:
        backup = call_action("recovery.backup.fixture.prepare")
        if not isinstance(backup, Mapping) or backup.get("state") not in {
            "ready",
            "pending_confirmation",
            "pending_keys",
        }:
            raise GateError("Mobile backup fixture did not retain a valid revision")
        revision = backup.get("revisionId")
        epoch = backup.get("recoveryEpoch")
        if not isinstance(revision, str) or not revision or not _positive_int(epoch):
            raise GateError("Mobile backup returned no revision or recovery epoch")
        if expected is not None and (revision, epoch) != expected:
            raise GateError("Mobile backup changed revision during retry")
        expected = (revision, epoch)
        if backup["state"] == "ready":
            break
        if time.monotonic() >= deadline:
            raise GateError("Mobile backup receipt and PreKey maintenance did not settle")
        time.sleep(0.5)

    inventory = call_action("recovery.backup.inventory")
    if (
        not isinstance(inventory, Mapping)
        or inventory.get("revisionId") != revision
        or not _positive_int(inventory.get("recoveryEpoch"))
        or inventory.get("recoveryEpoch") != epoch
    ):
        raise GateError("Mobile live recovery inventory does not match the committed revision")
    endpoint = inventory.get("endpointPrekeysAvailable")
    recovery = inventory.get("recoveryPrekeysAvailable")
    if not (_positive_int(endpoint) and _positive_int(recovery)):
        raise GateError("Mobile live Content PreKey inventory is empty")
    return {
        "revisionId": revision,
        "recoveryEpoch": epoch,
        "endpointPrekeysAvailable": endpoint,
        "recoveryPrekeysAvailable": recovery,
    }


def _positive_int(value: Any) -> bool:
    return type(value) is int and value > 0
