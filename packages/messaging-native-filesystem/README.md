# Native filesystem adapter

This package adapts the portable Messaging Core to private native files.
`AttachmentFileAccess` owns scoped Chat grants and bounded asset reads.

Authenticated native resource consumers can stage verified original bytes
through `stage_original_copy`. It and Chat's `stage_copy` use one locked
file-handoff implementation, 32-copy capacity, private files and the original
24-hour cleanup policy. The helper creates no Chat grant or business resource.
`discard_copy` only removes an owned handoff directory, never an OS export.

An external recipient may read after its chooser returns. Completed external
handoffs retain the disposable copy under that bounded policy; cancellation,
failure and ordinary saved copies release it. The original resource owner
must authorize bytes and revalidate its scope before OS presentation.
