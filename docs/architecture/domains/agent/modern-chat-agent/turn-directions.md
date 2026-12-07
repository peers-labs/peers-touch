# Same-Turn directions at the original tool boundary

The accepted first scope is Station-owned Direct execution. The original
ToolDispatch owner accepts bounded plain text against the authenticated Topic,
original Turn, latest attempt, ToolBatch ID and iteration. The request persists
an idempotency key and exact payload hash. It does not create a Turn, rewrite
the running tool or change FIFO entry identity or position.

The submit/list/cancel endpoints belong to the original Agent subservice and
use `model/domain/agent/agent.proto`. Generated tracked Go and TypeScript
consumers accompany this schema; native Rust consumes the original build
producer. Actor identity comes from authentication.

Only `running_tool` and `settled` boundaries admit a new direction. A consumed
boundary, cancelled task, external execution or unknown tool side effect is
unavailable. An exact repeated request returns its original record even after
the boundary closes. A changed payload with the same key fails. Withdrawal
preserves the text and admission identity.

Resource-direction review candidate: extend this same typed payload with
resource references and input revision. Selection, accepted-pending and
boundary-applied snapshot remain distinct. Resource-only submission must be
supported explicitly rather than encoded as hidden text. The original Direct
boundary guard, withdrawal and continuation fence remain unchanged. An
unavailable boundary preserves selected resources and names the reason; only
the user's explicit queue/follow-up choice changes their target. External
runtime directions are not promised without an accepted original runtime
contract. Directory identity and fresh read tickets follow the original
resource owner extension in `design.md` §7.0 and `data-model.md` §2.3.

Before the original continuation Provider dispatch, authority checks run
through the existing execution path. A Turn-first transaction checks the
current boundary and continuation lease, validates the actual input including
the original tool result and pending directions, then commits direction
messages, ordered events, budget counters and the dispatch fence together.
Failure leaves directions pending. Provider retries retain the committed input;
the next tool iteration uses the persisted messages.

Desktop `chatRuntime` owns direction commands and projections. It persists the
original request before dispatch in the existing Station/Actor composer
storage, fences Session callbacks, coalesces original-event invalidations, and
bounds concurrent reads. The current Topic keeps prior direction locators
readable after task cancellation, queue advance and reopening. Restoring a
ticket never submits it automatically. Explicit original-request checks and
withdrawal remain bound to that record, including when another Turn is active.
A failed or late command preserves the composer; success clears only unchanged
text in the same current scope.

The original receipt-recovery Development Journey is extended at CR-06
(settled result before continuation) and CR-05 (applied device effect before
result delivery). Its oracle checks actual Provider input, parameter hash and
real file bytes, withdrawn text, repeated admission, FIFO identity and cold
restart. Source tests and checkpoints do not establish native or formal proof.

Direction submission leaves the independent queue unchanged while the original
tool boundary is held. Cold restart may resume execution and consume an original
FIFO prefix. Remaining pending entries keep their admission identity, payload,
revision and sequence; only their pending positions compact. Final settlement
must prove the original queued Turn completed with one attempt, one exact
Provider input after A and B, and one original input and completed reply in
receiver history. Persisted input message identity is retained when already
present before restart; temporary waiting reply IDs are not persisted identity.
The native reply check waits for that original Turn's visible completed content
within the original configurable native reader budget, including the existing
post-restart history reconciliation cycle. A visible waiting placeholder alone
does not satisfy the completed-reply assertion.

This follows the pending-to-history transition in OpenCode commit
`024a1462f55aa64243b859729b2d0816b42b17e3`:
`packages/core/src/session/inbox.ts:347-363,562-605` consumes the original
pending item during ordered promotion, and
`packages/core/test/session-prompt.test.ts:1410-1433,1478-1502` checks its
original input ID/text in messages and an empty inbox after consumption.
