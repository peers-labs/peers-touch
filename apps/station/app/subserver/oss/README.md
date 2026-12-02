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

The governing contract is
`docs/architecture/platform/station/object-storage.md`.
