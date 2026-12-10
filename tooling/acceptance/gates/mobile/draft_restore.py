"""The Mobile Journey's visible recovery choice and durable-draft Oracle."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from tooling.acceptance.core import DriverError, GateError


OVERLAY = '[data-acceptance-id="recovery-draft-restore"]'
RESTORE = '[data-acceptance-id="recovery-draft-restore-action"]'


def require_retained_drafts(snapshot: Mapping[str, Any], expected: tuple[Any, ...]) -> None:
    drafts = snapshot.get("drafts")
    if not isinstance(drafts, list):
        raise GateError("reliability draft projection is unavailable")

    def identities(rows: Any) -> set[tuple[Any, ...]]:
        return {
            (item.get("kind"), item.get("targetId"), item.get("payloadSha256"))
            for item in rows if isinstance(item, Mapping)
        }

    expected_rows = identities(expected)
    if len(expected_rows) != len(expected) or not expected_rows.issubset(identities(drafts)):
        raise GateError("reliability drafts changed identity")


class DraftRestoration:
    def __init__(
        self, *, wait: Callable[..., Any], visible: Callable[[str], bool],
        click: Callable[[str], None], absent: Callable[[str], bool],
        call_action: Callable[[str], Any],
    ) -> None:
        self.wait = wait
        self.visible = visible
        self.click = click
        self.absent = absent
        self.call_action = call_action

    def _snapshot(self, label: str) -> Mapping[str, Any]:
        def read() -> Mapping[str, Any] | None:
            try:
                value = self.call_action("reliability.snapshot")
            except DriverError as error:
                if "reliabilityScopeUnavailable" in str(error):
                    return None
                raise
            if not isinstance(value, Mapping) or not isinstance(value.get("drafts"), list):
                raise GateError("Retained draft snapshot is incomplete")
            return value

        return self.wait(read, label)

    def restore_visible(self) -> dict[str, Any] | None:
        if not self.visible(OVERLAY):
            return None
        snapshot = self._snapshot("Retained drafts before the visible restore decision")
        return self.restore(tuple(snapshot["drafts"]))

    def restore(self, expected: tuple[Any, ...]) -> dict[str, Any]:
        def pending() -> bool | None:
            snapshot = self.call_action("recovery.snapshot")
            states = snapshot.get("states") if isinstance(snapshot, Mapping) else None
            found = isinstance(states, list) and any(
                isinstance(item, Mapping) and item.get("kind") == "draft-restore-pending"
                for item in states
            )
            return True if found else None

        self.wait(pending, "recovery state draft-restore-pending")
        self.click(RESTORE)
        # Absence is an independent observation. A covered modal is not a closed modal.
        self.wait(lambda: True if self.absent(OVERLAY) else None,
                  "Draft restoration releases the Chat surface")
        snapshot = self._snapshot("Retained drafts after the visible restore decision")
        require_retained_drafts(snapshot, expected)
        return {"action": "restore", "durableDraftsPreserved": True}
