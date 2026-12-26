#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# deploy.sh — Remote deployment via pull model
#
# Source modes (PT_DEPLOY_SOURCE):
#   direct  — Push to the target's external source repository via SSH
#   central — Push to central bare repo, remote fetches from it (recommended)
#   local   — Remote fetches from local git daemon via SSH reverse tunnel
#   github  — Remote fetches from GitHub origin
#
# Usage:
#   deploy.sh <env-name> [BRANCH=main]
#   SRV=<service> ENV=<env-name> deploy.sh [BRANCH=main]
#   deploy.sh repair <env-name>      (also honors SRV+ENV)
#   deploy.sh status <env-name>
#   deploy.sh logs <env-name>
#   deploy.sh stop <env-name>
#   deploy.sh resolve <env-name>
#
# ENV names the target environment (e.g. corpstable, home, preview); SRV
# names the service role within it (e.g. station, relay, xconfig). When
# SRV is set the resolved deploy instance is "<env-name>-<SRV>", matching
# the reviewed definition peers-touch/**/deploy/<env>-<srv>.env.example.
# ─────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
SOURCE_SYNC_SCRIPT="$SCRIPT_DIR/source-sync.sh"
WINDOWS_RUNTIME_SCRIPT="$SCRIPT_DIR/windows_runtime.py"
POSIX_RELAY_RUNTIME_SCRIPT="$SCRIPT_DIR/posix_relay_runtime.py"

cmd="${1:-}"
env_name="${2:-$cmd}"

if [[ "$cmd" == "repair" || "$cmd" == "status" || "$cmd" == "logs" || "$cmd" == "stop" || "$cmd" == "resolve" ]]; then
  env_name="${2:-}"
else
  env_name="$cmd"
fi

# Two-dimensional selection: SRV=<role> ENV=<environment> composes the
# same <env>-<srv> instance name used by the reviewed definition file.
if [[ -z "$env_name" && -n "${ENV:-}" ]]; then
  env_name="$ENV"
fi
if [[ -n "$env_name" && -n "${SRV:-}" ]]; then
  env_name="${env_name}-${SRV}"
fi

if [[ -z "$env_name" ]]; then
  echo "[ERROR] Usage: deploy.sh <env-name>  |  SRV=<service> ENV=<env-name> deploy.sh" >&2
  echo "        Subcommands: repair|status|logs|stop|resolve <env-name>" >&2
  exit 1
fi

resolve_reviewed_deploy_env() {
  local requested_name="$1"
  local env_repo="${PT_ENV_REPO:-$(dirname "$PROJECT_ROOT")/env}"
  if [[ ! "$requested_name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]]; then
    echo "[ERROR] Invalid deploy environment name: $requested_name" >&2
    return 1
  fi
  if [[ ! -d "$env_repo/peers-touch" ]] \
    || ! git -C "$env_repo" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "[ERROR] Reviewed environment repository is unavailable: $env_repo" >&2
    return 1
  fi

  local matches=()
  local candidate
  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] && matches+=("$candidate")
  done < <(
    find "$env_repo/peers-touch" -mindepth 3 -maxdepth 3 \
      -type f -path "*/deploy/${requested_name}.env.example" -print | sort
  )
  if [[ "${#matches[@]}" -ne 1 ]]; then
    echo "[ERROR] Deploy environment '$requested_name' must resolve to exactly one reviewed env-repository definition; found ${#matches[@]}." >&2
    return 1
  fi

  local resolved="${matches[0]}"
  local relative="${resolved#"$env_repo/"}"
  local profile_dir
  profile_dir="$(dirname "$(dirname "$relative")")"
  if ! git -C "$env_repo" ls-files --error-unmatch "$relative" >/dev/null 2>&1; then
    echo "[ERROR] Deploy environment '$requested_name' is not Git-tracked: $resolved" >&2
    return 1
  fi
  if [[ -n "$(git -C "$env_repo" status --porcelain --untracked-files=all -- "$profile_dir")" ]]; then
    echo "[ERROR] Deploy environment '$requested_name' has dirty or untracked topology under $profile_dir." >&2
    return 1
  fi
  printf '%s\n' "$resolved"
}

if ! ENV_FILE="$(resolve_reviewed_deploy_env "$env_name")"; then
  exit 1
fi
if [[ "$cmd" == "resolve" ]]; then
  printf '%s\n' "$ENV_FILE"
  exit 0
fi

# Load deploy env
# shellcheck disable=SC1090
source "$ENV_FILE"

: "${PT_DEPLOY_HOST:?PT_DEPLOY_HOST not set in $ENV_FILE}"
: "${PT_DEPLOY_USER:?PT_DEPLOY_USER not set in $ENV_FILE}"
: "${PT_DEPLOY_PATH:?PT_DEPLOY_PATH not set in $ENV_FILE}"
: "${PT_DEPLOY_ROLE:?PT_DEPLOY_ROLE not set in $ENV_FILE}"

if [[ "$PT_DEPLOY_ROLE" == "relay" ]] \
  && [[ "${PT_DEPLOY_PLATFORM:-posix}" != "posix" ]]; then
  echo "[ERROR] Relay service hosts must use Linux/POSIX." >&2
  exit 1
fi

BRANCH="${BRANCH:-${PT_DEPLOY_BRANCH:-main}}"

acceptance_runtime_env_prefix() {
  local environment="${PT_ACCEPTANCE_ENVIRONMENT:-}"
  local scenario_control="${PT_AGENT_CAPABILITY_SCENARIO_CONTROL:-}"
  local run_id="${PT_ACCEPTANCE_RUN_ID:-}"
  if [[ -z "$environment" && -z "$scenario_control" ]]; then
    return
  fi
  if [[ "$PT_DEPLOY_ROLE" != "station" ]] \
    || [[ "$environment" != "home-station" ]] \
    || [[ "$scenario_control" != "1" ]] \
    || [[ ! "$run_id" =~ ^[0-9]{8}T[0-9]{12}Z-[0-9a-f]{32}$ ]]; then
    echo "[ERROR] Invalid capability Acceptance runtime environment." >&2
    echo "        Require station + home-station + enabled control + valid run ID." >&2
    return 1
  fi
  printf \
    'PT_ACCEPTANCE_ENVIRONMENT=%s PT_AGENT_CAPABILITY_SCENARIO_CONTROL=%s PT_ACCEPTANCE_RUN_ID=%s ' \
    "$environment" \
    "$scenario_control" \
    "$run_id"
}

external_runtime_env_prefix() {
  local runtime_root="${PT_AGENT_EXTERNAL_RUNTIME_ROOT:-}"
  local start_argv="${PT_AGENT_EXTERNAL_START_ARGV_JSON:-}"
  local resume_argv="${PT_AGENT_EXTERNAL_RESUME_ARGV_JSON:-}"
  local reset_argv="${PT_AGENT_EXTERNAL_RESET_ARGV_JSON:-}"
  if [[ -z "$runtime_root" && -z "$start_argv" && -z "$resume_argv" && -z "$reset_argv" ]]; then
    return
  fi
  if [[ "$PT_DEPLOY_ROLE" != "station" ]] \
    || [[ -z "$runtime_root" ]] \
    || [[ -z "$start_argv" ]] \
    || [[ -z "$resume_argv" ]] \
    || [[ -z "$reset_argv" ]] \
    || [[ "$runtime_root" != /* ]]; then
    echo "[ERROR] Invalid external Agent runtime environment." >&2
    echo "        Require station + absolute runtime root + complete start/resume/reset argv JSON." >&2
    return 1
  fi
  printf \
    'PT_AGENT_EXTERNAL_RUNTIME_ROOT=%q PT_AGENT_EXTERNAL_START_ARGV_JSON=%q PT_AGENT_EXTERNAL_RESUME_ARGV_JSON=%q PT_AGENT_EXTERNAL_RESET_ARGV_JSON=%q ' \
    "$runtime_root" \
    "$start_argv" \
    "$resume_argv" \
    "$reset_argv"
}

context_window_env_prefix() {
  local enabled="${PT_AGENT_CONTEXT_WINDOWS:-}"
  if [[ -z "$enabled" ]]; then
    return
  fi
  if [[ "$PT_DEPLOY_ROLE" != "station" ]] \
    || [[ "$enabled" != "true" && "$enabled" != "false" ]]; then
    echo "[ERROR] Context windows require a Station boolean setting." >&2
    return 1
  fi
  printf 'PT_AGENT_CONTEXT_WINDOWS=%s ' "$enabled"
}

social_acceptance_env_prefix() {
  local build="${PT_SOCIAL_ACCEPTANCE_BUILD:-0}"
  local run_id="${PT_SOCIAL_ACCEPTANCE_RUN_ID:-}"
  local profile="${PT_SOCIAL_ACCEPTANCE_PROFILE:-}"
  if [[ "$build" == "0" && -z "$run_id$profile" ]]; then
    printf 'PT_SOCIAL_ACCEPTANCE_BUILD=0 PT_SOCIAL_ACCEPTANCE_RUN_ID= PT_SOCIAL_ACCEPTANCE_PROFILE= '
    return
  fi
  if [[ "$PT_DEPLOY_ROLE" != "station" || "$build" != "1" ]] \
    || [[ ! "$run_id" =~ ^[0-9a-f]{16}$ ]] \
    || [[ ! "$profile" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ ]] \
    || [[ "$env_name" =~ [Ss][Tt][Aa][Bb][Ll][Ee]$ ]] \
    || [[ "$profile" =~ [Ss][Tt][Aa][Bb][Ll][Ee]$ ]] \
    || [[ -z "${PT_DEPLOY_BUILD_CMD:-}" || -z "${PT_DEPLOY_RESTART_CMD:-}" ]]; then
    echo "[ERROR] Invalid run-scoped Social Acceptance deployment." >&2
    return 1
  fi
  printf 'PT_SOCIAL_ACCEPTANCE_BUILD=1 PT_SOCIAL_ACCEPTANCE_RUN_ID=%s PT_SOCIAL_ACCEPTANCE_PROFILE=%s ' \
    "$run_id" "$profile"
}

if [[ "$cmd" != "status" && "$cmd" != "logs" ]]; then
  if ! ACCEPTANCE_RUNTIME_ENV_PREFIX="$(acceptance_runtime_env_prefix)"; then
    exit 1
  fi
  if ! EXTERNAL_RUNTIME_ENV_PREFIX="$(external_runtime_env_prefix)"; then
    exit 1
  fi
  if ! SOCIAL_ACCEPTANCE_ENV_PREFIX="$(social_acceptance_env_prefix)"; then
    exit 1
  fi
  if ! CONTEXT_WINDOW_ENV_PREFIX="$(context_window_env_prefix)"; then
    exit 1
  fi
  if [[ -n "$ACCEPTANCE_RUNTIME_ENV_PREFIX$EXTERNAL_RUNTIME_ENV_PREFIX$CONTEXT_WINDOW_ENV_PREFIX" ]] \
    && [[ -z "${PT_DEPLOY_RESTART_CMD:-}" ]]; then
    echo "[ERROR] Runtime variables require a reviewed restart command." >&2
    exit 1
  fi
  if [[ "$PT_DEPLOY_ROLE" == "station" ]]; then
    machine_dev_script="$PROJECT_ROOT/tooling/scripts/local-dev/machine-dev.mjs"
    env_repo="${PT_ENV_REPO:-$(dirname "$PROJECT_ROOT")/env}"
    if [[ "${PT_MACHINE_LEASE_KIND:-}" == "station.deploy" ]] \
      && [[ "${PT_MACHINE_LEASE_RESOURCE_ID:-}" == "$env_name" ]]; then
      node "$machine_dev_script" verify-held \
        --workspace-root "$PROJECT_ROOT" \
        --resource-kind station.deploy \
        --resource-id "$env_name" >/dev/null
    else
      exec node "$machine_dev_script" lease \
        --workspace-root "$PROJECT_ROOT" \
        --env-repo "$env_repo" \
        --resource-kind station.deploy \
        --resource-id "$env_name" \
        --budget-seconds "${PT_STATION_LEASE_BUDGET_SECONDS:-1200}" \
        -- /bin/bash "$SCRIPT_DIR/deploy.sh" "$@"
    fi
  elif [[ "${PT_PROFILE_LEASE_HELD:-0}" != "1" ]]; then
    cd "$PROJECT_ROOT"
    exec env PT_PROFILE_LEASE_HELD=1 \
      python3 -c 'from tooling.acceptance.core.lease import main; raise SystemExit(main())' \
        --resource "$env_name" \
        --owner "deploy:$env_name:${BRANCH:-default}" \
        -- /bin/bash "$SCRIPT_DIR/deploy.sh" "$@"
  fi
fi

if [[ "${PT_DEPLOY_PLATFORM:-posix}" == "windows" ]]; then
  if [[ "$cmd" == "repair" ]]; then
    echo "[ERROR] Reviewed repair commands are currently supported on POSIX targets only." >&2
    exit 1
  fi
  windows_action="$cmd"
  if [[ "$windows_action" != "status" && "$windows_action" != "logs" && "$windows_action" != "stop" ]]; then
    windows_action="deploy"
  fi
  if [[ "$windows_action" == "deploy" && "${PT_SOURCE_LEASE_HELD:-0}" != "1" ]]; then
    echo "[0/5] Synchronizing exact Git source ..."
    exec /bin/bash "$SOURCE_SYNC_SCRIPT" \
      "$env_name" \
      --environment-file "$ENV_FILE" \
      --branch "$BRANCH" \
      -- \
      /bin/bash "$SCRIPT_DIR/deploy.sh" "$@"
  fi
  exec python3 "$WINDOWS_RUNTIME_SCRIPT" \
    "$windows_action" \
    "$env_name" \
    --environment-file "$ENV_FILE" \
    --branch "$BRANCH"
fi

if [[ "${PT_DEPLOY_PLATFORM:-posix}" != "posix" ]]; then
  echo "[ERROR] Unsupported PT_DEPLOY_PLATFORM: ${PT_DEPLOY_PLATFORM}" >&2
  exit 1
fi

SSH_TARGET="${PT_DEPLOY_USER}@${PT_DEPLOY_HOST}"
SSH_OPTS=(
  -o BatchMode=yes
  -o ConnectTimeout=10
  -o ConnectionAttempts=1
  -o StrictHostKeyChecking=yes
  -p "${PT_DEPLOY_SSH_PORT:-22}"
)
if [[ -n "${PT_DEPLOY_KNOWN_HOSTS_FILE:-}" ]]; then
  SSH_OPTS+=(-o "UserKnownHostsFile=$PT_DEPLOY_KNOWN_HOSTS_FILE")
fi

ssh_run() {
  # shellcheck disable=SC2029 # Callers intentionally provide the remote command.
  ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "$@"
}

remote_cli_runtime_env_prefix() {
  if [[ "$PT_DEPLOY_ROLE" != "station" ]]; then
    return
  fi

  local cli_bin="${PEERS_HOST_CLI_BIN_MOUNT:-}"
  local cli_home="${PEERS_HOST_CLI_HOME_MOUNT:-}"
  if [[ -z "$cli_bin" || -z "$cli_home" ]]; then
    local detected
    # shellcheck disable=SC2016 # The remote shell expands these expressions.
    if ! detected="$(ssh_run '
      # PT_CLI_MOUNT_DISCOVERY
      set -eu
      resolved_bin=""
      PATH="$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"
      for candidate in "$(command -v traecli 2>/dev/null || true)" \
        "$HOME/.local/bin/traecli" \
        "$HOME/.local/bin/traex" \
        "$HOME/.trae/bin/traecli" \
        "$HOME/.trae/bin/traex" \
        /usr/local/bin/traecli \
        /usr/local/bin/traex; do
        if [ -n "$candidate" ] && [ -x "$candidate" ]; then
          resolved_bin="$(readlink -f "$candidate" 2>/dev/null || printf "%s" "$candidate")"
          break
        fi
      done
      resolved_home=""
      if [ -d "$HOME/.trae" ]; then
        resolved_home="$(readlink -f "$HOME/.trae" 2>/dev/null || printf "%s" "$HOME/.trae")"
      fi
      printf "%s|%s\n" "$resolved_bin" "$resolved_home"
    ')"; then
      echo "[WARN] Remote CLI provider discovery failed; deploying without a CLI mount." >&2
      return
    fi
    local detected_bin="${detected%%|*}"
    local detected_home="${detected#*|}"
    [[ -n "$cli_bin" ]] || cli_bin="$detected_bin"
    [[ -n "$cli_home" ]] || cli_home="$detected_home"
  fi

  if [[ -z "$cli_bin" ]]; then
    echo "[INFO] No remote CLI provider binary detected." >&2
    return
  fi
  echo "[INFO] Remote CLI provider mount detected." >&2
  printf 'PEERS_HOST_CLI_BIN_MOUNT=%q PEERS_HOST_CLI_BIN=/usr/local/bin/traecli ' "$cli_bin"
  if [[ -n "$cli_home" ]]; then
    printf 'PEERS_HOST_CLI_HOME_MOUNT=%q PEERS_HOST_CLI_HOME=/root/.trae ' "$cli_home"
  fi
}

# remote_host_cli_projection_prefix discovers the host Node runtime, the npm
# global tree and per-adapter config homes so Node-distributed CLIs (codex,
# claude, ...) are projected into the container without installing Node. It is
# profile/host generic: anything absent is simply not emitted (compose defaults
# the mount to /dev/null and entrypoint skips it).
remote_host_cli_projection_prefix() {
  [[ "$PT_DEPLOY_ROLE" == "station" ]] || return 0
  local probe
  if ! probe="$(ssh_run '
    # PT_HOST_CLI_PROJECTION_DISCOVERY
    set -eu
    PATH="$HOME/.local/bin:$HOME/.nvm/versions/node:$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | tr "\n" ":")/usr/local/bin:/usr/bin:/bin:${PATH:-}"
    emit() { [ -n "$2" ] && printf "%s\t%s\n" "$1" "$2"; }
    node_bin=""
    for candidate in "$(command -v node 2>/dev/null || true)" /usr/bin/node /usr/local/bin/node; do
      if [ -n "$candidate" ] && [ -x "$candidate" ] && "$candidate" --version >/dev/null 2>&1; then
        node_bin="$(readlink -f "$candidate" 2>/dev/null || printf "%s" "$candidate")"
        break
      fi
    done
    emit PEERS_HOST_NODE_MOUNT "$node_bin"
    emit PEERS_HOST_CLI_UID "$(id -u)"
    emit PEERS_HOST_CLI_GID "$(id -g)"
    if [ -d "$HOME/.local/lib/node_modules" ]; then
      emit PEERS_HOST_NODE_MODULES_MOUNT "$HOME/.local/lib/node_modules"
    fi
    [ -d "$HOME/.claude" ] && emit PEERS_HOST_CLI_CLAUDE_HOME_MOUNT "$(readlink -f "$HOME/.claude")"
    [ -d "$HOME/.codex" ] && emit PEERS_HOST_CLI_CODEX_HOME_MOUNT "$(readlink -f "$HOME/.codex")"
    [ -d "$HOME/.cursor" ] && emit PEERS_HOST_CLI_CURSOR_HOME_MOUNT "$(readlink -f "$HOME/.cursor")"
    [ -d "$HOME/.config/opencode" ] && emit PEERS_HOST_CLI_OPENCODE_HOME_MOUNT "$(readlink -f "$HOME/.config/opencode")"
    # Absent optional adapters make the last `[ -d ] && emit` return non-zero;
    # discovery itself succeeded, so always report success with whatever was found.
    exit 0
  ')"; then
    echo "[WARN] Remote host-CLI projection discovery failed; continuing without Node CLI projection." >&2
    return 0
  fi
  local line key value
  while IFS=$'\t' read -r key value; do
    [[ -z "$key" || -z "$value" ]] && continue
    printf '%s=%q ' "$key" "$value"
  done <<< "$probe"
}

# ensure_remote_runtime_secret KEY TARGET_FILE
# Idempotently guarantees a host-generated (Class A) secret exists in the
# remote compose --env-file. The value is generated ON THE REMOTE HOST and
# never travels over SSH argv/stdout or appears in logs. Existing non-empty
# values are preserved byte-for-byte. Used for PT_SECRET_KEK, which seals
# Station agent provider credentials.
ensure_remote_runtime_secret() {
  local key="$1" target="${2:-}"
  [[ -n "$key" && -n "$target" ]] || return 0
  ssh_run 'bash -s' "$key" "$target" <<'REMOTE'
set -eu
key="$1"; target="$2"
case "$target" in
  '$HOME'*) target="$HOME${target#'$HOME'}" ;;
  '~'*) target="$HOME${target#'~'}" ;;
esac
umask 077
mkdir -p "$(dirname "$target")"
if [ -f "$target" ] && awk -F= -v k="$key" '$1==k && length($2)>0 {found=1} END{exit found?0:1}' "$target"; then
  echo present
  exit 0
fi
value="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
tmp="$(mktemp "$(dirname "$target")/.env.kek.XXXXXX")"
if [ -f "$target" ]; then
  grep -v "^${key}=" "$target" > "$tmp" || true
fi
printf "%s=%s\n" "$key" "$value" >> "$tmp"
chmod 600 "$tmp"
mv "$tmp" "$target"
echo generated
REMOTE
}

case "$cmd" in
  repair)
    if [[ -z "${PT_DEPLOY_REPAIR_CMD:-}" ]]; then
      echo "[ERROR] Deploy environment '$env_name' has no reviewed repair command." >&2
      exit 1
    fi
    echo "[$env_name] Running reviewed non-reset repair on $SSH_TARGET ..."
    ssh_run "cd \$HOME/$PT_DEPLOY_PATH && $PT_DEPLOY_REPAIR_CMD"
    ;;

  status)
    echo "[$env_name] Checking status on $SSH_TARGET ..."
    ssh_run "cd \$HOME/$PT_DEPLOY_PATH && git log --oneline -1 2>/dev/null || echo 'no git repo'"
    if [[ -n "${PT_DEPLOY_HEALTH_URL:-}" ]]; then
      if ssh_run "curl -fsS -m 3 $PT_DEPLOY_HEALTH_URL >/dev/null 2>&1"; then
        echo "[OK] Health: $PT_DEPLOY_HEALTH_URL"
      else
        echo "[WARN] Health check failed: $PT_DEPLOY_HEALTH_URL"
      fi
    fi
    ;;

  logs)
    echo "[$env_name] Fetching logs from $SSH_TARGET ..."
    if [[ -n "${PT_DEPLOY_LOG_CMD:-}" ]]; then
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && $PT_DEPLOY_LOG_CMD"
    else
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && tail -n 50 .local/dev/logs/${PT_DEPLOY_ROLE}.log 2>/dev/null || docker compose -p pt-${PT_DEPLOY_ROLE}-c logs --tail=50 ${PT_DEPLOY_ROLE} 2>/dev/null || echo 'No logs found'"
    fi
    ;;

  stop)
    echo "[$env_name] Stopping $PT_DEPLOY_ROLE on $SSH_TARGET ..."
    if [[ -n "${PT_DEPLOY_STOP_CMD:-}" ]]; then
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && $PT_DEPLOY_STOP_CMD"
    else
      ssh_run "systemctl --user stop peers-${PT_DEPLOY_ROLE}"
    fi
    ;;

  *)
    # ═══ Deploy ═══

    if [[ "${PT_SOURCE_LEASE_HELD:-0}" != "1" ]]; then
      echo "[0/5] Synchronizing exact Git source ..."
      exec /bin/bash "$SOURCE_SYNC_SCRIPT" \
        "$env_name" \
        --environment-file "$ENV_FILE" \
        --branch "$BRANCH" \
        -- \
        /bin/bash "$SCRIPT_DIR/deploy.sh" "$@"
    fi

    echo ""
    echo "═══════════════════════════════════════════════"
    echo "  Deploying: $env_name"
    echo "  Host:      $SSH_TARGET"
    echo "  Path:      \$HOME/$PT_DEPLOY_PATH"
    echo "  Branch:    $BRANCH"
    echo "  Role:      $PT_DEPLOY_ROLE"
    echo "  Source:    exact Git commit via source-sync"
    echo "═══════════════════════════════════════════════"
    echo ""

    echo "[1/5] Verifying synchronized source ..."
    ssh_run "git -C \$HOME/$PT_DEPLOY_PATH log --oneline -1"

    if [[ "$PT_DEPLOY_ROLE" == "relay" ]]; then
      echo "[2/5] Preparing Linux Relay secrets ..."
      python3 "$POSIX_RELAY_RUNTIME_SCRIPT" "$env_name"
    fi

    # ── Class B (externally-shared) secret reconciliation ──────────────────
    # Ship per-role external-shared secrets (e.g. PEERS_OAUTH_BRIDGE_SECRET)
    # from the git-crypt env repo to the host runtime env BEFORE the build.
    # New per-role profiles target <PT_DEPLOY_RUNTIME_PATH>/runtime.env; legacy
    # flat profiles may point PT_DEPLOY_RUNTIME_ENV_FILE at their existing
    # --env-file. No-op when neither is set, or when the role has no manifest
    # (capability off). Host-generated Class A secrets are never touched.
    # See runtime/runtime-secrets/.
    if [[ -n "${PT_DEPLOY_RUNTIME_PATH:-}${PT_DEPLOY_RUNTIME_ENV_FILE:-}" ]]; then
      echo "[2/5] Reconciling externally-shared secrets ..."
      # Manifest always lives at peers-touch/<profile>/<role>/. The deploy file
      # is either <profile>/<role>/deploy/* (per-role) or <profile>/deploy/*
      # (legacy flat); derive the profile id for both layouts.
      up2="$(dirname "$(dirname "$ENV_FILE")")"
      if [[ "$(basename "$up2")" == "station" || "$(basename "$up2")" == "relay" ]]; then
        SECRET_PROFILE="$(basename "$(dirname "$up2")")"
      else
        SECRET_PROFILE="$(basename "$up2")"
      fi
      if ! PT_ENV_REPO="${PT_ENV_REPO:-$(dirname "$PROJECT_ROOT")/env}" \
           PROFILE="$SECRET_PROFILE" \
           ROLE="$PT_DEPLOY_ROLE" \
           PT_DEPLOY_USER="$PT_DEPLOY_USER" \
           PT_DEPLOY_HOST="$PT_DEPLOY_HOST" \
           PT_DEPLOY_RUNTIME_PATH="${PT_DEPLOY_RUNTIME_PATH:-}" \
           PT_DEPLOY_RUNTIME_ENV_FILE="${PT_DEPLOY_RUNTIME_ENV_FILE:-}" \
           /bin/bash "$SCRIPT_DIR/secret-reconcile.sh"; then
        echo "[ERROR] Class B secret reconciliation failed (BLOCKED)." >&2
        exit 1
      fi
    fi

    echo "[2/5] Ensuring agent credential KEK ..."
    if [[ "$PT_DEPLOY_ROLE" == "station" ]]; then
      if [[ -n "${PT_DEPLOY_RUNTIME_ENV_FILE:-}" ]]; then
        kek_target="$PT_DEPLOY_RUNTIME_ENV_FILE"
      elif [[ -n "${PT_DEPLOY_RUNTIME_PATH:-}" ]]; then
        kek_target="$PT_DEPLOY_RUNTIME_PATH/runtime.env"
      else
        kek_target=""
      fi
      if [[ -n "$kek_target" ]]; then
        kek_state="$(ensure_remote_runtime_secret PT_SECRET_KEK "$kek_target")"
        echo "[INFO] PT_SECRET_KEK: $kek_state"
      fi
    fi

    echo "[2/5] Preparing stable dependencies ..."
    if [[ -n "${PT_DEPLOY_DEPENDENCIES_CMD:-}" ]]; then
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && $PT_DEPLOY_DEPENDENCIES_CMD"
    else
      echo "[INFO] No stable dependencies declared"
    fi

    echo "[3/5] Building ..."
    # Record the reviewed env-repository revision alongside the product commit
    # so release-cut commands (e.g. x-config) can bind release.json envCommit.
    PT_ENV_REPO_ROOT="${PT_ENV_REPO:-$(dirname "$PROJECT_ROOT")/env}"
    PT_ENV_COMMIT="$(git -C "$PT_ENV_REPO_ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
    if [[ -n "${PT_DEPLOY_BUILD_CMD:-}" ]]; then
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && ${SOCIAL_ACCEPTANCE_ENV_PREFIX}PEERS_TOUCH_BUILD_COMMIT=\$(git rev-parse HEAD) PEERS_TOUCH_ENV_COMMIT=${PT_ENV_COMMIT} PEERS_TOUCH_BUILD_LABEL=$BRANCH PEERS_TOUCH_BUILD_TIME=\$(date -u +%Y-%m-%dT%H:%M:%SZ) $PT_DEPLOY_BUILD_CMD"
    else
      case "$PT_DEPLOY_ROLE" in
        station)
          ssh_run "CACHE_ROOT=\$HOME/.cache/peers-touch/build/$env_name && mkdir -p \$CACHE_ROOT/go/mod \$CACHE_ROOT/go/build \$HOME/$PT_DEPLOY_PATH/apps/station/app/bin && cd \$HOME/$PT_DEPLOY_PATH/apps/station/app && GOMODCACHE=\$CACHE_ROOT/go/mod GOCACHE=\$CACHE_ROOT/go/build go build -o bin/station ."
          ;;
        relay)
          ssh_run "CACHE_ROOT=\$HOME/.cache/peers-touch/build/$env_name && mkdir -p \$CACHE_ROOT/go/mod \$CACHE_ROOT/go/build && cd \$HOME/$PT_DEPLOY_PATH && GOMODCACHE=\$CACHE_ROOT/go/mod GOCACHE=\$CACHE_ROOT/go/build make build-relay"
          ;;
        *)
          ssh_run "cd \$HOME/$PT_DEPLOY_PATH && make build"
          ;;
      esac
    fi

    echo "[4/5] Restarting $PT_DEPLOY_ROLE ..."
    if [[ -n "${PT_DEPLOY_RESTART_CMD:-}" ]]; then
      STATION_NAME_ENV_PREFIX=""
      if [[ "$PT_DEPLOY_ROLE" == "station" && "${PT_STATION_DEPLOY_ENV:-}" == "$env_name" && -n "${PT_STATION_NAME:-}" ]]; then
        printf -v STATION_NAME_ENV_PREFIX 'PT_STATION_NAME=%q ' "$PT_STATION_NAME"
      fi
      CLI_RUNTIME_ENV_PREFIX="$(remote_cli_runtime_env_prefix)"
      HOST_CLI_PROJECTION_PREFIX="$(remote_host_cli_projection_prefix)"
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && ${ACCEPTANCE_RUNTIME_ENV_PREFIX}${EXTERNAL_RUNTIME_ENV_PREFIX}${SOCIAL_ACCEPTANCE_ENV_PREFIX}${CLI_RUNTIME_ENV_PREFIX}${HOST_CLI_PROJECTION_PREFIX}${CONTEXT_WINDOW_ENV_PREFIX}${STATION_NAME_ENV_PREFIX}${PT_DEPLOY_RESTART_CMD}"
    else
      ssh_run "cd \$HOME/$PT_DEPLOY_PATH && systemctl --user restart peers-${PT_DEPLOY_ROLE}"
    fi

    echo "[5/5] Health check ..."
    sleep 2
    if [[ -n "${PT_DEPLOY_HEALTH_URL:-}" ]]; then
      if ssh_run "for i in \$(seq 1 30); do curl -fsS -m 3 $PT_DEPLOY_HEALTH_URL >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1"; then
        echo ""
        echo "[OK] Deploy complete: $env_name ($PT_DEPLOY_ROLE @ $PT_DEPLOY_HOST)"
      else
        echo ""
        echo "[ERROR] Deploy done but health check failed: $PT_DEPLOY_HEALTH_URL"
        exit 1
      fi
    else
      echo "[WARN] No PT_DEPLOY_HEALTH_URL configured — skipping health check"
      echo "[OK] Deploy complete: $env_name (unverified)"
    fi
    ;;
esac
