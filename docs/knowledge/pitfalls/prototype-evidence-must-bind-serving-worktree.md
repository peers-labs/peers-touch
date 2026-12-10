---
kind: pitfall
title: Prototype evidence must bind the serving worktree before interaction
status: active
owns:
  - tooling/scripts/ui-system/evaluate-specimens.mjs
  - tooling/scripts/ui-system/suites/
  - tooling/make/prototypes.mk
  - packages/prototypes/portal/
  - .trae/environments/run.json
related:
  - docs/knowledge/playbooks/ui-primitive-promotion.md
  - docs/knowledge/invariants/worktree-observation-is-diagnostic.md
detected: 2026-11-07
updated: 2026-12-06
owner: Client Platform / UI System
review-cadence: on-change
---

# Prototype evidence must bind the serving worktree before interaction

## Symptom and root cause

The Portal at `localhost` can listen on IPv6 while another worktree owns the
same port on IPv4. A probe targeting `127.0.0.1` then exercises the other
worktree. Reading current local files for evidence digests does not establish
which code the browser actually rendered.

The same ambiguity occurs across machines. A remote Linux Shell and the
recipient's Mac browser resolve `localhost` in different network namespaces.
The Mobile Agent handoff used Linux `localhost:3201` evidence while the same
URL in the recipient browser served `work/peers-android-next` with only three
primary tabs. The edited `feat/peers-agent` source had four tabs; its local
screenshots did not prove recipient visibility.

The original probe recorded `branchMentioned=false` but enforced it only
through an optional environment variable, after all scenarios. Unrelated
menus, media and geometry were consequently reported as implementation failures.

## Current owner and mitigation

`evaluate-specimens.mjs` probes the original Portal before any interaction.
The Portal suites set `specimen.requireWorktreeIdentity=true`; both the branch
and the Portal's full serving-worktree title must match the evidence worktree.
A mismatch produces a failed service gate and executes no scenarios or craft
checks. The environment variable may strengthen another suite, but cannot
disable an explicitly required binding.

Use `make -w run-prototype VITE_PROTOTYPE_PORT=<isolated-port>` and the URL
actually printed by the canonical owner. Check the exact listening process
when localhost aliases produce different observations. Preserve other-worktree
servers. Portal evidence remains presentation observation, never Native proof.

For remote-workspace delivery, identify the actual recipient browser first.
Use the authorized launcher's network listener or an explicitly established
forward, then open that exact URL in the recipient browser. Its rendered
serving root and branch must match the selected source worktree before
checking the page. A local HTTP probe is startup evidence only. Do not infer
recipient reachability from a port number, a localhost screenshot, or an
edited file. Do not replace another machine's or worktree's running Portal.
Use runtime-discovered network addresses; do not hardcode a temporary VM
address as shared product configuration.

## How to detect a recurrence

- Run the selected original Portal suite against the current isolated service;
  source root and branch must match before its scenarios run.
- Point the same selection at a controlled different-worktree service. Expect
  `service.branch-identity` or `service.worktree-identity`, nonzero exit and an
  empty scenario list. Never interpret that failed run as UI regression evidence.
- A changed source or required binding invalidates the affected evidence.
- In the recipient browser, inspect `location.href`, the Portal serving
  worktree, and the requested feature's rendered controls. For Mobile Agent,
  the tab labels must be `消息 / 动态 / Agent / 我的` and the directory must
  expose accessible Agent rows. Record failed click/screenshot tooling
  separately; reading the controls does not prove an executed interaction.
