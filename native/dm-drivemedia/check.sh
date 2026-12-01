#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
if [ ! -f "$ROOT/src/service.js" ]; then
  ROOT="$(CDPATH= cd -- "$ROOT/../.." && pwd)"
fi
cd "$ROOT"
NODE="${DRIVEMEDIA_CHECK_NODE:-}"
if [ -z "$NODE" ] && [ -x /var/opt/jap-node22/current/bin/node ]; then
  NODE=/var/opt/jap-node22/current/bin/node
fi
if [ -z "$NODE" ]; then
  echo "jap-node22 is required; the head unit's Node 8 is not used" >&2
  exit 1
fi
"$NODE" --check src/service.js
"$NODE" --check src/network/engine.js
if [ -x ./xray ]; then
  ./xray version >/dev/null
fi
exit 0
