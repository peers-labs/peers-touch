# Original tool resource retention

`retained.rs` owns chunked original bytes, immutable metadata, cursor reads,
upload readers and receipt-ledger recovery in the existing actor/device L2
registry. Opening or reading a resource cannot finalize an active writer.

`media.rs` validates supported media bytes. PNG, JPEG and WebP require the
declared format, real decoding, bounded dimensions and bounded allocation.
PCM WAV requires complete RIFF, format and data chunks. Unsupported formats
remain downloadable resources.

The parent registry owns actor/device scope and original signed dispatch
provenance. This directory adds no independent store or execution authority.
