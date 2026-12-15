---
kind: pitfall
title: Spawned Node ESM backends need canonical entry paths
status: active
owns:
  - apps/desktop/src-tauri/src/application/extensibility/runtime/
  - apps/desktop/src-tauri/src/application/extensibility/projection/
referenced-by: []
related:
  - docs/architecture/shared/extensibility/design.md
  - docs/architecture/shared/extensibility/execution-plans/2026-12-13-uea-complete-landing.md
detected: 2026-12-14
---

# Spawned Node ESM backends need canonical entry paths

## Symptom

A zero-dependency stdio MCP/backend server (`peers.github-readonly/server/server.mjs`)
spawned from a Rust test or supervisor exited `0` immediately with **no stdout and
no stderr**, so the JSON-RPC `initialize`/`tools/list` handshake failed with
"MCP server closed stdout waiting for id 1". The same server passed its own
`node --test` suite and worked when launched from a shell using a relative path.

## Root cause

On this host `$HOME` is a symlink (`/home/shuxian -> /data00/home/shuxian`).
The benchmark server guards direct execution with

```js
if (import.meta.url === `file://${process.argv[1]}`) { main(); }
```

Node canonicalizes `import.meta.url` to the real path (`file:///data00/home/...`)
but leaves `process.argv[1]` exactly as the spawn argument. Launching with the
non-canonical absolute path (`/home/shuxian/.../server.mjs`) makes the comparison
false, so `main()` never runs and the process exits cleanly. A relative entry
resolved against a canonical cwd, or a canonicalized absolute path, compares
equal and starts the stdio loop. This is a path-identity bug at the process
spawn boundary, not an MCP/projection defect.

## Mitigation

When spawning a Node ESM plugin/backend, pass a canonical entry path
(`std::fs::canonicalize`) and/or set `current_dir` to the entry's parent and use
a relative file name. The UEA real-server Journey
`real_github_readonly_stdio_tools_list_projects_through_loader` does both. The
Rust supervisor already launches materialized runtimes from their directory;
keep that invariant for every new Node runtime.

### What was done in code

- `apps/desktop/src-tauri/src/application/extensibility/projection/mcp.rs` —
  the ignored real R2 Journey canonicalizes `PEERS_PLUGINS_HOME` and sets
  `current_dir(server.parent())` before `Command::new("node")`.
- Batch 13 / PR #56.

### What guards against regression

- The ignored Journey above runs green with
  `PEERS_PLUGINS_HOME=<peers-plugins> cargo test --bin peers-touch-desktop
  real_github_readonly_stdio_tools_list_projects_through_loader -- --ignored`.
- Code review: any new `Command::new("node")` for a plugin entry must canonicalize
  or spawn relative to `current_dir`.

## How to detect a recurrence

```bash
# Reproduce the guard mismatch directly (compare the two printed values).
node -e 'console.log(process.argv[1])' /home/$USER/some-projects/peers-plugins/mcp/peers.github-readonly/server/server.mjs
# Run the real-server Journey; a silent immediate exit means non-canonical argv.
cd apps/desktop/src-tauri && PEERS_PLUGINS_HOME=/home/$USER/some-projects/peers-plugins \
  cargo test --bin peers-touch-desktop real_github_readonly_stdio_tools_list_projects_through_loader -- --ignored
```

## Crosswalks

- D17 models these Node services as independent `local-process` backends managed
  by the Host supervisor; see `docs/architecture/shared/extensibility/design.md §4.1`.
