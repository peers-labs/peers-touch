# Agent tool contracts

`catalog.json` is the authored builtin tool-definition asset of the existing
Agent module. It has no runtime, enabled state, permissions, queue or secrets.
Station consumes the generated Go projection; Desktop compiles this exact JSON
with `include_str!`. Discovered MCP, Connector and plugin definitions remain
owned by their original versioned manifests.

The legacy `desktop-rust` marker projects to the original CLIENT_CAPABILITY
owner. An optional `nativePlatforms` list restricts a definition to `desktop`,
`android` or `ios`; omitted lists retain the existing Desktop placement.
This static metadata never grants a binding or permission. Every host must
still advertise only methods it implements with current native readiness.

`replayPolicy: with_external_idempotency` is available only to approved commands
with an original resource idempotency owner. It applies to Station resources
and explicitly placed native resource commands. Station derives the key from
the original ToolCall, and its existing higher-fence takeover controls native
restart. The original signed Social journal owns public-post identity, CAS and
pending/confirmed readback; native metadata never grants a writer.

Message tools separately bind conversation selection, text access, exact text
send and command status. The original encrypted Message outbox owns the
approved-input digest and immutable replay; original Direct/MLS preparers and
lifecycle own encryption and retries. A static definition grants no message
access or recipient delivery assertion.

Run `python3 packages/agent-tool-contracts/generate.py` after editing the asset.
Run it with `--check` to verify Station's projection. Input schemas are JSON
Schema objects; they describe arguments and cannot grant capabilities.

Canonical contract:
`docs/architecture/domains/agent/modern-chat-agent/unified-tool-contracts.md`.
