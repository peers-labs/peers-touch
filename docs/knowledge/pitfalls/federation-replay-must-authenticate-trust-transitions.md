---
kind: pitfall
title: Federation replay must authenticate trust transitions
status: active
owns:
  - apps/station/app/subserver/federation/
  - model/domain/federation/federation_ledger.proto
related:
  - ../../architecture/domains/federation/hardening.md
  - ../../architecture/domains/federation/wire-protocol.md
detected: 2026-12-07
owner: Federation
review-cadence: on-change
---

# Federation replay must authenticate trust transitions

## Symptom

Replay checked only sequence and predecessor, decoded canonical payloads as
ordinary protobuf and ignored decoding errors. Remote validation pinned creator
keys forever and did not bind the claimed Actor to the genesis Actor. A
Sequencer change retained the event's old signer in the replay projection.
Sync also swallowed cursor writes and treated partial pages as healthy;
overlapping deliveries republished already committed events.

## Root cause

Application ingress and domain replay maintained separate verification rules.
Projection mutations supplied by callers formed another writable truth.
Sequencer identity was absent from the transaction's head predicate.
Bootstrap also wrote a synthetic ordinary-member role over a ledger admin,
and unauthenticated duplicate envelopes could freeze Federation lifecycle.

## Mitigation

`domain.LedgerVerifier` verifies typed encoding, identity, hashes, three
signatures and policy before applying each event. The repository uses it under
the Federation row lock and derives every membership/authority projection.
Handover commits successor trust, head and owner roles atomically. Founder
metadata is never used to select the current signer.

Bootstrap must match the resolved current Station identity and require that key
to sign the head. Merely nominating a known public key in an attacker-signed
handover cannot establish trust for a new replica.
The transaction returns whether it inserted an event, so duplicate publication
does not depend on a pre-commit existence check. Polling resumes from durable
head, retains partial progress after failure, compares the observed remote hash
to the committed prefix, and routes each tick through current authority.

Role projection, local recipients, authenticated historical conflict handling
and bounded incremental verification follow the owner and transaction rules in
[hardening.md](../../architecture/domains/federation/hardening.md#账本投影与增量提交).
Do not restore a direct bootstrap role write, a sync-to-Federation status write,
or a cache populated before transaction success.

## How to detect a recurrence

```sh
go -C apps/station/app test ./subserver/federation/... \
  -run 'TestVerifiedReplay|TestSequencerHandover|TestSync|TestBootstrapPreserves|TestLedgerWarm|TestLedgerConflicts' -race -timeout=180s
```

These checks use real Ed25519 keys and temporary SQLite repositories. They
reject tampered and re-signed false claims, check successor continuation and
old-writer rejection, inject a transactional role failure, and race handovers.
They do not prove network or installed-client behavior.
Sync checks inject transport interruption, malformed/overlapping pages,
transaction/cursor/publication errors and concurrent duplicate delivery using
real signed events and temporary databases.
