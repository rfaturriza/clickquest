#!/bin/sh
set -eu
if [ "${CLICKQUEST_DATA_DIR:-}" = /data/challenges ]; then
  mountpoint -q /data || { echo 'Missing persistent volume' >&2; exit 1; }
  install -d -m 700 -o node -g node /data/challenges
fi
exec gosu node "$@"
