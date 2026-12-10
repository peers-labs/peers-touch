# CLI execution support

The managed installer and private environment belong to this directory.
`RunProcess` owns process startup, simultaneous stdin/stdout transport, bounded
stderr, cancellation, descendant termination and invocation cleanup completion.
The ExternalRuntime Manager, installers and version probes use it; protocol
consumers do not implement another process supervisor. Installation progress
uses its supervised stderr consumer. Observer failure cancels and joins the
original process group/Job before staged files are removed.

Windows `RunProcess` owns one non-inherited kernel Job. It creates the native
process suspended, assigns it to that Job, records the actual Start and resumes
its sole initial thread. Descendants cannot escape before assignment.
Leader exit stops the Job before waiting for pipe EOF; cancellation joins the
held Job's zero-active-process observation and the leader watcher.
`KILL_ON_JOB_CLOSE` stops descendants when the last original Job owner closes.
The TRAE daemon-stop command uses this same `RunProcess` owner.
The retained Job has a random private name. Recovery Bind records that name,
the actual Start time, Windows boot identity and OS session in the original
encrypted capsule before user code resumes. Without an authenticated durable
stop fact, recovery opens only that Job and requires its zero-active-process
observation. A missing Job in the same boot cannot by itself confirm shutdown;
last-handle closure alone is not a shutdown receipt.
The location helper's private diagnostic pipe now hands that exact Job to
Desktop after encrypted Start recording. Desktop verifies the original creation
time and membership in both the native and outer helper Jobs, retains the handle
and signals the invocation's private acknowledgement event. Only then may
`RunProcess` resume the original thread. The wait consumes its execution context;
cancelled, expired, repeated or pre-existing acknowledgements cannot grant Start.
The original recovery journal also fixes a private `.process-stop` file identity
and prepares an encrypted stop fact bound to the sealed launch record's hash.
The private receipt carries that file's handle and prepared bytes, within 4 KiB;
the encrypted stop fact is at most 1 KiB. Desktop duplicates the file handle from
the exact original helper Child handle, verifies its volume/file identity and
empty state, and retains it with both Jobs. After both Jobs reach zero members
and all scoped pipe threads join, it writes and flushes the prepared fact before
retiring custody. Recovery verifies the original file and launch-bound encryption
before skipping the already-completed process stop. Empty, changed, replaced or
partial files cannot prove shutdown. Daemon stop, temporary-directory cleanup
and the original reset owner's final durable ACK remain separate.
A denied Start with confirmed group shutdown is a Start failure;
unconfirmed shutdown remains a cleanup failure.
Windows source and regression binaries compile. Actual Windows execution remains
unproven. Unexpected custodian loss before the stop fact is flushed remains
unconfirmed; a vanished Job name cannot substitute for that fact.

Interactive protocols use `ProcessRequest.InputStream` instead of static
`Input`. The producer writes native requests and responses while the existing
output consumer reads events. It must observe its context; the process owner
closes the pipe on cancellation or the end of output and joins the producer
before daemon cleanup. Transport support alone does not establish a CLI's
approval capability or replace the original Turn permission owner.

Codex/TRAE foreground tasks with a permission owner use the native app-server
stdio protocol through that same `InputStream`. Initialization precedes exact
thread start/resume and one native Turn. Native request IDs retain their string
or integer representation; command and file-change approvals return only
`accept` or `decline` for that original request. Other server requests fail
explicitly. Approval callbacks are bounded and cancellation joins them before
process cleanup. Waiting for a human does not block progress notifications.
Native completion requires the matching successful Turn event and process exit.
Streamed and completed text are reconciled per native item without duplication.
The existing location tool proxy/forwarder also carries these requests through
the original helper pipe. Exact parameter bytes survive frame encoding; that
transport has no approval database or command executor.

The original Turn and ToolDispatch services retain permission proposals in
`agent_tool_calls`, with `native_agent` as execution owner. Existing
`SubmitDecision` and decision replay apply; the original executor, configuration,
attempt and native session are checked again before returning approval.
Station/device execution workers and model continuation workers cannot claim
these records. Permission acceptance is not a tool-success receipt.
Native item observations retain exact parameter bytes, including output,
exit code, file changes and provider extensions. Completed execution items
require an actual terminal status; a nonzero command exit is failure.
The original result Owner settles matching permission calls and stores their
ToolResult and Turn event in one transaction. Exact replay does not repeat
either. Calls without a permission proposal remain activities, never new tools.
A parent item with multiple approvals or a distinct callback ID cannot prove
an individual callback's result; those receipts retain the parent evidence with
an unknown callback outcome, without claiming subcommand success.
The native Turn stays running while its own process and progress are active;
the nested ToolCall expresses approval waiting. Its settled observation batches
are blocked from Runner continuation, including after successful native work.
The original output consumer captures only structured file-change candidates
and complete aggregated command output at its actual execution location.
Root-confined reads reject escaped, linked, missing, changing and oversized
files; native move destinations use the original `move_path` field.
Exact bytes, size and hash cross the same helper pipe and are checked again.
Station's original TurnArtifact/OSS owners retain those immutable copies and
the original attempt/item/location source. Activities retain capture metadata,
not another file-body store. Unreadable candidates and failed uploads remain
pending without empty artifacts; captured failed-file bytes cannot claim a
completed document version.
Noninteractive Codex/TRAE exec JSONL uses this same consumer and capture path.
Its exact original event is retained together with the observed session ID.
The wire does not report a native Turn ID or file diff, so those fields remain
absent; the original Peers attempt binds the invocation. Exec string change
kinds and aggregated output are read from that wire without converting it into
an app-server event. Missing terminal outcomes remain unknown and produce no
capture. Original-location retries retain the same event and immutable bytes.
Runtime SDK `ToolActivity` observations preserve their typed output references
and original vendor method/parameter bytes through this same capture owner.
`CaptureNativeItemOutputsWithReader` accepts only the original resource owner's
reader; dependencies still come from this HTML parser. A declared plugin reader
uses its original installation RPC and execution/configuration identity.
Late recapture reuses this reader and immutable parent metadata. Lost reader
cancellation remains a failure, including during dependency capture.
HTML entries capture their explicit HTML/CSS/SVG dependencies through the same
original root reader, without scanning or network access. Capture keeps at most
128 dependencies per entry, eight traversal levels, 8 MiB per file and 16 MiB
per item including all entries and resources. Unavailable/unsupported references
retain a pending bundle and cannot become a completed artifact. Original entry
and resource bytes survive the location pipe; the existing OSS and version
owners bind one immutable resource bundle. Dependency-only changes create a
new version. Versions read only their own stored dependencies, never a newer
workspace copy. Static client preview and complete export require their own
proof; captured script bytes do not authorize running scripts.
Independent-process and original-owner tests prove these wire and storage
boundaries; vendor login, client Journeys and full Hook integration still need
proof.

`TestNativeExecOutput*` verifies original exec events, actual entry/dependency
reads, absent native Turn/diff, nonzero exit, missing outcomes/files and exact
late retry. `TestNativeManagerExecCapturesAtOriginalProcessLocation` runs the
same path through an independent process. `TestNativeArtifactExecKeepsOriginalSessionItemAndVersion`
checks the original Artifact/Version owners without tool dispatch. These are
source integration checks, not selected-vendor or client Journey proof.

The invocation caller supplies its authorized command and private workspace.
The caller owns the protocol, session and result. `AfterExit` completes before
`RunProcess` returns, including failure and cancellation. Its failure invalidates
successful completion. Do not release the invocation workspace before it returns.

`Executor` only prepares native argv and environment. Its `RuntimeBaseDir`
locates the same Runtime-owned execution HOME. It has no model Generate,
transcript wrapper or HTTP backend forwarding operation.
Conversation binding and workspace allocation supply the original session and
location; this directory has no alternate session/worktree creator.
`BuildReviewPrompt` serializes completed evidence only for the detached Review.
The Runtime adds readable original native item parameters from its authorized
Turn event store with attempt, sequence and hash provenance. The projection
creates no chat messages or ToolCalls; see the accepted
[Review contract](../../../../../../../docs/architecture/domains/agent/provider-station-ownership/integration.md).
It follows that unchanged evidence with the current Review request, so a
historical reply-only or no-tool instruction cannot be the last task input.
The current task still selects allowed tools, and no worthwhile new information
permits completion without calls.
Foreground input comes from the original ContextLedger and native session
protocol, without a flat conversation replay.

`NativeTaskRequest.Workspace` is supplied only by the actual filesystem owner.
It selects the project cwd independently of the private HOME. The
`native-cli-runtime` binary exposes the same preparation/installation/process
owners over the original sandbox duplex; it has no session store.
The local owner resolves an opaque HOME ref beneath its own project.
Preparation asks the original Turn owner to revalidate authority before launch,
and complete Skill/input receipts precede its process-start receipt. Cancellation
first reaches the helper through this pipe and permits bounded actual process
and daemon shutdown. A lost or conflicting terminal receipt is cleanup failure.
The original attempt owns an encrypted `NativeRecoveryTicket`. Its location
holds a private, authenticated launch record and invocation lock; the actual
`RunProcess` retained group/Job supplies process identity before the caller's
`ProcessStarted` notification. Linux recovery
uses start/boot facts and the inherited invocation marker to open pidfds for
owned native descendants, including detached work, and uses the frozen original
daemon command/environment. Missing actual Start provenance is refused.
Darwin seals the kernel process unique ID and boot session in that same
record. Recovery checks the original group and invocation-marked detached
descendants, retains kqueue exit watches, and calls libproc's audit-token
signal API through purego. The kernel checks the process version while
holding its reference. Identity changes during observation require another
bounded check; neither a stale PID nor one exit event proves group shutdown.
Linux and Darwin share the original root-confined receipt and flock owner.
Recovery cannot create a replacement missing original lock.
Windows locks the original receipt with LockFileEx and authenticates its
volume/file identity; a replacement helper cannot manufacture a missing lock.
Capsule replacement remains confined to the opened root. Private directories,
account files, immutable inputs and capsule files share the original environment
owner's OS permission helpers: Unix modes, Windows owner-only DACLs. Windows
readonly inputs must also exclude write access in their actual DACL.
Recovery sends an original-owner shutdown receipt and waits for its durable ACK
before removing state. A lost final completion still fails. Darwin arm64 and
amd64 helper/regression compilation does not establish actual OS recovery,
vendor execution or universal-bundle proof. Other remaining OS locations
refuse recovery without a verified identity implementation. The original installation owner now
uses Windows LockFileEx and retained directory/file handles for location
serialization. Its independent-process, interruption and permission checks
compile but have not run on a Windows host. Existing machine executables use
Go's OS-specific extension lookup; this does not establish vendor execution.
Account refresh reaches the original vault only after that shutdown is proven.
Location-local installation uses the same managed catalog and activation code,
with an OS root lock serializing independent helpers before job creation.
On Windows the lock is opened relative to the held original directory without
following reparse points. Both handles refuse delete sharing, so replacing the
root or lock cannot let another helper enter. Cancellation closes both handles;
the OS releases them if the original helper dies. A broadened existing lock DACL
is refused. Binary availability and actual launch use the same Go executable
lookup rules rather than Unix permission bits.
The managed Windows Node runtime uses the official checksummed ZIP and its
`node.exe npm-cli.js`, without executing npm shell shims. The original activator
publishes one bounded `bin/<command>.peers-npm.json` naming an immutable package's
original JavaScript `bin` entry. Native preparation, discovery and probing
resolve it into Node/script argv before process recovery records Start.
Failed verification atomically restores the prior activation. Unix retains its
original wrapper/current symlink; Windows creates no second pointer. Cursor's
POSIX installer remains unavailable on Windows; TRAE remains manual.
Permanent Windows installer tests use an independent executable fixture for
arguments, private HOME, rollback and cancellation. They and the current helper
compile, but actual Windows Node/vendor installation remains unproven.
Reset removes native account/session state but keeps immutable `native-inputs`
under the same binding; Conversation deletion releases the whole private HOME.
Both removal paths use opened filesystem roots and cannot follow discovery
links into project or foreign files.

`ProjectNativeAccount` accepts only the original credential owner's explicit
adapter-approved login/configuration files. It never reads the Station HOME.
The caller supplies one exact approved path set. Builtins use their native
path declaration; installed Runtime plugins use their validated Describe.
Import, projection and refresh share this same set.
The same existing encrypted Provider vault owns those bytes and revisions;
the launcher only projects them into private state. `os.Root` confines writes,
rejects replaced directories/files and retains task files and native sessions.
Replacement removes omitted approved account files so an old login cannot
survive a new account package. `PublishNativeAccountRefresh` reads only bounded
approved files after the caller confirms process and daemon cleanup. The
original credential owner CASes its encrypted envelope; refreshes do not advance
configuration or source revisions. Failed cleanup never reads or releases
state still used by the child. Cancellation permits bounded final credential
preservation, separately from the task/model deadline.
TRAE native execution and model discovery map `CODEX_HOME` to their private
`TRAECLI_HOME`: the installed exec protocol still uses that alias for auth.
Codex keeps its own `CODEX_HOME`. TRAE also accepts its native `traecli.toml`
under the private `TRAE_HOME`; account imports never read the Station's file.
Cursor global settings follow `CURSOR_CONFIG_DIR`, while its file credential
backend uses `$XDG_CONFIG_HOME/cursor/auth.json` on Linux,
`$HOME/.cursor/auth.json` on macOS, and private HOME's
`AppData/Roaming/Cursor/auth.json` on Windows. Native launches explicitly choose
`AGENT_CLI_CREDENTIAL_STORE=file`, so a shared OS keychain cannot supply a login.

`prepareNativeSkills` delivers complete authorized packages through verified
Unix Codex/TRAE loaders. The same roots and `os.Root.Symlink`/`Readlink` now have
Windows source support, with original directory handles and actual readonly
DACLs. Windows requires Developer Mode or symbolic-link privilege; a denied
link refuses required packages before launch. Its native loader runtime proof
remains unproven. TRAE discovers `TRAE_HOME/skills`; it does not use the
auth alias `TRAECLI_HOME` for this. Original versions retain exact bytes in
private state and native discovery contains only current selection links.
Links are written through opened directory handles, while file writes/reads
stay within `os.Root`. Missing, changed or extra revision files refuse launch.
Project `AGENTS.md` and provider-owned Skills are never replaced. Native YAML
metadata remains original; malformed metadata is refused, not repaired.
Unverified adapters/platforms refuse required packages. Delivery does not
grant scripts executable modes or prove that a model adopted the content.

`prepareNativeInputs` projects the original selected context and captured
attachment bytes. `nativeInstructionArgs` sends original identity, policy and
configuration segments through Codex/TRAE `developer_instructions`, preserving
source references, hashes, raw bodies and order. The original Turn owner first
places executor global instructions in that same versioned ledger; the old
first-round user-text prefix is removed. Resume delivers the current selection,
and an explicitly prepared empty selection clears previous developer instructions.
Memory/Knowledge and workspace references remain material, without duplicated
Profile text or a flattened conversation-history replay.
UTF-8 text files also reach the native text protocol with their source metadata;
captured readonly files and manifests remain under private `native-inputs`.
Display filenames never select projection paths. Actual launch verifies the
original state identity, private parent directories and exact bytes. Binary
attachment protocols remain explicitly unsupported until verified.
These projections share the existing opened-root helpers and process owner.
Their receipts only claim delivery, and their lifetime follows the original
Conversation binding. Detached Review cannot inherit foreground inputs.
Required instructions fail before state creation on adapters without a verified
priority entrypoint. User startup arguments cannot replace its configuration.
Oversized Linux arguments and Windows command lines fail without truncation;
Windows size checks use Go's original `syscall.EscapeArg`.
Original project files remain at their paths. Current source/subprocess checks
verify these boundaries, not vendor discovery or adoption. Installed TRAE's
diagnostic readback remains unavailable because model metadata resolution fails;
actual rule loading, conflicts and native resume still need runtime proof.

`StartNativeTaskTools` uses the same invocation MCP transport as Review.
Its definitions come from the original authorized ToolRegistry; its dispatcher
is the original Turn/ToolDispatch owner. Foreground business refusals return
`IsError` to the native loop, while Review still fails on any unsuccessful tool.
Malformed, replayed, concurrent or over-budget requests fail both channels.
The verified TRAE 0.213.1 launcher exposes only this Turn's names and passes
the bearer token through a private environment variable. Other builtins refuse
required Peers tools until their protocol is verified. A native MCP approval
permits reaching Station; it cannot approve a Station/device side effect.
This channel does not authorize the CLI's own commands or provide a local
working-directory mount.

For sandbox tasks, `native_location_tools.go` exposes an invocation-local
loopback MCP proxy and carries bounded POST bytes over the same location pipe.
Only the original Station listener can receive them; arbitrary endpoints,
headers, replay, excess requests and oversized bodies are refused. The original
MCP server still owns definitions, JSON-RPC IDs, grants, tool budget, cancellation
and dispatch. The proxy retains at most two requests and has no copied handlers.
Replies and cancellation use the same sequenced pipe. Detached Review runs at
the original execution location with a distinct private cwd and HOME, so it
cannot discover the foreground project's rules or inherit its native inputs.
