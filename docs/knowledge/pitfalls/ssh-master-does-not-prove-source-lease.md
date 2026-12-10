---
kind: pitfall
title: A live SSH master does not prove a live remote source lease
status: active
owns:
  - tooling/acceptance/core/lease.py
  - tooling/acceptance/core/provisioner.py
  - tooling/acceptance/transports/ssh.py
  - tooling/scripts/acceptance-run.py
related:
  - docs/architecture/engineering/acceptance/execution-budget.md
detected: 2026-10-23
---

# A live SSH master does not prove a live remote source lease

## Symptom and cause

Repeated SSH authentication consumed real Native Gate preparation time while
remote Docker inspection itself took about 0.03 seconds. OpenSSH reuse reduced
subsequent operations, but a live multiplex master can outlive its original
lease channel while another borrowed command still runs.

## Mitigation

The existing source lease owns a private ControlMaster with no persistence.
Each operation checks the exact target, socket permissions and actual master
PID, then checks the real remote file lock and recorded lease owner before
running its command. A lost master cannot fall back to a new TCP connection.
Deployments sharing a host must bind their source lease resource explicitly.
Target and resource select one descriptor for both the connection check and
the remote lock guard; an absent or duplicate match cannot borrow a sibling
deployment's socket or owner.
The descriptor also carries the reviewed `deployPath`. All source lock users
resolve that path on the remote host and key the lock by its canonical checkout
path in the SSH user's namespace. Environment names select authority, not
physical exclusion: two environments sharing one checkout must contend, and a
symlink alias must not create a second lock. Lock records retain both the
environment resource and owner, so held-mode sync and borrowed commands cannot
reuse another environment's authority even at the same physical path.
Runner projects only this Environment's descriptors to parent preparation,
ordinary Gate children and cleanup. Borrowers do not release the master.
Runtime descriptors and socket paths are not evidence or repository artifacts.
Forward processes retain separate ownership so terminating a borrower cannot
leave master-owned forwards behind.
Each cleanup callback enters the existing owner connection context again.
After a source lease releases its master, later deployment/restoration children
must observe no descriptor for that released connection. The enclosing caller's
environment is restored after each callback. See the cleanup contract in
`docs/architecture/engineering/acceptance/design.md`.

## How to detect a recurrence

Run bounded `test_source_connection`, `test_profile_lease` and
`test_ssh_transport` regressions. A released or differently owned lock must
prevent the command from executing, even if a socket still exists.
Qualify both assigned targets with actual lock contention, fresh child
inheritance, exact target/owner/PID rejection, deliberate lease loss while a
borrowed channel is active, lock reacquisition and removal of all owned
processes and private socket roots. These transport observations remain
supporting evidence; original Native Gates separately own product proof.
The original cleanup regression must observe a live descriptor in a borrower
child, then no descriptor in the restoration child after source-lease release.
Runner sealing must retain an initial refusal's diagnostic in `primaryFailure`
when a separate cleanup failure makes the aggregate `FAILED/UNPROVEN`.
`test_source_sync_windows` also executes the original checkout script against a
real process-held lock: a second environment and a path alias must fail before
Git or file mutation. Persistent release by a sibling environment must leave
the original lock held; distinct checkouts remain independently available.
