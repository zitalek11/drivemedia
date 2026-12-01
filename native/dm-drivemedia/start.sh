#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
STATE="${DRIVEMEDIA_ROOT:-/var/opt/dm-drivemedia/data}"
SOCK="${DRIVEMEDIA_SOCKET:-/run/dm-drivemedia/ctl.sock}"
mkdir -p "$STATE" "$(dirname "$SOCK")"
if [ ! -s /var/opt/dm-drivemedia/state/internet-uids ] && [ -d /var/opt/dm-drivemedia ]; then
  mkdir -p /var/opt/dm-drivemedia/state
  printf '%s\n' 39941 > /var/opt/dm-drivemedia/state/internet-uids
fi
NODE="${DRIVEMEDIA_NODE:-}"
if [ -z "$NODE" ] && [ -x /var/opt/jap-node22/current/bin/node ]; then
  NODE=/var/opt/jap-node22/current/bin/node
fi
if [ -z "$NODE" ]; then
  NODE="$(command -v node || true)"
fi
if [ -z "$NODE" ]; then
  echo "node is missing" >&2
  exit 1
fi
export DRIVEMEDIA_ROOT="$STATE"
export DRIVEMEDIA_SOCKET="$SOCK"
export DRIVEMEDIA_XRAY="${DRIVEMEDIA_XRAY:-$ROOT/xray}"
exec "$NODE" "$ROOT/src/service.js"
