# Computer Use feedback 149 — proposed low fidelity candidate

Author: `agent.pr7.integrator`.

This document is the new inspectable candidate. It does not describe unimplemented states as current callback behavior. The previous package and its independent `changes-required` report remain unchanged. No Experience receipt, independent decision, high fidelity admission or production permission follows from this document.

The complete feedback remains the original `desktop-computer-use` revision 149 in `docs/architecture/engineering/prototypes/README.md`. It includes the Settings permission surface, current resource cards, view order, immediate retirement, and separate macOS, Ubuntu and sixwin Windows obligations. None is dropped because its current implementation or evidence is incomplete.

## Surfaces and source boundaries

| Surface | Subject and actual entry | Source facts | Candidate status |
| --- | --- | --- | --- |
| `settings.permissions` | Computer Use configuration under Desktop Settings / Tools | `apps/desktop/src/pages/SettingsPage.tsx` mounts `ComputerUseSettingsSection`; that section calls `useComputerUseControl(..., 'settings')`, displays two grant rows, checking and reason, and exposes `computer.settings.authorize`. | The compound sample now has a labelled low fidelity Settings entry, two grant rows, checking/error and the same named action. Its event ports are simulated; no current rendering or native observation is supplied. |
| `task.permission-recovery` | The original task's missing-permission recovery | `ComputerUseSurface.tsx` supplies `computer.permissions` and `computer.authorize`; its task Popover is a separate caller, not Settings. | Existing labelled sample supplies grant/revoke examples; its callbacks are not OS evidence. |
| `mirror.active-resources` | Currently used application/window resources | `ComputerUseSurface.tsx`, `computer-use.css` and `useComputerUsePreviewObjects.ts` supply keyed layers and a view-only `computer.view-object`. | Existing reviewed sample and parent replay cover card order and preserved documents. They do not prove native attachment or capture. |
| `task.cancellation` | Original task / session / Turn / attempt | The shared surface exposes `computer.retry` through the original object's `onStop`. Production `computerUseControl.ts` retains local retirement and matching Station acknowledgement separately. | The sample retains the original request, session, conversation, Turn, attempt and view generation across survivor selection and Retry. Each simulated response also matches its request invocation; only a matching positive sample event sequence confirms it. A simulated response supplies no Station/native evidence. |
| `task.draft` | Original task composer | The scene's `onReturn` closes the mirror and focuses `composer.current`; the retained TextArea owns the draft. | Existing callback and parent return-focus replay support sample Return. Neither Authorize nor Retry calls this callback. |

## Permission configuration and return

Accepted source: feedback 149. Implementation references: `ComputerUseSettingsSection.tsx`, `SettingsPage.tsx` and the shared `computerUseControl.ts` permission owner.

| State | Visible presentation | Actual or proposed event | Conditional response |
| --- | --- | --- | --- |
| `settings.checking` | Settings title and checking text; neither grant is known yet | Enter the existing Settings / Tools section through `settings.section.tools`. | A successful original status publication enters `settings.current-granted` or `settings.current-missing`. A failed read enters `settings.read-unavailable` without declaring either grant missing or granted. |
| `settings.current-missing` | A successful read reports missing Accessibility and/or Screen Recording; Grant Mac permissions remains named | Activate `computer.settings.authorize` once. | `settings.request-pending`; retain the last confirmed grant facts and show a pending action that cannot be duplicated. |
| `settings.request-pending` | Grant facts and request progress are separate. Pending alone supplies no grant. | A newer original status publication arrives on OS return, focus, visibility or periodic reconciliation. | Publish its current granted or missing facts and retain request-pending until the original request finishes. No second Peers action is required. |
| `settings.request-pending` with a newer publication | The newer grant facts remain visible; the original request is still pending | The older authorization response arrives. | End that request's pending presentation without replacing newer grant facts. The old response cannot restore a revoked grant. |
| `settings.request-pending` without a newer publication | The original grant facts remain visible | The original authorization request finishes with a successful current read. | Enter `settings.current-granted` or `settings.current-missing`; a declined OS request can finish with known missing grants and does not mean permission was granted. |
| `settings.request-pending` | Pending action and last confirmed facts | The request fails or its response cannot be read. | End pending and enter `settings.read-unavailable` with the specific reason. Preserve last confirmed facts; expose the same named Authorize action for an explicit new request. |
| `settings.current-granted` | Both grants are confirmed by the latest successful publication | Revoke a grant in System Settings and return to Peers. | The existing status owner automatically publishes `settings.revoked`, which identifies the now-missing grant. Capture cannot reuse permission from the earlier publication. |
| `settings.current-granted`, `settings.current-missing` or `settings.revoked` | Last confirmed grant facts | A later status read fails. | `settings.read-unavailable` retains those facts and labels the read unavailable. Failure does not imply that a grant was revoked or newly granted. |
| `settings.read-unavailable` | Specific read error and retained facts, or unknown facts if no read has succeeded | The original focus, visibility or periodic reconciliation later succeeds. | Enter the latest `settings.current-granted`, `settings.current-missing` or `settings.revoked` presentation. There is no invented refresh button. |
| `settings.revoked` or `settings.read-unavailable` | Existing named Authorize action and current reason | Activate `computer.settings.authorize` once. | Pending request at the same Settings entry. No composer focus or original-task return is asserted. |

The low fidelity Settings path is now composed in the existing scene through
`settings.section.tools`. Sample request completion and current publication
are separate event ports; a newer publication prevents the older request from
replacing its grant facts. A settings-checking scenario retains unknown facts
until a successful publication. This source change is not a rendered sample,
actual TCC grant/revoke/return, stale OS reply or focus observation. Those
observations remain missing. The task recovery Popover follows the same
permission meaning and cannot substitute for this configuration surface.

The corresponding task permission path begins on `task.permission-recovery`,
uses `computer.authorize`, and retains its own task/session scope through
request-pending, current grant publication and read-unavailable. It never enters
Settings or focuses the composer as a consequence of Authorize. A newer original
publication also outranks an older request response there. These are required
candidate states; the existing source and sample are not claimed to implement
every compound presentation.

The prospective selected trace for Settings grants, Settings revocation and
task permission recovery includes the conditional still-missing result:
`entry → waiting → Authorize pending → known-missing degraded → Authorize pending
→ granted success`. Both Authorize occurrences remain separate real starts,
and each completion belongs to its earlier start. This models an explicit
second request when the first settles with missing grants; it does not promise
that another request will succeed. The existing read-error recovery paths and
all pending/current-publication variants remain. Derived decision load and
interruptions are each 2, within the existing budgets; no budget is increased.
This amendment remains a proposed Product trace awaiting independent review.

## Active resource selection, Stop and view lifetime

Accepted sources: `unified-tool-contracts.md` resource-stack and mirror clauses.

| State | User action | Visible response and preserved state |
| --- | --- | --- |
| `mirror.resource-a` | Activate resource B's existing `computer.view-object` header. | B becomes the front card. A and B retain separate documents, native resource identities and execution states. |
| `mirror.resource-b` | Activate B's existing Stop control. | When the original local owner retires B, B leaves the active set and a survivor becomes current. The removal is the response to Stop; there is no `observe-retirement` button. |
| `mirror.last-resource` | Activate the last resource's Stop control. | Local retirement removes the last layer and the monitor/mirror active view. Its application document remains outside mirror history. Missing Station acknowledgement stays in `task.cancellation`. |
| `mirror.open` | Activate `computer.hide`, whose visible label is Close mirror and whose callback is the existing `onHide`. | The mirror view closes and its capture work stops; the task and resources remain. |
| `task.mirror-entry` | Activate the original task's existing Mirror entry. | The same active-resource mirror opens. No new task, Turn, session or tool admission is created. |
| `badge.hidden` | Activate the original task's existing Open control. | The same badge becomes visible and its expansion control receives sample focus. This action is distinct from opening the mirror. |

Automatic retirement, publication and survivor selection are visible responses to real controls, not additional action contracts or invented buttons. Native attachment, the active tray set, original resource identity and lifetime remain production obligations.

## Cancellation uncertainty and reconciliation

Accepted source: `unified-tool-contracts.md` original Stop and bounded cancellation Journey clauses, including matching acknowledgement. Source actions: the shared `computer.stop` / `computer.retry`, the original object's callback and the production control owner.

| State kind and ID | Visible meaning | Event or action | Required destination |
| --- | --- | --- | --- |
| Entry: `cancel.requested` | Stop was requested for the original resource. | Original local retirement completes, but the Station response is missing. | Unknown outcome: `cancel.unknown`. This is a conditional response, not a user-facing “Observe missing ack” command. |
| Unknown outcome: `cancel.unknown` | The resource has retired locally; Station cancellation remains unconfirmed. The original task identifies what is still unknown. | Activate the original object's `computer.retry`. | Pending: `cancel.retry-pending`. Retry retains the original cancellation identity and never replays OS input. |
| Pending: `cancel.retry-pending` | The original cancellation request/readback is still pending. | A matching acknowledgement is received from the original Station owner. | Success: `cancel.confirmed`, **only** for the exact session, Turn and attempt. This acknowledgement is a required target condition, not an observed fact or a sample callback. |
| Pending: `cancel.retry-pending` | No matching acknowledgement, wrong scope, response lost or readback failed. | The original retry finishes without confirmed cancellation. | Unknown outcome: `cancel.unknown`; the same retry remains available. |
| Success: `cancel.confirmed` | The original owner confirms cancellation and the local retirement remains distinct. | No additional transfer, new Turn, restart or native effect is introduced. | The original task may settle according to its own lifecycle. |

Neither unknown nor pending is a successful cancellation endpoint. Authority reconciliation is required for `cancel.confirmed`. The proposed Stop and Retry result assertions identify the original authenticated Turn cancellation owner, exact conversation/latest-attempt expectation, cancelled disposition and original positive event sequence. The initiating confirmation remains `none`; post-request readback does not grant dispatch permission or discount either dispatch's cost. Each successful completion binds its own assertion and exact native `corpstable` evidence requirement. Those L4 observations are explicitly absent; the assertions are required targets and supply no observed acknowledgement or readiness.

The low fidelity scene labels its response ports as samples. Stop retires only
the addressed resource and retains its pending request while a survivor becomes
current. Missing response ends that invocation with unknown acknowledgement;
Retry retains the original intent and scope with a new invocation. Foreign
session/attempt, old view generation, earlier invocation and missing event
sequence ports leave the matching request pending. These are inspectable source
behaviors awaiting the original rendered checks, not authenticated receipts or
new product controls.

Retry keeps the original task recovery entry. It does not promise composer focus. Its RecoveryPath return target must describe the original cancellation projection; if no focus move occurs, use the original contract's explicit not-applicable reason rather than copying a draft focus ID.

## Capture failure and actual return surface

Accepted source: native mirror target/frame invalidation plus the original task-return Journey. Implementation references: `ComputerUseSurface.tsx` unavailable viewport; `ComputerUsePrototypeScene.tsx` `onReturn` and composer.

| State | User action or conditional response | Destination |
| --- | --- | --- |
| `mirror.live` | Capture is refused, the exact target disappears, the permission is revoked or the frame becomes stale. | `mirror.unavailable`: clear previous image bytes and display the actual reason. Failure publication is a response, not an invented Observe button. |
| `mirror.unavailable` | Activate the existing `computer.return`. | `task.draft`: close the mirror, preserve draft text and focus the original composer. |
| `task.draft` | The user resumes writing. | Same original task input. There is no separate `focus-draft` control. |

The recovery edge begins on the mirror and ends on the task surface. Capture remains unavailable until a fresh permitted observation. Permission Authorize and cancellation Retry have different return semantics and cannot share this focus assertion.

## Platform obligations

macOS, Windows and Linux retain the same permission, resource, view-only and cancellation meanings. Existing Windows/Linux original-task controls are distinguished from unequipped attachment adapters. The source contract's platform paragraphs implement no “Inspect platform limitation” or “Keep proof obligation” buttons.

Actual macOS grants/revokes/System Settings return, native multi-resource attachment/mirror/tray, Ubuntu and sixwin Windows Journeys, assistive technology, performance and formal evidence remain UNPROVEN. Platform obligations belong in contract and evidence coverage, not fabricated graph edges.

## Next canonical package

Build the new closed Case and Reasoning projection from these explicit actions, conditional responses and surfaces. Bind this candidate's actual bytes, the full Settings caller and its mount, the permission owner, original cancellation owner and accepted clauses. L1 observations identify what this document actually expresses; they do not identify sample or native observations that were never made.

Preserve the missing authority and high fidelity cells at their actual stage. Run the original validators/evaluator and retain any findings. Independent acceptance is required through the same original reviewer; this document cannot admit itself or authorize high fidelity integration.
