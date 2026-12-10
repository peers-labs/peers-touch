# Client Chat Core

Agent 的精确搜索定位复用 `AgentChatCache.locateMessageWindow`：按原消息 seq
读取有界窗口，核对原 ID 后才提交同一 replica/cursor。错误命中不覆盖原页；
按 Turn 恢复和普通前后翻页继续复用同一串行读取 Owner。

Shared transport-free chat semantics, Agent history caching and attachment
reading for Desktop and Mobile. Runtime lifetime, authenticated transport,
commands and native resources stay with each client owner.

`src/orderedTurnReading.ts` is the single original Agent event-order reducer.
It verifies authorized attempt lineage and first/last/count replay fences,
preserves invisible events, and splits process rows from the final answer.
Snapshot text does not replace original events. Desktop and Mobile consume
the exports through `src/index.ts`.

Run `pnpm run check` for TypeScript validation. Original reading regressions
remain with the Desktop headless runtime tests; Mobile adapter and recovery
regressions live under `apps/mobile/src/runtimes/`.

`src/agentTaskPlacement.ts` owns the original Conversation position comparator.
Desktop's shared Topic rail and Mobile's complete partition reader use it;
the transport-free `./agent-task-placement` export does not load attachment
preview code. Activity timestamps cannot override numeric/inherited/append
placement. Archived-slot completion remains the Mobile runtime's original
command preparation, while Station owns persisted positions and mutation CAS.
