---
status: active
owner: Client Platform Team
updated: 2026-12-26
review-cadence: quarterly
next-review: 2027-02-14
related:
  - docs/client/common/ui-identity/patterns/optimistic-commit.md
  - docs/client/common/ui-identity/accessibility.md
---

# UI Identity Interaction

## 1. Purpose

Interaction quality determines whether Peers Touch feels trustworthy.

Every action must expose state ownership: what is pending, what changed, what failed, and whether the user can recover.

## 2. State Ownership

State belongs to the user intent before it belongs to a child element.

Rules:

- Posting state belongs to the composer surface.
- Reaction state belongs to the reaction action group.
- Comment submission state belongs to the reply composer.
- Follow/block/moderation state belongs to the relationship or trust control.
- Detail loading state belongs to the thread surface, not only the spinner.

## 3. Interaction States

These are component interaction states, not the Journey-visible `StateKind`
taxonomy in `interaction-design-methodology.md`. A component state can refine a
Journey-visible state but cannot replace or rename it.

Every actionable component must define:

- Normal.
- Hover.
- Focus.
- Pressed.
- Loading.
- Disabled.
- Success.
- Error.
- Recovering.
- Offline or degraded when the action depends on network/runtime state.

Minimum rule:

- If the disabled state blocks a user task, the UI must explain the reason.

## 4. Optimistic Updates

Optimistic UI is allowed only when recovery is clear.

Rules:

- Reaction and lightweight local toggles may update optimistically.
- Publish may show pending content only if failure can restore the draft.
- Delete, block, moderation, and privacy-sensitive actions must confirm server success before removing critical context.
- Station policy state must never be fabricated locally; show pending policy only as pending.
- Immediate local preview with real progress and rollback (media uploads,
  visible commits) follows one reusable contract:
  [patterns/optimistic-commit.md](./patterns/optimistic-commit.md). Do not
  restate its state machine, progress, or accessibility rules per surface.

## 5. Feedback

Feedback placement follows the failure's meaning and must preserve the current layout.

Rules:

- Keep field validation and progress beside the affected control.
- Show process errors (publication, upload, save, or recovery failures) in the bottom-right floating feedback layer.
- Show function errors (a page or capability cannot be used) in the top floating feedback layer.
- Both error layers have a close control and stay outside document flow. Closing hides the notice; it does not clear the error, cancel work, or remove data. The same unresolved error must not reappear on every background retry.
- Use the same window-local FeedbackChannel and FeedbackHost for both placements. Completed operations use transient process notices.
- Use modal confirmation only for destructive, irreversible, or policy-changing actions.
- Do not insert routine refresh or command errors above lists or forms.
- One blocked action shows one inline blocking error at a time. When several gates block the same composer, surface the error the user can act on first (for example model selection), and keep other diagnostics in the control tooltip or its recovery action; never stack two red strips with overlapping meaning.
- Cold-start absence of data is a checking state, not an error: while the model catalog or capability readiness has not settled, render the quiet checking treatment only. Do not show unavailable/unknown errors that disappear once the first read completes.

## 6. Recovery

Every failed action must answer:

- What failed?
- Which object/action was affected?
- Is the user's input preserved?
- Can the user retry?
- Is the failure local, runtime, station, network, permission, or policy?

Rules:

- Draft text must survive publish failure.
- Reply text must survive comment failure.
- A failed reaction must restore the previous count/state.
- A failed moderation command must not imply the station is blocked.

## 7. Accessibility

Rules:

- Keyboard users must be able to reach primary actions, secondary actions, tabs, menus, and composers.
- Focus must return to the source control after popover/menu close.
- Hover-only affordances need keyboard-visible alternatives.
- Motion-sensitive users must still understand the state transition without animation.

## 8. Covered UX Dimensions

This interaction contract covers:

- State ownership.
- Interaction discoverability.
- Feedback and recovery.
- Trust and safety.
- Accessibility.
- Performance perception.

Out of scope:

- Concrete runtime event ownership.
- Module-specific mutation rules, unless defined by module contracts.

## 9. Silent Data Updates — 禁止显式刷新

**全应用禁止以显式刷新呈现后台数据更新。** Follow the continuity of native
applications such as WeChat: new data joins the current instance quietly and
smoothly; the user keeps control of the surface.

更新呈现必须按以下优先级选择，禁止越级用“刷新”兜底：

1. **静默刷新优先（默认）。** 后台数据就地合并进当前实例，用户无感知、无破碎感。
2. **数据进出用动画。** 新增数据短动画进入、退出数据动画离开，只作用于变化项；
   不允许用整页/整卡清空重建式“刷新”代替。
3. **默认不提供显式刷新。** 不放置手动刷新按钮；确无静默方案、必须显式刷新的
   位置，设计与落地前要明确告知设计人员（位置、原因、替代方案），经确认后才实施。

- Do not blank, clear, remount, hide/reveal or replace a painted page, card,
  thread or list with a spinner/skeleton/empty state during revalidation.
  Initial acquisition and an acquired empty result are distinct states.
- Reconcile data by stable logical resource identity. Reuse unchanged entities,
  rows and component instances; update changed fields and insert only new rows.
  Preserve acquired pagination outside the refreshed range.
- Preserve scroll anchor, selection, focused input, IME composition, drafts,
  search results and explicit expansion/collapse choices. Background updates
  must never reopen a thread the user collapsed or reapply default UI state.
- Animate only newly arrived data in an already acquired visible instance.
  Use short component-local arrival motion; never animate the whole page or
  replay mount motion on returning to an alive surface. Retire arrival markers
  and honor `prefers-reduced-motion`.
- A late read started before a confirmed command must not erase a new item,
  resurrect a deletion or roll back a confirmed reaction. Later authoritative
  reads still apply real removals; silent updates are not indefinite caching.
- Focus/scroll to an addressed item once per explicit navigation intent,
  within its active surface. A timer or changed result count is not new intent.
- Keep the existing Actor, Station, session and authorization boundaries.
  Revocation or identity changes remove unavailable data immediately; retained
  UI state must not cross those boundaries.

Verify with repeated unchanged reads, acquired-empty reads, new arrivals,
confirmed writes racing an older read, collapse plus revalidation, and return
to an alive page. Observe node identity, focus/selection, draft, scroll anchor
and the absence of blank/loading frames.

## 10. AI Agent Checklist

- [ ] Does each action have a named state owner?
- [ ] Is loading local to the affected intent?
- [ ] Does failure preserve user input?
- [ ] Are sensitive trust/policy actions server-authoritative?
- [ ] Does optimistic UI have rollback?
- [ ] Can keyboard users complete the action path?
- [ ] Are background updates silent, incremental and instance-preserving?
- [ ] Do added/removed items animate in/out instead of reloading the container?
- [ ] Is any explicit refresh surface approved by design before implementation?
- [ ] Does one blocked composer show only one actionable inline error?
- [ ] Do cold-start catalog/readiness loads show checking, not a flashing error?
- [ ] Do collapse, draft, focus and scroll survive revalidation?
- [ ] Is motion limited to new arrivals and disabled for reduced motion?
