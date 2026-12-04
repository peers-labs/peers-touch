# Agent tool contracts

`catalog.json` is the authored builtin tool-definition asset of the existing
Agent module. It has no runtime, enabled state, permissions, queue or secrets.
Station consumes the generated Go projection; Desktop compiles this exact JSON
with `include_str!`. Discovered MCP, Connector and plugin definitions remain
owned by their original versioned manifests.

Run `python3 packages/agent-tool-contracts/generate.py` after editing the asset.
Run it with `--check` to verify Station's projection. Input schemas are JSON
Schema objects; they describe arguments and cannot grant capabilities.

Canonical contract:
`docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md`.
