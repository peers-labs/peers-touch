#!/usr/bin/env bash
# env-data-mode.sh — Test-environment data mode contract.
#
# Defines the single canonical mode used by deployment/provisioning:
#   clean   : empty business data, preset seeding disabled.
#   seeded  : reset then seed canonical actors + relationship graph
#             (alice/bob/carol/dave, password "1").
#
# The mode is read from (highest priority first):
#   1. PT_ENV_DATA_MODE (explicit environment)
#   2. MODE (Make/CLI override)
#   3. PT_DATA_MODE (short alias)
#   4. the active profile's PT_ENV_DATA_MODE (already exported by env.sh)
#   5. default "seeded" (preserves the long-standing dev/four behaviour)
#
# This file is sourceable; when executed directly it prints resolved shell
# exports so callers can `eval "$(env-data-mode.sh)"`.
set -euo pipefail

ENV_DATA_MODES="clean seeded"
ENV_DATA_DEFAULT_MODE="seeded"

env_data_mode_normalize() {
  local raw="${1:-}"
  raw="$(printf '%s' "$raw" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
  case "$raw" in
    clean|empty|pure|纯净) printf 'clean' ;;
    seeded|data|full|seed|数据) printf 'seeded' ;;
    "") printf '%s' "$ENV_DATA_DEFAULT_MODE" ;;
    *)
      echo "[ERROR] invalid PT_ENV_DATA_MODE='${1}'. Expected one of: $ENV_DATA_MODES" >&2
      return 2
      ;;
  esac
}

env_data_mode_resolve() {
  local raw=""
  # Prefer an explicit PT_ENV_DATA_MODE, then MODE/PT_DATA_MODE. Profile values
  # arrive through the environment as PT_ENV_DATA_MODE when env.sh sourced it.
  raw="${PT_ENV_DATA_MODE:-${MODE:-${PT_DATA_MODE:-}}}"
  env_data_mode_normalize "$raw"
}

# Map a mode to the Station pconf override for peers.actor.dev_seed_enabled.
env_data_mode_seed_enabled() {
  case "$(env_data_mode_resolve)" in
    seeded) printf 'true' ;;
    clean) printf 'false' ;;
  esac
}

# Whether deployment should reset business data before applying the mode.
# Defaults to true for both modes so a mode application is reproducible.
env_data_mode_should_reset() {
  local explicit="${PT_DATA_RESET:-}"
  if [[ -n "$explicit" ]]; then
    case "$(printf '%s' "$explicit" | tr '[:upper:]' '[:lower:]')" in
      1|true|yes|on) printf 'true' ;;
      0|false|no|off) printf 'false' ;;
      *) echo "[ERROR] invalid PT_DATA_RESET='${explicit}'" >&2; return 2 ;;
    esac
    return
  fi
  printf 'true'
}

# Whether client device identities should be provisioned automatically.
# Defaults on for seeded, off for clean (clean must not auto-login).
env_data_mode_should_provision_clients() {
  local explicit="${PT_DATA_PROVISION_CLIENTS:-}"
  if [[ -n "$explicit" ]]; then
    case "$(printf '%s' "$explicit" | tr '[:upper:]' '[:lower:]')" in
      1|true|yes|on) printf 'true' ;;
      0|false|no|off) printf 'false' ;;
      *) echo "[ERROR] invalid PT_DATA_PROVISION_CLIENTS='${explicit}'" >&2; return 2 ;;
    esac
    return
  fi
  case "$(env_data_mode_resolve)" in
    seeded) printf 'true' ;;
    clean) printf 'false' ;;
  esac
}

# Canonical client/account pairing for the seeded two-end handshake.
# Format: "<target>:<account>" comma-separated, e.g. desktop:bob,mobile:alice.
env_data_mode_pair() {
  printf '%s' "${PT_DATA_PAIR:-desktop:bob,mobile:alice}"
}

# Print all resolved values as shell exports.
env_data_mode_exports() {
  local mode seed reset provision pair
  mode="$(env_data_mode_resolve)"
  seed="$(env_data_mode_seed_enabled)"
  reset="$(env_data_mode_should_reset)"
  provision="$(env_data_mode_should_provision_clients)"
  pair="$(env_data_mode_pair)"
  cat <<EOF
PT_ENV_DATA_MODE='$mode'
PEERS_ACTOR_DEV_SEED_ENABLED='$seed'
PT_DATA_RESET='$reset'
PT_DATA_PROVISION_CLIENTS='$provision'
PT_DATA_PAIR='$pair'
EOF
}

# When executed directly (not sourced), emit exports.
if [[ "${BASH_SOURCE[0]:-$0}" == "${0}" ]]; then
  env_data_mode_exports
fi
