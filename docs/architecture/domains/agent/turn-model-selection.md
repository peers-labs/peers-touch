# Turn model selection

Accepted U18 behavior: a Topic either stores a complete Provider/model override
or inherits the account's explicit runtime default. Clearing both Topic fields
uses the existing Conversation CAS. Existing stored tuples remain overrides.
An unavailable or partial override cannot silently select a different model.
The account-default handler permits both fields to be cleared through its
original actor/revision CAS, including after the former Provider disappears.
A partial tuple remains invalid; a nonempty tuple still needs current authority.

`TurnService.ResolveTurnAdmission` validates the effective tuple through the
existing Provider/model authority, budget and attachment owners. It returns an
internal `TurnModelSelection`; the client cannot supply selection provenance.
The original `AgentTurn` stores `AdmittedProviderID`, `AdmittedModelID` and
`AdmittedSelectionSource`. Topic/account selection is rechecked in the original
admission transaction before persisting the Turn.

The idempotency hash remains the deterministic hash of the original request.
Resolving inheritance never mutates its Provider/model fields or turns a newly
created inherited Topic into an override. The queue stores a cloned request
with the admitted tuple, retaining the original hash and Turn identity. Text
edits preserve this tuple and FIFO identity. Promotion verifies the queue/Turn
agreement and reauthorizes that exact tuple. A legacy payload without a frozen
tuple is rejected through the existing queue owner; it is never reconstructed
from today's default.

Execution loads the owned admitted Turn's tuple before resolving current
defaults. A changed account default therefore affects later admissions, while
already started or queued Turns retain their selections. An amendment with a
different model becomes its own queued Turn.

Direct binding reconciliation continues to anchor the newest verified matching
attempt. A new owned admitted Turn may advance the binding when its persisted
selection comes from the Topic/account default or its original admitted queue.
An explicit caller tuple alone supplies no such authority. Agent version,
thinking mode and runtime profile must match; switching models on the same
Provider cannot hide a Provider configuration change. Original retries retain
their snapshot and safe same-connection credential-renewal rules. External
sessions and reset epochs retain their separate owner.

Prior attempt snapshots, usage, artifacts and message lineage remain unchanged.
`turn_model_selection_test.go` checks inherited Home creation, raw command replay,
started/queued pinning, queue text edits, exact reauthorization, invalid/default
races and consecutive binding advancement. The native U18 Journey must also
compare real requests at two Providers with the same model ID, clear overrides,
check disabled selections and preserve drafts across delayed acceptance.

Desktop's Topic-specific resolver preserves the exact override/default and
reports incomplete, absent, disabled or ambiguous selections. Catalog fallback
remains available to its unrelated consumers, but `agent.loadModels` retains
the actual account default instead of manufacturing one. Inherited requests
leave the command tuple empty; the original Station admission owns resolution.
The model menu clears both fields through the original Conversation CAS.
The original Rust account-default command also accepts clearing both fields
through the Station CAS, while rejecting a partial tuple.

The chat Store owns accepted draft cleanup using the original Topic, session
epoch, reset epoch and per-Topic draft revision. Later edits, new attachments
and the newly selected Topic survive delayed acceptance. Draft promotion moves
the revision with its text and references. Attachment chips remove only the
accepted references in that same active scope; their mirror ignores an older
rendered list replaced during a switch. Topic model mutations retain their
original CAS and reject replies from a retired account/reset generation.
