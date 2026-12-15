#!/usr/bin/env bash
# Cut a Gate-compliant release for the Home X Config preview on the target host.
#
# Invoked by the reviewed PT_DEPLOY_BUILD_CMD after source-sync, with the product
# repo checked out at $XCFG_REPO and the deploy pipeline exporting:
#   PEERS_TOUCH_BUILD_COMMIT  full product commit (appCommit)
#   PEERS_TOUCH_ENV_COMMIT    full env-repository commit (envCommit)
#
# Layout produced (matches tooling/acceptance/provisioners/x_config_home.py):
#   $R/releases/<app9>-<env7>/
#     artifacts/x-config-server, artifacts/console/
#     home.compose.yml, home-web.conf, home-edge.conf, inventory.yml, runtime.env
#     state -> ../../state
#     release.json {appCommit,envCommit,createdAt}
#   $R/current -> releases/<id>   (atomic)
set -euo pipefail

export PATH="$PATH:/usr/local/go/bin:$HOME/.local/bin"
# The host go-env persists GOFLAGS=-mod=mod, which Go 1.26 rejects in workspace
# (go.work) mode. An explicit env value overrides the GOENV file.
export GOFLAGS=-mod=readonly

R="${XCFG_RUNTIME_ROOT:-$HOME/.peers-touch/runtime/x-config-preview}"
REPO="${XCFG_REPO:-$HOME/peers-touch/repo}"
APP_FULL="${PEERS_TOUCH_BUILD_COMMIT:?PEERS_TOUCH_BUILD_COMMIT is required}"
ENV_FULL="${PEERS_TOUCH_ENV_COMMIT:?PEERS_TOUCH_ENV_COMMIT is required}"

APP9="${APP_FULL:0:9}"
ENV7="${ENV_FULL:0:7}"
RID="${APP9}-${ENV7}"
REL="$R/releases/$RID"
CACHE="$HOME/.cache/peers-touch/build/xconfig-preview"

mkdir -p "$R" "$CACHE/go/mod" "$CACHE/go/build"

if [ -e "$REL" ]; then
  echo "[xconfig-release] release dir already exists: $REL" >&2
  exit 2
fi

echo "[xconfig-release] building $APP_FULL (env $ENV_FULL) -> $RID"
cd "$REPO"

# Build the static API binary into a staging path.
STAGE="$(mktemp -d "$R/.stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/artifacts"

CGO_ENABLED=0 GOPROXY="${GOPROXY:-https://goproxy.cn,direct}" \
  GOMODCACHE="$CACHE/go/mod" GOCACHE="$CACHE/go/build" \
  go -C apps/x-config build -trimpath \
    -o "$STAGE/artifacts/x-config-server" ./cmd/server

# Build the console bundle.
(
  cd apps/x-config/console
  corepack pnpm install --frozen-lockfile
  corepack pnpm build
  cp -R dist "$STAGE/artifacts/console"
)

# Assemble the release directory.
mkdir -p "$REL/artifacts"
install -m 0755 "$STAGE/artifacts/x-config-server" "$REL/artifacts/x-config-server"
cp -R "$STAGE/artifacts/console" "$REL/artifacts/console"

# Preserve the provisioned topology/secrets from the live release. The canonical
# infra sources live in the env repo; on a host they are provisioned into the
# current release/runtime root. Prefer current, then the runtime root.
copy_if_present() {
  local name="$1"
  for src in "$R/current/$name" "$R/$name"; do
    if [ -f "$src" ]; then
      cp -p "$src" "$REL/$name"
      echo "[xconfig-release] copied $name from $src"
      return 0
    fi
  done
  echo "[xconfig-release] WARNING: $name not found in current or runtime root" >&2
}
copy_if_present home.compose.yml
copy_if_present home-web.conf
copy_if_present home-edge.conf
copy_if_present inventory.yml
copy_if_present runtime.env
[ -f "$REL/runtime.env" ] && chmod 600 "$REL/runtime.env"

# Shared persistent operator state (relative symlink, as prior releases).
ln -s ../../state "$REL/state"

CREATED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
cat > "$REL/release.json" <<JSON
{
  "appCommit": "$APP_FULL",
  "envCommit": "$ENV_FULL",
  "createdAt": "$CREATED"
}
JSON
( cd "$REL" && sha256sum artifacts/x-config-server > artifacts.sha256 )

# Atomic current switch.
ln -s "releases/$RID" "$R/current.new"
mv -Tf "$R/current.new" "$R/current"

echo "[xconfig-release] OK $RID -> $(readlink -f "$R/current")"
