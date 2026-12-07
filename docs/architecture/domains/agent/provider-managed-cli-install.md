# Station managed CLI installation

Agent owns installation and execution. Dashboard authenticates administrators
and calls the Agent management port. The governing ownership contract is
[Provider Control Plane](provider-control-plane.md).

## Installation

Dashboard retains TRAE CLI, Codex, Cursor, Claude Code and OpenCode even when binaries
are missing. Codex, Claude and OpenCode use their official npm packages; Cursor uses
`https://cursor.com/install`; TRAE exposes its official manual installation
link. Binary installation and authentication are separate states.

Only Dashboard administrators call `/dashboard/api/ai/install/start` and
`/dashboard/api/ai/install/status`. Jobs deduplicate by adapter across the
Station. The selection background shows progress; failures retain retry and
the official guide. Desktop has no installation command path.

Persistent resources under `PEERS_AGENT_WORKSPACE_BASE`:

```text
station-managed/
  node/                         shared Node LTS and receipt
  bin/                          Unix wrappers / Windows activation files
  tools/<provider>/versions/    immutable verified installations
  tools/<provider>/current     Unix atomic activation symlink
  install-state/               private installer HOME/cache/temp
actors/<actor-identity-hash>/
  cli-state/<provider-hash>/    private HOME/XDG/tool/cache/temp state
  workspaces/<session>/         private invocation workspace
station-control/cli-state/     administrator model discovery state
```

Managed Node is pinned to v24.22.2, verified against checksums fetched from
nodejs.org. Unix tar archives preserve bounded relative npm symlinks and reject
path escapes or writes through symlinks. Windows uses the official `win-x64`
or `win-arm64` ZIP, with bounded expanded bytes and regular-file extraction
through the opened staging root. Absolute, ambiguous and duplicate paths are
refused. Downloads may use the npmmirror binary
mirror; npm tries the configured registry, npmmirror and npmjs.

Installers receive an explicit environment without Station credentials or
shell initialization hooks. npm user and global configuration resolve to
distinct private files; assigning both layers to `/dev/null` prevents npm
from starting. They prepare a staging tree, run a version probe,
then switch the activation pointer atomically. Wrapper preparation happens
before activation. Failed final verification restores the previous pointer
and wrapper; older versions remain available to already running processes.
On Windows, the same installation owner reads the package's original `bin`
declaration and activates one `bin/<command>.peers-npm.json` file. It names
the managed Node executable and an entry in the immutable package version;
there is no second `current` pointer. Native preparation and discovery expand
that file into structured Node/script arguments before launch. They never run
an npm `.cmd` or PowerShell shim. An extensionless entry requires its original
Node shebang; non-JavaScript commands and entries outside the package are refused.
The npm installer itself runs `node.exe npm-cli.js`.

Vendor script installations have a bounded 30-minute deadline for packages
that include their own runtime. Carriage-return download updates are consumed
while the job runs, so terminal progress bars cannot remain buffered until exit
or exhaust a line buffer. Installation phases remain distinct from measured
download percentages. Invocation and model-discovery deadlines are separate.

Jobs are process-local. After restart, executable and version facts determine
the installation state. A failed upgrade reports `failed` while retaining the
previous installed version for recovery.

Installation, version probes, native execution and daemon stop all use the
same `RunProcess` owner. Installation progress consumes its supervised stderr
pipe; an observer failure cancels and joins the owned process before staged
files are removed. Unix cancellation terminates the original process group;
Windows suspended startup and cancellation use the original retained kernel Job.
The Station Compose service enables Docker's standard init process to reap
orphaned descendants, including children of vendor shell pipelines. The
application waits for its direct child; the container init owns orphan
reaping. Other container hosts must supply the same init behavior. A raw
Station process as container PID 1 is not a complete CLI lifecycle host.

## Execution and discovery

Wrappers locate shared code and never set HOME, XDG or tool configuration.
Machine PATH binaries follow the same state isolation. Model discovery uses
the same environment builder, with either the requesting actor's private
root or Station control-plane state.

TRAE's static model directory comes from the installed binary through
`traecli debug models --bundled`. It does not refresh an account-specific remote
directory or depend on a login in Station's private discovery state. The
directory describes that CLI version's models; account connection, grants and
an actual model response remain separate requirements.

Runtime admission and the consumer model list receive the same managed binary
directory as execution and discovery. Structured executable lookup precedes
the system PATH; no second system-only availability check may filter an
otherwise configured managed adapter. Credentials and actor grants remain
independent admission requirements.

The builtin catalog's `cli_argv` names only the executable. `PrepareNativeTask`
owns native task, session, event and approval arguments at every execution
location. Catalog entries cannot carry old single-call wrapper arguments;
model discovery keeps its separate `model_catalog_argv`.

The executor refuses runtime configuration that overrides private directories,
PATH, shell hooks, loader settings or credentials. Selected native model and
effort are passed as adapter arguments, independent of administrator startup
options. The CLI owns its internal model connection. The platform does not
generate an HTTP backend, endpoint or model forwarder for a complete native task.
Original account files and supported credential variables come only from the
same owner-bound encrypted credential resource and remain write-only in
management. Installation HOME and the Station account cannot supply a login.

The native environment and account file allowlist follow each CLI's actual
lookup rules. TRAE's `CODEX_HOME` aliases its private `TRAECLI_HOME`, while
Codex retains separate state. Cursor settings use `CURSOR_CONFIG_DIR`; its
authentication file uses the platform's native file-backend location. Cursor
tasks explicitly choose `AGENT_CLI_CREDENTIAL_STORE=file` so a shared OS
keychain is not adopted. User argv/env cannot override these private bindings
or the task's session and event protocol.

TRAE's `TRAE_HOME` and `TRAECLI_HOME` are isolated per invocation so concurrent
calls do not share a daemon's configuration or credentials. The executor stops
that exact daemon before workspace cleanup on completion, failure or cancellation.
After confirmed shutdown, bounded approved account files can refresh the
original encrypted envelope through its record/config/ciphertext CAS.
Refresh does not change source/configuration revisions; replacement and
deletion invalidate late writes. A failed shutdown retains the workspace
instead of reading or releasing state still owned by the daemon.
Installed adapter identity is independent of a named profile identity; state
is isolated per actor and profile while installation deduplicates by adapter.

Private directories isolate application state. They are not an operating
system sandbox against hostile executable code.

Workspace native execution uses the actual authorized filesystem owner.
Project cwd is independent of account/session HOME. The sandbox base image
includes `native-cli-runtime`, built through `make docker-sandbox-base` from
the repository root; deployment still pins the resulting content digest.
The helper reuses this installer and its catalog at the execution location.
An OS lock on the installation root serializes independent helpers before
Node extraction or activation. The original pipe carries account bytes and
resource receipts; no Station binary path or administrator HOME is copied.
Windows uses LockFileEx on an owner-only lock opened relative to the retained
root handle. The root and lock cannot be replaced while held; cancellation or
helper loss releases both. Availability and launch use the same OS executable
lookup, including Windows extensions and the same installer's structured npm
activation. Windows automatic npm installation is implemented; Cursor's POSIX
script remains unavailable there and TRAE retains manual installation.
The Windows implementation and permanent regression binaries compile. Actual
Windows installation, original Node/vendor execution and native Skill discovery
still require runtime proof.
Manual adapters still require installation there. Installation alone does
not provide a login or reachability to the selected model/Peers tool channel.

Native reset retains immutable input/Skill revisions for the Conversation.
It removes native session/account/configuration state from the same HOME.
Conversation deletion uses the original location frozen in the durable reset
fence to remove the whole HOME, including inactive bindings. Project files
remain owned by the original workspace, and cleanup never follows loader links.

## Focused verification

`service/cli` verifies invocation and discovery environments;
`service/cli/managed` verifies shared installation, private actor state,
relocation, safe shell quoting, archive boundaries, job deduplication and
failed upgrade recovery. Provider handler tests distinguish management catalog
visibility from authorized consumer models. These are source checks.
On Windows, select `TestLocationInstallerWindows` in the same managed package:
independent helper contention and loss, root/lock replacement refusal,
broadened DACL refusal and actual `.exe` lookup. A compile result cannot stand
in for those OS observations. `TestManagedWindows*` additionally checks the
original installation owner, direct arguments, independent HOME, activation
rollback and cancelled staging cleanup using an independent executable fixture.
That fixture does not prove official Node or vendor behavior.
Real installation, Dashboard interactions and
account-switch journeys require
current-source runtime observations. Container lifecycle verification must
confirm the init process, cancellation of owned descendants and absence of
zombies after teardown; a failed install must not activate a staged version.
