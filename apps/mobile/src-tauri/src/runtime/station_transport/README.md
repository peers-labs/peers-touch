# Station transport

Native transport resolves the current Station origin and bearer credentials
from the original OAuth secure-storage owner. Web callers supply public session
identity and a fixed operation, never an origin, path or bearer token.

`moments_timeline` translates the client’s protobuf enum ordinals to enum names
in the Station GET query. The Station query binder does not interpret decimal
strings as enum values; a request for Explore can otherwise return the Home feed.

`capability.rs` is a native-only adapter for the original Agent capability
control plane. Command proofs use the shared original signer and Messaging's
enrolled device key. Responses are bounded and validate the exact Mobile
device/session/lease. Terminal recovery uses the original unauthenticated
device-possession endpoint; it does not create a new dispatch. This adapter
uses the existing verified Station route and never follows HTTP redirects.

`capability/tests.rs` observes bounded loopback HTTP exchanges from that same
adapter. Its credential is reconstructed by the original OAuth identity/index
validation and its command signatures use the original device-key type.
Registration, renewal, execution observations, revocation and active receipts
retain their exact protobuf bodies and headers. Terminal recovery preserves
the original signed receipt and sends no bearer or active command proof.
Malformed, oversized, redirected, rejected and foreign-device responses remain
failures. These are source checks; they do not prove live Station authorization,
device enrollment, model continuation or Android/iOS execution.

`agent.rs` decodes the generated Agent requests before forwarding. Typed
handlers receive protobuf. Original raw handlers receive the exact JSON shape
they already accept, preserving optional fields and integer revisions.
`submit_turn` forwards `ExecuteTurnRequest` to the original handler's
`/agent/turn/submit-execute`. Its response is the original admission receipt;
it does not wait for model completion. Queue reads, available models and the
actor runtime default retain their original typed owners.
Production Mobile submit/edit/cancel/control use `commands/agent.rs` and
`runtime/reliability/agent.rs`, which bind these same original routes to the
encrypted command ledger and typed `/agent/command/lookup`. The low-level
transport remains the credential/route owner; it does not provide a second
recovery or scheduling mechanism.
The same ledger dispatches `AgentCommand.conversation` to the original
ConversationService reliability envelope. Creation, update, archive, restore
and batch deletion resolve immutable original objects; deletion retains its
existing cleanup fences. Every returned Actor, ID, revision and batch member
is checked before the original projection checkpoint is accepted.
Mobile no longer exposes raw `conversation_create` or `conversation_update`
operations. Reads still use the original fixed transport. The Web consumer
refreshes current original objects before acknowledging and removes deleted
local cache/draft projections without removing retained Artifact references.
`realtime.rs` declares four bounded stream purposes: Social, the Actor's Agent
directory, selected Task events and the current Agent Turn. A new handshake
retires only the same purpose. The directory subscription carries no Task
cursor; Task event and Turn text cursors retain their original replay owners.

Handshake reservations, per-handle stop, cancellation, session revalidation and
natural termination share the runtime registry in `mod.rs`. Old handshakes and
late cancellation cannot overwrite or close a newer slot. Every event carries
its purpose and stream identity. Session teardown in Web also aborts consumers;
native revalidation fences callbacks after credential or account changes.

The native bridge does not own scheduling, Agent permissions, queue promotion
or execution placement. Those remain with the original Station domain.

`material.rs` consumes original OSS personal/private upload, owned directory and
`If-Match` byte reads. The picker owns staged bytes and the original encrypted
Agent draft owns upload progress. Unknown uploads only query; an exhausted
bounded readback retains the source. Material refs expire from selection and
can neither grant file access nor switch an execution device. Native selected
paths and credentials remain below the bridge.

`artifact.rs` reads the original typed LogicalArtifact/ArtifactVersion body or
TurnArtifact plus actor-authorized OSS bytes. It verifies exact IDs, ownership,
length and SHA-256. No renderer URL, local Desktop path or alternate bytes can
be supplied. Output is bounded to 32 MiB; UTF-8 text previews to 8 MiB.
The original native filesystem owner stages private copies and the platform
file-action owner handles save and share. An attempted external share retains
its disposable copy under the original capacity/24h handoff policy, including
a lost callback after another application acquired the URI. Unpublished reads
and save copies clean up through the same disposable-copy guard.
`runtime/agent_capability/share.rs` consumes that exact read/staging owner and
the original platform share action. It accepts only this Conversation's exact
Artifact/version IDs; paths, URLs and destination accounts are not arguments.
The original shared fence owns approval, execution, cancellation and receipts.
An observed system handoff never proves delivery by another application.
