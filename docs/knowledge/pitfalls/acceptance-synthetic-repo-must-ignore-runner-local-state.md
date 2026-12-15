---
kind: pitfall
title: Synthetic acceptance repos must ignore runner-owned .local state
status: active
owns:
  - tooling/scripts/acceptance-run-test.py
  - tooling/scripts/acceptance-run.py
  - tooling/acceptance/core/attestation.py
  - tooling/acceptance/core/evidence_store.py
referenced-by:
  - docs/knowledge/README.md
related:
  - docs/architecture/engineering/acceptance/design.md
  - docs/architecture/engineering/acceptance/decisions.md
  - docs/knowledge/invariants/acceptance-scope-is-runner-owned.md
detected: 2026-12-13
owner: Architecture Team
review-cadence: on-change
---

# Synthetic acceptance repos must ignore runner-owned .local state

## Symptom

The subprocess `IncrementalEntryTests` were red on a clean HEAD with failures
that looked environmental:

```text
Acceptance evidence initialization failed: ExecutionBudgetError:
E2E source changed after preparation
```

The same run also produced:

```text
TypeError: expected str, bytes or os.PathLike object, not NoneType
  at acceptance-plan.py changed_paths -> subprocess.run(["git","diff",... None])
```

and intermittent macOS teardown errors removing the temporary repo's `.git`.

The E2E drift was intermittent across tests but deterministic within one test:
the preflight `source.workspaceDigest` differed from the locked snapshot, while
`commit` was identical and `git status --porcelain` showed only the test's
intended modified file.

## Root cause

`source_workspace_digest` hashes `git diff HEAD` plus the bytes of every
untracked, non-ignored file. The Runner writes a transient per-run request lock
under `<worktree>/.local/acceptance/execution-sessions/<runId>/request.lock`
(`EvidenceStore` worktree `.local/acceptance/execution-sessions`).

In the canonical worktree `.gitignore` already contains `.local/`, so that lock
is excluded and the digest is stable. The synthetic repositories built by
`IncrementalEntryTests.setUp` wrote a `.gitignore` containing only
`*.executed`, so the runner lock was an untracked file that appeared between the
preflight snapshot and the locked-source snapshot. Its presence/absence flipped
`workspaceDigest`, and the fail-closed `revalidate_preflight` correctly rejected
the run as source drift. The guard was right; the fixture did not mirror the
real worktree's ignore contract.

The separate `TypeError` was a genuine defaulting bug in the new scope path:
bare invocation left `args.diff_range=None`, and the scope branch called
`planner.changed_paths(None)` instead of the planner path's `diff_range or
"HEAD"` default, embedding `None` in a `git` argv.

## Mitigation

### What was done in code

- `IncrementalEntryTests` synthetic `.gitignore` now writes
  `*.executed\n.local/\n`, matching the canonical worktree ignore set.
- The scope path defaults the diff range to `HEAD`:
  `planner.changed_paths(args.diff_range or "HEAD")`.
- An implicit empty impact (clean tree / docs-only / unrelated path) emits the
  existing `selection: status=skipped` record and exits 0; explicit selectors
  and product paths without a Registry mapping stay fail-closed.
- `--gate` in an explicit `--changed-file/--range` run is validated against the
  impact selection plus declared prerequisites, so it can only narrow, never
  expand, the diff.

### What guards against regression

- `IncrementalEntryTests` (11 tests) exercises real Planner + Runner subprocesses
  in disposable git repos, including `test_empty_diff_allocates_no_evidence_or_gate`
  and `test_unmapped_docs_change_is_benign_skip`.
- `PreviewRuntimeCellTests` pins dry-run cell projection without weakening the
  fail-closed `select_runtime_cell`.
- Full `tooling/scripts/acceptance-run-test.py` is green (122 passed).

## How to detect a recurrence

Run:

```bash
python3 -m pytest -q tooling/scripts/acceptance-run-test.py::IncrementalEntryTests
```

If a synthetic-repo test reports `E2E source changed after preparation` with the
same commit, inspect the digest inputs:

```bash
git -C <tmp-repo> status --porcelain -uall
```

Any runner-owned path under `.local/` that is not ignored in the fixture
`.gitignore` is a fixture-fidelity bug, not source drift. When adding new
runner-written worktree-local state, ensure it is covered by the canonical
`.gitignore` and by the synthetic fixture ignore list.

For the `TypeError`, confirm every `changed_paths(...)` call passes a non-None
range (`HEAD` is the default).

## Crosswalks

- See invariant [`acceptance-scope-is-runner-owned`](../invariants/acceptance-scope-is-runner-owned.md)
  for Runner-owned selection and fail-closed source binding.
- The workspace digest is intentionally strict: it must keep hashing untracked
  non-ignored files; do not weaken `source_workspace_digest` to hide the lock.
  Fix the ignore boundary instead.
