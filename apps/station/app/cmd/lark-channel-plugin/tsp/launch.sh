#!/bin/sh
set -eu

# Preserve the host's RPC pipe before private SDK package initializers run.
exec 3>&1
exec "$(dirname "$0")/lark-channel-plugin-tsp" 1>&2
