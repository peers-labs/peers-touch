---
name: pt-x-config-deploy
description: Deploy or roll back the apps/x-config service to a named SSH target through the reviewed make deploy pipeline (same source-sync/lease pipeline as make station). Use for x-config 服务部署/升级/回滚, deploying x-config to fiveArm corpstable or Home preview, refreshing the x-config server binary/container.
---

# X Config Service Deploy

## Invoke When

- Deploying, upgrading, or rolling back the `apps/x-config` service
  (`SRV=xconfig`) to one of its environments:
  - `ENV=corpstable SRV=xconfig` — fiveArm `10.37.221.38`, corpstable
    channel, origin `http://10.37.221.38:18082`;
  - `ENV=preview SRV=xconfig` — Home `peers.shux.me:12222`, stable
    channel, public origin `https://xconfig.peers.shux.me:28443`.
- Verifying a deployed x-config runtime (health, current snapshot, logs).

Do not use for: publishing catalog content (snapshots/directives/origins go
through `pt-x-config-catalog-publish` via the admin API), Station lifecycle
(`make station`), relay/station service deploys (`make deploy ENV=<their
env>`), or OAuth broker/Vercel deployment (`pt-oauth2-client-2-vercel`).

## Core Rule — Use The Station Pipeline, Never Hand SCP

x-config deploys through the **same reviewed remote pipeline as
`make station` remote mode**, with environment and service as two
orthogonal dimensions:

```sh
make deploy ENV=corpstable SRV=xconfig
```

`ENV` names the environment, `SRV` names the service role. The pipeline
resolves one git-tracked definition
`env/peers-touch/<host>/deploy/<env>-<srv>.env.example`
(`PT_DEPLOY_*`), source-syncs the exact commit to the target's
`$HOME/peers-touch/repo` worktree, takes a machine/resource lease, runs
the reviewed build and restart commands over SSH, and health-checks. One
command deploys exactly one service; there is no "deploy the whole
environment" entry — relay/station/xconfig are separate
`SRV=` invocations with isolated compose projects.

- The SSH target (host, user, port, paths, build, restart, health URL) is
  declared once in the reviewed, git-crypt-tracked
  `PT_DEPLOY_*` definition.
- **Deploying to another IP is adding or editing a reviewed deploy env
  file, never passing an IP in chat or on a command line.** A new target
  needs its own reviewed definition plus a provisioned runtime root.
- Legacy flat instance names still work without `SRV`
  (`make deploy ENV=station-five-arm`); new services use ENV+SRV.
- Do not hand-`scp` binaries, run inline SSH build commands, or edit the
  remote runtime outside this pipeline. The deploy definition is the only
  write authority.

## Required Discipline

- Two repositories participate, both on clean tracked revisions:
  - product repo (`peers-touch`): the commit to deploy, built remotely;
  - env repo (`env`, default sibling of the product root, override with
    `PT_ENV_REPO`): the `PT_DEPLOY_*` definition must be committed (the
    resolver rejects untracked/duplicate/dirty env directories).
- `deploy.sh` runs on Unix targets only. The synced source is the whole
  product worktree because `apps/x-config/go.mod` has local `replace`
  directives into `../station/frame`, `../oauth2-client`, and
  `../../packages/github-repository`.
- The container is an `nginx:stable-alpine` shell whose entrypoint runs the
  mounted binary; the image, project name, ports, and runtime root stay
  exactly as the infra definitions declare.
- Builds are native on the host (`CGO_ENABLED=0`, static, host GOARCH) with a
  per-env Go cache under `~/.cache/peers-touch/build/xconfig-<env>` and
  `GOPROXY=https://goproxy.cn,direct` (the corp/Home hosts cannot reach
  proxy.golang.org). Persisted host `GOFLAGS=-mod=mod` must be overridden with
  `GOFLAGS=-mod=readonly`: Go 1.26 rejects `-mod=mod` under `go.work`.
- Layout is environment-specific: corpstable keeps the flat
  `artifacts/x-config-server[.prev]` model; preview uses the release contract
  below.
- `state/` (operator SQLite sessions, mode `0700`, uid/gid `101:101`) is
  the only writable mount. The pipeline never touches it. Never copy,
  restore, reown, or delete it; rolling an older DB over newer state is
  unsupported.
- Secrets live only in the git-crypt `runtime.env` provisioned in the
  runtime root from `peers-touch-infra/x-config-*`. Deploy definitions
  contain no secret values; never print `runtime.env`, commit a decrypted
  copy to the product repo, or pass secrets in argv.
- A deploy does not publish catalogs. After the roll, the current signed
  CAS sequence must still be served byte-identical.

## Preview Release Contract (Home)

The Home acceptance provisioner
(`tooling/acceptance/provisioners/x_config_home.py`) inspects a release layout,
so preview must deploy through
`tooling/scripts/deploy/xconfig-release.sh` (the source of truth; do not
re-implement the cut inline). The reviewed preview env definition wires
`BUILD_CMD` to it; `deploy.sh` exports `PEERS_TOUCH_BUILD_COMMIT` and
`PEERS_TOUCH_ENV_COMMIT`.

- The script cuts
  `~/.peers-touch/runtime/x-config-preview/releases/<app9>-<env7>/`
  (`artifacts/x-config-server` + `artifacts/console`, the provisioned
  compose/conf/`runtime.env`, `state -> ../../state`, and
  `release.json {appCommit,envCommit,createdAt}` with full SHAs) and switches
  `current` atomically. `app9`/`env7` are the first 9/7 hex chars.
- Restart from the **real** release directory
  (`readlink -f current/home.compose.yml`) with `up -d --force-recreate`. A
  plain `compose up -d` after the symlink switch does not recreate the
  container, which keeps the previous release inode bind-mounted.
- Always verify the running process actually serves the new artifact:
  `docker exec peers-x-config-api sha256sum /runtime/x-config-server` must
  equal `sha256sum <release>/artifacts/x-config-server`. Container-start or
  health alone does not prove the roll.
- Home has no inbound IPv4 / NAT hairpin. The api service needs the external
  `pt-home-station-egress` dual-stack network (`pt-home6` + NAT66, same as
  `peers-touch-station-1`) for outbound endpoint validation over IPv6. If
  catalog validate returns a generic `endpoint_unavailable` while the seed is
  valid externally, check this egress before changing the seed. The public
  discovery origin stays global IPv6; the SSRF public-IP guard is unchanged.

## One-Time Runtime Provisioning (not part of every deploy)

A target host needs, once, from `peers-touch-infra/x-config-<env>/`:

1. `~/.peers-touch/runtime/x-config-<env>/` containing the committed
   `*.compose.yml`, the git-crypt-decrypted `runtime.env` (mode `0600`),
   and `state/` (`0700`, owner `101:101`);
2. `artifacts/` with an initial `x-config-server` binary;
3. corpstable only: the ULA/NAT66 compose network and
   `X_CONFIG_ALLOW_PRIVATE_HTTP=1` (already in its env);
4. preview only: edge nginx config (`home-web.conf`/`home-edge.conf`)
   reloaded, and the console static bundle under `artifacts/console`.

Provisioning changes are reviewed in the env/infra repositories. Re-running
`make deploy` for a code bump never re-provisions these.

## Workflow

### 1. Preflight

```sh
# product repo: exact commit being deployed
git status --short && git rev-parse HEAD
# env repo: clean and current; the resolved definition must be unique
SRV=xconfig ENV=corpstable bash tooling/scripts/deploy/deploy.sh resolve
# target reachability + current snapshot (record before/after)
curl -fsS http://10.37.221.38:18082/channels/corpstable/latest.pb | shasum -a 256
```

Deploying a non-default ref:
`BRANCH=<ref> make deploy ENV=corpstable SRV=xconfig`.

### 2. Deploy

```sh
make deploy ENV=corpstable SRV=xconfig      # corpstable
make deploy ENV=preview SRV=xconfig         # Home preview
```

The pipeline: source-sync exact commit to `$HOME/peers-touch/repo` → lease
→ remote build → restart → health poll. corpstable builds the flat
`artifacts/x-config-server` (keeping `.prev`); preview runs
`xconfig-release.sh` and force-recreates from the new release directory (see
Preview Release Contract). A failed health check exits non-zero and leaves
the previous container stopped/failed visibly; inspect logs, do not retry
blindly.

### 3. Verify

```sh
make deploy-status ENV=corpstable SRV=xconfig
make deploy-logs   ENV=corpstable SRV=xconfig
docker ps --filter name=peers-x-config-corpstable-api   # healthy
```

- Health endpoint in the deploy definition returns success.
- `latest.pb` SHA-256 equals the GitHub CAS current sequence and the
  pre-deploy payload (a service deploy changes no catalog content).
- Response keeps `application/protobuf`, ETag, `nosniff`.
- corpstable: confirm from a corp-network client on
  `http://10.37.221.38:18082`.
- preview: confirm the public TLS origin and, when touched, operator login;
  the console bundle is rebuilt in the same deploy command. Also confirm
  `current` resolves to the new release, its `release.json` app/env commits
  match the deployed product/env revisions, and the container binary checksum
  equals that release artifact (Preview Release Contract).

### 4. Rollback

```sh
make deploy-repair ENV=corpstable SRV=xconfig   # reviewed restart only
```

Binary rollback: on corpstable, `install -m 0755
artifacts/x-config-server.prev artifacts/x-config-server` in the runtime
root and re-run `make deploy ENV=<env> SRV=xconfig` (or the reviewed
restart command). On preview, point `current` back at the prior
`releases/<app9>-<env7>` directory and force-recreate from that real dir;
prefer redeploying the prior product commit so `release.json` stays
consistent. Then repeat step 3. Never roll back by restoring `state/`. If an env
revision caused the failure, revert/redeploy the reviewed definition; do
not hand-edit secrets on the host.

## Output

Report: environment name, deployed app commit and branch, env-repository
revision of the deploy definition, target host/SSH port, container status,
health result, served channel sequence before/after, and any unproven
scope. A deploy checkpoint is not Acceptance; real operator/public-read
journeys follow
`docs/architecture/platform/client/control-plane/runtime-verification.md`.

## Verification

- `SRV=xconfig ENV=corpstable bash tooling/scripts/deploy/deploy.sh resolve`
  and the `ENV=preview` equivalent each resolve to exactly one git-tracked
  file (`corpstable-xconfig` / `preview-xconfig`).
- `make deploy-status ENV=<name>` reaches the right host (host in the
  definition equals the intended target) before any deploy.
- Exactly one project container exists after roll:
  `peers-x-config-corpstable-api` / `peers-x-config-api` (+
  `peers-x-config-web` on preview).
- The remote build artifact is a static Linux ELF matching the host arch
  (`file <release-or-artifacts>/x-config-server`); do not assume arm64 —
  Home preview is x86_64.
- `rg -n 'X_CONFIG_(OAUTH_REDEEM_SECRET|SIGNING_KEYS)' env/peers-touch/`
  shows key names only inside git-crypt runtime files, never in deploy
  definitions or the product repo.

## Anti-Patterns

- Hand-`scp` of binaries, ad-hoc SSH build commands, or a chat-supplied IP
  instead of a reviewed deploy env.
- Building on a macOS workstation and shipping the binary, or building a
  dirty/uncommitted tree.
- Running compose from a different directory/project name, or replacing
  the nginx-shell image.
- Switching the preview `current` symlink and running a plain
  `compose up -d` without `--force-recreate` from the real release dir; the
  old container keeps the prior release inode and the new binary is not
  served. Verify the in-container checksum, not just the symlink.
- Diagnosing preview catalog `endpoint_unavailable` as a bad seed before
  checking Home IPv6 egress (`pt-home-station-egress`); Home has no inbound
  IPv4, so a container without the v6 network cannot reach the relay.
- Touching, restoring, or chowning `state/`, or printing/committing
  `runtime.env`.
- Forgetting that the corp/Home hosts need `GOPROXY=https://goproxy.cn,direct`
  (proxy.golang.org is unreachable there) and `GOFLAGS=-mod=readonly`.
- Bundling catalog publication, OAuth broker work, Station/relay deploys,
  or one-time runtime provisioning into a code deploy.
- Declaring success from container start alone without health,
  binary-checksum, and current-sequence verification.
