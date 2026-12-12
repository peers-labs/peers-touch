---
kind: pitfall
title: Federation lifecycle Gate must expand Find People scope overflow before asserting a chip
status: active
owns:
  - tooling/acceptance/gates/federation/two_station_lifecycle_e2e.py
  - tooling/acceptance/gates/federation/two_station_lifecycle_e2e_test.py
  - apps/desktop/src/components/chat/FindPeopleModal.tsx
related:
  - docs/knowledge/pitfalls/native-social-controls-must-reveal-clipped-targets.md
detected: 2026-12-12
---

# Expand the Find People Federation scope overflow

## Symptom

`federation-two-station-lifecycle-e2e` passed every backend and projection
assertion and opened the Find People modal, then timed out on

```
timed out waiting for alice visible Federation context fed_01M9K...
```

The selector `[data-chat-find-people-federation-id="<id>"]` never matched,
even though `/sub-federation/contexts` returned that federation as `active`
and the two-Station projection had converged.

## Root cause

`FindPeopleModal` renders the federation scope chips in one nowrap row and
collapses the catalog to the first three
(`COLLAPSED_FEDERATION_VISIBLE = 3`). While collapsed, chips beyond the cap
are sliced out of the React tree entirely; they are not merely clipped.
With nine active fedlab federations (the shared `fedlab` domain plus many
gate-created `Release 0.0.1` domains), a newly created federation is fourth
or later and has no DOM node until the `More` toggle
(`[data-chat-find-people-scope-more]`) expands the row
(`data-chat-find-people-scopes-expanded="true"` → `flex-wrap: wrap;
overflow: visible`).

The earlier `Window painting paused` / `visibilityState=hidden` failures
were a separate, already-fixed node_modules symlink contamination (see
`acceptance-desktop-react-boot-crash.md`). Once that was repaired the paint
barrier disappeared and this selector/overflow drift became the real blocker.

## Mitigation

The Gate reveals the overflow exactly as a user would before the strict
visibility wait: `_expand_federation_scopes` clicks `More` only while the
row reports collapsed (idempotent, JS-click fallback for WKWebView), and
`_wait_visible_federation_scope` then applies the unchanged
`is_displayed()` predicate to the exact federation chip. The missing-context
assertion expands the row too, so removal is judged against the full catalog
rather than a chip that was never rendered. The strict chip assertion,
deadlines, screenshot/DOM evidence and governance-control rejection are
unchanged; the fix does not relax visibility or fabricate the context.

A unit test (`test_visible_context_expands_collapsed_scope_overflow`) fails
if the expansion step is removed.

## Recurrence check

When a native Gate waits for a specific `data-chat-find-people-federation-id`
and the API lists the federation as active, first count
`/sub-federation/contexts`. If the count exceeds three, the target is behind
`More`; do not "fix" this by deleting the cap or weakening the visibility
assertion. Run:

```bash
.local/acceptance/python-venv/bin/python3 -m unittest \
  tooling.acceptance.gates.federation.two_station_lifecycle_e2e_test
```

Then run `federation-two-station-lifecycle-e2e` on a clean committed worktree
with both fedlab Stations aligned to that commit; the final
`source_bound_native_cells` check additionally requires
`orchestrator.workspaceDigest == "clean"` and matching Station commits.
