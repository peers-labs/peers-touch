#!/usr/bin/env bash
# Build the official Lark channel plugin for the host GOOS/GOARCH and lay it
# out as an importable plugin package:
#   <out>/plugin.json
#   <out>/bin/lark-channel-plugin
#
# Usage: build-lark-plugin.sh [output-dir] [station-app-dir]
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
OUT=${1:-"$REPO_ROOT/build/plugins/lark"}
APP_DIR=${2:-"$REPO_ROOT/apps/station/app"}
MANIFEST="$APP_DIR/cmd/lark-channel-plugin/plugin.json"
PKG_KEY="$(go env GOOS)/$(go env GOARCH)"

echo "Building lark-channel-plugin for $PKG_KEY -> $OUT"
mkdir -p "$OUT/bin"

if ! grep -Fq "\"$PKG_KEY\"" "$MANIFEST"; then
  echo "plugin manifest has no entry for $PKG_KEY" >&2
  exit 1
fi

case "${LARK_PLUGIN_TSP:-0}" in
  0|1) ;;
  *) echo "LARK_PLUGIN_TSP must be 0 or 1" >&2; exit 1 ;;
esac
if [ "${LARK_PLUGIN_TSP:-0}" = "1" ]; then
  if [ "$(go env GOOS)" != "linux" ]; then
    echo "the official TSP SDK requires a Linux plugin host" >&2
    exit 1
  fi
  ( cd "$APP_DIR/cmd/lark-channel-plugin/tsp" && \
    GOWORK=off CGO_ENABLED=0 go build -trimpath \
      -o "$OUT/bin/lark-channel-plugin-tsp" . )
  # The private SDK initializes metrics before main. Keep its startup logs off
  # the protocol pipe before Go starts, while preserving that pipe on fd 3.
  cp "$APP_DIR/cmd/lark-channel-plugin/tsp/launch.sh" "$OUT/bin/lark-channel-plugin"
else
  rm -f "$OUT/bin/lark-channel-plugin-tsp"
  ( cd "$APP_DIR" && \
    CGO_ENABLED=0 go build -trimpath \
      -o "$OUT/bin/lark-channel-plugin" ./cmd/lark-channel-plugin )
fi

cp "$MANIFEST" "$OUT/plugin.json"

chmod 0755 "$OUT/bin/lark-channel-plugin"
echo "Plugin package ready at $OUT"
