# Agent Turn application

The original Turn application owns Station-backed commands, original artifact
resolution and exact-source reads. `directions.rs` implements the original
direction contract.

`cancellation.rs` forwards the original generated cancellation request and
response through the same Station endpoint. Native callers supply their
retained conversation and attempt; general callers leave that expectation
absent. The application never turns HTTP success or receipt abandonment into a
cancelled Turn. The former hand-written JSON cancellation path is removed.

`artifact_preview.rs` validates inert document formats and complete UTF-8 byte
pages. `artifact_reader.rs` verifies streamed originals and saves them only
after EOF length/digest checks. Save failure or Session change removes the
request-owned temporary file and preserves an existing destination.

Tool-resource pages use the same source-bound L2 registry on the producing
device or the original private OSS reader on another device. Both paths
consume the original TurnArtifact and authorization. Full downloads retain a
reader instead of constructing a full-log byte vector.

Generic image and PCM WAV previews verify the same original metadata and full
digest before using the registry's media validator. A generic image binds
`tool_source`; the browser path continues to require `browser_source`.
