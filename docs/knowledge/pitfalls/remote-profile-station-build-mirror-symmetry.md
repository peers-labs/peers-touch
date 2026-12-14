---
kind: pitfall
title: Symmetric remote Station profiles must pin the same internal builder mirror
status: active
owns:
  - tooling/scripts/deploy/deploy.sh
  - tooling/scripts/deploy/source_sync.py
  - tooling/docker/station.Dockerfile
related:
  - docs/architecture/platform/runtime/service-coordination.md
detected: 2026-12-12
---

# Symmetric remote Station profiles must pin the same internal builder mirror

## Symptom

Bringing up a second federation-domain profile from the same source fails at
the Docker metadata step while the sibling profile succeeds:

```
#3 [station internal] load metadata for docker.io/library/golang:1.26-bookworm@sha256:...
#3 ERROR: ... dial tcp 4.78.139.50:443: connect: connection refused
deploy B exit=17
```

`fedlab-a` deploys cleanly from `10.37.52.145`; `fedlab-b` on
`10.37.94.156` fails even though both hosts are healthy and the source is
identical.

## Root cause

Each reviewed profile has its own
`peers-touch/<profile>/deploy/station-<profile>.env.example` with a
`PT_DEPLOY_BUILD_CMD`. The Station Dockerfile defaults
`BUILDER_IMAGE=golang:1.26-bookworm@sha256:...` and `BASE_IMAGE=ubuntu:...`
from `docker.io`. Office hosts that cannot reach `registry-1.docker.io` must
override both build args to the internal mirror:

```
--build-arg BUILDER_IMAGE=hub.byted.org/library/ubuntu:22.04
--build-arg BASE_IMAGE=hub.byted.org/library/ubuntu:22.04
```

`fedlab-a` already carried these args; `fedlab-b` did not. The two profile
definitions had drifted asymmetrically, so the failure looked like an
environment/network problem when it was actually a one-line config gap. The
internal mirror is trusted and cached on the affected hosts; the builder RUN
then installs Go from the internal Aliyun/TUNA mirrors.

## Mitigation

- When standing up or repairing multi-host / multi-domain profiles from the
  same source, diff the `PT_DEPLOY_BUILD_CMD` (and runtime env) of every
  sibling and make the image/transport settings symmetric. Only host, path,
  compose project, and ports may differ. Do not ask the operator which mirror
  to use when a proven sibling already defines it — align to the sibling.
- Verify with `deploy.sh <env> <branch>` exit 0 and
  `GET /app-meta/version` returning the expected `build_commit` on every
  target.
- The env-repository deploy definitions are git-crypt filtered; commit the
  change so source-sync's tracked-clean gate passes. The unrelated dirty
  `peers-touch/one/README.md` was left untouched.

## Related: federation resolve 500 after mirror alignment

After both fedlab Stations were aligned to the same commit, one direction
still failed with `GET /actor/federation/resolve -> 500` while the reverse
returned 200. The cause chain, confirmed with the bootstrap diagnostics, is:

1. `GET /sub-bootstrap/locator/lookup?handle=@<user>@<host>` returns 200
   `locator record verified` — DHT record, freshness, signature and kid are
   all valid.
2. `GET /sub-bootstrap/federation/resolve?handle=...` returns
   `resolve: resolver: Station route GET: Relay has no verified route for
   Station <home-station-peer-id>`.

So a 500 on `/actor/federation/resolve` after locator verification succeeds
is a **verified Relay circuit-route attachment** problem, not a build, key,
TOFU, or DHT problem. In the two-domain fedlab topology each Station pins its
own domain Relay (`STATION_RELAY_PEER_ID` / `STATION_RELAY_MULTIADDR`); a
route attestation published only to the local Relay is not visible to the
other domain's resolver. Establish/attest the route through the canonical
`station-relay-role-attachment` provisioner / cross-station gate rather than
hand-editing relay state.
