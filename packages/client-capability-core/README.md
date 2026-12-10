# Native Client Capability Core

This package owns the native Rust projection of the original Agent proto
package, dispatch control, execution fence, receipt recovery and resource
registry. Desktop and Mobile consume the same types and algorithms. Their
host composition is defined in
[MCA-D31](../../docs/architecture/domains/agent/modern-chat-agent/decisions.md#mca-d31-clients-compose-the-original-fenced-capability-owner).

`src/proto.rs` includes only build-generated original contracts.
`src/command.rs` owns the original nonce/body/domain/device signature and
Station response validation. Both native hosts supply the enrolled device
signer. The previous Desktop signer and duplicate validators are removed.
`receipt_reporter.rs` retains Desktop's original final live submission gate.
Both hosts use it to recheck retirement and sign the original terminal recovery
scope before submitting; the previous Desktop reporter implementation is removed.
`src/control.rs` owns the single deadline, cancellation observation and retained
output port. `fenced_executor.rs` preserves the original PREPARED/effect/terminal
sequence and signed recovery. `receipt_ledger.rs` and `resource_registry.rs`
preserve their original schemas, immutable versions and scoped cleanup.
`storage.rs` accepts a host's encrypted connection factory and optional managed
browser artifact directory. It imports no native application, OS adapter or startup code.
The method owner's indeterminate callback observation can downgrade a latched
effect to RECONCILED_UNKNOWN. Core keeps the original terminal row and prevents
redelivery from repeating that effect. A failure before the latch stays FAILED.
Callers must supply already-authorized execution; this package does not create
permission grants, choose devices or advertise methods.

Desktop's adapter retains its original L2 database specs and key provider.
Mobile must supply its own authenticated storage and device lifecycle before
device execution is available. The `test-support` feature is enabled only by
host dev-dependencies; production has no plaintext test constructor.
Portable tests include interrupted-process output recovery. Real shell,
workspace and plugin integration tests stay in Desktop. Source composition
alone does not prove an Android/iOS operation.
