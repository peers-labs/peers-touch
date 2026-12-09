# OSS file owner

`handler.go` applies original subject/visibility authorization and exposes the
existing file service and backend. `file_range.go` parses one inclusive HTTP
range for that same read path.

Ranges and `If-Match` are evaluated after authorization and before opening
bytes. The backend retains object storage ownership; this module adds no
artifact-specific store or route. Range responses bind original size,
checksum, offset and actual response length.

`service/owned_file_reader.go` extends the original FileService reader:
full reads verify bytes at EOF, small attachment reads materialize that same
stream, and model ranges remain bounded to 64 KiB. Owner and expiry checks run
before the storage backend opens. Tool upload completion consumes this stream
and links only a matching private immutable original.

`GetOwnedFileMeta` exposes that same original live owner/expiry/blob-generation
check for internal metadata consumers. Agent's platform file adapter composes
this reader and `ListMyFiles`; it does not access repositories directly, expose
backend paths or write another file store. Content pages remain bound to the
original full-file SHA-256.

`ExecuteFileCommand` encloses the original lifecycle methods in an OSS
transaction with a metadata revision and immutable original command readback.
Its file, quota, blob and policy writes commit together. A consumer receipt
failure can recover that result without editing newer metadata. Restoration
uses the original grace window and verified byte stream. The original
private-Social reset writer advances the same metadata revision.

The governing contract is
`docs/architecture/platform/station/object-storage.md`.
