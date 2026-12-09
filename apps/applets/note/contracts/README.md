# peers.note Contracts

This directory documents the applet product contract. It does not replace proto source files.

## Proto Source

```text
model/domain/note/v1/note.proto
```

## Service Binding

```typescript
sdk.network.request({
  service: 'note',
  method: 'GET',
  path: '/v1/notes'
})
```

The applet frontend must not know or construct a backend base URL.

The Host injects the authenticated actor PTID through
`X-Peers-Actor-Ptid`. Note responses expose that identity as `owner_ptid`
(`ownerPtid` in Proto JSON); the former `owner_id` name is reserved.

## HTTP Mapping

```text
GET    /v1/notes
GET    /v1/notes/{note_id}
POST   /v1/notes
PATCH  /v1/notes/{note_id}
DELETE /v1/notes/{note_id}
POST   /v1/notes/{note_id}:restore
GET    /v1/notes:search?q=
```

Each Note carries its original monotonic `revision`. Update, delete and restore
requests may include `observed_revision`; stale or zero supplied versions return
HTTP 409 without changing the note. Delete and restore accept these fields in
their optional JSON body. A delete response includes the original deleted Note
and its new revision.

Every original mutation may include `idempotency_key`. Equal owner, key and
request recover the immutable original response, including after later edits.
Changed input with the same retained key conflicts. Note commits its resource
and protobuf command receipt in one transaction and retains receipts for seven
days. The Agent adapter derives its key from the approved original ToolCall;
the model cannot supply it or choose another owner. Agent update/delete/restore
require an exact revision. The Applet SDK continues to use these same routes.

## Error Mapping

Service errors must be returned through the Station API error envelope. Applet-visible errors are normalized by Host Gateway into typed applet errors with locale message keys.
