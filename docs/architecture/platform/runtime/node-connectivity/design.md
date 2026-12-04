# Node Connectivity - Architecture Design

> **Status**: active
> **Version**: v1.4
> **Created**: 2026-10-10 | **Updated**: 2026-11-13
> **Owner**: Architecture Team
> **Module**: `apps/station/frame/core/plugin/native/`

## 1. Core Principles

1. A logical Station owns business identity; each physical node owns a distinct
   libp2p PeerID. A route is authorization to reach a node, never business identity.
2. One process owns one Host. Frame adapts its streams to the canonical Station
   HTTP router. Station and Relay are the only service roles.
3. Circuit Relay v2 carries encrypted connections. Model owns signed control
   contracts; the library owns transport, multiplexing and connection liveness.
4. Access, Session and Federation authorization terminate at Station. Relay
   controls transport admission only and cannot read application credentials.
5. One-node and many-node deployments use the same domain code and ownership.
   Cluster readiness requires shared truth and fenced execution.

This is the reviewed target architecture. The evidence below describes current
source; neither an accepted design nor a source check proves runtime delivery.

## 2. Evidence Ledger

| Claim | Class | Source | Missing proof |
|---|---|---|---|
| Station currently derives identity from a transport host key | verified_fact | `model/domain/peer/station_identity.proto`; `subserver/bootstrap/station_identity.go` | logical identity implementation |
| Registry can receive the transport Host | verified_fact | `node/native_init_top_comp.go`; `registry/options.go` | all constructors share one Host |
| Bootstrap and native client can construct extra Hosts | verified_fact | `subserver/bootstrap/bootstrap.go`; `client/client.go` | constructor cutover |
| Relay now uses standard Circuit service, ACL and finite resources | verified_fact | `native/relay/{runtime,admission}.go` | environment-backed renewal and revoke proof |
| Live event subscribers and fanout are process-local | verified_fact | `apps/station/app/subserver/events/bus.go` | cross-node live delivery |
| Durable replay sorts process-generated ULIDs and omits target device | verified_fact | `events/bus.go:defaultIDGen`; `events/store.go` | transactional order and durable targeting |
| Live Touch auth uses DBStore; class activation locks rows | verified_fact | `frame/touch/auth/auth.go:InitSessionManager`; `facility/session/db_store.go` | concurrent cross-node Session proof |
| Agent recovery uses database-time expiry, node incarnation and monotonic ExecutorLease fencing | verified_fact | `agent/service/chat_task_service.go`; `agent/infrastructure/persistence/executor_lease.go` | integrated Agent plus OSS cluster Gate |
| OSS scheduler uses database-time node/incarnation/token leases; BlobGC claims immutable generations | verified_fact | `oss/oss.go`; `oss/worker/{db_lock,blob_gc}.go`; `oss/db/repo/blob_repo.go` | integrated Agent plus OSS cluster Gate |
| Some handlers require Hertz RequestContext | verified_fact | `frame/core/server/handler.go:HertzHandlerFunc`; `touch/actor_router.go`; `oauth/oauth.go` | streaming ingress parity |
| Circuit library defaults reset at 2 min / 128 KiB per direction | verified_fact | pinned `go-libp2p v0.45.0`, `circuitv2/relay/resources.go` | reviewed workload limits |
| Desktop `AppState` owns one `StationRuntime`; Direct and Circuit routes use scoped standard libp2p drivers with bounded shutdown | verified_fact | `apps/desktop/src-tauri/src/application/station_runtime`; `infrastructure/station/transport` | current-source native lifecycle proof |
| Direct discovery accepts the user's canonical HTTP(S) origin and requires a node-signed Direct route with exact Node PeerID, multiaddr and inner TLS SPKI; Direct and Circuit use the same pooled TLS/HTTP2 transport | verified_fact | `subserver/bootstrap/access_endpoint.go`; `station_discovery.rs`; `packages/station-libp2p-http` | current-source native route and pre-credential rejection proof |
| Standard transport reduces custom protocol ownership | inference | constructor/framing inventory above | runtime suitability; no speed claim |
| Shared state and fenced domain workers permit multiple nodes | accepted_decision | NCP-D12..NCP-D15 | all cluster Gates |
| The Profile Station is exported as process `PEERS_STATION_URL` and read only as a Rust-private `discovery_seed`; the renderer has no command to read it | verified_fact | `tooling/devctl/desktop.mjs`; `infrastructure/station_registry.rs` (`discovery_seed`); `interface/tauri_commands/station.rs` | candidate catalog command and renderer consumption |
| `discovery_seed` additionally extends auth identity-migration origins, an env-only path that bypasses signed discovery | verified_fact | `application/auth/service.rs` (`station_origins.extend(...discovery_seed())`) | removal proof and identity-migration regression coverage |
| X Config direct-Station suggestions and verify-and-store discovery are implemented but never orchestrated into the login picker | verified_fact | `interface/tauri_commands/x_config.rs` (`x_config_discover_suggestion`); `services/xConfig.ts`; `pages/login/useLoginSurface.ts` | unified catalog rendering and exact-source Journey |
| Manual `station_add` and X Config discovery share one signed discovery plus `store_verified_routes` trust path | verified_fact | `interface/tauri_commands/station.rs` (`discover_and_store`); `station_discovery.rs` | local-candidate selection proof |
| The `stationDefault.ts` auto-apply functions have no production caller; only the explicit-choice marker is wired to the registry adapter | verified_fact | `services/stationDefault.ts`; `stationDefault.test.ts`; `useStationRegistry.ts` | dead-code removal and first-run picker proof |

Pinned upstream API sources: [resources](https://github.com/libp2p/go-libp2p/blob/v0.45.0/p2p/protocol/circuitv2/relay/resources.go),
[ACL](https://github.com/libp2p/go-libp2p/blob/v0.45.0/p2p/protocol/circuitv2/relay/acl.go),
[reservation](https://github.com/libp2p/go-libp2p/blob/v0.45.0/p2p/protocol/circuitv2/client/reservation.go).
These were checked against locally installed source, not inferred from names.

## 3. Runtime Topology

```mermaid
flowchart LR
    C["Native client\nStationTransport"]
    R["Relay process\none Host / Circuit v2 / ACL"]
    subgraph S["One logical Station"]
      N1["Station node A\nHost PeerID A / Frame ingress"]
      N2["Station node B\nHost PeerID B / Frame ingress"]
      API1["Canonical API / domain owners A"]
      API2["Canonical API / domain owners B"]
      DB["Shared PostgreSQL\nSessions / domain rows / events / leases"]
      OSS["Shared object backend"]
      N1 --> API1
      N2 --> API2
      API1 --> DB
      API2 --> DB
      API1 --> OSS
      API2 --> OSS
    end
    C -->|"direct secure stream"| N1
    C -->|"secure circuit"| R
    R -->|"opaque bytes"| N1
    R -->|"opaque bytes"| N2
```

There is no Gateway process, role, deployment or business service. “Ingress”
means a listener adapter inside the existing Frame transport/server boundary.
For N=1, only A exists; DB and object backend may live on the same host. For
N>1, all nodes address the same logical Station data owners. Another household
Station has another identity and is a Federation peer, not a cluster replica.

## 4. Identity And Trust

`station_peer_id` retains its existing public identity field and key derivation,
but is derived from a persistent logical Station root key, not a running Host.
Every Host uses a separate node key, including N=1. Existing public logical
identities can be retained by making their former identity key the root and
generating a fresh transport key. No global naming migration is required.

The root authorizes each node signing key, PeerID, capability set, lifetime and
authorization epoch. Nodes sign short-lived route/identity responses with their
authorized keys. The root stays in the operator's signing boundary; ordinary
nodes receive their own key and certificate, never another node's key.

Clients verify root identity, delegation, route signature, expiry/epoch,
destination PeerID and inner TLS SPKI before submitting Station credentials.
The circuit address also binds the chosen Relay PeerID. Relay substitution of
either endpoint fails verification. TLS uses the delegated node key; no shared
cluster TLS private key is needed.

Root rotation is explicit Station identity replacement. Node key rotation,
node removal and route changes preserve Station/Actor/Device scope. Short-lived
certificates bound offline revocation exposure; connected nodes check current
authorization against the authoritative registry before accepting new requests.
A removed node can remain malicious: revocation is not remote key erasure.

## 5. One Host And Canonical API Ingress

The composition root creates Host, resource manager and optional DHT once.
Transport, registry, bootstrap, Relay reservation, Federation dialing and native
client helpers receive borrowed handles. Consumers cannot close the Host.

Data path:

```text
native StationTransport
  -> signed direct/circuit route, verified destination PeerID
  -> libp2p secure connection and negotiated Station HTTP stream
  -> TLS 1.3 with authorized node SPKI and ALPN h2
  -> Frame HTTP/2 ingress and streaming loopback adapter
  -> existing Hertz router / canonical handler registration and wrappers
  -> Access / Session / Conversation / Events / OSS / other domain owner
```

Current profile selects Hertz HTTP/1 with streaming adapters; it does not prove
HTTP/2 support. Some handlers require Hertz RequestContext. Frame uses a standard
HTTP/2 server over stream-backed connections and a streaming `net/http/httputil`
loopback adapter to the existing Hertz listener, retaining its route registration
and wrappers. This is an in-process adapter, not another service or second
handler registry. Body streaming, Flush, cancellation, paths, query, auth and
error Proto retain identical semantics. Strip untrusted forwarding/peer headers;
domain peer identity remains cryptographically verified, never inferred from
loopback or proxy headers. Business services do not import libp2p.

Direct HTTPS remains an ingress to the same router. Direct and Circuit libp2p
are alternatives selected by one transport owner. A route switch cancels old
transport tasks, increments route revision and reconnects using the same Session.
Writes with unknown outcomes are reconciled by their domain idempotency key;
transport never blindly resends a business mutation.

Native Desktop and Mobile consume the same connectivity contract through their
Rust transport boundary. Mobile's dial-only Host advertises no application
listener, Relay service, DHT server or public peer API. Mobile adaptation remains
separate proof; Desktop evidence cannot claim Mobile readiness.

### 5.1 Desktop Station Runtime

The Tauri composition root owns one app-scoped `StationRuntime` through
`AppState`. The runtime contains the typed Station client, transport owner and
the Node Connectivity side of route execution. Station Access retains ownership
of binding and route selection; it publishes immutable `RouteLease` values to
the transport instead of exposing mutable registry state.

Synchronous SDK reply waits observe the originating request cancellation and
bounded admission/operation duration, including before HTTP submission while
dialing. Shared pending dials retain live subscribers; the driver aborts the
upstream pending connection after the last subscriber leaves. Dial completion
errors match the connection ID so a retired attempt cannot reject a newer dial.
The driver admits a same-peer replacement with the upstream `Disconnected`
condition: live driver waiters still share one dial, established peers are
reused, and an aborted pool entry may drain after replacement admission.
Transport errors preserve the actual HTTP submission phase.

The transport owner starts during Tauri setup and shuts down from
`ExitRequested`. It owns the libp2p driver, bounded command admission, route
sessions, cancellation, draining and thread join. Getters, URL projections and
request builders cannot create listeners, threads or network runtimes.
`AppState` separately owns the actor realtime supervisors, including their
cancel tokens and join handles, and drains them before `StationRuntime`.

Desktop and Mobile persist transport keys through their platform secure-store adapters, but
keys are scoped to a verified transport endpoint rather than shared across all
Relays. Direct routes use logical Station scope. Relay routes use Relay PeerID
scope; first contact derives a provisional scope from the normalized discovery
origin and promotes or replaces it only after signed endpoint role and identity
verification.
Private connection material already carries the Relay identity required to
select the scope before grant redemption. Actor, Session and logical Station
keys are never reused. Normal restart retains the scoped key; unrelated Relay
operators cannot correlate one installation through a global PeerID.
`packages/station-trust/src/transport_identity.rs` owns the canonical scope
derivation. Desktop and Mobile keep private seeds in their own secure stores.
Mobile installs the store at native startup and selects the same Relay scope
for bootstrap source proof, grant redemption and Circuit traffic; a missing or
corrupt store fails closed instead of replacing a running transport identity.

Desktop business callers submit typed requests directly to a Direct or Circuit
adapter. There is no loopback Desktop HTTP proxy, raw HTTP/1 parser or
process-global transport singleton. Each request declares a traffic class and
replay policy plus a closed `AUTO | DIRECT_ONLY | RELAY_ONLY` route constraint.
The constraint validates the Access-selected lease and cannot select or mutate
a route. A `RouteLease` binds Station lifecycle generation, route revision,
destination PeerID, signed SPKI and cancellation. Revoking the lease prevents
stale callbacks from committing after route or Station replacement. Only
`AUTO` may replay a safe request after a real transport failure commits a
verified same-Station replacement lease.

Discovery persists candidate routes. When a candidate refreshes the committed
route ID with a new signed contract, `StationRuntime` compare-and-commits it
immediately, advances `route_revision`, and cancels the previous lease before
its bounded attestation expires. Explicit Station removal persists a monotonic
lifecycle tombstone; re-adding the same logical Station allocates a higher
`lifecycle_generation`, including across process restart.

Station-owned relative media, object and bundle paths are represented as
`StationResourceRef`, never as a transport origin. Native consumers fetch or
stream them through the typed Station client. WebView consumers receive only an
app-owned local asset/custom-protocol projection after scope validation.
Bounded base64 image data remains explicit `InlineResourceData`; it requires no
network transport and is materialized locally for native cache consumers.
Externally issued absolute or presigned URLs remain a distinct
`ExternalResourceUrl` and are never rewritten through Station transport.

Direct and Circuit adapters maintain bounded HTTP/2 route sessions keyed by
destination, route generation, SPKI and traffic class. Station-to-Station
Circuit control likewise owns a bounded reusable route-client pool and releases
retired clients after their active response bodies close. Realtime and bulk
sessions have separate budgets. Safe reads may retry once after verified failover; mutations
without an accepted idempotency key return an ambiguous outcome and are never
blindly replayed.

### 5.2 Station Candidate Catalog

The login surface reads one Station candidate catalog instead of three
unrelated inputs. The catalog is a read model; the verified Station registry
remains the only identity owner (NCP-D22, NCP-D23, NCP-D24).

Desktop can request a Direct Station display name on the existing endpoint
discovery request with `X-Peers-Touch-Station-Presentation: 1`. The Station
signs its configured label separately with the authorized endpoint Node key,
binding it to the exact challenged discovery statement. A missing or invalid
label has no effect on route verification or login. Requests without the
header keep the original response shape, including strict bootstrap consumers.
Only an authenticated Direct Station label updates its existing registry
entry; Relay and older Station responses do not replace a stored name.

```text
Local development controller        Packaged / harness launch
  profile PT_STATION_URL               shell / MDM / E2E
        |                                   |
        v                                   v
PEERS_PROFILE_STATION_URL            PEERS_STATION_URL
(source=environment)                 (source=injected)
        |                                   |
        +----------> Rust: station candidate reader <----------+
                       (normalize origin, tag source, drop      |
                        malformed values; no I/O, no storage)    |
                                   |                             |
                                   v                             |
                     station_local_candidates (read-only cmd)    |
                                   |                             |
renderer service: stationCandidates.ts (single aggregation owner)|
   - merge local candidates                                      |
   - merge X Config projection suggestions (source=xconfig) <----+
   - dedup by normalized canonical origin, proximity order
   - suppress origins already verified in the registry
                                   |
                                   v
            AuthSurface · Station selection (host supplies catalog)
                                   |
                 user selects a suggestion
                                   v
        station_add(origin) / x_config_discover_suggestion(seed_id)
                                   |
                  signed discovery + store_verified_routes
                                   v
                 stations.json gains a verified entry only
```

Trust boundary. Both local tiers and the X Config tier are unverified
suggestions. No environment variable can create a registry entry, pin a key,
extend auth origins or activate a Station. Selecting a local candidate calls
the same `discover_and_store` path as manual entry; selecting an X Config
candidate calls `x_config_discover_suggestion`. CCP-D02 still requires the
switcher to render verified entries and suggestions as distinct states.

Aggregation ownership. Rust owns environment parsing, origin normalization and
the verified registry; it exposes local candidates through one read-only
command and performs no network or storage work while reading them. The
renderer `stationCandidates` service is the only place that merges the three
tiers, dedups and orders them, and subscribes to X Config projection changes.
No other page or runtime may re-derive the ordering.

Core renderer contract:

```ts
type StationCandidateSource = 'environment' | 'injected' | 'xconfig';

interface StationCandidate {
  // Stable per-catalog id: source + normalized origin, or the X Config seed id.
  id: string;
  source: StationCandidateSource;
  state: 'verified' | 'suggestion';
  canonicalOrigin: string;
  displayName: string;
  // Present only for xconfig suggestions; local candidates use station_add.
  seedId?: string;
  // False suggestions are visible but not activatable (stale snapshot, etc.).
  actionable: boolean;
}

interface StationCandidateCatalog {
  verified: StationCandidate[];
  suggestions: StationCandidate[]; // proximity-ordered, deduped
  activeStationPeerId: string | null;
}
```

Ordering and dedup. Tier precedence is `environment` > `injected` >
`xconfig`. Normalized origins that collide keep the highest-priority source
label. Order within a tier preserves arrival order (local declaration order;
X Config `source_sequence`). Verified registry origins never appear again in
the suggestion section.

Local-first failure contract. The catalog is assembled without waiting on X
Config (invariant `x-config-must-not-block-local-startup`): local tiers and
verified entries render immediately; cloud rows join when the projection
resolves and remain nonactionable while stale. Malformed local origins are
discarded during normalization. A failed discovery leaves the suggestion in
place, surfaces an inline error, and persists nothing. Removing the active
Station clears the active id without promoting any candidate.

Dev auto-activation (NCP-D24 exception). Only the development `environment`
tier (`PEERS_PROFILE_STATION_URL`, absent from packaged builds) is activated
without a manual click. The login surface calls an idempotent
`ensureDevStationActive` that, when no Station is active, re-runs signed
discovery (`station_add`) against the Profile origin, picks the freshest
healthy direct route (falling back to relay), and activates it
(`station_set_active`). Discovery is always re-run rather than reusing a
persisted entry, because a stored route can carry an expired attestation that
activation rejects. The path is guarded by `import.meta.env.DEV`, never
selects the `injected`/`xconfig` tiers, and reports `failed` without throwing
so the login card still renders.

## 6. Relay Control And Admission

Relay role exposes health, signed discovery, operator enrollment, route/grant
control and standard Circuit hop only. Touch and app subservers remain excluded.
Service hosting retains Linux/POSIX. Bootstrap HTTP discovery contains no
Station credentials; Relay control also supports a generated protobuf stream.

Operator invitation enrolls the logical Station plus node authorization.
Authenticated node proof binds the root delegation and Relay identity.
Enrollment, node authorization generation and invite consumption are atomic.
Circuit ACL checks an in-memory projection of current enrollment:

- `AllowReserve`: enrolled, unrevoked destination node only.
- `AllowConnect`: published public destination with source quotas, or an active
  private connection permit bound to source PeerID and destination.
- Private grant exchange happens before Circuit CONNECT through the reviewed
  Relay control endpoint. The exact source libp2p transport key signs the
  challenge, canonical grant digest, Relay PeerID and protocol version. Relay
  derives the source PeerID, verifies route/generation/expiry, atomically
  consumes one grant use and issues a bounded permit. The same
  `grant_digest + source_peer_id` redemption is idempotent.

An ACL callback performs bounded local checks only. Stale/unavailable policy
fails closed. It does not decrement a permit: upstream invokes ACL before
reservation, circuit quota and destination STOP-stream success, so consuming
there would burn authorization on denied CONNECT attempts. The standard Relay
service owns active circuit accounting, while permit expiry and generation own
authorization lifetime. Libp2p PeerID authenticates a transport caller; Station
Session or Federation/domain middleware independently authorizes the encrypted
HTTP call.

Renewal refreshes credentials, routes and standard reservation before expiry
without closing healthy circuits or advancing authorization epoch. Actual
revocation advances epoch, removes ACL admission and closes Relay's connections
to the affected destination using public Host network APIs. This may interrupt
all circuits to that node and is acceptable for revocation, not renewal.

## 7. Bounds, Liveness And Shutdown

The narrow sealed-bootstrap extension authorized by
[MSL-D04](../../../domains/identity/mobile-scan-login/decisions.md#msl-d04短引用必须能在私有station连接之前取回)
belongs to this control plane. `bootstrapblob` hosts only opaque network
material, without Actor, approval or Session APIs. Its canonical bounds,
source proof and generation fencing are defined in
[the data model](./data-model.md#opaque-bootstrap-reference). Client adapters
authenticate the fixed retrieval endpoint before sending a locator, verify the
Node signature and expected root, then decrypt and redeem the separate grant.
No unsealing key enters an HTTP request. Current source checks establish these
owner contracts; native retrieval and private-route login still require proof.

Circuit connection budgets are finite and apply to the whole multiplexed
connection, not an HTTP request. Initial evaluation policy is 60 minutes and
256 MiB per direction, reservation TTL 60 minutes, renewal before the last
third of the granted lifetime, 64 circuits per destination and 256 reservations.
These are proposed workload settings, not measured capacity. Operators must
also bound total connections, streams, memory and bandwidth through resource
manager and network policy. `WithInfiniteLimits` is forbidden.

Ingress caps headers at 32 KiB, handshake at 10 seconds, ordinary control Proto
at 1 MiB, in-flight HTTP/2 requests at 32 per connection and subscriber queues
at 1 MiB. OSS advertises its own upload limit; initial proof uses 32 MiB.
Attachments stream without whole-body buffers and have separate bulk connection
budgets so they cannot exhaust the realtime connection's aggregate allowance.

Transport liveness, ping and reconnection use library mechanisms. SSE heartbeat
remains an application contract, not a custom Relay ping protocol. Circuit
duration/data exhaustion is typed route failure; client resumes durable cursor
and reconciles pending operations. Graceful stop withdraws routes, rejects new
work, drains boundedly, cancels ingress and closes Host once.

## 8. Shared State And Cluster Readiness

Frame owns a PostgreSQL node registry: logical Station, node PeerID, boot
incarnation, authorization epoch, endpoint, lease and draining state. Registry
lease is admission/readiness information, not an exactly-once worker guarantee.
Cluster mode fails readiness unless all configured domain owners declare shared
storage and safe cross-node recovery; it cannot silently degrade to local state.

Sessions, Access attempts, OAuth acknowledgement, device inbox, Conversation
state, quotas and policy are shared database truth. Retain the existing Session
DBStore and class-row locking. Signing/encryption material needed to validate
or recover an Access transaction is a Station-scoped keyring with explicit key
IDs; per-process random keys cannot decrypt another node's transaction.

Events owner allocates a per-Actor sequence inside the same database transaction
as durable emission. It persists target device and payload before notification.
PostgreSQL LISTEN/NOTIFY carries wake hints only; a bounded log reconciler repairs
missed wakes. All nodes replay the same ordered log into local SSE subscribers.
Subscribe captures a high-watermark, replays through it and continues after it
without a gap; deduplication uses the durable event identity. Ephemeral events
never advance the durable cursor. Device filtering also applies to cold replay.

Domain workers own fenced leases: `(owner_node, incarnation, fencing_token,
expires_at)` and conditional writes check the token. Extend existing Agent
ExecutorLease and OSS lock ports. Recovery may settle only expired ownership,
never every RUNNING row at boot. External effects need domain idempotency or an
explicit ambiguous/interrupted outcome; a lease cannot guarantee provider
exactly-once. Object metadata and bytes are shared; node-local disks cannot back
randomly routed downloads or GC. OSS atomically claims/revalidates a zero-reference
immutable object generation before deletion. New references cannot attach to a
deleting generation; replacement upload uses a new generation. An idempotent
stale delete cannot remove replacement bytes. A database token alone cannot fence
an arbitrary object-store request. No new scheduler/broker service is introduced.

## 9. Failure And Quality Contracts

Wrong root/delegation/PeerID/SPKI: reject before credentials. Revoked/expired
route: refuse new admission. Relay failure: try another verified route and keep
Station scope. Node death: reconnect, resume cursor and reconcile writes.
DB partition: reject lease renewal/new mutations; stale workers cannot commit.
Object backend failure: report OSS unavailable, never return partial success.
Schema/keyring mismatch: node never publishes readiness.

Binary Gates NCP-G01..NCP-G08 in `integration.md` prove identity spoof rejection,
single Host, canonical HTTP/SSE/files, two-node Session/event recovery, fenced
worker behavior, renewal/revocation, overload and clean removal. Workload
evaluation uses 30 measured samples after five warmups, reports P50/P95/P99,
and compares exact same runtime/data against direct and pre-cut source.
Initial functional thresholds: 0 lost acknowledged messages, 0 unauthorized
deliveries, 0 duplicate domain effects, failover recovery within 30 seconds,
and admission rejection within 10 seconds. No latency superiority is claimed.
