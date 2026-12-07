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

The parent registry's workspace resolver accepts only an original reusable
grant, checks its full actor/device/session/capability scope, and opens the actual
directory. `workspace_grants` retains that root in the original worker and binds
its canonical path and filesystem identity in the grant digest. Replaced,
missing, linked or historical path-only roots fail native resolution; file edits
and per-envelope cleanup retain the original workspace and grant.

Whole native tasks use this same resolver in the original ActiveWorker.
Its transient native pipe retains the opened root until helper and pipe threads
join. Unix spawn enters that directory through its handle; a replacement at the
same pathname cannot select another cwd. Native transport never invokes the
registration or terminal fallback to allocate a replacement workspace.
