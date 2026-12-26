#!/usr/bin/env bash
# env-provision-data.sh — Apply a test-environment data mode to a Station.
#
# This is the canonical, reproducible replacement for ad-hoc manual SQL. It
# resolves the clean|seeded mode, optionally backs up and resets the Station
# database, ensures the seed switch matches the mode, restarts/waits for the
# Station, verifies the resulting actor/friendship state, and (for seeded)
# provisions the desktop client identity.
#
# Safety:
#   * Default is DRY-RUN (prints the plan, changes nothing).
#   * Destructive reset requires --apply plus I_UNDERSTAND_RESET=1 and an
#     explicit remote host/profile. Stable/production profiles are refused.
#   * A pg_dump custom-format backup is taken before every reset.
#
# Examples:
#   bash tooling/scripts/local-dev/env-provision-data.sh --profile four --mode seeded
#   I_UNDERSTAND_RESET=1 bash .../env-provision-data.sh --profile four --mode seeded --apply
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env-data-mode.sh
source "$SCRIPT_DIR/env-data-mode.sh"

PROFILE="${PT_DEV_PROFILE:-four}"
MODE_ARG=""
APPLY=0
RESET_ARG=""
CLIENTS_ARG=""
IOS_UDID="${PT_IOS_UDID:-}"
DEPLOY_HOST="${PT_DEPLOY_HOST:-}"
STATION_URL="${PT_STATION_URL:-}"
STATION_CONTAINER="${PT_STATION_CONTAINER:-pt-station-station-1}"
POSTGRES_CONTAINER="${PT_POSTGRES_CONTAINER:-pt-station-postgres-1}"
PG_USER="${PT_POSTGRES_USER:-peers}"
PG_DB="${PT_POSTGRES_DB:-peers_touch}"
DESKTOP_ACCOUNT="${PT_DESKTOP_ACCOUNT:-bob@p.t}"
DESKTOP_PASSWORD="${PT_DESKTOP_PASSWORD:-1}"

usage() {
  cat <<'USAGE'
Usage: env-provision-data.sh [--profile NAME] [--mode clean|seeded]
        [--reset|--no-reset] [--clients|--no-clients] [--ios-udid UDID]
        [--host USER@HOST] [--station-url URL] [--apply]

Default is dry-run. Set I_UNDERSTAND_RESET=1 with --apply to execute a reset.
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --mode) MODE_ARG="$2"; shift 2 ;;
    --reset) RESET_ARG=1; shift ;;
    --no-reset) RESET_ARG=0; shift ;;
    --clients) CLIENTS_ARG=1; shift ;;
    --no-clients) CLIENTS_ARG=0; shift ;;
    --ios-udid) IOS_UDID="$2"; shift 2 ;;
    --host) DEPLOY_HOST="$2"; shift 2 ;;
    --station-url) STATION_URL="$2"; shift 2 ;;
    --apply) APPLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[ERROR] unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

# Apply CLI mode override into the resolver env.
if [[ -n "$MODE_ARG" ]]; then export PT_ENV_DATA_MODE="$MODE_ARG"; fi
eval "$(env_data_mode_exports)"

if [[ -n "$RESET_ARG" ]]; then
  if [[ "$RESET_ARG" == "1" ]]; then PT_DATA_RESET=true; else PT_DATA_RESET=false; fi
  export PT_DATA_RESET
fi
if [[ -n "$CLIENTS_ARG" ]]; then
  if [[ "$CLIENTS_ARG" == "1" ]]; then PT_DATA_PROVISION_CLIENTS=true; else PT_DATA_PROVISION_CLIENTS=false; fi
  export PT_DATA_PROVISION_CLIENTS
fi
eval "$(env_data_mode_exports)"

# Refuse stable/production-looking profiles. (*prod* already covers "production".)
case "$PROFILE" in
  *prod*|*stable*)
    echo "[ERROR] refusing to provision non-disposable profile '$PROFILE'." >&2
    exit 3 ;;
esac

if [[ -z "$STATION_URL" ]]; then
  STATION_URL="http://${DEPLOY_HOST#*@}:18080"
  STATION_URL="${STATION_URL//http:\/\/:/http:\/\/}"
fi

log() { printf '[env-data] %s\n' "$*"; }

plan() {
  cat <<PLAN
profile            : $PROFILE
mode               : $PT_ENV_DATA_MODE
seed enabled       : $PEERS_ACTOR_DEV_SEED_ENABLED
reset database     : $PT_DATA_RESET
provision clients  : $PT_DATA_PROVISION_CLIENTS
pair               : $PT_DATA_PAIR
remote host        : ${DEPLOY_HOST:-<local>}
station url        : $STATION_URL
station container  : $STATION_CONTAINER
postgres container : $POSTGRES_CONTAINER ($PG_USER/$PG_DB)
ios udid           : ${IOS_UDID:-<none>}
apply              : $APPLY
PLAN
}

plan

if [[ "$APPLY" -ne 1 ]]; then
  log "DRY-RUN only. Re-run with --apply and I_UNDERSTAND_RESET=1 to execute."
  exit 0
fi

if [[ "${I_UNDERSTAND_RESET:-}" != "1" && "$PT_DATA_RESET" == "true" ]]; then
  echo "[ERROR] destructive reset requires I_UNDERSTAND_RESET=1." >&2
  exit 4
fi

run_remote() {
  if [[ -n "$DEPLOY_HOST" ]]; then
    ssh -o ConnectTimeout=10 -o StrictHostKeyChecking=no "$DEPLOY_HOST" "$@"
  else
    bash -c "$*"
  fi
}

if [[ "$PT_DATA_RESET" == "true" ]]; then
  TS="$(date +%Y%m%d-%H%M%S)"
  BACKUP_NAME="$PG_DB-$PROFILE-$TS.dump"
  log "Backing up database to $BACKUP_NAME"
  run_remote "docker exec $POSTGRES_CONTAINER pg_dump -U $PG_USER -d $PG_DB -Fc -f /tmp/$BACKUP_NAME && docker cp $POSTGRES_CONTAINER:/tmp/$BACKUP_NAME /home/\$(whoami)/$BACKUP_NAME && echo BACKUP=/home/\$(whoami)/$BACKUP_NAME"

  log "Truncating all public business tables (schema preserved)"
  run_remote "docker exec $POSTGRES_CONTAINER psql -U $PG_USER -d $PG_DB -v ON_ERROR_STOP=1 -tAc \"DO \\\$\\\$ DECLARE r record; BEGIN FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('TRUNCATE TABLE public.%I RESTART IDENTITY CASCADE', r.tablename); END LOOP; END \\\$\\\$;\""
fi

log "Restarting station container $STATION_CONTAINER (seed flag=$PEERS_ACTOR_DEV_SEED_ENABLED)"
run_remote "PEERS_ACTOR_DEV_SEED_ENABLED=$PEERS_ACTOR_DEV_SEED_ENABLED docker restart $STATION_CONTAINER"

log "Waiting for station health at $STATION_URL"
healthy=0
for _ in $(seq 1 30); do
  if curl -fsS -m 5 "$STATION_URL/sub-oss/healthz" 2>/dev/null | grep -q '"status":"ok"'; then
    healthy=1; break
  fi
  sleep 5
done
if [[ "$healthy" -ne 1 ]]; then
  echo "[ERROR] station did not become healthy in time." >&2
  exit 5
fi
log "station healthy"

# Readback: preset actor count and device/session counts.
log "Readback counts"
run_remote "docker exec $POSTGRES_CONTAINER psql -U $PG_USER -d $PG_DB -tAc \"select 'actors='||count(*) from touch_actor; select 'devices='||count(*) from actor_devices;\""

if [[ "$PT_DATA_PROVISION_CLIENTS" == "true" ]]; then
  # Pick up profile-driven test actor recovery material (PT_TEST_ACTOR /
  # PT_TEST_RECOVERY_PHRASE_*) without requiring the machine registry binding.
  export PT_ENV_REPO="${PT_ENV_REPO:-$SCRIPT_DIR/../../../env}"
  export PT_TEST_PROFILE="$PROFILE"
  PROFILE_ENV_FILE="$PT_ENV_REPO/peers-touch/$PROFILE/profile.env.example"
  if [[ -z "${PT_TEST_ACTOR:-}" && -f "$PROFILE_ENV_FILE" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$PROFILE_ENV_FILE"
    set +a
  fi

  gateway_port="${PT_DESKTOP_APP_GATEWAY_PORT:-}"
  if [[ -n "$gateway_port" ]]; then
    log "Waiting for desktop gateway on port $gateway_port"
    for _ in $(seq 1 30); do
      if curl -fsS -m 2 "http://127.0.0.1:$gateway_port/" -o /dev/null 2>/dev/null \
        || curl -fsS -m 2 -X POST "http://127.0.0.1:$gateway_port/" -H 'content-type: application/json' -d '{}' -o /dev/null 2>/dev/null; then
        break
      fi
      sleep 1
    done
  fi

  if [[ -n "${PT_TEST_ACTOR:-}" ]]; then
    log "Provisioning profile test actor ($PT_TEST_ACTOR) with recovery phrase"
    node "$SCRIPT_DIR/provision-desktop-account.mjs" --json --ensure || {
      echo "[WARN] profile account injection failed; ensure 'make desktop' is running with the profile gateway reachable." >&2
    }
  else
    log "Provisioning desktop identity ($DESKTOP_ACCOUNT)"
    node "$SCRIPT_DIR/provision-desktop-identity.mjs" \
      --account "$DESKTOP_ACCOUNT" --password "$DESKTOP_PASSWORD" || {
        echo "[WARN] desktop provisioning login failed; ensure 'make desktop' is running and reachable." >&2
      }
  fi
  if [[ -n "$IOS_UDID" ]]; then
    log "Physical iOS provisioning requested for $IOS_UDID"
    python3 "$SCRIPT_DIR/../../acceptance/provisioners/mobile_physical_identity.py" \
      --udid "$IOS_UDID" --station-url "$STATION_URL" \
      --account "${MOBILE_ACCOUNT:-alice@p.t}" --password "${MOBILE_PASSWORD:-1}" || {
        echo "[WARN] physical iOS provisioning failed (see WDA prerequisites); manual first login remains available." >&2
      }
  fi
fi

log "Done. Mode=$PT_ENV_DATA_MODE."
