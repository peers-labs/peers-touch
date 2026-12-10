# Public Go SDK

Module: `github.com/peers-labs/peers-touch/packages/sdk/go`.
This source change does not publish a module version.

- `provider/v1`: generated Provider contract, vendor Backend, stdio Serve and Client.
- `runtime/v1`: complete native Agent Executor, acknowledged events and cancellation.
- `pluginrpc`: shared bidirectional JSON-RPC framing, lifecycle and cancellation.

Author contracts in `model/domain/provider_plugin/provider_plugin.proto`, then
run `make model-gen MODEL_DOMAIN=provider_plugin` from the repository root.
The native Agent wire lives in `model/domain/runtime_plugin/runtime_plugin.proto`;
generate it with `make model-gen MODEL_DOMAIN=runtime_plugin`.

Complete native plugins implement `runtimev1.Executor` (`Describe`, `Execute`)
and call `runtimev1.Serve`. Package the executable with a `provider-plugin.json`
manifest (`"kind":"runtime"`) and install it through the Station Dashboard
Provider plugin lifecycle (admin-only upload, ledger and supervised launch).
The same stdio peer and process supervisor are used, but the plugin registers
in the Runtime rather than Model dispatch.
Execute carries the original record, configuration and adapter revision,
target, Actor/Agent/Conversation/Turn/attempt and binding epoch. The native
model is optional. It receives current input and its private execution HOME;
the installation HOME is not the task HOME. Native tool activity is observed,
not redispatched as a Model tool request.

`native_tools` emits `Event.activity`, a typed `ToolActivity`; it does not use
the text Content field. Preserve the original vendor method/parameter bytes,
item ID, native execution identity and actual outcome. `declined` is a refusal,
not a failed execution. Declare `native_outputs` for explicit `OutputReference`
entries. Each reference preserves path, name, role, MIME and any reported
size/hash. Station's original resource reader captures only these candidates
and the HTML entry's explicit dependencies; it does not scan the workspace.

For provider-owned byte access, implement `NativeOutputReader` and declare
`output_reader`. `ReadNativeOutput` receives the original execution/configuration
identity, workspace, activity and reference. It returns at most 1 MiB per RPC
chunk and at most 8 MiB per original file. The Client checks offsets, unchanged
size/hash across chunks, complete bytes and the reported source metadata.
Reading must not launch/resume the vendor or allocate another workspace.
Late reads retain the original producing event and use the same Artifact owner;
missing bytes remain pending. Already observed bytes cannot be replaced.

Declare `native_approval` only when the executor can wait for a decision and
prevent the action. Use `RequestNativeApproval` inside the active Execute
context before performing that action. The host uses `ExecuteWithApproval` to
attach its original decision owner. The SDK retains exact native RPC IDs and
parameters, rejects foreign/repeated requests, and permits progress while
approval waits. Cancellation joins the callback and actual execution.
Approval grants this request only; an activity or parent completion cannot
invent a per-callback success receipt. Detached Review has no approval channel.

Declare `native_resume` only for exact session-handle resumption. A session can
arrive after text or remain absent when resume is unsupported. Events require
continuous sequence and successful host ACK. Success requires an explicit
`completed` status and nonempty text matching the acknowledged output.
Detached Review uses the same Execute method with a restricted MCP channel,
independent HOME, no foreground session, 120 seconds and at most eight tools.
The host charges one shared auxiliary reservation before starting that Review.
Cancel waits for actual native resource release. An uncooperative task yields
`ErrCancellationUnconfirmed`; the host must stop its supervised installation
before releasing those resources.

Declare exact login/configuration files using `native_account_paths`, relative
to the private `workspace/state` root. Set `native_account_required` only when
the native task requires an imported account. Paths are bounded and validated;
session/history files and shell startup files are refused. Station's original
encrypted credential owner imports and refreshes these files. Execute and
directory queries receive only that invocation's private projection. A typed
Connection credential retains kind, fields and expiry rather than being
converted to an API key environment value.

Native directory discovery is optional: implement `NativeModelLister` and
declare `native_models`. `ListNativeModels` receives the original configuration
owner, record/target and revisions with its private account workspace. It
shares the cancellation owner. An empty directory is a valid observation;
native model IDs and reported context sizes do not create HTTP models or host
token budgets. Known native IDs and a blank native default work without discovery.

Declare `skill_packages` to receive complete selected immutable Skill revisions,
including their original package-relative files, exact bytes, hashes and
execution owners. The SDK validates bounds, paths and package integrity before
calling Execute. Return one `SkillReceipt` per package with the same ID, version
and hash. `delivered` records receipt; `loaded` additionally requires
`skill_readback` and actual provider-native readback. Missing, duplicate and
foreign receipts invalidate success. Delivery never grants tool, command,
network or file-write permission and does not prove model adoption.
Detached Review cannot inherit foreground Skill packages.

Declare `context_inputs` to receive the original selected Profile, policy,
Memory, Knowledge and workspace-reference blocks. They retain ordered source
references and exact content hashes, including on native resume. These inputs
are not conversation-history replay or Runner tool definitions.
Declare `input_files` for captured attachment bytes from the original object
owner. Preserve their resource/object identity, MIME, size and source metadata.
Return one `InputReceipt` per complete input, using `InputHash` on the original
message. `loaded` additionally requires `input_readback` and actual native
readback; `delivered` only confirms delivery. Missing or foreign receipts
invalidate success. The SDK limits raw inputs and the encoded existing RPC
frame before Execute. Detached Review cannot inherit either input class.

A separate plugin implements `providerv1.Backend` (`Describe` and `Generate`) and calls
`providerv1.Serve(ctx, os.Stdin, os.Stdout, backend)`. Do not import Station
packages. Diagnostics belong on stderr; stdout is reserved for protocol frames.
Generate must stop the upstream operation when its context is cancelled or the
event callback fails. HTTP adapters return complete tool calls for Agent
approval and execution. Complete CLI Agents use the Runtime SDK.

For HTTP, `Connector.Connect` and `ModelLister.ListModels` are optional
interfaces, exposed only when `connect` or `list_models` is declared.
An advertised but unimplemented method fails startup. Static catalog and
Station-configured models work without model discovery. `Generate` carries a fresh
connection snapshot and typed credential for each authorized request.
Text/reasoning/tool events are acknowledged in sequence. A final response must
have a finish reason; EOF, a null result, or a broken process is a failure.
`Cancel` acknowledges signalling an active request; generation termination
returns the `cancelled` category. A blocked transport write closes its pipes so
Station can terminate the unresponsive process. Use closable streams for
bounded shutdown.

Station installs plugins as immutable versioned packages described by
`provider-plugin.json` and records them in the `agent_provider_plugin_installations`
ledger. A Dashboard super/admin upload triggers safe extraction, manifest and
archive validation, a supervised stdio launch, and a Describe/SDK identity and
capability check before the Manager hot-registers the handle. The legacy
`PT_PROVIDER_PLUGINS` environment array and startup-only loader were removed;
there is no dual registration path. IDs and versions must match Describe.
The corresponding Provider protocol is `plugin:<plugin_id>`.
Multiple Provider configurations may use that protocol with independent grants
and credentials. The lifecycle design and cutover contract live in
[Provider plugin lifecycle](../../../docs/architecture/domains/agent/provider-plugin-lifecycle/README.md).
Typed source credentials and source-bound exchanges use Station's existing
encrypted credential owner. The plugin receives call snapshots; Station
validates and persists any returned exchange against the source revision.

See the [Provider design](../../../docs/architecture/domains/agent/provider-station-ownership/design.md)
and [public SDK contract](../../../docs/architecture/domains/agent/provider-station-ownership/integration.md#public-sdk).
