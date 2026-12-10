# Signed log primitives

`Canonical` and `Decode` enforce exact deterministic protobuf encoding without
unknown fields or maps. `SigningBytes`, `Hash` and `Verify` add a caller-owned
domain separator and Ed25519 verification. This package owns no log, sequence,
authorization, persistence, network route or consensus policy.

Maps are forbidden even when empty. Unknown fields are rejected recursively.
The byte limit is 1 MiB. Implicit proto3 defaults are omitted; explicit
presence is retained. `Decode` checks exact equality with canonical encoding,
so duplicate fields, reordered fields and nonminimal lengths/varints fail.
