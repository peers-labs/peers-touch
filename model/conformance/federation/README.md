# Federation canonical conformance

These vectors use an independent field/varint encoder and Node's Ed25519
implementation, with the public RFC 8032 test seed. They do not call the
production encoder to establish expected bytes. Go, Rust and TypeScript consume
the same checked-in bytes, SHA-256 and signatures using actual generated protos.

```sh
go -C apps/station/app test ./subserver/federation/domain -run TestCanonicalConformance
cargo test --manifest-path model/conformance/federation/rust/Cargo.toml
node model/conformance/federation/typescript.mjs
```

`node model/conformance/federation/generate.mjs` reproduces `vectors.json`.
The Rust crate is a private test harness, not a published API or a production
Messaging Core dependency. Go's signedlog additionally rejects noncanonical,
unknown-field, map and oversized inputs before hashing or verification.
