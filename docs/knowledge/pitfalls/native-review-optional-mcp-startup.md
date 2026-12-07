---
kind: pitfall
title: Native Review must wait for its original MCP catalog
status: active
owns:
  - apps/station/app/subserver/agent/service/cli/native_review.go
  - apps/station/app/subserver/agent/service/cli/native_review_responses_live_test.go
referenced-by:
  - docs/knowledge/invariants/provider-execution-owner-boundary.md
related:
  - docs/architecture/domains/agent/provider-station-ownership/integration.md
detected: 2026-12-06
owner: Agent domain
review-cadence: annual
next-review: 2027-12-06
---

# Native Review must wait for its original MCP catalog

## Symptom

The Linux native Journey completed foreground work but its background Review
made no Memory/Skill calls. Original transport metadata showed a successful
tool list 2.453 seconds after process start; connection alone did not prove
that the first model request had included the tools.

The installed TRAE CLI 0.213.1 regression reproduced the missing initial
catalog with a controlled 2.453-second tools/list delay, both directly and
through the original location pipe. Immediate catalog checks passed. The
controlled endpoint received a first model request without Memory/Skill,
and the original transport could finish before listing tools.

## Root cause

Runtime configured its mandatory Review MCP service as an optional server.
The installed CLI can start inference while optional tool discovery continues.
The Runtime must make this original service required; a connected transport
observed later cannot repair the already missing first-request catalog.

These controlled observations identify a startup defect. They do not prove
that a real vendor will save worthwhile information or that the full product
Journey has passed.

## Mitigation

`nativeReviewLaunch` sets `mcp_servers.peers_review.required=true` alongside
the original URL, private authorization header and two-tool restriction.
The existing CLI owns startup waiting and failure. No second dispatcher,
prompt parser, retry loop or forced Memory/Skill write is introduced.

The installed regression retains immediate and delayed catalogs, direct and
original location transports, consumption of both original tool results,
and legitimate no-action completion. Catalog failure must produce no model
or tool invocation on either transport.

## How to detect a recurrence

From `apps/station/app`, select the installed supported binary explicitly:

```bash
PT_NATIVE_HOOK_LIVE_BINARY=/absolute/path/to/traecli \
  GOWORK=off go test ./subserver/agent/service/cli \
  -run '^TestNativeReviewInstalledResponsesToolExposureAndHistorySeparation$' \
  -count=1 -v
```

All eight scenarios must pass. Delay cases must receive both original tools
in the first model request after catalog release; failure cases must never
reach the controlled model endpoint. Without the explicit binary the test
skips, which is not installed-runtime proof.

The selected original Linux product Journey must separately prove actual
Memory/Skill persistence and its original Review/Turn lineage.

## Crosswalks

- `invariants/provider-execution-owner-boundary.md` preserves the original
  Review authority, tool fence, transport and no-action semantics.
- `provider-station-ownership/integration.md` defines the accepted Review
  owner, auxiliary budget, deadline and location.
