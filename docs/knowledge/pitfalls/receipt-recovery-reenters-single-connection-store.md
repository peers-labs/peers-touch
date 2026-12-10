---
kind: pitfall
title: Receipt recovery must reuse its authority transaction
status: active
owns:
  - apps/station/app/subserver/agent/service/receipt_recovery_service.go
  - apps/station/app/subserver/agent/service/receipt_recovery_persistence_test.go
  - apps/station/app/subserver/agent/service/client_capability_proof_service.go
  - apps/station/app/subserver/agent/service/client_capability_proof_service_test.go
  - apps/station/frame/touch/actor/device_signing_key_store.go
  - apps/station/frame/touch/actor/device_signing_key_transaction_test.go
referenced-by: []
related:
  - ../../architecture/domains/agent/modern-chat-agent/design.md
  - continuation-recovery-locks-settled-history.md
owner: Agent
detected: 2026-12-06
review-cadence: on-change
---

# Receipt recovery must reuse its authority transaction

## Symptom

The original Linux CLI Journey completed its real Review and restarted the
native client. Login and initial Agent reads succeeded. A signed terminal
receipt recovery then stopped returning; Conversation, Agent and Dashboard
reads timed out, and background database sweeps exceeded their deadlines.

## Root cause

`SubmitRecoveryReceipt` held a transaction on the original Station database
while `DeviceStore.ResolveSigningKey` requested another connection from that
same pool. The native SQLite owner deduplicates named aliases and limits the
pool to one connection. The recovery transaction therefore waited for itself.
The earlier in-memory signing-key resolver did not exercise persistence.

## Mitigation

The original DeviceStore exposes a transaction-scoped read of its existing
verified key authority. It validates an active transaction and the original
pool identity, then retains the key's read lock until the terminal result and
one-time acknowledgement commit. The receipt coordinator uses that read
instead of acquiring another connection. Key revocation, rotation and
verification checks remain in the same settlement boundary.

The public-fixture regression runs the original recovery coordinator with the
real DeviceStore and a one-connection database. It checks settlement without
pool waiting, identical replay and subsequent Conversation reads. Additional
cases reject revoked, rotated, unverified and malformed keys without a result
or consumed nonce. Actor owner tests verify current transactional revocation,
rollback and rejection of invalid or unrelated transaction handles.

## How to detect a recurrence

From `apps/station/app`:

```bash
go test ./subserver/agent/service -run 'TestRecoveryReceipt|TestToolDispatchServiceSubmitRecoveryReceipt' -count=1
```

From `apps/station/frame`:

```bash
go test ./touch/actor -run 'TestDeviceSigningKeyTransaction' -count=1
```

For product behavior, repeat the original
`agent-cli-provider-primary-native-e2e` Journey through the shared runner.
Preserve its native restart, restored history, cancellation, credential
revocation and cleanup assertions. Source tests alone are not product proof.

## Crosswalks

MCA-D19A and design rule 7 retain the original recovery credential, result and
continuation authority. No JWT or caller-supplied public key replaces that
authority.
