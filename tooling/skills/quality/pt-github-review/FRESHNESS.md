# GitHub Review Skill Freshness

status: active
owner: architecture
last_verified_at: 2026-12-24
covered_docs_hash: f45c44ed7b8be8a153df769864fee4c4c0e6c6cc4981e5710c9dc23586dabb6f

covered_docs:
  - AGENTS.md
  - docs/README.md
  - docs/global/code-review-framework.md
  - docs/architecture/engineering/experience-design
  - docs/architecture/engineering/quality
  - docs/architecture/engineering/acceptance
  - docs/architecture/engineering/development-workflow
  - docs/architecture/engineering/local-dev
  - docs/global/local-dev-environment.md
  - docs/architecture/architecture.md
  - docs/client/desktop/base.md
  - docs/client/desktop/runtime-projections.md
  - docs/client/mobile/base.md
  - docs/station/base.md
  - docs/global/coding-guide/common
  - docs/global/coding-guide/desktop
  - docs/global/coding-guide/mobile
  - docs/global/coding-guide/station
  - docs/knowledge/README.md

## 2026-12-24 Capability and Lease Own Every Profile (LDCP-D28)

Reviewed the local-dev documentation delta that removes the terminal
`stable` suffix as an authority input. `decisions.md` records LDCP-D28, which
supersedes the stable-suffix protection in LDCP-D21; `design.md`,
`data-model.md`, and `docs/global/local-dev-environment.md` now state that
deploy/restart/reset authority for every reviewed Profile (including
`stable`) comes from the workspace binding capability, exact target or
scope, source identity, tracked-clean topology, and OS lease. Root
`AGENTS.md` and `docs/global/workflow.md` carry the same uniform rule, and
the separate `env` repository AGENTS rule keeps explicit human
authorization only for creating or changing topology. Review rules must
reject any stored reset-policy field, name-derived predicate, or second
authorization source; missing capability/scope stays a typed control-plane
failure. The new hash records this source review; it does not establish
current-source product Acceptance.

## 2026-12-10 PR5 Documentation Reconciliation

Reconciled the covered documentation from master `6a4d4799` and PR5
`12a738a27`. Master's Agent directory, Search navigation, external-service
registry, plugin Journey and Linux mirror contracts remain intact. PR5 adds
shared DOM target qualification, receiver-frame observation, interrupted
console recovery and the Desktop layout microtask correction. These additions
retain the original business, Native input, process and cleanup owners.
Existing review rules already require their source and observation boundaries.
The fingerprint records the 131 covered files in the combined tree; it does
not establish current-source product Acceptance.

Historical parent fingerprints: master
`cd98437bf47ce1fe14da62ca20aa775e207ea252a13faec61f310235b9bda8c5`;
PR5 `fb8930505f878981c5e02260f8553b41210ffc4be4f12a4e14f99cbd92b3c8b9`.

## 2026-12-09 Native Observation and Interrupted Console Recovery

Reviewed the changes since `c391514bd` in Acceptance `decisions.md`,
`module-layout.md` and `operation-language-design.md`. Shared DOM qualification
requires current unoccluded targets and bounded before-input receiver frames.
Business owners retain Restore and typing semantics; supporting IPC or stream
records cannot establish visible product proof. Interrupted console recovery
requires the original reference and confirmed owner/actor exit, with durable
cleanup before Cell retirement. Existing review requirements cover these
boundaries. The updated hash records this source review; formal product proof
still requires the original current-source Runner and qualified runtime.

## 2026-12-07 Desktop Development Build Selection

Reviewed the changed installation section in `docs/global/local-dev-environment.md`.
The registered `dev` flavor selects one shared development build configuration;
`make desktop-install` builds and installs it directly without UI review records,
submit or Acceptance prerequisites. A dev installer uses the existing
`make package PRODUCT=desktop FLAVOR=dev` entry. There is no separate trial
build choice. Formal release retains strict review and its normal Acceptance
chain. This update records the documentation delta; local installation does
not claim formal product proof.
The macOS installation owner also unregisters and removes its build copy,
registers the installed copy, and preserves account, chat and WebView data.

## 2026-12-07 Home Path Detection Boundary Review

The portability rule now distinguishes user-home roots from relative path
components such as `big-a/home/nginx/`. Real macOS, Linux and Windows roots,
including file URLs, remain blocked; the macOS Shared exclusion is unchanged.
The fixture-tree regression exercises both permitted and rejected paths.
This corrects detection without changing the user-home portability policy.

## 2026-12-07 Skill Responsibility Groups Review

Reviewed the nine-group navigation and the removal of AGENTS' duplicate Skill
description table. Workflow owners still choose order and execution; module
guides still supply implementation constraints. Desktop projections are a
module contract, while runtime preparation and verification retain their owners.
Design, quality, Acceptance, delivery, hosts and authoring remain specialists.

Live paths, registry mappings, operational knowledge ownership and script
root depths move together. Frozen snapshots and retired-path negative fixtures
retain their original identity. Installation stays scoped to the selected
worktree and projects unchanged Skill names. No lifecycle, authorization,
review verdict or product-proof requirement changes in this regrouping.

## 2026-12-07 Grouped Skill Source And Discovery Review

Reviewed AGENTS, the docs entry and host-integration contract changes.
Business-domain guides share one canonical `modules` directory; metadata
discovery does not load bodies or require Hook installation. Existing Review
rules already require single ownership, complete cutover, explicit root scope,
separate Skill/Hook health and unrelated-configuration preservation.

Grouped projection keeps names flat and migrates only owned prior links.
Conflicting destinations stay intact, and old root-link conversion preserves
existing third-party access without reading imported bodies. No permission,
runtime admission, product Acceptance or independent-review requirement changes.
The current-source integration tests support these tooling behaviors; they do
not prove a real host's context consumption or token savings.
Workflow selection, phase/order and delivery stay with workflow owners;
module guides supply implementation entrypoints, constraints and verification
inputs inside that workflow. Group relocation migrates only absent same-name
sources within the selected canonical tree, including one grouping level.

## 2026-12-05 Complete Evidence Transport Review

Reviewed the current auth, native input observation and integration rules.
Functional native observations retain their supporting evidence class and
cannot become formal Acceptance proof. Existing original outputs and assertions,
source identity, independent review and explicit changed scope remain required.

The existing evidence owner now transports complete larger objects through
bounded staging artifacts. Stage success supplies no admission result.
Finalization binds every part to repository, PR, live parents and the reviewed
transport revision, rejects duplicates, and retains the accepted-base verifier.
Only that verifier's successful result can publish the final parent-bound
artifact after a live-parent recheck. Legacy and multipart publication both
reject checkpoint results and preserve every original field and output.
The covered-document fingerprint records this rule review; it grants no
publication authorization or product proof.

## 2026-12-07 Combined Covered-Document Rule Review

The independent reviewer inspected all fourteen changed covered documents
against both merge parents and checked their agreement with the current Review
Skill. The executor compared all 130 covered files with that reviewed inventory;
no current byte differed. The fingerprint above records that scoped rule review.
It does not establish complete integration review, passing original standards,
product verification or delivery admission. The review bodies below retain
their original parent scope.

Historical pins: master `563a753649932382738a0571c8cf1b9388e32c38`
recorded `2026-12-05` and
`ff4e4d3f0d69fadaf5b473c17bae07aa7ef769d0fe4b99ab9a8b67d11e394936`;
local `0d67f8bc36c4391f0ab78a45183acd017c9d0bcf` recorded `2026-12-06`
and `3d8afd80f2dd28a7ac8ba09c9b6dc235fb3dda119a36ae303598d5d786aa25ff`.
The current rule review retains exact source/range identity, Runner-owned scope,
original assertions, native qualification and checkpoint/delivery separation.
No weaker review rule or additional admission path is introduced.

## 2026-12-05 Station Projection and Operation Target Review

Reviewed the covered changes in `docs/client/desktop/runtime-projections.md`
and `docs/global/local-dev-environment.md` against their current owners.
Station registry reads replace missed-event snapshots, Federation waits for
that read and invalidates old scope, and Channel owns authoritative reads after
mutations. A target Profile changes the operation destination without rebinding
the workspace. The existing review rules already require these ownership,
scope and resource boundaries; no second runtime or admission path is added.

The credential matcher now distinguishes localization dictionaries and complete
synthetic test literals. Permanent fixtures retain unmarked credential failures,
opposite-quote counterexamples and scanner-error injection. Known tokens use the
default engine in every source context. Scan failure blocks review through
`secret-scan-error`; it cannot become evidence that no credentials were found.
These changes do not complete the missing source-bound Integration review.

## 2026-12-06 CLI Runtime Contract Reconciliation

Reviewed all eight changed covered documents against the existing review rules.
The local Linux, reset, Desktop submission and transactional storage contracts
retain the boundaries recorded on December 4. The shared reader now names
`DocumentReaderSurface` and `ArtifactDocumentReader`; its original resource
authority and byte checks remain required.

The configuration guide now requires unchanged refreshes to preserve published
values and composite candidates to be constructed before publication. It
explicitly leaves actual live changes subject to consumer synchronization.
The knowledge index adds the original-owner configuration, Hertz SSE buffer
lifetime and native Review history pitfalls. Their regressions establish those
specific defects; they do not establish a separate GC crash's cause or replace
the original native Journey. Native Review still saves a Skill only when the
completed evidence warrants one.

Existing source-of-truth, operational-knowledge and Acceptance review rules
already require these checks. No review rule or fixture changes are needed.
This refresh records the reviewed upstream bytes only. The CLI cancellation
Journey remains incomplete, and local development evidence cannot establish
formal Linux Cell, other-platform or committed-source delivery proof.

## 2026-12-04 Local CLI Development Contract Review

Reviewed the six changed covered contracts for Acceptance, Local Dev, Desktop
projections and Station storage. The local Linux path retains the original
Runner, Native binding, Make startup, exact workspace digest and reverse cleanup.
Its suite-owned virtual display is development evidence only; it cannot establish
the formal Xorg Cell qualification or replace committed-source delivery proof.
Local reset remains bound to the active non-stable Profile, exact loopback
origin, original lease and live process identity. Isolated Desktop state cannot
create another Station, and shared generation precedes runtime attestation.

The shared document reader retains original artifact authority and byte checks.
Send waits on the existing Topic model mutation while preserving the submitted
Topic, Agent, idempotency key, draft revision and attachments. Rejected or retired
work admits no Turn; a Topic switch cannot redirect the submitted input.
Station reads and authorization use the owning transaction, persisted runtime
times use UTC, and native artifact storage releases the Agent transaction before
OSS work, then revalidates and commits metadata and events together.

Existing review rules already require these source, ownership and proof
boundaries. No new Skill rule, fixture or knowledge entry is needed for this
metadata refresh; original regressions and the same Native Journey remain
required. The reviewed hash records rule freshness, not CLI product completion.

## 2026-12-03 Acceptance Entry and Scope Review

Reviewed the cancellation correction in `execution-budget.md`: one output
reader retains original process bytes, callable Python signal owners are
deferred during reader startup and restored before notification, and cleanup
keeps its original deadline. Independent correction review and original
consumer assertions support this change. The covered document set and the
freshness check remain unchanged.

Reviewed principle 9/10, D-20, the current Acceptance entries and execution-budget
scope. The Runner owns the requested Gate set; Plans are optional declarations,
and Registry impact cannot upgrade the development verification mode. Formal
Plan Versions select a declared closure and actual Git range explicitly.
Completion reads current raw Gate proof rather than Plan progress. Empty
obligations are NOT_APPLICABLE, while missing mappings for declared product
owners remain UNPROVEN. Historical full-test authorization is no longer a
general execution rule.

The Review Skill and submit entry now pass explicit Plan/range inputs, retain
integration freshness checks, and use the original Gap Detector for proof.
Local reviews verify the selected Git root and endpoints without requiring a
Plan, task or persisted workflow binding. Explicit task input uses the existing
checksum-protected atomic snapshot and revision/CAS; event sourcing is not a
review prerequisite. Concrete runtime capability and lease checks remain.
Independent CLI regressions cover staging, path overrides, frozen baselines,
empty scope and Make forwarding. Mobile mapping changes preserve native runtime
proof obligations and give the existing Swift packaging tests their own source
Gate. Coverage regeneration records that declaration; it supplies no simulator
or release proof.
Coverage now publishes through the existing external ArtifactSession and
preserves tracked source. Shared synthetic Provisioner checks retain framework
proof; concrete Journey sources retain native obligations. The Native Shell
checker follows its existing capability-bound Feature set, and its own source
changes select the original static proof producers. No original native
assertion, explicit completion scope or full-scope obligation is removed.

Complete-command protection for the two Infra self-tests is explicitly owned
at 60/240 seconds; earlier independent Plan/request caps remain effective.
The running-command cancellation fixture separates bounded real readiness
from its unchanged 120ms work window and verifies extinction before fallback
cleanup. Original startup/descendant cancellation and all lifecycle assertions
remain required.

## 2026-11-30 Retained Simulator Shutdown Review

Reviewed the Local Dev integration and resource invariant changes. Shutdown
uses the original version-one `use` action with an optional activity and null
target. It retains source/lease/session fences and cannot install or produce a
build identity. The original owner repairs only terminal legacy records from
the selected workspace/Profile under its existing transaction, preserving
foreign active state and a backup of the original bytes. Acceptance refreshes
the stable binding after physical acquisition and schedules cleanup only for
admitted execution. Source regressions do not establish native product proof.

## 2026-11-30 Parent Deadline Rule Review

Rechecked the Acceptance design and execution-budget changes since the previous
pin. The original Runner still owns the Gate work deadline; parent requests
cannot renew it, and cleanup retains its independent allowance. The knowledge
index links that deadline repair and the native draft-input pitfall. The
generated coverage date adds no product proof. These changes preserve the
existing review rules and require no additional or weaker review authority.

## 2026-11-29 Mobile Delivery Rule Review

Rechecked the changed covered documents against the existing review rules.
AGENTS retains the user-selected linked-worktree boundary and autonomous local
checkpoints, without granting push or merge authority. Acceptance retains the
original Runner, immutable evidence and current-source proof; its SSH selection
binds both target and source-lease resource. Native restarts and mixed-client
scope remain owned by the existing Binding and Provisioner. The local iOS
documentation preserves one resource owner and distinct live/bundled assets.

The diagnostic proposal describes additional Settings and fault requirements;
it is explicitly non-normative and points to the Desktop implementation
contract. Its component names and the generated coverage report cannot prove
product readiness. The knowledge index points to existing lifecycle, inventory
and diagnostic constraints. Original regressions, Native Journeys, full
bilateral standards decisions and independent review remain required.

These document changes require no weaker or parallel review rule. The covered
document hash is re-pinned after this rule review; the hash is not integration
approval or formal Native proof.

## Freshness Contract

Rechecked the rebase's original-evidence, checkpoint and source-bound UI
admission rules. Both original review histories remain below. The compact
request rail replaces only the accepted magnifier/list-trigger presentation;
its original Native Suite retains request identity, first/middle/last landing,
focus, bounded mounts, window containment, frame limits and fixture cleanup.
Rendered checks retain both 34px row measurements and malformed-geometry
rejections after the actual reveal animation finishes. Current prototype
admission records Agent judgment against the present philosophy, not user or
Native acceptance. The original checkpoint verifier and separate final
candidate review remain required. This coverage pin adds no product proof.

Reviewed the hard-rule scope against original-evidence preservation. Dated
historical records retain source paths; current documentation remains
portable. Vendor classification is reused for debug and silent-error checks
while secret detection remains active. Fixture-tree regressions exercise
historical and current documents, authored minified code, vendor secrets and
protocol stdout. Original historical records and ECharts bytes are preserved.

Reviewed the latest incoming Topic revision contract: accepted version, update
time and complete override advance together through the existing selected Topic
runtime; older, foreign and retired observations cannot replace them. Native
updates preserve omitted fields and explicitly supplied empty values; Station
owns their mutation semantics. Current owner tests
and original bilateral assertions remain required. The command opening change
does not retire local help or versioned tools/skills inspection without a Turn.
One request rail and its revealed virtual list share the selected original ID.
Native action and clipboard cleanup failures remain separately visible, with
the original input failure first. Focused regressions are local evidence; the
complete existing Native Journeys remain delivery obligations.
Reviewed the incoming reasoning burst correction at the original reading owner.
Text and unchanged-row events share the existing paint-budget buffer while
retaining every event and sequence. Changed rows, attempt/lifecycle changes,
terminal events and replay fences flush it. The additive burst test verifies
one publication, all eighty reasoning events and subsequent text/terminal
closure; it does not replace the original ordering or native continuity proof.

Reviewed the twelve covered-document deltas in the Provider/Agent integration.
The local checkpoint retains the complete delivery manifest and all original
local assertions; only committed-source Journeys may follow the merge commit.
UI feedback uses the existing prototype ledger and its source-bound admission,
without a required Task or another state owner. The current review Skill already
checks both contracts and their original rejection tests.

The native changes distinguish explicit absent AX controls from read errors,
restore per-call Harness timeouts, and retain the Linux Cell's native input,
clipboard permission, independent SSH/source lease and display ownership.
Existing native/provisioner tests remain the proof owners; platform fixtures
cannot establish current-source Native qualification.

Desktop contracts keep ordered Turn reading, queue and draft storage, artifacts,
workspace reads, Topic model selection and Search observations in their existing
Runtime/Store owners with identity and generation fences. The reviewed Search
and Agent regressions exercise those boundaries. The local-dev Git setup still
uses the reviewed central transport definition, while the documentation and
knowledge indexes only link their existing owners. No additional review rule,
generic fixture or duplicate knowledge entry is required. This review refreshes
the existing policy binding; it supplies no Native Journey or delivery proof.

Reviewed the integration checkpoint's committed-source dependency against the
existing Development Workflow. The same verifier retains the complete manifest,
requires local builds, behavior, original baseline checks and rendered UI proof,
and binds checkpoint results and independent review to that phase. Required
committed-source Journeys run after the local commit and exact-source deployment.
Reverse-sync, GitHub merge and external evidence packing reject checkpoint
results; packing rejects either checkpoint result or review before writing.
Review and conflict Skills now state this boundary. Original Git regressions
remain intact, with phase, missing local proof and publication-write negatives.
This rule review supplies no Native Journey or delivery proof.

Reviewed the UI admission policy correction against the same prototype owner.
Actual user confirmation and philosophy-based Agent admission share one ledger
and source-bound feedback round, with distinct decision makers. Agent admission
requires rendered evidence, a judgment and current rule snapshots; explicit user
review requirements remain binding. Rejection returns to the original Intake
and updates the owning philosophy from concrete feedback. Existing production
Vite and pre-implementation readers enforce the same decision without another
Task, permission store or UI lifecycle. Native and formal proof remain separate.

Reviewed UI feedback as a subflow of the existing Development Workflow.
The prototype Markdown ledger alone owns the feedback round, review and
source-bound confirmation; Dev and review delegate to that owner without
mandatory Plan/Task records or another lifecycle. The review Skill now checks
current-round approval and its presentation dependency digest. New regressions
exercise real Dev CLI registration, unchanged targets, stale/replayed approval,
concurrent writes and the five reproduced Vite bypasses. Operational knowledge
records the single-owner boundary and the limits of chat recognition and
arbitrary Shell writes. Current-source Native and formal Acceptance proof
remain unproven. The earlier covered-doc drift adds only the existing runtime
owner's orphan-simulator sweep contract; default dry run, lease protection and
provider readback remain covered by the existing review requirements. This
freshness review does not claim that a physical sweep was executed.

Reviewed integration admission across submit, divergent merge commit,
reverse-sync and GitHub merge. The shared owner binds both HEADs/base/tree,
complete bilateral scope and original check output; affected builds,
behavior, original standards and independent counterexamples remain required.
Real Git topology and release-entrypoint regressions replace keyword-only
claims. CI consumes external parent-bound evidence using accepted base policy.
First installation uses a distinct installation-review context selected from
accepted-base Git history; removal of an existing owner fails closed. Real
temporary Git repositories exercise absent, installed and removed policies.
Server activation and isolated Agent calibration remain separately verified
properties, never inferred from the source workflow or fixture schema.

Reviewed the Profile resource ID cutover against LDCP-D23/D25/D26/D27.
Canonical Machine Dev owns assignments, instance contents, physical leases and
interrupted preparation/mutation recovery. Readable discovery does not make
display names into identities. Shared references do not authorize overwrite;
the exact decision is revalidated under the physical lease. Mobile startup
connects to its configured Station without deploying it, and iOS Suite cleanup
retains installations while fixture deletion has a separate exact decision.
Provider, native/source, Keychain and clean-source formal evidence remain
distinct. Existing ownership, failure honesty and proof rules cover this
change without a new review policy.

Reviewed the canonical Feature denominator and proof reader across coverage,
gaps, prerequisites, aggregates and continuation. Failed original assertions,
source drift, incomplete scans or cleanup, missing finalizer authority and
changed original references cannot qualify. Shared Features are counted once
while retaining every Domain relationship. Evidence locks use bounded
nonblocking OS attempts, preserve the earlier owner's deadline and record
stage-bound wait and hold costs. Input-owner terminal failures retain actual
argv, exit status and bounded output; closed scan metadata survives JSON
transport without retaining secrets. Tool-version and partial loader
observations remain supporting-only and cannot grant build or product proof.
The existing review rules cover these changes without a new admission owner.

Reviewed ordinary Station equipment's child environment boundary. Acceptance
environment/run IDs and Agent scenario-control/external-runtime parameters
remain in the parent transaction and are not passed into ordinary deployment.
The same parent capture retains original failure bytes, code and run reference.
Real Node child regressions cover Native and Mobile contexts, while original
timeout/reaping and typed cleanup-failure checks remain required. Existing
ownership and failure-evidence rules cover this correction without a new review
policy or a change to Agent deployment admission.

Reviewed Native Product closure's preserved-session launch option forwarding.
Runtime Binding consumes the explicit restore policy and verifies the persisted
Station through a new live binding proof; the caller cannot represent restoration
only by skipping login. Actor/device identity, successor ownership, normal
configuration and original launcher errors remain covered. Focused regression
does not substitute for current-source Native restart or full Journey proof.

Reviewed Native Product closure's next-control interception wait.
An unrelated Toast's dialog role does not establish target occlusion.
Callers supply the actual next selector; missing, detached, disabled, hidden,
zero-sized and foreign-hit targets remain blocked under the same deadline.
The actual emitted JavaScript regression covers these states and preserves
DOM failures. Real clicks, feedback lifetime and product assertions remain
unchanged; candidate timing is supporting evidence, never complete proof.

Reviewed the shared macOS chooser path finder's level-first traversal.
Native shell controls are tested before deeper file-list descendants; the
original depth limit, exact native path, failed-read propagation and copied
CF array ownership remain required. Regressions distinguish shallow success,
direct panel, absence and original read/predicate failures. Actual Native
qualification and the complete product Journey remain separate evidence.

Reviewed the Chat reaction fixture's Direct route replacement barrier. The
existing actor-bound pause joins its worker before transport replacement;
the same finally region restores pause on replacement failure. Regression
must reject replacement with an active worker and preserve the original error.
Actual Native proof still requires healthy-route durable preparation, retained
command hashes, connection loss, exact retry and both receiver outcomes.
This is business-owned fixture ordering, with no consumer-fence bypass,
deadline extension, input reuse grant or new generic review rule.

Native image observation now indexes accepted basenames once per call. Review
requires identical complete output, rejection of unknown delayed images, and
the original bounded inventory, bytes and subprocess deadline. The set is local
to one observation and cannot grant retained installation or build proof.
Existing real-library drift and image rejection regressions cover this change;
no new generic review rule or fixture is required.

The shared Native control error retains its actual queried application PID,
including operator calls with PID zero or a distinct chooser target. Review
preserves the original error/status/duration/deadline and private-value
boundary; existing D-22 and diagnostics tests cover this owner correction.

`tooling/scripts/review/skill-check.sh` recomputes `covered_docs_hash` from the paths above. If any upstream rule changes, the hash changes and the check fails until this skill is reviewed.

Updating this file is a review act, not bookkeeping. Execution Plan files are excluded because mutable Task lifecycle is not an upstream review rule. The PR must explain whether the upstream change required a `SKILL.md` update, new fixture, or knowledge entry.

Reviewed the Chat local-source candidate boundary: non-loopback targets reach
their reviewed deployment without an unrelated active Profile read. Explicit
local mismatch, unbound active fallback, live lease and exact registry checks
remain intact. The existing target-resolution and reset regressions cover the
failure and preserved branches; no new review rule or fixture is required.

## Persisted native platform identity

Reviewed semantic Home lookup and complete build-budget ownership. Home
requires sidebar AXStaticText before reading its value; actual eligible read
failure still propagates. The build deadline includes output verification,
copy, receipt commit and successful observation, with original outer typed
cancellation and cleanup preserved. Existing owner/lifecycle review rules
apply; real OS-boundary regressions and knowledge updates carry the evidence.
No Skill waiver, increased budget or product qualification is introduced.

Reviewed JSON-native platform arrays from the actual native and pnpm producers.
Every OS version-info field remains material; exact JSON roundtrip equality
preserves full receipt comparison. Real compiled native Owner output exercises
stable build reuse and compiler/SDK drift. Consumer equality and original
budgets stay intact. Existing input identity and no-overclaim review rules
apply without a new Skill assertion or complete build-input proof grant.

## Native attribute failure and deadline ownership

Reviewed shared AX failure classification and the unchanged operator deadline.
Optional NoValue/AttributeUnsupported remain absence; required owner windows
must succeed. Communication failures retain status and duration, release CF
values and stop subsequent reads. Each operator attribute uses the original
remaining focus deadline and rejects late returns. Actual embedded regression
covers failure, absence, CF release, wait caps and two stable samples.
Existing actual-observation, single-owner and bounded-lifecycle review rules
apply without a Skill assertion waiver, new budget or product proof grant.

## Original Node tool execution observations

Reviewed actual asynchronous loader and ordinary Worker boundaries. Node
thread data binds the real same-PID caller and separate Worker file entry;
registration/creation/initialization samples stay incomplete. Synchronous
observation ends before async registration to preserve valid null-source CJS
delegation. Native TypeScript formats retain bytes and incomplete compiler
provenance without changing actual output or exit. Real transferred options,
workerData, transformed ESM, CJS and zero/nonzero exits cover the boundary.
Ordinary Worker synchronous hooks now retain actual loaded file/source bytes,
cache and terminal presence. Internal asynchronous loaders remain outside that
hook; the same public asynchronous delegate observes actual registrar modules
and dependencies before the unchanged registration, then restores runtime
sampling in finally on success and original failure. AsyncLocalStorage confines
inner-observer suppression to the original delegated resolve/load chain, so
repeated registration records only the final actual source once. Separate
registrar/runtime inventories use the same byte Owner and shared 4096 bound.
It preserves the exact loader result,
including null-source CJS, transferred options, cache selection and original
exits. The shared byte/output Owner emits only the current asynchronous load.
The public asynchronous resolve adapter now preserves the delegate context,
result and error identity. The same CJS Owner records one actual resolution or
failure under the unchanged inventory and output limits. Real default/custom
failures retain their errors, cache and exits; actual loads link to prior
same-thread/entry resolution without cumulative module/failure emission.
Actual registrar hashes, dependency loads, repeated registration, original
undefined returns and errors before/after normal registration are covered by
real observed/unobserved controls with transforms, CJS null source, cache and
zero/nonzero exits. Registrar samples remain explicitly incomplete.
Registration lifetime, internal termination, compiler and cache provenance
remain unclosed; all thread samples stay incomplete. The real transferred-option
test asserts both worker bytes and transformed/null-source async observations.
Concurrent samples now use independently
identified fragments, each complete pipe write within the POSIX 512-byte bound.
The sole parser rejects missing, duplicate, changed and identity-mismatched
fragments under original output/process limits. Actual barrier-released Workers
roundtrip large inventories after another Worker terminates; no shared mutex
can remain owned by the terminated thread. Complete transport does not close
forced-termination input lifetime; no completeness grant follows.
Existing actual-input, lifecycle and no-overclaim rules apply; no complete
tool/cache/build grant or assertion waiver is introduced.

Reviewed post-load file lifetime observation. Deleted, changed and unreadable
inputs retain original loaded bytes and actual final state; they produce
incomplete samples rather than throwing during producer cleanup. Version
qualification rejects these gaps. Real Launcher regressions cover deletion,
restored-mtime mutation and terminal/exit retention. Existing lifecycle and
no-overclaim review rules apply without a new Skill assertion.

Reviewed the supporting real pnpm version-workload observer, original cache
selection, actual launcher NODE_PATH, CJS/ESM module bytes/resolution failures
and delegated native dlopen/library samples. Node exit and native-load samples
remain distinct; the original command exit is retained, including nonzero
Rspeedy version exit. Bounded atomic fragments preserve large observations
without extending the existing two-second process protection. The owner reads
only loaded code, grants no complete tool/cache/build or product qualification
and is not registered as a Gate probe. Existing actual-input, explicit-lifecycle
and no-overclaim rules apply without a new assertion waiver or severity change.
Three real source regressions and eight actual installed version observations
provide supporting evidence; full build inputs remain unproven.

## Installed Node launcher environment

Reviewed the exact pnpm shell template, installed manifest/bin identity and
real pre-tool Node observation. Actual cwd, PATH, NODE_PATH, image inputs and
lookup names/links/absence are retained without scanning unselected package
directories. Unknown templates, selection changes and observation drift reject.
The environment-only record is not a Gate registration, tool execution,
generated workspace producer or build grant. Existing actual-input,
single-owner and no-overclaim rules cover the change; no SKILL assertion,
severity or proof boundary changes. Real temporary launcher tests require
tool code to remain unexecuted, and actual installed observations cover five
projects/eight launchers under the original supporting deadline.

## Installed project and bounded reader inputs

Reviewed the nearest-workspace pnpm manifest selection and the separate
project observer's direct/flat inventory, complete installed bytes, actual
dependency links, optional absence, native dependency refusal and exec paths.
The helper remains unregistered and does not qualify bin launcher NODE_PATH,
workspace generated outputs, complete builds or live Gates. The shared reader
groups at most 32 files per task while retaining four threads, eight pending
tasks, all current file bytes and the original deterministic digest and cleanup
contract. Existing Review actual-input, explicit-lifecycle and no-overclaim
rules cover this change without an assertion waiver or severity change.
Focused source regressions and actual stable observations supply evidence;
timing comparisons do not replace current-source complete Gate qualification.

## Installed compiler and SDK inputs

The build contract now binds actual rustup compiler/Cargo delegates, full
compiler installation bytes, selection files and the sole Cargo include graph.
The native installation owner observes actual dyld images, checks delayed-image
transitions against their original images, and binds the complete C toolchain
and selected SDK. Make's normalized environment reaches these observers.
Compiler or SDK drift invalidates both retained build stages. Review's existing
actual-input, source-of-truth and bounded-lifecycle rules cover the change;
unknown loaders, selection conflicts and incomplete observations still reject.
The installation helpers do not establish complete cache-wrapper, native
dependency, build-script, live-runtime or product proof. Dedicated native/Rust
tests and the build invalidation regression supply source evidence; no generic
severity rule or proof assertion is relaxed.

## Authenticated Recovery Activation Ownership

Recovery status belongs to the authenticated Session before Messaging has a
local Engine. After native restore commits, Recovery publishes the actual
Actor/Profile/Home Station/Endpoint binding before its status refresh.
Messaging alone verifies that binding against current native readback and
rebuilds scope. Review rejects fabricated identity, authentication or inbox
events, status-dependent activation, lost-wake timer removal, and async work
that survives Session epoch, activation generation or teardown boundaries.
Existing source-of-truth, runtime freshness, lifecycle and evidence rules cover
this refinement without changing `SKILL.md` policy or generic review fixtures.
The store/runtime regressions and fresh-device Native qualification calibrate
the boundary; they do not replace the complete formal product Gate.

## Native Preview And Thread Cursor Ownership

Desktop's native preview boundary grants the exact selected or materialized
file through the shared Tauri asset-scope owner. Review rejects directory or
neighbor-file grants and swallowed authorization failure. Existing native
boundary, single-owner and typed-failure rules cover this constraint; the
exact-file qualification and owning recurrence knowledge provide calibration.

Thread read cursors use committed positive authority sequences from the
current conversation root and that Thread's replies. Review rejects a pending
zero sequence, an unrelated timeline cursor, or relaxed Engine validation.
The existing projection-ownership and complete-evidence rules cover this
constraint. Root-only and reply projection regressions plus the real dual-client
Native qualification supply supporting evidence; full product closure still
requires the original formal Gate. No new generic Review Skill or fixture
taxonomy is introduced.

## Serialized Public Metadata Audit

Existing immutable-evidence and secret-scan rules cover the shared execution
graph contract. Byte audit validates the complete serialized graph through
the original ExecutionGraph validator before exempting its closed subtree
from payload field-name heuristics. Text and resolved-credential scanning
remain mandatory for all keys and values. Marker-only or malformed metadata,
ordinary payload and registered files receive full scanning; audit never
rewrites evidence or grants producer provenance. Direct/child writer and real
Runner publication regressions cover the boundary. This refinement requires
no new Review Skill behavior or generic review fixture.

## Installed Input Reader Ownership

Existing complete-input and cleanup rules cover bounded installation reads.
The shared installed-input Owner enumerates metadata in deterministic order,
reads all bytes using four threads and at most eight pending tasks, and joins
readers on every terminal path. Review rejects caches, mtime substitution,
escaping link admission and probe-budget expansion. The public tree regression
covers identity preservation, read overlap, queue bounds, content drift and
failure cleanup; original Node and Runner identity tests remain intact.

The pnpm installation boundary owns manifest/bin resolution once and observes
the actual installed version-switch child without replacing CLI selection,
spawn or output. Review requires both installation trees, actual path links,
Node images, optional cache absence and native dependencies. Missing delegates
reject before execution rather than causing a probe installation. Metadata
retains its original command-only qualification; installed CLI observation
cannot qualify compilation, package resolution, SDKs or live product inputs.
Mach-O dependency observation excludes only the same image's explicitly
reported self-install ID. Actual missing load dependencies still reject.
Real temporary CLI delegation/byte-drift and compiled-dylib regressions
calibrate these existing complete-input rules. No new Review Skill behavior
or generic fixture taxonomy is needed.

Native terminal cleanup retains one writer and its original result or failure.
Process stop with preserved state and final state release have separate
transitions; a missing verified successor remains a failure while final owned
release still executes. Actual launch PID and bound proxy port survive stop.
Endpoint-before-proxy ordering and joint PID/port release use the original
remaining deadline; a live process retains its storage, staging and logs.
Review rejects republished cleanup evidence, skipped state release or renewed
child cleanup tails. AX diagnostics retain the original lifecycle phase,
attribute status and measured duration; later success cannot explain an
unobserved earlier failure. Existing lifecycle, immutable evidence and
failure-honesty rules cover these refinements, with the native release and
observation regressions providing calibration. They supply no product PASS.

## Synthetic Source Fixture Isolation

Temporary build and attestation repositories must not execute operator Git
Hooks or inherit asynchronous IDE Git telemetry. Their source operations use
native Git, remove telemetry variables, disable Hooks at the command boundary and
retain bounded child commands, while real repository Hooks and original
build/source/cancellation assertions remain intact. A real recording Hook
regression covers fixture creation and subsequent commits; existing isolation
and lifecycle review rules cover this correction without a new generic
review fixture or Review Skill behavior.

## Provisioning Process Cleanup

Existing source/proof and lifecycle rules cover the reviewed equipment boundary.
Current-Profile Native must equip through Local Dev before retained leases and
health/source/protocol readback. Review must reject conversion of a typed Launcher
cleanup failure into an ordinary block, including the Desktop build observer.
Runner records failed provisioning process cleanup independently from successful
remaining Environment/Cell cleanup and stops downstream even without an optional
failure flag. The focused public-boundary and real Runner regressions verify
these obligations; they do not supply product proof or extend execution budgets.

## Native Startup SDK Ownership

D-22 identifies Wry's WebView constructor as an independent activation owner.
The existing review rule against startup focus stealing covers the official
Wry 0.57.1 dependency correction, initial focus configuration and required
on-screen native-window observation. The recurrence knowledge records the
resolved SDK boundary and invalid diagnostic authorization-sheet baseline.

## Native Chooser Qualification

D-22 adds an independently observed process-scoped chooser descriptor. Existing
review rules for closed contracts, same-source evidence, ownership and
non-interference apply unchanged. Review must reject missing/reordered phases,
copied Cell/run/source identity, changed selected files, an unclosed panel,
or operator rebaselining. The Driver is the sole sampling owner; Binding consumes
the parent qualification and shared picker retains the real trigger and panel.
The dedicated fail-closed regressions and actual parent/child qualification
cover the amended boundary. Equipment qualification does not establish product
or physical input proof; no second Review Skill or synthetic PASS mechanism is
needed.
The hidden-WebView negative fixture prevents screenshot-only qualification.
No separate review workflow or policy owner is introduced.
The Driver's observation and selection now share an AX panel finder, and the
closed descriptor records actual absent/present/absent panel presence.
Window/sheet counts cannot prove the absence of a native panel. Existing
ownership and evidence rules cover this correction; the dedicated regression
preserves constant window counts while exercising real typed panel transitions.

## Fixed Scope Continuation And Public Metadata Review

Acceptance D-23 keeps the complete required scope separate from one bounded
request's dispatch. Review requires the original DURABLE manifest, complete
inventory hashes, current source and input identity, DONE/PROVEN, successful
cleanup and current authoritative resolution before reusing a producer.
Concurrent, consumed, crashed, stale and raw-ledger resumes must fail closed.
Only a clean unique request-work expiry permits one explicit next request;
an earlier actual failure, prerequisite block or incomplete proof still requires
qualified repair when later work exhausts the request. Only the exact undispatched
stop projection without an acquired run or measured work is exempt. Session
regressions and the original full-scope failure report calibrate this existing
fail-closed rule; no separate Skill admission flow is needed.
Other stops require qualified repair. Opaque or live inputs remain pending
without owner-injected identity. Cancelled work retains its complete entrypoint.

Deterministic input declarations must constrain actual child inheritance.
Review rejects whole-environment invalidation, reuse without declaration,
hidden external oracle inputs, original prerequisite reference drift, and
request reordering that changes the frozen graph or required scope.
Pending work and its producer closure must advance before unrelated fresh
reruns. Resolve dependencies per root so an unstarted aggregate cannot promote
a completed prefix ahead of an interrupted independent root.
Scheduling retains the latest actual observation across original sealed reports
for one continuous source/graph/context candidate. An undispatched result cannot
erase earlier execution, and a new actual failure supersedes earlier completion.
History validates original report hashes and complete candidate scope, resets on
candidate change, and supplies no reused proof or current result. Four real
Runner requests and sealed-history corruption/reset regressions cover this rule;
the existing ownership and exact-source review contracts remain sufficient.
Sole request expiry is administrative preemption, not a business hang.
Observer heartbeats are liveness only; bounded buffers, actual nonblocking
stderr, backpressure dropping, restored CLI stream mode and joined shutdown
must be verified. The execution/observer tests and independent Runner
filesystem/process exemplar cover these requirements under the existing
owner, fail-closed and exact-source review rules; no new Skill workflow or
generic fixture taxonomy is needed.

Input-owner launch failures retain the original typed Launcher diagnostic and
bounded output through the normal redacting writer, including failed original
proof validation. Review must distinguish supporting diagnostics from product
proof and an unobserved transient cause from a successful replay. Internal
owner observation reuses OperationObserver without changing input digests or
deadlines. The real timeout/child-cleanup/Runner sealing regressions and
observation-identity checks cover these requirements under the existing
failure-honesty, bounded-lifecycle and exact-source rules.

MachineDev self-check reuse additionally binds actual negative and canonical
candidate port states and temporary-parent identity through the original APIs.
The concrete Owner preserves the full MachineDev command and has no Profile,
registry, listener ownership or product-equipment authority. Existing actual-input,
no-hidden-oracle and original-proof rules cover this boundary. Real independent
listener drift and command/equipment rejection regressions calibrate it; the
complete unchanged command still requires before/after qualification and formal
execution. No generic Review Skill policy or admission flow is added.

The complete development-workflow command uses a separate concrete Owner for
its Node/Plan/skill-check composition. It reuses the existing metadata-only
pnpm/Cargo observations and binds actual shell utilities, the reviewed macOS
Perl SHA-256 stdin delegate, loaded module bytes/resolution and native XS
images. Temporary-parent permissions, disposable Git configuration and
initialization templates are actual fixture inputs; every workflow fixture
disables machine Hooks before the first commit. Unknown checksum shims,
configured Perl loaders, conditional Git configuration and executable signing
or fsmonitor paths remain unqualified. The existing actual-input, source-owner
boundary and original-proof rules cover this closure without another generic
Skill policy. Real checksum byte and temporary-parent mode drift regressions,
complete-command qualification and formal execution calibrate the boundary.
Node compile caches, package-manager switching, probe deadlines, original
checks and cleanup remain subject to their existing contracts.

Profile alias conflict checks belong to the public Provisioner factory.
Constructor routing merges disjoint roles without another equality rule or
environment acquisition. The existing single-owner review rules apply; the
Profile binding regressions and owning pitfall record provide calibration.

Pre-acquisition source capture can exhaust only the request budget without
owning a Gate handle or product resource. Review requires the normal full-scope
Session terminal, not-required cleanup, unchanged actual dispatch count and a
verified original manifest for continuation. Owner, mixed, interrupt and
publication failures retain their separate diagnostic and repair semantics.
The real Runner regression covers both before-entry and in-capture expiry,
original producer reuse and canonical continuation; existing lifecycle and
fail-closed review rules cover the change without a new Skill workflow.

Public metadata serialization accepts only closed compiler graphs and actual
ArtifactRefs. Payload field redaction, secret text, known values and encoded
value checks remain active. Every publication and reader validates the complete
inventory; damaged historical evidence is never repaired or relabelled.

The Acceptance Review checklist explicitly requires complete bounded scope,
original producer and prerequisite references, current authority, and actual
closed inputs before proof reuse. It rejects wrapper/version-only identities
and empty declarations hiding external state. Original equipment references
must remain stable across command, cleanup and resume while the owner verifies
current material inputs.
Architecture metadata qualification binds the installed pnpm package and
loaded images, effective configuration, workspace metadata, and actual
rustup/Cargo delegates, libraries, settings and configuration include bytes.
Temporary fixture configuration is observed independently. Node compile
caches and automatic package-manager switching are disabled in both command
and probe. This qualification covers the reviewed registry metadata command;
it does not cover builds, other pnpm commands, Profiles or live product state.
The metadata/Node input tests, original registry command qualification,
execution graph/session, evidence store/redaction and public Runner tests
calibrate these checks without a new generic fixture taxonomy. The fixed-scope
and original-equipment invariants govern recurrence. Supporting probe diagnostics,
framework checks and historical observations cannot establish product or
performance proof or erase an original cleanup failure.

## Gate Time Contract Review

Python Gate lifecycle validation resolves repository AST and shared Core
inheritance without executing imports. Direct aggregate ArtifactSession
producers require observed source identity, artifact writing and completion;
unused imports and text markers are insufficient. Runtime proof admission is
unchanged. The validator regressions cover aliases, cyclic imports and missing
source/write/completion, and synthetic entry regressions cover PASS, FAIL and
BLOCKED evidence publication. Gate collections consume Catalog IDs instead of
copied launch definitions and retain their explicit time protections. Existing
ownership, complete-cutover and exact-source rules cover this change; no Review
Skill behavior or generic fixture taxonomy changes.

Profile resource resolution, local snapshot identity and Native executable
handoff are covered by the same ownership and exact-source rules. Review
requires the parent Cell's frozen root, path and binary hash, child validation
at binding construction before prelaunch identity readback, without rebuilding,
isolated run-created accounts and storage, and actual
restart plus receiver-visible continuity. Generated credentials remain in the
parent authentication capability and redaction scope. Profile, build, borrowed
session, prelaunch identity, source-drift and restart regressions guard these
boundaries; framework checks alone remain insufficient for Native product proof.

The Review Skill explicitly distinguishes fenced local source snapshots from
clean remote Git-object deployment, accepts canonical target-Profile equipment
without active binding mutation, and requires deployment readback under the
retained source lease. Local Station negative fixtures must own the listening
socket through the unchanged product assertion and cleanup. The controlled
occupied-port regression, complete Machine Dev Gate, source-drift regressions,
and owning operational pitfalls calibrate these requirements; they do not
provide Native product proof or change the generic review fixture taxonomy.

Request resource limits, Catalog command protection, explicitly owned
operation limits, required business windows and measured performance
objectives are distinct. No default or tier-wide Gate work cap remains.
Cleanup replaces the unwound work alarm; process termination and resource
cleanup share one fixed phase tail. Earlier outer deadlines preserve their
actual identity and limiting constraints. Missing performance targets and
domain progress contracts remain unproven.

An accepted policy change starts a fresh Session from verified durable
manifest/session lineage, preserving full scope without copying requests or
PASS. Same-policy restore verifies the original producer contract above. Current virtual-clock and real
process/Runner regressions cover long work, fixed protections, cancellation,
publication and lineage hash rejection. The existing prerequisite invariant
and governing execution-budget document carry these requirements.
Existing review rules cover ownership, complete cutover, failure honesty and
current-source proof; no SKILL behavior or review fixture taxonomy change is
required. Source checks do not qualify native product or performance scope.

## Native Input And Operator Focus Diagnostic Review

The macOS observation implementation now shares bounded AX initialization
across operator-only and operator-plus-panel reads. Two independent stable
focus samples run in one owned subprocess under the original focus deadline;
every waiting panel sample checks the same frozen operator baseline. The old
separate probes and focus loop are deleted. Selection and observation keep one
panel finder, original waiting windows, path/hash checks and owned stop.
Pointer reads use the existing ctypes/CoreGraphics boundary and release the
event. Complete probe-startup regression retains the actual mode/PID argument
layout alongside the independent focus-algorithm checks.
Existing ownership, timeout, complete-cutover and proof rules cover this
refinement without new Skill behavior or fixture taxonomy. Current-source
Native qualification and the complete original product Gate remain required;
synthetic regressions and performance diagnosis cannot provide product PASS.

The accepted D-22 policy is unchanged. Every native-input refusal now requires
the policy owner's actual mode/isolation observation, attempted operation,
expected capability and recovery action. macOS operator-focus failures retain
observed PIDs or bounded probe state without private window titles. No new
input authority, timeout, fallback or product proof is introduced.
The command and preparation regressions verify Runner sealing and Reporter
projection, retaining BLOCKED/UNPROVEN and rejecting a forged resource.
Existing review rules cover these owner-produced diagnostics; no Skill behavior
or fixture taxonomy changes. The existing diagnostic pitfall records the cases.
Probe failure type and code location now survive adapter response decoding;
`adapterErrorType` remains separate. Regression executes the actual child
failure wrapper and excludes private error text. Existing origin, redaction
and supporting-only rules cover this change; the passing parent replay does
not establish the cause of the earlier failed product observation.

## Semantic Mouse And Health Observation Review

D-22 now names the existing element-origin Selenium Actions sequence for
semantic mouse clicks. The actual SDK payload retains press/release, zero
synthetic movement duration and failed-action propagation; native observation
retains events, rendered options, selected-value readback and cleanup.
Core owns one bounded health probe. Native Tauri preserves actual HTTP status
or safe transport failure fields, assigned target and recovery action, leaving
unperformed source attestation unevaluated. Real loopback success, refusal and
503-to-Runner-to-Reporter regressions verify the diagnostic contract.
Existing review rules already require ownership, complete failures and current
proof. No Skill behavior or fixture taxonomy changes; the two owning knowledge
entries and affected runtime/diagnostic regressions carry these concrete cases.

## Open Thread And Durable Fault Phase Review

The existing message projection owner refreshes only the open Thread whose
conversation and kind still match, for both invalidation and reconciliation.
Pending message, Thread payload and count reads cannot repopulate a reset scope.
Thread count and ID equality still require the original dual-client Native proof.
Reaction fault injection reuses the existing actor-bound worker pause so the
real UI prepares over a healthy route before the TCP proxy interrupts dispatch.
The prepared, failed and recovered command retain one ID and byte hash.
Pause cleanup and all existing UI failure, retry and receiver assertions remain.
The existing ownership and proof rules apply without a Skill policy amendment;
the fault ownership knowledge entry now records the required preparation phase.
Focused source checks pass. Current full product proof remains unproven.

## Owned SSH Connection Review

The existing source lease owns the connection and private socket. Runner
projects its descriptors through explicit parent and ordinary child contexts;
borrowers acquire no release authority. Each remote operation verifies both
the actual master PID and the still-held source lock, with no reconnect after
loss. The guard replaces itself with the requested command instead of adding a
remote process supervisor. Windows and persistent leases keep their existing
lifecycle, and forward processes retain separate cleanup ownership.
Target/owner/PID mismatch, actual lease loss and cleanup have real assigned-host
qualification; product proof remains independent. The new guard regression
checks actual file-lock ownership, command nonexecution after release and dead
socket rejection. Existing lifecycle and proof rules apply without a Skill
policy amendment.

## Generic Lease Diagnostic Review

The canonical Provisioner retains Profile holder observations and remote lease
configuration/acquisition failures through BlockedError. A failed SSH handshake
does not establish remote lock ownership or source drift; source verification
remains explicitly unevaluated. A bounded real subprocess timeout verifies the
producer, cleanup, Runner sealing and Reporter projection without changing proof
or lease policy. Existing resource diagnostic and lease checks pass. The existing
diagnostic review contract needs no new Skill rule.

## Supporting JSON And Action Focus Review

Reporter accepts hash-verified same-run supporting arrays and scalars while
keeping source observations object-only and excluding nonobjects from runtime
and deployment projections. Sealed-value regressions cover valid arrays,
misleading metadata, corrupted bytes and invalid source type.
Action buttons animate explicit visual properties instead of inherited
visibility. An actual public-component probe on the assigned native binary
isolated a stalled visibility transition; the same keyboard sequence succeeds
when only the transition properties change. The native producer records allowed
input names and actual control animation state. These observations support
attribution and do not replace original dual-client product proof.
Existing ownership and proof rules cover both changes; no Skill policy changes.

## Batch Fixture And Native Diagnostic Review

Product transcript/thread diagnostics now preserve individual UI call boundaries
and raw rejected message, summary and transcript projections. Nested failures
retain the innermost first failure. Exact acceptance predicates, polling budgets,
receiver assertions and supporting-only evidence classification are unchanged.
Existing ownership and evidence policy cover this diagnostic extension; the
current semantic regressions exercise rejected-state retention and nested errors.
Thread replies are read from both real panels after visible UI opening, with
exact IDs, content, order and summary comparison. Initial proof and recovery
consume one reader; obsolete timeline preview selectors are removed. Missing
interaction rows retain actual pane, rows, scroll and Thread observations while
the nullable message predicate remains unsatisfied. Receiver-divergence and
missing-row regressions cover these changes. Existing proof and ownership rules
apply; no Skill policy amendment is required.
Thread localization is captured once for the contract's Alice role after both
panel reads and before closure. Regression executes the real checkpoint owner
to retain its duplicate-capture guard.
Cold timeline reply counts do not imply loaded reply IDs. Both Desktop summary
and panel now consume the existing shared Thread surface; Gate identity checks
run after visible on-visit loading and still require exact count/ID equality
for both actors and recovery. Cold hydration, stale timeline and divergent
summary regressions cover this ownership correction. No eager fetch, new
runtime owner or proof relaxation is introduced; existing Skill rules apply.
Semantic keyboard input now yields the WebView event loop between keys within
one async target-bound call, using the same explicit interval as native input.
The emitted-script regression exercises deferred focus and control creation;
Reaction selection retains actual focus, events and overlay Message ID through
the existing durable Step owner. Keyboard proof and business budgets remain
unchanged. Existing Driver ownership and supporting-evidence rules cover the
correction; no Skill policy amendment is required.
Ordinary command failures now retain the actual implementation source file and
Gate class instead of the script-entry module `__main__`. The actual subprocess
regression verifies this public failure report; existing diagnostic ownership
rules apply without a Skill policy amendment.

The Fixture owner groups account reads by exact Station and checks both
containers in one SSH operation. Identity completeness and per-account
uniqueness remain mandatory; manifest hydration and pre-contact drift checking
remain separate operations. Native Station mismatch diagnostics retain the
actual assigned Profile, deployment, endpoint and expected/observed identity.
Product closure persists Step boundaries as supporting observations and checks
the already-hydrated login Actor ID while retaining device readiness. Existing
ownership and proof rules cover these changes; no Skill policy change is needed.

## Bound Fixture Target Review

Contacts now commit once per verified Station target with all pair-level
readback assertions preserved inside that transaction. Target validation is
not cached across runs or leases. All Native interactions polls journal actual
predicates and their unfiltered projections in isolated nested sampling contexts,
as supporting observations without changing any assertion or budget. Non-poll
Harness and Station readbacks journal actual call boundaries; RPC observations
leave expected-rejection judgment to the enclosing negative assertion. Input
payloads remain absent from these observations. Existing
ownership, atomicity and evidence rules cover these changes; no Skill policy
amendment is required.

Target resolution now validates one live lease and each candidate Profile once
per operation, retaining exact, stable and drift checks without cross-operation
caching. The held-lease subprocess is bounded. Native interaction login consumes
the already hydrated Actor ID and records consumption baselines. Direct fault
handles preserve canonical launch/discovery/proof. Chat consumers use the
existing TCP proxy, durable command identity/hash and visible recovery; encrypted
connections do not claim HTTP path or wire-byte proof. Retired HTTP fault
consumers, helpers and registrations are removed. The new owning pitfall
supersedes the old HTTP constructor qualification. Existing policies cover the
cut; no Skill policy amendment is required.

Ordinary command failures retain their observed exception and Gate implementation
owner. Launcher timeouts retain actual command and termination observations;
they do not infer missing capabilities. Native Step observations remain supporting
evidence with no product proof. Existing source, lifecycle and evidence policies
cover these changes; no Skill policy amendment is required. Real termination and
durable Reporter regressions cover the changed boundaries.

Implicit Chat Fixture URLs resolve by one exact match among current reviewed
Profile bindings before loading deployment inputs. Explicit targets, stable
protection and live lease verification remain strict. Refusals preserve actual
owner observations without granting reset authority or product proof.
Existing source, topology and single-owner review policies cover this rule;
SKILL.md needs no amendment. The new target-resolution regression and knowledge
pitfall cover active-secondary/primary-proxy use, ambiguity and negative checks.
Live qualification retains dual Station source readbacks, both resets, primary
proxy listener release and complete mismatch diagnostics through Reporter.

## Fixture Consumption and Terminal Publication Review

Native Gates consume the prepared Fixture validator instead of a second raw
boolean authority. Reset and retained-existing modes remain distinct; the
actual mutation owner still validates reviewed targets and the live OS lease.
Early initialization, result publication and owner SIGINT now retain the full
selected scope through an immutable stop observation and independent run report.
SIGINT is not relabeled as timeout, and sealed Gate evidence is never rewritten.
Real child regressions verify termination, captured output, cleanup and untouched
downstream mutation under the unchanged budget. Existing source, resource,
single-owner and immutable evidence review policies apply without a SKILL.md
amendment; the existing native Fixture and proof invariants are updated.

## Desktop Build Input Review

The canonical build owner rejects conflicting source projections and binds
Desktop build environment, configured tool bytes and protoc includes.
Applet discovery and external source hashing remain in the existing applet
build owner; read-only inventory and real builds use the same discovery
function. Source and configuration changes invalidate binary reuse, while
generated output changes do not. Receipts remain build caches and confer no
Gate proof. Existing exact-source and single-owner review rules cover this
change; no review policy or knowledge amendment is required.

## Resource Producer Review

Resource diagnostics preserve only owner observations and explicit unevaluated
scope. Credential values and device identifiers are excluded.
Home Station inherits Core's generic CredentialRef resolver; a concrete
override must represent a different credential source and retain diagnostics.
Configuration presence, inventory counts, source identity and declared missing Gate procedures
remain distinct from product proof. A failed inventory command does not prove
device absence, and a missing Linux readiness document does not prove display
absence. NCP controls resolve the original manifest Profile; publishing clients
use their resolved Station Profile. Existing evidence, source and role-boundary
review rules cover these changes without a new review policy.

## Frozen Source Dispatch Review

Budget execution now stops downstream dispatch on the first source drift,
after preserving the active Gate's result and cleanup. This implements the
existing fixed-source proof rule; it does not introduce source rollback,
workspace mutation, a timeout waiver or another authorization gate.
The real-child regression covers drift before and during execution, terminal
cleanup, original aggregate identity and untouched downstream mutation.
No SKILL.md amendment or new knowledge entry is required.

## Parent Runtime Reset Lease Review

Ordinary Gate commands now borrow the verified live descriptor through the
existing Launcher; extra descriptors remain forbidden for capability-context
Gates. Chat's concrete Profile map stays business-owned and revalidates each
non-stable, tracked-clean deployment target. Boolean flags cannot authorize
mutation. Real shell-child descriptor tests, target mismatch/stable rejection
tests, and reset-before-local-storage admission retain the existing trust
boundary, so no review policy amendment or new generic fixture is required.

Acceptance's Fixture reset reference remains scope metadata. The Runner now
acquires the canonical Machine Dev OS lease before provisioning, revalidates
the frozen identity while locked, retains the descriptor through cleanup, and
releases it last. CLI and parent runtimes share one implementation. Current
Profile protection, workspace capability, topology and exact-source rules
remain unchanged; no review SKILL.md policy amendment is required.

The fixture-authority lifecycle regression verifies real descriptor inheritance,
contention, failed validation, failed resource cleanup, metadata clearing and
release. The existing Machine Dev suite verifies admission and source fencing.
Catalog allocations follow registered binding categories; explicit Gate
requests retain unsupported-input rejection.

## Parent Context and Native Preparation Review

The parent environment now projects and restores all eight canonical lease
fields during credentials, provisioning and cleanup. A real OS-held lease
probe verifies the parent path rather than only child descriptor inheritance.
Native macOS input admission precedes source builds and PREPARING state.
Its default delegates to the Native Input contract's semantic-nonintrusive
mode; no local exclusive session is inferred from an unset variable.
The tray provisioner admits its required exclusive input before packaging;
the selected Runtime Cell owns the Acceptance driver build and smoke probe.
These changes preserve physical assertions and isolation requirements.
No timeout threshold or review SKILL.md policy is widened.

## Actionable Blocked Result Review

The Gate execution contract now separates a legitimate blocked proof from an
incomplete diagnostic handoff. Reports verify the original sealed Gate result,
source identity, artifact hashes and inventory before projecting observations.
Consumers retain root dependency paths and original producer references.
Missing resource checks do not prove absent devices or an unfinished product.

The existing fail-closed, exact-source and evidence-honesty rules already reject
these overclaims; no SKILL.md policy change is required. Reporter regressions
cover valid blocked diagnostics, missing and cyclic dependencies, changed
aggregate fields, stale source, corrupted or borrowed artifacts, secret
redaction, structural judgments and the real CLI refusal path. Business owners
still supply resource observations and recovery actions. These additions do
not waive product evidence, clean-source runtime or resource authority guards.

## Gate Execution Contract Review

The Acceptance design adds explicit prerequisite closure, lifecycle budgets,
source-bound repair attempts and separate terminal cost ownership. Structural
consumers reference original durable producer manifests; missing proof blocks
dispatch. Interrupted active Gates retain failed, partial and unproven state,
while untouched Gates remain unexecuted. Scope, thresholds and product proof
strength stay fixed across repairs.

These changes use the existing exact-source, explicit-scope, cleanup and
failure-honesty review rules. No `SKILL.md` change is needed. Synthetic Runner
fixtures now verify unique producers, cancellation, failed prerequisite
isolation, publication interruption and repair qualification. The prerequisite
proof invariant and bounded Station inventory pitfall document the ownership
contracts. Business scenario reuse and native product proof remain unproven.

## 2026-10-27 Review Pipeline Hardening

The review pipeline gained four review-system safeguards. `run.sh` now runs the
client social-wire and runtime-boundary checks (plus their deterministic
contract test) on every review instead of relying on per-app checks, and runs a
knip-backed dead-code report as a strictly non-blocking advisory that SKIPs
when the toolchain is absent; CI provisions the pinned knip fixture without a
full workspace install. The retired identifier scan moved from a hard-coded
shell branch to a validated registry (`retired-refs.json` rendered by
`retired-refs.mjs`) with per-entry path/content scopes and ignore allowlists.
The code-structure decision contract now requires an explicit `finding` or
`accepted-advisory` disposition for every current advisory signal; decisions
recorded under the older contract are stale and must be re-recorded.

No covered upstream document changed, so the `covered_docs_hash` is unchanged.
`SKILL.md` was updated because its hard-rule and structure-decision policy
changed directly; the existing registry fixture and the decision unit tests
own executable coverage, so no new generic fixture or knowledge entry is
required.

## 2026-10-27 Desktop Upload Modal / Device Link Merge Review

The cross-branch merge brings instant image upload preview, the stable
device-link modal, and same-account mobile scan login onto the attachment
line, adding the `@peers-touch/schema` workspace package, the
`schema-core`/`device-link-core` portable crates, the `device_link` Station
subserver, and the `mobile-scan-login`/`shared-schema` architecture modules.
Covered-doc changes are limited to the doc index, local-dev environment
doc, Mobile client base, and the knowledge index; they change no review
severity, fixture, or hard-rule set. One real cross-branch defect hidden by
auto-merge was fixed during integration (a new background upload caller
passed the pre-refactor argument count to the progress-sink
`upload_multipart` signature), plus merge-only hygiene fixes the incoming
branch did not carry (hard-rule line layout in two mobile unit tests and
new crates absent from root `.gitignore`). `SKILL.md` needs no new rule; the
existing source-bound, no-mock, clean-tree, and boundary checks already
cover the integration. This refresh rebinds the hash to the merged
covered-doc set.

## 2026-10-27 Agent Usability Depth Merge Review

The cross-branch merge brings the Agent usability depth delivery onto the
attachment-viewing line. Its covered-doc delta is the new experience-design
engineering layer (`docs/architecture/engineering/experience-design`),
registered as an active architecture module, plus doc-index updates. The
review semantics for comparative experience review and the data-model
contract already live in that layer; `SKILL.md` needs no new severity or
rule for this repository-only merge. Mechanical conflicts were resolved from
source intent (locales as disjoint key union, Cargo.lock re-resolved through
`cargo fetch`, Tauri command imports matched to the merged module set after
the cron/tts wrapper deletions). This refresh rebinds the hash to the merged
covered-doc set.

## Merged Worktree Retirement Skill Review

The only covered-doc change is one new row in the `AGENTS.md` Skill table for
`pt-merged-worktree-retirement`, which governs post-merge worktree
verification, delegated cache cleanup, non-rebase squash alignment, machine-dev
rebinding, and separately authorized remote branch deletion. It changes no
review severity, fixture, or acceptance rule; cache ownership stays with
`pt-debug-space-clean` and PR lifecycle with the `pt-github-*` skills. No new
fixture or knowledge entry is required.


## Current Source Review

The covered-source delta since the prior refresh is the native adapter section
of Acceptance integration: direct process-owned AX observations, shared bounded
read recovery, checked one-shot actions, normal AppKit window tiers and
source-owned Quick Look pixels. Existing source, lifecycle, ownership and
native-evidence rules cover these refinements. The native driver supplies real
AppKit responsiveness regressions and the integration playbook; no review
severity change, waiver, new Skill rule or generic fixture is needed.

The attachment-viewing changes add no covered upstream rules. The merged
master source already contains the attach-only Mobile runtime evidence,
current finalizer bootstrap inputs, Darwin shared-cache image identity, and
archived release scope. The existing review policy requires exact source,
native evidence at the declared strength, immutable publication, and explicit
UNPROVEN scope, and remains consistent with those contracts.

This refresh binds that reviewed source set. It changes neither severity nor
verification requirements. No new Skill rule or generic fixture is needed;
the attachment change supplies focused native, cancellation, integrity, and
completed-cache restoration regression evidence at their existing owners.

The generated Acceptance coverage inventory was regenerated for the current
date. Its Feature/Gate counts and proof states are unchanged; only the generated
date changed. Existing freshness and current-source rules remain sufficient,
with no new Skill rule, fixture, or knowledge entry.

## Social Search Delivery Review

The Search delivery review retains the current upstream rule hash. The existing
review policy already requires original authority, consumed-source publication,
bounded cancellation, retained navigation context and successful cleanup.
Search's existing knowledge invariant and source/native Gates now cover missing
issuance retention, no-store page reconstruction, historical anchors, actual
Back controls, paint sampling and exact-selector account probes. These are
business-specific corrections under the existing review rules; no additional
Review Skill or generic golden fixture is required. Source regressions remain
distinct from current native product proof.

## Desktop Search Continuity Review

The Desktop runtime contract now delegates bounded query subscriptions and
previous-result projection to one headless coordinator while native owners
continue to control read validity, cancellation and opening. The interaction
contract keeps draft input separate from displayed query and preserves results,
selection and scroll until commit. Existing lifecycle, dependency and evidence
rules cover this change; the business Gate owns the added rendered-frame
assertion. Functional observations do not replace current formal native proof.

## Generated Coverage Inventory Review

The generated Acceptance inventory now includes the registered Desktop/Mobile
Search and unified-client Features: 48 wired Features and zero global proven
Features. These counts describe wiring, and retain unexecuted or stale evidence
as unproven. They were checked against the Feature and Gate catalogs. Existing
source-bound proof rules already require this distinction; no review rule,
waiver, fixture deletion or severity change is introduced.

## Search Source And SQLCipher Knowledge Integration

The covered index changes add the canonical Desktop/Mobile closed-domain Search
source and its precisely bound native evidence to `docs/README.md`, and the
raw-byte SQLCipher key pitfall to `docs/knowledge/README.md`. The covered Desktop
runtime contract makes Search session-scoped after Messaging, with an on-demand
Shell overlay and identity/Station invalidation instead of a persistent page.
These changes were reviewed against the existing domain ownership, runtime,
current-source evidence, security and knowledge-delta rules. The current review
Skill already requires those boundaries and rejects inherited PASS; no new
review authority, waiver, `SKILL.md` rule or fixture is needed. The architecture
registry fixture checks the exact Search module and capability IDs.

## 2026-10-24 X-Config Service Deploy Skill Registration

`AGENTS.md` registers the new `pt-x-config-deploy` skill for service
binary/runtime deploy and rollback on the corpstable and preview hosts.
The skill consumes the env-repository placement and git-crypt runtime env
without changing review severity or the existing hard rules
(`station-profile-bypass` remains Station-only; the deploy skill explicitly
does not publish catalogs or touch the OAuth broker). No new review
fixture is required: it introduces no new machine-detectable code pattern
beyond the existing no-secret and unreviewed-topology rules.

## 2026-10-24 X-Config Distribution And Knowledge Coverage Review

`AGENTS.md` registers the new `pt-x-config-catalog-publish` skill, and the
knowledge README indexes the new XCFG-D06 invariant and the mobile proto
regen pitfall. Review now also performs Knowledge Coverage Review: a new
cross-layer contract, runtime-semantic proto section, module path, or
paid-for failure mode with zero matching knowledge must add a governing
entry or record an explicit `no_growth_needed` waiver, and documentation
must not restate decisions or describe persisted state that the code only
derives. `SKILL.md` was updated with this checklist; the large-requirement
documentation playbook carries the authoring-side steps, so no separate
fixture is required for the documentation-consistency judgment.



Current Experience admission validates package references and current source at
the final boundary. Graph recovery requires an executable route and state
ordering is total. Immutable historical holdout integrity is separate from
current reevaluation and reciprocal promotion binding. Prototype/Quality
consumers and negative regression fixtures cover these refinements; GitHub
Review keeps its existing stale-proof and independent-judgment requirements.

## 2026-10-22 Comparative Experience Review Integration

Experience Design now includes one comparative subsystem: a frozen Outcome
Oracle, two identity-neutral and independently reviewed Journey observations,
deterministic paired differentials, a blind semantic review, sealed identity
reveal, independent Peers disposition and proposal-only Target Contract
projection.

`pt-product-design-methodology`, `pt-prototype-design` and `pt-quality-check`
consume the canonical compare CLI. Positive, negative and boundary calibration
plus source tests cover stale bindings, author overlap, graph closure,
deterministic priority, causal overclaim and unauthorized projection.
Framework incremental value remains `UNPROVEN` until a separate Quality-owned
sealed blind A/B.

GitHub Review already rejects stale evidence, overlapping authors, missing
proof and self-approved product claims. Its `SKILL.md` and generic hard-rule
fixtures do not need CER schema or ranking copies; review should consume the
Quality evidence projection and preserve the same claim boundary.

## 2026-10-20 Experience Identity Contract Review

Experience Cases and independent review receipts now use stable workflow
principal IDs, exact canonical digest binding and reviewer non-overlap. The
control plane no longer owns Ed25519 signatures, a trusted issuer registry or a
user-managed key path. Content-addressed holdouts retain immutable
case/result/review chains.

This makes ordinary Agent injection executable without weakening current-input
or independent-review checks. `pt-product-design-methodology`,
`pt-prototype-design` and `pt-quality-check` were updated to consume the new
identity contract. GitHub Review already rejects stale, overlapping and
unproven evidence, so its `SKILL.md` and generic fixtures require no semantic
change. Closed-schema tests explicitly reject the removed attestation shape.

## 2026-10-20 Experience Design Control Plane Integration Review

The canonical Experience Design Control Plane now includes Product-to-Wireflow
contracts, UI Grammar, deterministic evaluation, exact evidence matching,
independent review receipts and the subordinate source-fenced Reasoning Kernel.
Quality owns blind packages, exposure, scoring and retirement; the Kernel owns
Journey, trust, recovery and deterministic primary selection inside the
control-plane boundary.

`pt-product-design-methodology`, `pt-prototype-design` and `pt-quality-check`
consume the canonical CLI. GitHub Review continues to own final merge judgment
and already treats missing, stale or unproven evidence as a hold, so its
`SKILL.md` does not copy the Experience schema or ranking policy.


## Mobile Origin Contract Review

The Mobile lifecycle contract follows the shared origin normalizer: every
build accepts canonical user-selected HTTP(S), while malformed origins and
identity substitution remain rejected. Acceptance binds the reviewed Profile
through the existing Station-add flow; no launch-time development-origin
environment variable is consumed by the app.

This reconciles the current implementation and accepted transport choice with
the upstream removal of phantom configuration. It does not change review
severity or evidence policy; no new Skill, fixture, or knowledge rule is needed.

## User-Accepted Execution Closure Review

The release report now records the user's accepted Chat / Social execution
closure and PR authorization separately from full release Acceptance.
Deferred Gates retain their source-bound status, and full client and aggregate
proof remain `UNPROVEN`. Normal authenticated setup is reused without treating
that setup as proof of revocation, permission denial, or Session isolation.

The report changes no Gate contract, evidence rule, or review severity. The
existing exact-source and explicit-scope rules already cover this distinction;
no `SKILL.md`, fixture, or knowledge update is required.

The generated coverage report is synchronized with the current registry's
Federation lifecycle, mixed private Social, and release analysis wiring.
Its Proven counts remain zero. This updates a derived wiring inventory,
without claiming product proof or changing review policy.

## Release Operation Evidence Review

The release report and recovery contracts now require eighteen native operation
cells with immutable Journey, platform, step, screenshot, and receiver bindings.
The aggregate validates each cell against the current candidate and accepts
only completion results from its own execution.

These rules strengthen the existing review requirement for exact-source,
receiver-visible proof. The current review Skill already rejects stale,
Harness-only, and incomplete evidence. No new review procedure is required;
the release operation and aggregate regressions enforce the concrete binding.
## 2026-10-20 Architecture Diagram Final Review

Canonical diagrams now use viewpoint-specific schema v3 layouts instead of one
universal card scene. Dynamic routes use explicit `alt` / `else` branches;
runtime topology keeps per-install transports and Relay deployment separate;
Authority Map separates Frame / Touch Session authority from App domains; and
sequence flows preserve Frame mediation and receiver-visible completion.

The renderer rejects clipped routes, duplicate authority assignments,
overlapping or crossing topology tracks, node/label collisions, and overlong
sequence or matrix text. Focused negative tests and raster review cover these
failures. The existing `architecture-viewpoint` rule already owns these
judgments, so `SKILL.md`, generic review fixtures, and operational knowledge do
not need another rule.

## 2026-10-20 Architecture Diagram Index Review

The project architecture now lives under `docs/architecture/architecture.md`.
Canonical project diagrams and new or redrawn module diagrams use module-local
Diagram specs, stable IDs, one explicit viewpoint, one arrow meaning, and one
shared SVG renderer. The scene schema expresses boundaries, peer groups, real
nodes, and reviewed orthogonal routes instead of a generic card stack.
Markdown embeds only finished SVG assets. The module index is projected from
the existing architecture registry, while diagram reverse references are
projected from actual SVG links.

`SKILL.md` now blocks stale canonical SVGs, indexes, missing Diagram specs, and
mixed viewpoint semantics. It also requires rasterized visual review for
hierarchy, text fit, connector routing, and overlap. `diagram-render.test.mjs`,
`document-index.test.mjs`, and both generators' `--check` modes cover visual
asset, module-index, and reverse-reference drift.
No operational knowledge entry is required because this is a documentation
governance contract rather than a runtime invariant or recurring production
pitfall.

## 2026-10-20 Architecture Viewpoint Review

The global architecture now distinguishes Client ↔ Station runtime topology
from the Model contract substrate. Proto-first remains a contract authoring
rule and no longer implies that Model is a runtime intermediary or visually
dominant layer.

`SKILL.md` gained the blocking `architecture-viewpoint` rule and explicit
cross-client checks for Runtime Topology, Reuse Topology, Authority Map, and
Deployment Topology. The architecture methodology and document standard now
require one arrow meaning per diagram and separate build/data-flow views.
No generic bug fixture is required because this is a documentation-semantic
review rule rather than a source-code defect pattern.

## 2026-10-17 Outcome Comparison Review

The current unversioned complex Plan contract binds a human-readable planned
outcome comparison covering user experience, product capability, architecture,
technology, and quality/operations. Execution may update only evidence-bound
actual results; Completion Review binds the full report digest.

`SKILL.md` gained an Outcome Comparison checklist for baseline honesty,
concrete Journeys, Task/Gate coverage, planned-section immutability, source-
bound actual results, and report-digest completion evidence. `planctl` fixtures
cover planned drift, actual-result updates, existing Plan readability, and
rejection of synthetic `schemaVersion` fields; no separate review fixture is
required because these are deterministic Plan contract failures.

## 2026-10-17 Cross-Client Reuse Review

The accepted Cross-Client Runtime architecture now defines two client forms,
three release targets, a reuse-first placement ladder, second-consumer
extraction, headless-first UI sharing, and machine-registered bounded semantic
divergence. Active Mobile coding guides and Proto tooling now use the shared
Tauri Mobile TypeScript/Rust path instead of independent Kotlin/Swift product
trees.

`SKILL.md` gained a dedicated Cross-Client Reuse checklist so review evaluates
semantic duplication that manifest inventory cannot detect, distinguishes
ordinary Presentation Policy/Host adapters from true divergence, requires
`reuseDivergences` for the latter, and keeps platform proof cells independent.
Architecture-governance tests cover shared pnpm/Cargo dependency discovery and
divergence record integrity; no generic bug fixture is required.

## 2026-10-17 Release Acceptance Index Review

The Acceptance README now links the frozen 0.0.1 Mobile iOS and Desktop
release plan. The plan itself remains excluded from the freshness digest and
does not change review severity, evidence policy, or implementation ownership.
No `SKILL.md`, fixture, or knowledge update is required.

Current Experience admission validates package references and current source at
the final boundary. Graph recovery requires an executable route and state
ordering is total. Immutable historical holdout integrity is separate from
current reevaluation and reciprocal promotion binding. Prototype/Quality
consumers and negative regression fixtures cover these refinements; GitHub
Review keeps its existing stale-proof and independent-judgment requirements.

## 2026-10-20 Experience Identity Contract Review

Experience Cases and independent review receipts now use stable workflow
principal IDs, exact canonical digest binding and reviewer non-overlap. The
control plane no longer owns Ed25519 signatures, a trusted issuer registry or a
user-managed key path. Content-addressed holdouts retain immutable
case/result/review chains.

This makes ordinary Agent injection executable without weakening current-input
or independent-review checks. `pt-product-design-methodology`,
`pt-prototype-design` and `pt-quality-check` were updated to consume the new
identity contract. GitHub Review already rejects stale, overlapping and
unproven evidence, so its `SKILL.md` and generic fixtures require no semantic
change. Closed-schema tests explicitly reject the removed attestation shape.

## 2026-10-20 Experience Design Control Plane Integration Review

## 2026-10-16 Bot Module Governance Review

The existing Bot product architecture is now registered as an active module
with machine-readable ownership, required-document metadata, and accepted
ADR-lite decisions. This closes fail-closed architecture discovery without
changing review severity or introducing a new product rule. The current
GitHub Review Skill already rejects unregistered active modules and consumes
the shared architecture validator, so no `SKILL.md`, generic review fixture,
or knowledge entry is required.

## 2026-10-16 Acceptance Scheduling Review

Development verification now uses one mutually exclusive mode per pass:
development iteration, current closure, completion, or explicit full/release.
Review rejects automatic escalation, `UNPROVEN` backfill, and any tier-filtered
sequence followed by an unfiltered aggregate that reruns the same Gates.

The existing D-20 review boundary already owns this judgment, so
`pt-github-review/SKILL.md` does not need another rule. The Acceptance Infra
boundary test now pins the four modes and rejects the duplicate command shape;
no business Gate fixture or knowledge entry is required.

## 2026-10-15 Development Operation Authority Review

DWF-D47 and LDCP-D21 make reviewed non-stable Profiles the authority for
routine environment provisioning, deploy, restart, and exact-scope reset.
Worktree-local Profile creation no longer uses a human authorization receipt,
and coherent local commits are workflow-owned checkpoints that may precede
exact-source runtime proof. A checkpoint is not Acceptance or delivery.

Review replaces `unauthorized-environment-creation` with
`unreviewed-environment-topology`: invented remote hosts or credentials,
dirty/untracked deploy definitions, unsafe worktree-local Profile files, and
Profile-pipeline bypasses remain blocking. Stable selection is connect-only by
default, stable reset remains forbidden, and namespaced deployment transport
refs are not collaboration publication. Push, PR, merge, release, history
rewrite, worktree lifecycle, and stable mutation remain separately governed.
Focused Machine Dev and source-sync tests cover these boundaries; no new
general review fixture is required.

## 2026-10-14 Lightweight Development Flow Review

DWF-D46 now uses one optional atomic task snapshot, runner-owned Acceptance
scope, advisory Hook output, and one public task-close entrypoint. Review keeps
current-source evidence, real runtime admission, fixture coverage, and Skill
freshness, but does not require event sourcing, host capture, or cryptographic
review receipts for trusted internal development.

## 2026-10-14 Cross-Branch Preservation Review

Parallel worktree review exposed a delivery gap: a PR's three-dot diff and green
checks do not prove that the prospective merge tree preserves behavior already
landed on its target branch. The GitHub Review Skill now requires overlap
classification as `PRESERVED`, `INTENTIONALLY_SUPERSEDED`, or `UNPROVEN`, checks
both coverage loss and unjustified deletion/weakening, and uses `range-diff`
after an actual rebase or cherry-pick.

This is review judgment over the final merged source. It reuses
`pt-branch-conflict-guardian` for semantic conflict evidence and
`pt-code-structure-review` for duplicate-owner and incomplete-cutover findings.
It does not introduce a new Skill, Plan field, worktree-order model, scheduler,
PR state, or CI authority. Canonical marker checks in `skill-check.sh` cover the
new behavior; no generic code fixture is required.

## 2026-10-14 Node Connectivity And Relay Review

The reviewed architecture now replaces the custom WSS/mount data plane with
standard libp2p Direct/Circuit v2 transport into the canonical Station router.
Logical `station_peer_id` remains independent from Node PeerID and route
coordinates. Relay owns only bounded admission and control; Desktop Station
Access owns route selection and publishes immutable `RouteLease` values to one
app-scoped `StationRuntime`.

`SKILL.md` gained a dedicated Node Connectivity and Relay checklist because the
new identity, Host ownership, private-CA health, failover/replay, hard-cut, and
exact-source proof boundaries are reusable review requirements. Existing NCP
Gates and hard rules provide executable coverage, so no generic review fixture
or new knowledge entry is required.

## 2026-10-15 Public API Documentation Index Review

`docs/README.md` now routes external callers to the canonical `docs/api/`
contracts and states that public HTTP contracts are defined there once. This
clarifies documentation ownership without changing review severity, evidence
requirements, or implementation boundaries. Existing single-source,
API-contract, and documentation-consistency rules already cover the change, so
no `SKILL.md` update, generic review fixture, or knowledge entry is required.

## 2026-10-05 Architecture Taxonomy Review

Architecture sources now live under `domains`, `platform`, `shared`, and
`engineering`. The module registry explicitly distinguishes taxonomy indexes
from capability-owning modules and permits stable module IDs to map to nested
physical roots. GitHub Review continues to consume the shared governance
parser, so severity and review semantics are unchanged. Generic Skill path
templates and registry references were updated; module-governance tests cover
taxonomy admission, unregistered nested modules, and module-ID/basename
independence. No generic review fixture is required.

## 2026-10-05 Review

Large PR-range quality aggregation exposed inherited nonblocking stdin on the
structure classifier: synchronous fd 0 reads could fail with `EAGAIN` before
classification. The classifier now switches the inherited handle to blocking
mode at its explicit stdin boundary, and a focused regression verifies the
ordering. This is a `ci_tooling_update` plus `review_fixture`; review semantics
and severity are unchanged.

DWF-D41 makes Development close one exact, resumable cross-owner transaction.
Review now rejects declaration-only completion, wrong-owner Plan cancellation
or release, new-work admission while a close receipt is unfinished, and
environment unregister while declaration, active-work, PlanMount, or lease
remains live. `implementation-ready`, `delivery-ready`, and `close-ready` are
distinct claims; only the last consumes
`DevelopmentCloseReceipt=CLOSED`. Deleted-worktree recovery requires exact
workspace, mount, and owner identity.

`pt-github-review/SKILL.md` was updated because standalone review and close
readiness behavior changed directly. The coordinated-close invariant,
owner-level regressions, Completion Auditor fixtures, architecture module
registry, and Skill marker checks provide deterministic coverage; no generic
code-review fixture is needed.

DWF-D40 makes explicit user no-Plan intent an authoritative standalone
execution boundary. Review must reject Agent-created placeholder Plans,
Plan/Task/Session/active-work fabrication, and delivery tooling that upgrades
standalone work into tracked work. It must still require declaration, focused
verification, review, honest unproven scope, and cleanup.

The Dev Workflow, God View, Plan persistence, and GitHub PR Skills now carry
that boundary. `skill-check.sh` enforces the markers and rejects restoration of
the removed unapproved Plan. Plan runtime tests use generated temporary Git
fixtures instead of a live repository execution Plan; no generic review fixture
is required.

## 2026-10-04 Review

DWF-D37 removes Completion Review from IDE Hook and Workflow Binding
authorization. Review now requires a repository-native, request-scoped
capability, internally derived delegation digest, assessment digest, and HMAC
proof while preserving immutable current-source checks. Independent reviewer
launch remains a Dev Workflow obligation because the machine proof establishes
delegated assessment provenance, not cognitive independence.
The generic PR review Skill needs no behavior change; the Completion Review
owner, product contract, host-neutral invariant, and focused regression suite
carry this boundary.

DWF-D34 through DWF-D36 separate non-destructive Agent integration projection
from machine-wide cleanup, project one equivalent canonical TRAE Hook into
every participating root, and remove the projection's circular dependency on a
grant issued by the Hook being installed. Review now rejects ordinary
projection that depends on unrelated-worktree idle state or a Hook-issued
grant, singleton bootstrap assumptions, implicit cleanup, interchangeable
cleanup grants, or destructive cleanup without global-idle proof.
`SKILL.md`, the owner-rooted workflow invariant, and dedicated multi-root,
control, Kernel, and Action Store fixtures cover these checks; no generic
review fixture is required.

## 2026-10-05 Retired Product Reference Review

The retired external product identity was removed from tracked documentation,
historical transcripts, prototype copy, and benchmark paths. Review now blocks
that identifier in every tracked path and text file, with runtime-generated
fixtures proving both surfaces without preserving the identifier in source.
`pt-github-review/SKILL.md` records the new blocking code. No knowledge entry
is required because the hard rule and regression test fully encode the
repository-wide invariant.

## 2026-10-03 Review

`AGENTS.md` registers the governed OAuth2 Client Vercel publishing Skill.
Existing review rules already cover secrets, architecture ownership, runtime
evidence, and canonical Skill sources. The Skill's deterministic tests cover
frontmatter, registration, provider drift, stdin-only secret sync, and
deployment verification, so no `pt-github-review` behavior or fixture change
is required.

## 2026-10-02 Review

The Agent architecture is now registered as an active module with an explicit
minimum-usable chat capability and current root documentation. Existing review
rules already cover architecture ownership, source containment, exact-source
evidence, and generated contracts, so no `SKILL.md` or fixture change is
required.

## 2026-10-01 Review

Owner-rooted workflow binding review now additionally requires atomic OWNER
publication, exact current Development Session validation before child
assignment, one atomic execution-session claim per assignment,
latest-per-action Completion Review selection, persisted PreCompact/PostCompact
lineage continuity in one receipt per binding, and a one-time installer grant
tied to the exact live OWNER `skills` action. Installer lifecycle state must be
published before destructive reset, fallible preflight must precede grant
consumption, and reset failure must remain observable as `BLOCKED`. `SKILL.md`
and the owner-rooted invariant now carry these checks; dedicated workflow and
installer regressions cover each failure mode. Completion Review schema v2 also
uses a new canonical namespace, so pre-hard-cut requests are preserved but
never loaded or migrated.

Owner-rooted workflow binding replaced peer conversation bindings. Review now
requires canonical OWNER/WORKER/REVIEWER lineage, exact current Action Receipt
selection, live assigned reviewers, and no worktree-wide identity fallback.
TRAE multi-root review also requires one descriptor-selected bootstrap,
target-derived owner selection, active-editor mismatch rejection, global-idle
hard-cut admission, and deletion limited to the old conversation and Action
Receipt stores. `SKILL.md`, workflow regression fixtures, and the owner-rooted
invariant cover the new omission, stale-child, and bootstrap-authority risks.

Resource-plan selection no longer treats healthy reusable inventory as
Runtime Owner readiness, and incompatible non-null digest expectations cannot
be merged onto one physical resource. Planner-owned lease admission now also
requires complete allocation fences and one matching `READY` result, rejecting
pending or quarantined resources. Existing runtime ownership, exact-source
identity, and fail-closed resource conflict rules already cover this behavior.
Dedicated resource-plan and lease-admission regressions prove these boundaries;
no `SKILL.md`, generic review fixture, or additional knowledge entry is
required.

## 2026-09-30 Review

Development Workflow and Local Dev Control Plane are now registered in the
central architecture module registry. Their existing accepted decisions were
normalized to the ADR-lite document contract without changing behavior; this
adds fail-closed ownership discovery and requires no GitHub Review rule change.

Completion Review now derives a deterministic fixed-point blocked candidate
when a successful Task has no ready successor but other Plan branches remain
blocked. The Plan lifecycle owner still performs the atomic transition and
verifies the exact candidate digest.

Independent completion review found that per-target greedy allocation could
park a constrained target despite a feasible wave-level assignment. Mandatory
demand now uses deterministic global matching with constrained-target priority;
the pinned-versus-flexible regression is part of the resource-plan suite.

The superseded skill-rollout implementation was removed after all live setup,
audit, and host projection ownership moved to agent-integration. Historical
Plan references remain documentation only and are excluded from live routing.

`DWF-D32` adds one Dev Workflow-owned cross-module resource-plan contract.
Module Skills emit declarative impact, the existing machine declaration ledger
holds concrete intent, and Local Dev or Acceptance Suite Runtime retains
physical lifecycle ownership. Review must reject module-owned provisioning,
partial target reservations, optional-demand starvation, stale fencing results,
missing-receipt provenance adoption, bare-ID result joins, and business Gate
lifecycle actions. The new resource-plan and Agent-impact tests cover those boundaries;
no GitHub Review severity or fixture schema change is required.

`pt-agent-development` adds an Agent-domain policy for deterministic impact
classification, proof reuse, minimal deployment, ownership splitting, and
failure attribution inside the existing Development Workflow. It does not
change GitHub Review severity or ownership. The co-located policy tests and
18-commit MCA-P04 replay fixture provide the required regression coverage; no
generic review fixture or `pt-github-review/SKILL.md` change is required.

## 2026-09-29 Review

Authored source changes now route through `pt-code-structure-review`. The
specialist uses stable `STRUCT-01` through `STRUCT-09` rule IDs, explicit
blocking conditions and exceptions, schema-validated positive, blocking, and
false-positive anchors, and advisory-only structural signals. Its decision is
bound to source and rubric identity before quality evidence and GitHub Review
consume it. Fixture schema validation is not presented as cross-model proof.
The review interface now accepts one range, path/depth, or PR selector and
derives file classification, advisory signals, source identity, rubric hash,
verdict fields, and per-file coverage. Reviewers submit semantic findings only;
the source-bound and fail-closed requirements are unchanged.

## 2026-09-29 Suite Runtime Review

Acceptance Framework D-21 adds a closed, domain-neutral Suite Runtime contract
for multi-scenario lifecycle reuse. Review must reject Scenario-owned build,
deploy, account, client/device launch, storage, or login; Harness-only product
proof; missing receiver assertions; unbounded launch counts; and incomplete
cleanup. The new `pt-acceptance-pipeline-auditor`, Plan schema regressions,
Suite Runtime unit tests, and operational invariant provide deterministic
coverage. Existing GitHub Review severity and evidence rules remain valid, so
no `pt-github-review/SKILL.md` or golden fixture change is required.

## 2026-09-28 Review

Local Dev Control Plane schema v1 excludes mutable Git HEAD from machine
registration authority without a development-stage version bump or compatibility
reader. Review rejects persisted HEAD and command-specific reconciliation while
preserving declaration/Session source fencing, exact runtime build readback, and
fail-closed root/branch identity.

Desktop development startup now treats Vite and Tauri as one managed runtime:
only a complete source-matched pair is reusable, partial pairs are reconciled
before port checks, and required generated bindings are prepared through the
canonical model generator. The machine control-plane Gate owns the regression;
no GitHub Review `SKILL.md` rule change is required.

Desktop navigation ownership now removes the standalone Notes host page and
makes Settings the sole owner of My Files, Cron Jobs, Channels, and Command
Palette access. The dedicated Native Desktop Gate has an exact-source Runtime
Manifest and cleanup contract, while the official Note applet remains unchanged.
Existing Desktop, locale, source-of-truth, and Acceptance evidence rules already
cover this change, so no `SKILL.md` or review fixture update is required.

## 2026-10-01 Review

The documentation index now registers the OAuth Login Broker architecture.
Existing review rules already cover architecture ownership, encrypted
credential storage, exact-source Acceptance, and evidence freshness, so no
`SKILL.md`, review fixture, or knowledge entry is required.

## 2026-09-28 Review

Desktop navigation ownership now removes the standalone Notes host page and
makes Settings the sole owner of My Files, Cron Jobs, Channels, and Command
Palette access. The dedicated Native Desktop Gate has an exact-source Runtime
Manifest and cleanup contract, while the official Note applet remains unchanged.
Existing Desktop, locale, source-of-truth, and Acceptance evidence rules already
cover this change, so no `SKILL.md` or review fixture update is required.

## 2026-09-27 Review

LDCP-D15 remains the governing profile reset-policy contract. The control
plane, Peers Dev projection, local environment skill, and fixtures now derive
reset protection from the canonical Profile ID and no longer read the
superseded control-mode field. The existing review rule already enforces this
contract, so no GitHub Review `SKILL.md` or fixture change is required.

Architecture Module Governance adds a positive module registry and shared
changed-path validation to review. `pt-github-review/SKILL.md` now treats
unregistered, incomplete, overlapping, or capability-inconsistent active
modules as blocking architecture findings. Parser, Hook, Plan, Review and
integration-audit regressions provide executable coverage; no generic golden
review fixture is needed.

The `peers-touch-git` integration adds the reviewed Worktree Governance product,
state, experience, Acceptance and execution contracts under the existing Local
Dev Control Plane. Existing review rules already cover owner-state isolation,
worktree identity, destructive-operation authorization and evidence freshness,
so no `SKILL.md`, fixture or knowledge change is required.

## 2026-09-26 Review

The current upstream source set retains the existing review behavior for
runtime identity, profile authorization, Development Session evidence, and
continuous Plan execution. No `SKILL.md`, fixture, or knowledge change is
required; this refresh records the post-history-migration source bytes and the
Station Access coverage projection after its completion proof.

The 2026-08-29 refresh covers execution-status and evidence updates under the
Acceptance framework. It does not change review behavior, so no `SKILL.md`
change or additional review fixture is required.
## 2026-08-29 Review

`AGENTS.md` added the fail-closed Execution Worktree Binding contract. Local
review target establishment now verifies that persisted binding and stops on
identity drift. No fixture or knowledge entry is required because the
executable verifier and its dedicated contract tests own deterministic
coverage.

The Mobile agent-entry link cleanup removes developer-home absolute paths
without changing review behavior.

## 2026-09-01 Review

D-18 now requires explicit evidence-run ownership, bounded process-group
extinction, parent-only Mobile Harness actions, and closed nested response
schemas. These strengthen existing security and lifecycle checks without
changing the review workflow or requiring another fixture.

The Checkpoint 2 review additionally applies bounded process-group extinction
to Mobile build commands and requires freeze-review receipts to conform to the
governing closed v1 schemas and digest domains. These strengthen existing
lifecycle and review-integrity checks without changing the review workflow.

The final Checkpoint 2 transport review requires monotonic end-to-end receive
deadlines and mandatory byte ceilings for every Appium response, including
page source and HTTP error bodies. This strengthens the existing bounded-I/O
review rule without changing the review workflow.

The transport closure further requires incremental body reads so trickle
traffic cannot extend a total deadline, plus unconditional response closure on
HTTP error paths. No review workflow change or additional fixture is required.

The final deadline closure requires finite launch timeout inputs, bounded
post-handshake request-frame reads, and propagation of one capability deadline
through nested parent-side Appium operations. It also closes Appium status
`HTTPError` responses. These refine the existing lifecycle review criteria
without changing the review workflow.

The r20 closure additionally requires an authenticated absolute wire deadline,
typed timeout preservation, cancellation-aware HTTP and lease waits, bounded
resource-lock acquisition, and retained cleanup ownership for partially
created Appium sessions. These strengthen existing lifecycle and authority
review criteria without changing the review workflow or requiring a new
fixture.

The r23 closure adds bounded channel-lifetime request-ID replay protection and
requires child-side polling facades to derive every nested operation timeout
from one absolute deadline. These refine existing replay and deadline review
criteria without changing the review workflow.

The r25 closure requires a stable authenticated persistent-ledger key, one
absolute deadline across parent cleanup, rejection of handler completion
observed after its deadline, and path-key ordering for source manifests. These
strengthen existing authority, lifecycle, and review-integrity checks without
changing the review workflow or requiring a new fixture.

The r28 closure requires an explicit non-sensitive environment allowlist for
context-enabled Gate children and carries the parent cleanup deadline and
cancellation signal through Station reset verification and its process group.
Dedicated regressions now cover secret exclusion and cancelled reset cleanup.

The r29 closure applies the same fail-closed environment and process-tree
requirements to direct context launches and deployment-owned Station Fixture
commands. It also requires complete, idempotent closure evidence for Mobile
resource-lease broker, ledger, descriptor, and authentication-key owners, and
requires governing-source manifests to be regenerated from current pack-local
bytes before review input is sealed.

## 2026-09-02 Review

D-19 introduces canonical result algebra, protected evidence-finalizer
registration, and finalization-aware proof admission. Review must verify strict
JSON decoding for every authority-bearing input, exact executable source
identity without module/package shadowing, and rejection of required-finalizer
`PROVEN` manifests whose finalization record, identity digests, finalizer ID, or
published tuple does not match the protected binding. Dedicated planner,
validator, registry, and coverage regressions own these checks.

## 2026-09-09 Review

Runtime Provisioning WS2/WS3 and Ephemeral Launch Context EGLC-W1/W3/W4 were
reopened for current-source self-validation repair. Strict SSH host
verification, git-tracked source identity, generated-report exclusion, and
cross-process monotonic deadline translation strengthen existing review
requirements without changing review workflow or requiring a new review
fixture. Final aggregate closure also requires source identity in the run report
and allows only an exact current-source result envelope to supersede stale
historical evidence; stale latest evidence still fails closed without that
envelope.

The C08 fresh-process correction makes the existing dependency direction
explicit: Core attestation validates an injected remote source identity, while
concrete Provisioners own strict-known-host SSH acquisition. A dedicated
fresh-process regression and operational pitfall now guard the boundary. This
strengthens structural review without changing the review workflow or requiring
a new golden review fixture.

The native Driver follow-up makes caller-owned run storage explicit for
runtime logs. Review must verify that business Gates consume `TauriDriver`
through bounded `argv` launch, retain the catalog timeout, and remove the old
Gate-owned `make desktop` process path rather than adding a fallback. Existing
Driver and launch-context regressions cover the generic lifecycle contract; no
new review workflow or golden fixture is required.

Execution governance now requires an explicit concurrency decision for every
implementation slice. Review must reject parallelism without dependency,
write-set, generated-output, shared-resource, verification, and integration
analysis; it must also reject unexplained serialization, stale-agent metadata
promoted to a blanket spawn ban, overlapping write sets, or missing integrator
reconciliation. Context Anchors now expose completed delta, ready queue,
execution mode and lanes, conflict controls, critical path, and an
evidence-backed ETA or `unknown`; resume synchronization must not interrupt
already-authorized execution. These changes update review behavior directly,
so `pt-github-review/SKILL.md` was updated; no new golden fixture is required
because `review/skill-check.sh` enforces the canonical Skill, Goal template,
Goal rubric, and Anchor markers directly.

Goal execution now uses an adaptive Ready/Parked queue and requires fixed-point
exhaustion before a tracked Goal can be marked blocked. This changes execution
orchestration, not PR review severity or evidence semantics, so the existing
review skill and fixtures remain sufficient.

The Mobile Acceptance coverage update adds lifecycle and native-platform
surfaces while preserving the existing rule that unrun physical or destructive
Gates remain explicitly `UNPROVEN`.

## 2026-09-10 Review

The Conversation Authority and native Desktop runtime-cell consolidation
strengthens existing ownership, exact-source, platform identity, and cleanup
requirements. The review skill already covers those checks, so no workflow or
fixture change is required.

## 2026-09-13 Review

Development Workflow now separates public resource intent, exact-source
functional Journeys, formal Acceptance proof and delivery review. This changes
execution and completion discipline, while PR review continues to consume
formal Acceptance and quality evidence rather than machine-local Development
records. `pt-dev-workflow`, its specialist Skills and `pt-completion-auditor`
were updated; `pt-github-review/SKILL.md` needs no behavior change. The canonical
skill check now enforces declaration, functional-fence, first-failure and
release markers directly.

At that time, Machine Dev used a human-created exact-tuple environment receipt.
DWF-D47 and LDCP-D21 supersede that receipt in the active workflow while
retaining tracked-clean remote topology and profile-only startup.

## 2026-09-14 Review

DWF-D13 corrects source-claim isolation: overlapping writes in independent
worktrees on different branches emit a coordination warning instead of
blocking development. Same-workspace overlap, same-branch writes, and exclusive
runtime resources remain fail-closed. This changes development coordination,
not PR review severity or evidence semantics, so no review fixture or
`pt-github-review/SKILL.md` behavior change is required.

## 2026-09-15 Review

The covered-document drift records source-bound Native Desktop Runtime evidence,
scope boundaries, and navigation to the already-reviewed cross-platform
`devctl` architecture. It does not change PR review severity, ownership, or
evidence semantics. Existing Acceptance review rules and the
`station-profile-bypass` and `unreviewed-environment-topology` hard rules
already cover these changes, so no `pt-github-review/SKILL.md` update or new
review fixture is required.

## 2026-09-16 Review

PR #112 reconciliation combines the reviewed Native Desktop and Mobile
reliability contracts with the Secure Content hard cut and Machine Dev Control
Plane. The merged sources preserve existing review severity, exact-source
evidence, environment authorization, source-of-truth ownership, and old-path
deletion rules. No `pt-github-review/SKILL.md` behavior or fixture change is
required.

The Development Skill responsibility refinement makes `pt-god-view` a thin
router, `pt-dev-workflow` the sole Development Run application service,
`pt-goal-orchestrator` the host-neutral scheduler,
`pt-execution-plan-guardian` a read-only policy guard, and
`pt-context-anchor` a read-only projection. Host-specific worker and UI tools
are isolated behind `pt-*-host-adapter` Skills. PLAN is split between vertical
dependency modeling and repository persistence.
Review severity is unchanged, but review must reject any change that lets the
router, scheduler, policy guard, or projection mutate durable workflow state,
or that restores a generic five-variant Acceptance requirement.

The follow-up review makes every non-trivial stage dispatch through
`pt-dev-workflow` and requires `acceptance-aggregate` work to reference current
functional proof for every product Journey it aggregates. These changes close
workflow bypasses without changing PR review severity or adding a new review
fixture.

The W2 Home slice registers `homeRuntime` as the owner of the Station-backed
Home projection while retaining the existing `eager + forever` page lifetime.
This changes projection ownership, not review severity; runtime, store, and
page-descriptor checks cover the boundary without a new review fixture.

## 2026-09-17 Review

Progress-bearing continuation makes Task closure the user-facing progress unit,
derives the exact next completion effect through `planctl status`, and prevents
Context Anchor from returning successful zero-delta administrative actions.
Profile Agent control and the read-only Development Control Plane dashboard
refine Local Dev operation policy without weakening declaration, capability,
lease, reset-scope, source-identity, or evidence rules. The dashboard now uses
one worktree-first projection for requirements, Journeys and runtime resources,
with profile occupancy retained as a secondary capacity view. PR review
severity and fixtures remain unchanged; `review/skill-check.sh`, Plan tests,
Local Dev tests, and dashboard tests own the executable contract.

At that point Peers Dev owned the projection as a first-class browser
application with one fixed machine endpoint and a fail-closed server identity
contract. LDCP-D19 later retired that application and endpoint; the retained
history does not authorize restoring either. Concurrent read-only lease
observers use shared locks so they do not impersonate live exclusive holders.
These changes preserve existing review severity and require no new review
fixture.

Plan-aware observability adds an explicit declaration-to-Plan locator, a
read-only Development Session bridge for mixed-version rollout, typed legacy
and stale states, and separate work versus environment projections. Review must
reject inferred percentages, hidden stale work, environment failures presented
as Task failure, absolute Plan path exposure, or server identities that omit
dirty source state. Existing Local Dev, Plan, Peers Dev, redaction, and visual
regressions cover these rules; no new generic review fixture is required.

DWF-D17 removes repository-wide sibling worktree inventory from immutable
execution identity. Review still fails closed on canonical root, branch,
workspace and expected-HEAD drift, while unrelated worktree add/remove/prune
operations no longer invalidate another task. The verifier integration test,
Plan/Session/migration suites, and contract checks cover the hard cut; review
severity and golden fixtures remain unchanged.

## 2026-09-18 Review

DWF-D18 makes workspace-to-Plan ownership a machine-local create-once binding.
Review must reject branch/repository Plan scans, synchronized foreign Plan
selection, locator-less declarations after binding, and any unbind/rebind path.
`pt-github-review/SKILL.md` now requires an explicit PR `Execution Plans` list;
CI validates every listed path instead of scanning the branch. Dedicated Node,
Python, PR-input and Development declaration regressions cover the contract, so
no new golden review fixture is required.

DWF-D19 removes advancing `expectedHead` from tracked Plan Packages. Review
must reject workflow version labels and any attempt to move current source identity
back into `plan.md`; declarations, Sessions and `active_work` retain their
separate source-identity duties. The review Skill now states this hard cut, and
the Plan, migration, Session and dashboard regressions provide executable
coverage without a new golden fixture. A declaration may retain only its exact
blocked/done Task locator while the corresponding Plan is blocked/completed so
cleanup and delivery can finish; this terminal allowance must not select a new
Task or reopen execution.

## 2026-09-19 Review

DWF-D20 makes one user-authorized Plan Run continuous across Task closures,
Goal Slices, internal stage reviews, Context Anchors, and context compaction.
Review verifies the Plan Run mandate, autonomous horizon, stop conditions,
successor continuation, and agent-led remediation loop.

DWF-D21 makes host-neutral ownership, complete current-closure Development
evidence, bounded host cleanup quarantine, and worktree-scoped Agent integration
review requirements. Review rejects caller-authored functional PASS files,
partial Gate promotion, direct Runtime-Handoff-to-adapter invocation,
repository-native fallback inside an adapter, live-session Skill replacement,
escaped Skill projections, and integration receipts not bound to a distinct host
session.

DWF-D22 separates the distributed implementation from consuming-worktree
runtime state. Review rejects any source or projection that turns
`peers-dev-workflow`, project memory, or chat into a mutable cross-workspace
progress owner.

DWF-D23 removes synthetic workflow releases and exposed Plan/Task/integration
schema numbers. Review rejects `vN`, `schemaVersion`, `_v2`, `_v3`, and
`next-gen` labels in current Development Workflow contracts while preserving
independently governed external protocol, package, Acceptance evidence, and
live machine-record integrity formats.

The DWF-D20 authorization refinement makes exact user grants and explicit
accepted Plan authorization reusable across Task, Goal, retry, context, and
host boundaries. Review must reject workflow rules that ask again solely
because an operation is sensitive, while preserving fail-closed denial for
out-of-envelope actions and typed handling of actual external permission
failures. Existing-profile deploy/reset behavior now consumes exact Plan
`deployProfiles` / `destructiveResetScopes` grants without weakening
environment-creation, declaration, capability, scope, or lease guards.
`pt-dev-workflow`, `pt-execution-plan-guardian`, `pt-local-dev-env`, the
continuous-Plan invariant, and `review/skill-check.sh` own direct enforcement;
no new generic review fixture or `pt-github-review/SKILL.md` behavior is
required.

The progress projection refinement makes `planctl` the sole calculator of the
post-Next completed count and percentage. Review now rejects Anchor or
dashboard consumers that add rounded percentages locally or count unlocked
pending Tasks as completed. `pt-github-review/SKILL.md`,
`pt-context-anchor/SKILL.md`, PlanCTL boundary tests, Peers Dev tests, and the
canonical Skill marker check cover the behavior; no generic review fixture is
required.

## 2026-09-21 Review

Host diagnostics now run only through an adapter-owned isolated sidecar. A
confirmation-retained diagnostic is a bounded, non-blocking host observation;
the deterministic project result, Session transition, Task closure, and
successor activation happen before host cleanup follow-up. This tightens the
existing DWF-D20/DWF-D21 review boundary without changing review severity or
requiring a new fixture. `review/skill-check.sh` rejects direct host-debugger
coupling in the parent workflow owners and pins the transient return contract.

DWF-D25 separates user interaction policy from canonical project Skills.
Review must reject personal behavior embedded in `pt-ew`, mutable-source
Overlay loading, symlinked packages, modified installed copies, user Overlay
projection through `make skills`, or Overlay instructions that change project
execution semantics. The dedicated control-plane tests and
`user-skill-overlays-are-interaction-only` invariant provide deterministic
coverage; no generic review fixture is required.

## 2026-09-22 Review

DWF-D26 adds a conversation-bound IDE integration boundary. Review must reject
global hook mutation, mutable execution-root pointers, treating tool `cwd` as
conversation identity, copied Skill corpora, project owner-state mutation
inside `workflow-kernel.mjs`, direct runtime-owner execution, regex-only shell
admission, or cross-worktree writes. Codex, Cursor and TRAE projection tests,
payload normalization tests, immutable binding races, subject-root isolation,
Anchor release, and typed denial tests provide deterministic coverage.

Acceptance D-20 now projects package `sourceClaims` through `planctl` and limits
registry impact to the bound Plan's exclusive-write closure. Review must reject
full-branch impact scans that reattach synchronized foreign work to this Plan,
while preserving undeclared-Gate drift checks inside owned paths.

## 2026-09-23 Review

LDCP-D15 adds workspace-local diagnostic observations and bounded Git worktree
reconciliation to Peers Dev. Review must reject promoting either source into
registration, runtime activity, authorization, workflow progression, or
Acceptance evidence, and must reject stale Owner branch/HEAD values overriding
current Git identity. Existing source-of-truth and runtime-projection review
rules already cover these judgments. The new worktree-observation invariant
and dedicated discovery, projection, hook, and Journey tests provide
deterministic regression coverage, so no Review Skill or fixture change is
required.

## 2026-10-26 Review

Acceptance documentation was hard-cut into a current-authority entry, a
current operational guide, and explicitly non-normative proposals. Review must
reject any active Acceptance document that promotes a `proposals/` draft as
current instructions, inventories unimplemented `[PROPOSED]`/`[ACCEPTED TARGET]`
paths as if they existed, mandates an active formal Plan, or lets a human
summary hand-declare `PROVEN`. Formal proof continues to come only from the
sealed `EvidenceReport` read through the proof reader, so existing evidence and
stale-proof rejection rules already cover these judgments. A deterministic
`acceptance-docs-test.py` structural gate (chained before `--infra`
validation) and the indexed active-docs pitfall provide regression coverage,
so no new review fixture or admission owner is required.

## 2026-10-28 Review

### Release distribution docs index

Reviewed the only covered-doc change in the release-distribution train:
`docs/README.md` gains one architecture index bullet pointing at the new
`docs/architecture/engineering/release-distribution/` active module. It is a
navigation entry, not a review-rule change; no SKILL.md rule, fixture, or
knowledge entry changes. Review still applies existing rules to the new
module's governed paths (release.yml and the `tooling/distribution/` lifecycle
files), with `channels.json` remaining under x-config ownership per XCFG-D06.

### Client settings ownership hard cut

Reviewed the covered-doc changes in the cross-client settings cutover:
`docs/client/desktop/runtime-projections.md` reclassifies the settings runtime
as `session`-scoped with L1 Station projections and L2 identity-scoped
personalization; the desktop and mobile coding guides require personalization
in the `(app, station, actor)` `config.preference` namespace with logout hard
delete and forbid a second generic settings store; `docs/knowledge/README.md`
indexes the new owning invariant and the cross-actor leak pitfall. The change
is covered by existing ownership, exact-source and hard-rule review plus the
new invariant's grep guards, the `pt-read-before-edit` `owns:` match, and two
real-storage two-actor isolation regressions (desktop `personalization.test.ts`,
mobile `sessionRuntime` revoke test). No `pt-github-review` SKILL.md rule or
review fixture changes are required; the business knowledge entry is the new
invariant/pitfall pair and `pt-desktop-runtime-projections` carries the
runtime wording.

### Client settings cutover leftover cleanup

Reviewed a follow-up covered-doc cleanup in the same hard cut:
`docs/global/coding-guide/desktop/rust-architecture.md` now mirrors the real
`AppState` (no `SettingsState`/`RealtimeState` fields) and states that
personalization lives in identity-scoped web storage, not native global KV;
the desktop/mobile coding guides describe the L2 owner. The change is
documentation-only, aligned with the already-reviewed settings contract and
the 22/22 exact-source Desktop journey; no SKILL.md rule, fixture, or review
policy changes.

## 2026-11-02 North-Star Prototype Line Merge

Reviewed the two covered-doc deltas carried by the long-lived north-star
prototype branch. `docs/README.md` adds the `docs/architecture/platform/
client/ui-system/` catalog entry under the directory index while preserving
the master `GETTING_STARTED.md` onboarding entries.
`docs/architecture/engineering/experience-design/integration.md` adds a
pointer to the Quiet Internet north-star draft V2 with its evidence boundary
(design input only; no active-token or production-consumer changes before
user confirmation). Both changes are documentation-only index/pointer
additions; no review rule, fixture, or policy semantics changed, so only the
`covered_docs_hash` is re-pinned.

## 2026-11-14 Social Initial Integration Review

PR #184 integrates both existing rule sets after #185 and #186. Desktop
reconciliation retains canonical selection identity, coalesced reads and cold
bootstrap; Social retains logical-resource comments and scoped feedback while
the shared primitives own rendering. Mobile build verification keeps immutable
iOS assets and source identity checks together; bounded Desktop profile IDs
move into the existing shared provisioner owner. No new runtime authority or
review waiver is introduced. Focused regressions remain source evidence; Native
and complete cross-platform proof remain separately unproven.

Reviewed all nine covered documents changed since checkpoint `20c0ce119`.
The seven Acceptance documents describe the existing Native Driver's scoped
AX object comparison, bounded private observation protocol, distinct focus
and observation deadlines, exact-PID chooser ownership and complete cleanup.
They also preserve the original primary failure during cleanup, distinguish
Development check strength, and keep pending frontend output unqualified until
the input owner rechecks it. Review must reject cached samples, renewed
deadlines, input-owner receipts presented as product proof, or source/structure
checks presented as functional or formal Acceptance. Existing evidence,
runtime ownership and failure-honesty rules already cover these constraints;
the original Native driver, provisioner and input-owner regressions remain the
verification owners. No second review policy or generic fixture is required.

`docs/client/desktop/runtime-projections.md` keeps HOME/Public composition,
complete Circle acquisition, inline comments and current-actor statistics in
their existing Runtime/Store owners. Its relationship publication fences and
exact retained reaction recovery are covered by the current source regressions
and `social-publication-and-retry-ownership` pitfall. Review still rejects UI
policy timers, stale revision publication, terminal-command retry and
renderer generation used as Native actor teardown authority.
`docs/knowledge/README.md` indexes those business and Native pitfalls without
adding a second rule source. The existing ownership and source-bound review
rules cover both documents, so no `SKILL.md` rule or generic review fixture
change is needed. This freshness review does not supply Native, PostgreSQL,
cross-platform or release proof; those results remain separately classified.

## 2026-11-15 Social Coverage and Native Observer Review

Reviewed the four covered-source changes: the generated coverage report adds
the registered Public Feed Feature without claiming proof; the knowledge
index links existing Social regression owners; D-22 and its integration
describe direct NSWorkspace lookup in the original shared observer.
The original one-second startup/focus deadline, fresh CFEqual observations,
immutable baseline, exact-PID chooser and complete scoped cleanup remain
required. Existing source-bound review and evidence-honesty rules cover these
changes; no review rule or generic fixture is replaced. Driver regression and
Cell qualification do not establish the still-failing AS17 product Journey.
