# Federation Wire Protocol Specification

> Status: active · Version: v2 · Updated: 2026-12-07
> Governing decisions: FH-D01–FH-D06 in [decisions.md](decisions.md).

## 1. Scope

This specification describes the implemented governance ledger, trust transfer
and sync contracts. Field numbers and message types have one owner:
[`model/domain/federation`](../../../../model/domain/federation/).
Generated Go, Desktop and Mobile bindings mirror those schemas.
This document defines their semantics without maintaining another set of proto
declarations. Push Gateway, snapshots, automatic elections and external crate
publication are outside this change.

## 2. Identifier Formats

Federation and ledger event IDs use `fed_` and `evt_` plus a 26-character ULID.
The Station identity generator owns their construction, including locked
monotonic entropy for concurrent callers. Governance actors are identified by
`actor_ptid`; Station peer IDs and Actor handles are distinct fields. They must
match the currently authenticated ledger authority.

## 3. Hash & Canonical Serialization

### 3.1 Hash Algorithm

`event_hash`, `payload_hash`, `prev_hash` and `genesis_hash` are 32-byte SHA-256
values. The genesis predecessor is 32 zero bytes, and its sequence is zero.
The stored genesis hash is the genesis event hash.

### 3.2 Canonical Proto Serialization

`frame/core/signedlog.Canonical` owns production Go encoding, and `Decode`
requires an exact canonical wire representation:

1. Fields are encoded in ascending field-number order.
2. Unknown fields are rejected recursively, and map fields are forbidden.
3. Proto3 implicit scalar defaults are omitted; explicit presence is retained.
4. Varints use their shortest representation; singular fields appear once.
5. Alternative ordering, duplicate fields and explicit implicit defaults are rejected.
6. A complete signed message and each typed payload are limited to 1 MiB.

The seven independent vectors in
[`model/conformance/federation`](../../../../model/conformance/federation/)
check actual Go, Rust/prost and TypeScript/Buf schemas against the same bytes,
hashes and Ed25519 signatures. The Rust harness is private test tooling, not a
production dependency of Messaging Core.

### 3.3 Hash Input Construction

`payload_hash = SHA-256(canonical typed payload)`, where `EventType` selects
the payload schema. Strictly decode `payload_bytes` before hashing it.
Unknown event types fail. Raw payload bytes must not be wrapped in another
hash-input message.

`event_hash = SHA-256(canonical EventHashInput)`. That input binds Federation,
sequence, predecessor, event type name and payload hash.

### 3.4 Genesis Event Bootstrap

Genesis declares the creator Station and Actor identities and their Ed25519
public keys. It requires the supported `single_admin` policy and complete
Station name/endpoint. Its creator Station is the initial sequencer.
A duplicate genesis is invalid.

New replicas verify the entire history, then match the current authority to
the signed Station identity resolved at the selected endpoint. The pinned
current Station key must have signed the head. Merely naming a real Station's
key as a successor in an attacker-signed history cannot establish trust.
After a transfer, a successor-signed admission supplies that head proof.
Existing replicas already have a trusted prefix and can directly apply the transfer.

## 4. Signature Scheme

### 4.1 Algorithm

All three signatures use Ed25519 and the canonical generated input schemas.
The signature service delegates encoding and cryptographic operations to signedlog.

### 4.2 Key Hierarchy

Under the implemented `single_admin` governance flow, the Station application
selects the current governance Actor key and its Station signing key. Remote
Station requests remain proposals; they do not become formal ledger authors.
The governance Actor key is distinct from the client-owned Messaging identity
key. This flow does not claim client-side authorization of each formal event.

`domain.ActorKeyService` and `actor_signing_key` currently store the governance
Actor seed. The column named `encrypted_private_key` contains the seed bytes;
the adapter does not itself encrypt them. Database protection is a separate
deployment concern, and this change provides no new encryption-at-rest proof.
Client Messaging IK/DSK and plaintext remain owned by Messaging Core and native
protected storage.

### 4.3 Signing Inputs

The proto owns exact fields:

| Signature | Input | Commitment |
| --- | --- | --- |
| Actor | `ActorSignatureInput` | Federation, Actor PTID/handle, type, payload hash, timestamp |
| Station | `StationSignatureInput` | Federation, Station, type, payload hash, sequence, predecessor, event hash |
| Sequencer | `SequencerSignatureInput` | Federation, sequence, event hash |

`event_id` is an envelope identifier; it is not included in these signed inputs.
An already stored sequence accepts only an exact duplicate envelope, not merely
the same event hash.

### 4.4 Signature Verification Order

`domain.LedgerVerifier` owns replay, bootstrap, incremental validation and
lock-time commit verification:

1. Check envelope completeness, Federation identity, canonical type/payload,
   sequence and predecessor.
2. Bind Station, sequencer, Actor PTID and handle to the preceding authority.
3. Verify payload and event hashes.
4. Verify sequencer, Station and Actor signatures with that authority's keys.
5. Validate the typed policy transition, then update trust and projection.

Invalid history returns no materialized state. Mutable Actor profiles do not
replace historical signing trust.

### 4.5 Key Rotation

`StationKeyRotated` must identify the current Station, match its old public key,
carry a distinct complete new key, and take effect exactly at the next sequence.
The rotation event is signed by the old authority. Later events use the new key.
Verification derives authority while replaying history; there is no separate
persisted `key_validity_log` table.

## 5. Event Payload Schemas

The exact schema for every event is
[`federation_ledger.proto`](../../../../model/domain/federation/federation_ledger.proto).
`domain.DecodePayload` owns the EventType mapping and rejects unsupported types.
`ledger_projection.go` owns membership and authority transitions.

### 5.11 SequencerChanged

The current authority signs a transfer committing the successor Station peer ID
and public key, Actor PTID/handle and public key. The successor must be a distinct
active member. It takes authority from the next sequence; the transfer itself
uses the old keys.

The repository locks the Federation row and verifies history plus the candidate.
It commits the event, head, sequencer, memberships and owner roles together.
The head predicate includes the old sequencer identity. Old keys cannot continue
with a freshly read head after transfer. Founder metadata remains historical.
The application operation is `FederationService.HandoverSequencer`; this slice
does not add a management UI or HTTP handover endpoint.

## 6. RPC Service Definitions

### 6.1 Transport

Governance peer endpoints use HTTP with protobuf bodies. Their routes and
wrappers are registered by `app/subserver/federation/subserver.go`.

### 6.2 Auth Scope

Sync uses `federation-governance-sync` with a maximum five-minute TTL;
proposals use `federation-governance-proposal` with a maximum one-minute TTL.
Both require a target audience. Proposal handlers additionally match the
verified issuer/subject to the submitting Station peer ID.

### 6.3 Sequencer RPCs

| Endpoint | Request/response | Implemented behavior |
| --- | --- | --- |
| `POST /fed/v1/ledger/head` | `FetchHead*` | Read the durable Federation head |
| `POST /fed/v1/ledger/events` | `FetchEvents*` | Inclusive `from_seq`; limit defaults/caps at 100 |
| `POST /fed/v1/governance/submit-proposal` | `SubmitProposal*` | Authenticated join/leave proposals |

The generated governance proto includes bootstrap events in proposal responses.
Join retries for an already active Station must match existing name/endpoint.
Leave retries for an already left Station locate the accepted leave event.
The implementation does not persist a five-minute proposal dedup cache or a
pending proposal lifecycle. Invalid requests return errors.

### 6.4 Member Station RPCs

Membership proto messages exist, but `subserver.go` does not register standalone
membership-status or accept-invite peer endpoints. Their presence in generated
schemas is not runtime capability evidence.

### 6.5 Projection And Management RPCs

Actor-authenticated context, Federation/member-list and catalog projections are
read surfaces under `/sub-federation/`. Dashboard create/join/leave/delete routes
require the existing administrator session and delegate to Federation.
An Actor JWT or a projected capability hint does not authorize management.
Archive authority follows the current ledger Actor and sequencer after transfer.

## 7. Sync Protocol

Station polling pulls one bounded page per tick from the current durable
sequencer endpoint. It resumes from the committed ledger head, validates and
commits each event, then projects cursor progress.
Local `LedgerEventPublisher` publishes committed ledger hints to Actor streams.
This implementation does not establish a Station-to-Station SSE subscription
or a per-Federation replay ring buffer.

A short page stays `lagging`; `healthy` requires the observed remote head to be
covered by the local committed prefix with a matching hash. Cursor errors
propagate, and the next tick still reads the ledger rather than trusting an
inflated cursor. Routing is refreshed from durable authority each tick.

Nil, wrong-Federation, empty/oversized pages, sequence gaps and failed
authentication stop processing. A committed prefix survives later failure.
Exact duplicates do not republish. Publication errors surface but do not undo
the ledger; clients can fetch it. There is no automatic replay guarantee for
a failed hint publication.

## 8. Lifecycle State Machines

Genesis event and initial Federation/membership/owner projections commit in one
transaction. Projection failure leaves no partial Federation.
Active members may leave, be suspended or removed by authenticated governance
events. Re-admission requires an authorized join approval.
The active sequencer cannot be deactivated before a successful handover.
Archive stops subsequent append operations.

Sync records `lagging`, `remote_unreachable` or `fork_detected` as appropriate.
An exact conflicting sequence or wrong predecessor can mark Federation status
`fork_detected` and prevent new commits. A remote head mismatch marks the sync
cursor; the local verified prefix remains intact.
Unreachability does not automatically elect a replacement or invoke the policy's
orphan action. The existing policy interface supports that decision, but the
polling manager does not materialize an orphan state.

## 9. Integration with Existing Discovery Layer

Federation owns governance, membership and ledger truth. Frame discovery owns
Actor locator/resolver projections. Peer transport and Direct/Relay routing
remain owned by
[Node Connectivity](../../platform/runtime/node-connectivity/README.md).
Messaging Core does not depend on Station governance.

## 10. Error Handling

Domain errors preserve signature/hash, sequence/fork and transition failures.
Handlers map supported failures through existing Station error responses.
There is no implemented universal numeric 40000–49999 Federation error table;
do not infer one from a historical draft.

## 11. Security Invariants

Validate complete history before exposing derived state. Verify under the
transaction lock before updating a projection. Bind claimed identities to
historical keys, reject stale writers, preserve exact-duplicate idempotency,
and never interpret transport identity as formal governance authority.
Governance payloads carry no Messaging private key, token, session or plaintext.

## 12. Deferred Work

Snapshots, automatic elections, multi-signature policy execution, client-signed
governance requests and governance-key storage protection require their own
accepted scope. Native clients, real cross-Station networking and formal
Acceptance remain unproven by source/algorithm checks.

## 13. Proto File Mapping

Ledger, governance, membership, projection, policy and sync schemas already
exist in `model/domain/federation/`. Actual registered endpoints are defined by
the subserver composition root. The realtime proto already contains the local
ledger event arm; schema declarations alone do not prove a peer delivery path.
Current verification and residual limits are recorded in the
[execution package](execution-plans/20261207-security-hardening/plan.md).
