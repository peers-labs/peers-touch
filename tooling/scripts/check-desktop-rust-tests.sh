#!/usr/bin/env bash
# check-desktop-rust-tests.sh — canonical STABLE full Desktop Rust test gate.
#
# Why serial (P3-4): the peers-touch-desktop suite contains I/O- and timing-
# sensitive tests (SQLite sidecars, avatar cache bytes, supervisor/shell and
# attachment lifecycle). Under a fully parallel `cargo test` on a loaded or
# disk-constrained host they can produce nondeterministic `disk I/O error` /
# timing failures; the same tests pass individually and when the full binary is
# run with one test thread. CI and release evidence should treat this serial
# invocation as the authority, while targeted parallel runs are fine for fast
# local iteration on a named module.
#
# Usage:
#   tooling/scripts/check-desktop-rust-tests.sh [cargo-test-filter...]
#
# Environment:
#   PT_RUST_TEST_THREADS  override the per-binary test threads (default: 1).
#   PT_RUST_NO_LOCKED=1   drop --locked (e.g. when intentionally updating).
#   PT_RUST_CARGO_FLAGS   extra flags inserted before the test separator.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MANIFEST="$REPO_ROOT/apps/desktop/src-tauri/Cargo.toml"
BIN="peers-touch-desktop"
TEST_THREADS="${PT_RUST_TEST_THREADS:-1}"

if [[ ! -f "$MANIFEST" ]]; then
  echo "check-desktop-rust-tests: manifest not found: $MANIFEST" >&2
  exit 2
fi

# shellcheck disable=SC1091
[[ -f "$HOME/.cargo/env" ]] && source "$HOME/.cargo/env"

if ! command -v cargo >/dev/null 2>&1; then
  echo "check-desktop-rust-tests: cargo not found in PATH" >&2
  exit 2
fi

locked_flag=(--locked)
if [[ "${PT_RUST_NO_LOCKED:-0}" == "1" ]]; then
  locked_flag=()
fi

# Word-split intentionally for caller-provided extra cargo flags.
# shellcheck disable=SC2206
extra_flags=(${PT_RUST_CARGO_FLAGS:-})

echo "==> Serial Desktop Rust tests: bin=$BIN threads=$TEST_THREADS filter=${*:-<all>}"

# Build the argv once so dry-run and real execution share the exact contract.
cmd=(
  cargo test
  --manifest-path "$MANIFEST"
  --bin "$BIN"
  "${locked_flag[@]+"${locked_flag[@]}"}"
  "${extra_flags[@]+"${extra_flags[@]}"}"
  "$@"
  -- --test-threads="$TEST_THREADS"
)

if [[ "${PT_RUST_DRY_RUN:-0}" == "1" ]]; then
  printf '%q ' "${cmd[@]}"
  printf '\n'
  exit 0
fi

"${cmd[@]}"
