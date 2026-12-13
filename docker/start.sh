#!/bin/sh
# Run guacd (loopback only) and the gateway; if either exits, stop the container.
set -eu
/opt/guacamole/sbin/guacd -f -b 127.0.0.1 -l "${GUACD_PORT:-4822}" -L "${LOG_LEVEL:-warning}" &
GUACD=$!
node /app/server/index.js &
NODE=$!
trap 'kill -TERM $GUACD $NODE 2>/dev/null' TERM INT
while kill -0 $GUACD 2>/dev/null && kill -0 $NODE 2>/dev/null; do sleep 2; done
echo "webdesk: a process exited; stopping" >&2
kill -TERM $GUACD $NODE 2>/dev/null || true
wait
exit 1
