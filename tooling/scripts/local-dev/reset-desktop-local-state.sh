#!/usr/bin/env bash
# reset-desktop-local-state.sh — clear stale local identity/route proof for one
# dev Profile after the Station side was reset/reseeded or its node identity
# changed. This is the client-side half of a full clean redeploy;
# env-provision-data.sh only resets the remote database.
#
# Why this exists: the messaging engine requires the local actor key fingerprint
# to match the Station continuity record. After a Station reset the old local
# secure-store key, session, event cursor and pinned stations.json route proof
# make the desktop fail with "identity continuity conflict" / "pinned Station
# route" until they are moved aside and the account logs in again.
#
# Safety:
#   * Default is DRY-RUN (prints paths, changes nothing).
#   * Apply moves targets to a timestamped backup directory (never rm).
#   * Refuses ambiguous multiple workspace roots and requires --apply +
#     I_UNDERSTAND_RESET=1; profile authority is the workspace binding and lease.
#   * Refuses to apply while a peers-touch-desktop process has files open under
#     the resolved root; stop that desktop first (make desktop-stop).
#
# Examples:
#   bash tooling/scripts/local-dev/reset-desktop-local-state.sh --profile fedlab-a
#   I_UNDERSTAND_RESET=1 bash .../reset-desktop-local-state.sh \
#     --profile fedlab-a --workspace b0a926025d2b25b9 --apply
set -euo pipefail

PROFILE="${PT_DEV_PROFILE:-fedlab-a}"
WORKSPACE="${PT_WORKSPACE_ID:-}"
DATA_ROOT="${PT_DESKTOP_DATA_ROOT:-}"
INCLUDE_DB=0
APPLY=0

usage() {
  cat <<'USAGE'
Usage: reset-desktop-local-state.sh [--profile NAME] [--workspace ID]
        [--data-root PATH] [--include-db] [--apply]

Default is dry-run. Apply moves state to a backup dir and requires
I_UNDERSTAND_RESET=1. Multiple workspace roots require --workspace or --data-root.
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --workspace) WORKSPACE="$2"; shift 2 ;;
    --data-root) DATA_ROOT="$2"; shift 2 ;;
    --include-db) INCLUDE_DB=1; shift ;;
    --apply) APPLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[ERROR] unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

log() { printf '[desktop-reset] %s\n' "$*"; }

resolve_root() {
  if [[ -n "$DATA_ROOT" ]]; then
    [[ -d "$DATA_ROOT" ]] || { echo "[ERROR] --data-root not found: $DATA_ROOT" >&2; exit 2; }
    printf '%s\n' "$DATA_ROOT"
    return
  fi
  local base="$HOME/.peers-touch/dev/workspaces"
  local candidates=()
  if [[ -n "$WORKSPACE" ]]; then
    candidates+=("$base/$WORKSPACE/runtime/$PROFILE/data/desktop-app/peers-touch")
  else
    while IFS= read -r d; do [[ -n "$d" ]] && candidates+=("$d"); done \
      < <(find "$base" -maxdepth 6 -type d -path "*/runtime/$PROFILE/data/desktop-app/peers-touch" 2>/dev/null | sort)
  fi
  local existing=()
  local d
  for d in "${candidates[@]:-}"; do [[ -d "$d" ]] && existing+=("$d"); done
  if [[ "${#existing[@]}" -eq 0 ]]; then
    echo "[ERROR] no desktop data root for profile '$PROFILE' under $base." >&2
    exit 2
  fi
  if [[ "${#existing[@]}" -gt 1 ]]; then
    echo "[ERROR] multiple workspace roots for '$PROFILE'; pass --workspace or --data-root:" >&2
    printf '  %s\n' "${existing[@]}" >&2
    exit 2
  fi
  printf '%s\n' "${existing[0]}"
}

ROOT="$(resolve_root)"
RUNTIME_ROOT="$(cd "$ROOT/../../.." && pwd)"
APP_DIR="$PROFILE-app"

# Paths relative to the peers-touch data root. Identity + route proof are the
# drift-critical set; the per-actor DB is opt-in because it holds local history.
TARGETS=(
  "desktop/data/secure-store"
  "desktop/data/auth/sessions"
  "desktop/data/auth/event_cursors"
  # The install device id is part of the device identity: a recovery restores
  # the actor key on a *new* device address (the client rotates it during
  # history recovery). Keeping the old id while dropping its seed makes the
  # Station reject restore with "device authorization is required".
  "$APP_DIR/data/auth/device_id"
  "$APP_DIR/config/stations.json"
)
if [[ "$INCLUDE_DB" -eq 1 ]]; then
  TARGETS+=("$APP_DIR/data/db/users")
fi

echo "[desktop-reset] profile : $PROFILE"
echo "[desktop-reset] root    : $ROOT"
echo "[desktop-reset] include local DB: $INCLUDE_DB"
echo "[desktop-reset] mode    : $([[ "$APPLY" -eq 1 ]] && echo APPLY || echo DRY-RUN)"
for t in "${TARGETS[@]}"; do
  if [[ -e "$ROOT/$t" ]]; then echo "  will move: $t"; else echo "  absent   : $t"; fi
done

if [[ "$APPLY" -ne 1 ]]; then
  log "DRY-RUN only. Re-run with --apply and I_UNDERSTAND_RESET=1 to move state aside."
  exit 0
fi
if [[ "${I_UNDERSTAND_RESET:-}" != "1" ]]; then
  echo "[ERROR] apply requires I_UNDERSTAND_RESET=1." >&2
  exit 4
fi

# Guard against a live desktop writing into the root while we move it.
if command -v lsof >/dev/null 2>&1 && lsof -nP 2>/dev/null | grep -F "$ROOT" | grep -q peers-touch-desktop; then
  echo "[ERROR] a peers-touch-desktop process has open files under $ROOT." >&2
  echo "        Run 'make desktop-stop' for this worktree/profile first." >&2
  exit 5
fi

TS="$(date +%Y%m%d-%H%M%S)"
BACKUP="$RUNTIME_ROOT/local-reset-backup-$TS"
mkdir -p "$BACKUP"
log "backup dir: $BACKUP"

for t in "${TARGETS[@]}"; do
  src="$ROOT/$t"
  [[ -e "$src" ]] || continue
  dest="$BACKUP/$(echo "$t" | tr '/' '__')"
  mv "$src" "$dest"
  log "moved $t -> ${dest#"$BACKUP/"}"
  # Recreate directories that the app expects to exist.
  case "$t" in
    */sessions|*/event_cursors|*/secure-store|*/users) mkdir -p "$src" ;;
  esac
done

# Drop the profile account-provisioning marker so `make desktop` re-injects the
# actor from the profile recovery phrase after the identity wipe.
for marker in "$RUNTIME_ROOT"/account-provision-*.json; do
  [[ -e "$marker" ]] || continue
  mv "$marker" "$BACKUP/$(basename "$marker")"
  log "moved $(basename "$marker") -> backup"
done

log "Done. Next: make desktop; the profile actor is re-injected automatically from its recovery phrase."
