# Desktop Runtime Architecture

> **Status**: active
> **Updated**: 2026-11-26
> **Owner**: Client Platform Team

## 1. Scope

Desktop has one supported product and development topology:

```text
native Tauri application
  -> embedded WebView renderer
  -> desktop-rust command and local capability layer
  -> Station
```

The React/TypeScript renderer is source inside the native application. It is
not an independently supported browser client.

Desktop is one of two client forms. Its relationship to Mobile, release
targets, portable Rust cores, runtime ports, and presentation policy is defined
by [Cross-Client Runtime](../cross-client-runtime/README.md).

## 2. Runtime Units

### Native Desktop Application

Owns the process lifecycle, native window, menu/tray, permissions, focus and
input behavior, embedded WebView, packaging, and cleanup.

The macOS status-item product contract is defined by
[`docs/client/desktop/tray-residency.md`](../../../../client/desktop/tray-residency.md).
Native status-item proof remains platform-owned: the Environment Provisioner
builds and launches the package, the macOS adapter owns Accessibility and
CoreGraphics operations, and the business Gate consumes only a bounded
parent-owned capability. Product Gate code must not import AppKit or Quartz,
launch the package, or own process cleanup.

### Embedded WebView Renderer

Owns UI rendering, interaction, local projections, Page/Runtime/Boot contracts,
and typed calls into Desktop Rust. Detailed contracts live in
`docs/client/desktop/runtime-projections.md`.

### Desktop Rust

Owns local application state, storage, native capabilities, command handlers,
and Station communication. It is part of the Tauri process and is not launched
as a browser-only gateway.

Desktop Rust embeds portable libraries such as `messaging-core` and
`secure-content-core`. Each is an in-process mechanism with a device-local
instance/store, not a service or shared business authority.

### Command execution and the native event loop

The application IPC registry has one scheduling owner:
[`interface/command_dispatch.rs`](../../../../../apps/desktop/src-tauri/src/interface/command_dispatch.rs).
Every business command, including synchronous commands, enters Tauri's blocking
worker pool before parameter extraction and execution. Station waits, storage
work and identity locks must never occupy the AppKit event loop. Async commands
retain Tauri's existing future and response lifecycle. The worker pool bounds
executing threads; this is not a new overload or cancellation policy.

Tauri validates origin and ACL before this boundary. The original `Invoke`,
window, arguments and ACL move together; the dispatcher neither authenticates
again nor retries a command. Unknown commands reject with Tauri's existing
`Command <name> not found` error. A handler panic before reply rejects the
pending call with `Command <name> failed`; domain errors keep their typed result.
Commands own their normal response, and must not panic after responding.

Device-link create/cancel admission remains outside the worker dispatcher:
reservation and withdrawal happen in IPC arrival order, with preparation and
RPC on workers. Identity and Station transitions keep their existing domain
mutexes and activation checks. Independent commands may run concurrently;
callers requiring completion order must await the preceding invocation.
The dispatcher never serializes unrelated work behind a slow network call.

Only the two macOS acceptance activation commands execute directly on the main
thread. Product window geometry, traffic lights, Dock badges and native panels
marshal AppKit work through their own native capability owner. Their business
entrypoints still use background dispatch.

This boundary replaces direct synchronous execution of the business registry;
there is no per-business-command opt-in or fallback path. Verification must
cover a pending Station request alongside responsive native UI, independent
commands, malformed/unknown command replies, native geometry, and device-link
admission ordering. Source tests alone do not prove installed-app responsiveness.

The [native regression Journey](../../../../../tooling/acceptance/gates/desktop/command_dispatch_e2e.py)
is shared by development checks and `desktop-command-dispatch-native-e2e`.
Its bounded acceptance-only synchronous wait uses the same generated command
registry as production and records a real menu action while the wait is pending.

### Station

Owns shared cross-device business truth and service behavior. Desktop does not
bypass the Desktop Rust boundary when a local capability or lifecycle contract
belongs there.

### 运行诊断采集器

Desktop 采集器属于产品运行时，使用现有 tracing、Sentry/Tauri SDK、
后台响应观察和平台取栈；组件位置、模式、预算、导出及未支持范围由
[运行诊断合同](runtime-diagnostics.md)维护。它保存本机观察，业务模块仍拥有
Settings 效果与错误恢复断言，Acceptance 仍拥有执行和证明。

## 3. Launch Contract

`make desktop` is the only Desktop development entrypoint. It:

1. resolves the selected reviewed Profile and workspace slot;
2. verifies Station source readiness;
3. prepares repository dependencies and generated contracts;
4. starts one source-bound Tauri application and embedded WebView;
5. records process, profile, storage, port, and source identity for cleanup.

`make desktop-stop` and `make desktop-restart` operate on the same native
runtime. No `desktop-web` command, web mode, rendererless Tauri process,
browser profile, browser storage root, or compatibility alias exists.

## 4. Acceptance Contract

Desktop functional and formal proof must use an approved native runtime cell,
such as `desktop-macos-native`, and must include:

- a real native application process and visible window;
- embedded WebDriver semantic input for non-intrusive functional Journeys;
- isolated native focus and input dispatch for claims that require physical
  input semantics;
- native screenshots and DOM snapshots when applicable;
- Desktop Rust and Station identity;
- bounded reverse-order process and resource cleanup.

Shell-only journeys that require no Station state may omit Station and DOM
evidence, but they must still prove exact source, package/binary identity,
native Accessibility state, real native actions, and reverse cleanup.

Chromium/CDP, a standalone Vite page, coordinate-only automation, API-only
readback, and a system browser are not Desktop product proof.

Local development defaults to `semantic-nonintrusive`: it must not activate the
Desktop process, move the system pointer, redirect keyboard focus, or force the
Acceptance window above the operator's current application.
`exclusive-native-input` requires an `isolated-gui-session`; a shared user
session fails closed before AppKit or CoreGraphics mutation. Semantic evidence
does not satisfy a physical native-input or native-focus claim.

## 5. Browser Boundaries

The following remain valid and are not Desktop browser mode:

- Tauri's embedded WebView renderer;
- opening the user's system browser for OAuth authorization;
- independently owned Web applications with their own product contracts.

No frontend code may branch on a Desktop browser surface. No runtime schema,
Gate, provisioner, environment, feature client, matrix, or performance cell may
advertise browser as a Desktop runtime.

## 6. Failure Ownership

| Failure | Owner |
|---|---|
| Window, focus, native input, WebView, package lifecycle | Native Desktop application |
| UI render, projection, page/runtime boot | Embedded WebView renderer |
| Command, storage, native capability, Station adapter | Desktop Rust |
| Shared business state or service behavior | Station |
| Runtime provisioning and cleanup evidence | Acceptance native runtime owner |

## 7. Non-Goals

- Reintroducing a browser debugging shell.
- Maintaining browser compatibility for Desktop-only APIs.
- Using browser evidence as a faster substitute for native proof.
- Removing the embedded WebView or system-browser OAuth handoff.
