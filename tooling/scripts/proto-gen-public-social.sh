#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
output="${PT_PUBLIC_SOCIAL_PROTO_OUT:-$root/packages/client-social-feed/src/gen/proto}"
plugin="$root/apps/mobile/node_modules/.bin/protoc-gen-es"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cd "$root/model"
protoc -I. --plugin="protoc-gen-es=$plugin" --es_out="$stage" --es_opt=target=ts \
  domain/activity/activity.proto domain/common/common.proto \
  domain/social/feed_log.proto domain/social/post.proto domain/social/comment.proto

while IFS= read -r -d '' file; do
  destination="$output/${file#$stage/}"
  perl -0pi -e 's/\n*\z/\n/' "$file"
  if [[ -f "$destination" ]] && cmp -s "$file" "$destination"; then
    continue
  fi
  mkdir -p "$(dirname "$destination")"
  cp "$file" "$destination"
done < <(find "$stage" -type f -name '*_pb.ts' -print0)
