# Station transport

`client.rs` owns authenticated request construction, captured Station scope,
route/replay policy and protocol error decoding. `oss_transport.rs` implements
original-file reads on that same `StationClient`; it does not construct a
separate HTTP client.

Retained artifact pages require an exact size, SHA-256, `If-Match` and single
inclusive byte range. The response must carry the matching ETag, Content-Range
and length. A whole-file response cannot substitute for a requested page.
Each page reads at most 64 KiB plus one overflow-detection byte.

Full downloads keep the original transport response reader. The Agent artifact
consumer verifies length and digest at EOF before atomically publishing the
user-selected destination. Preview alone materializes its bounded bytes.
