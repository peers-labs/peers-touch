# Computer Use

This module adapts the official MIT Cua Driver SDK to the existing fenced
device capability executor. Station retains model, approval, receipt and Turn
authority. The adapter owns only task-scoped native resources.

- `host.rs` verifies the prepared private-worker executable and checks OS grants.
- `session.rs` binds a Cua runtime to one original Turn attempt and its deadline.
- `tools.rs` resolves native window references and retains original observations
  and screenshot artifacts through `ExecutionControl`.
- `mod.rs` exposes resource snapshots, pause and task cleanup to the native host.

Schemas remain in `packages/agent-tool-contracts/catalog.json`. The governing
contract is `modern-chat-agent/unified-tool-contracts.md`, UT-D05.

The pinned official executable is built by
`tooling/scripts/computer-use/prepare-driver.py`, consumed by the existing
`make desktop` startup and Tauri build hooks. The bundle carries the verified
binary and manifest together. Neither model arguments nor
Station configuration select a binary, raise Cua permission mode or start a
reconnectable daemon.

Debug and `acceptance-webdriver` builds use the prepared worktree worker when
the application has no bundled worker manifest or no application resource
directory. Packaged builds require their bundle directory. Both paths retain
the same manifest, contract-version and executable-digest checks.

Live and replayed Station terminal events retire native resources immediately.
The device supervisor also uses its original bounded, authenticated Turn
readback when the chat renderer disconnects. A missing response is not a
terminal task; native TTL and worker shutdown remain resource backstops.
