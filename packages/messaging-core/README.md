# Portable Messaging Core

Desktop and Mobile use this crate for endpoint encryption, identity enrollment,
ordered inbox/outbox processing, recovery, MLS state and local transaction
contracts. Hosts supply protected storage, network and platform adapters.
Federation governance, authorization, ordering and ledger projections belong
to Station; they are not part of this crate.

`src/crypto/identity.rs` owns the identity and device key types used by both
enrollment and encryption. `identity` exposes the existing enrollment API and
those same types; it has no independent key implementation. Double Ratchet
wire/state types live with their algorithm in `src/crypto/double_ratchet.rs`.
Ports describe actual host side effects and provider boundaries.

`inbox/direct_checkpoint.rs` validates fresh Direct activation against complete
public event history and the exact authority target. Desktop and Mobile use the
same Native checkpoint transaction in `store/direct_checkpoint.rs`; replay
creates public conversation state without recreating old private messages.

The current DR wire version is 2. Native recovery archives and pending requests
accept format 6 with explicit scope and epoch. Old data must be recreated;
there is no old-format decoder or automatic data deletion.

Run source and real algorithm/temporary SQLCipher checks with:

```sh
cargo test --manifest-path packages/messaging-core/Cargo.toml --features native-sqlite
```

Ownership is governed by
[Messaging module layout](../../docs/architecture/domains/chat/messaging/module-layout.md).
Verification limits are recorded in
[crypto hardening verification](../../docs/architecture/domains/chat/messaging/crypto-hardening-verification.md).
