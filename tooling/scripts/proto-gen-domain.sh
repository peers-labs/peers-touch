#!/usr/bin/env bash
set -euo pipefail

# Generate the existing application consumers from model/domain. Rust uses
# the same inputs through each client's prost build owner.
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DOMAIN="${1:-}"
if [[ ! "$DOMAIN" =~ ^[a-z][a-z0-9_]*$ ]]; then
  echo "usage: make model-gen MODEL_DOMAIN=<domain>" >&2
  exit 1
fi
PROTO_ROOT="$PROJECT_ROOT/model"
GO_PLUGIN="$(go env GOPATH)/bin/protoc-gen-go"
if [[ "$DOMAIN" == "provider_plugin" || "$DOMAIN" == "runtime_plugin" ]]; then
  protoc --plugin="protoc-gen-go=$GO_PLUGIN" \
    --go_out="$PROJECT_ROOT/packages/sdk/go" \
    --go_opt=module=github.com/peers-labs/peers-touch/packages/sdk/go \
    -I"$PROTO_ROOT" "$PROTO_ROOT/domain/$DOMAIN/"*.proto
  exit 0
fi
DESKTOP_ES="$PROJECT_ROOT/apps/desktop/node_modules/.bin/protoc-gen-es"
MOBILE_ES="$PROJECT_ROOT/apps/mobile/node_modules/.bin/protoc-gen-es"
for executable in protoc "$GO_PLUGIN" "$DESKTOP_ES" "$MOBILE_ES"; do
  if [ ! -x "$executable" ] && ! command -v "$executable" >/dev/null 2>&1; then
    echo "required proto generator is unavailable: $executable" >&2
    exit 1
  fi
done
shopt -s nullglob
PROTOS=("$PROTO_ROOT/domain/$DOMAIN/"*.proto)
if [ "${#PROTOS[@]}" -eq 0 ]; then
  echo "no proto sources for domain: $DOMAIN" >&2
  exit 1
fi
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/go" "$STAGE/desktop" "$STAGE/mobile"
protoc --plugin="protoc-gen-go=$GO_PLUGIN" --go_out="$STAGE/go" \
  --go_opt=module=github.com/peers-labs/peers-touch/station -I"$PROTO_ROOT" "${PROTOS[@]}"
TS_PROTOS=("${PROTOS[@]}")
if [[ "$DOMAIN" == "agent" ]]; then
  TS_PROTOS+=("$PROTO_ROOT/domain/provider_plugin/provider_plugin.proto")
fi
protoc --plugin="protoc-gen-es=$DESKTOP_ES" --es_out="$STAGE/desktop" \
  --es_opt=target=ts -I"$PROTO_ROOT" "${TS_PROTOS[@]}"
protoc --plugin="protoc-gen-es=$MOBILE_ES" --es_out="$STAGE/mobile" \
  --es_opt=target=ts -I"$PROTO_ROOT" "${TS_PROTOS[@]}"
for consumer in go desktop mobile; do
  case "$consumer" in
    go) DESTINATION="$PROJECT_ROOT/apps/station";;
    desktop) DESTINATION="$PROJECT_ROOT/apps/desktop/src/gen/proto";;
    mobile) DESTINATION="$PROJECT_ROOT/apps/mobile/src/gen/proto";;
  esac
  while IFS= read -r -d '' generated; do
    relative="${generated#"$STAGE/$consumer/"}"
    if [[ "$generated" == *.ts ]]; then
      perl -0pi -e 's/\n*\z/\n/' "$generated"
    fi
    if ! cmp -s "$generated" "$DESTINATION/$relative"; then
      mkdir -p "$(dirname "$DESTINATION/$relative")"
      cp "$generated" "$DESTINATION/$relative"
    fi
  done < <(find "$STAGE/$consumer" -type f -print0)
done
