#!/bin/sh
# Run guacd (loopback only, as guacproc) and the gateway (as guacd); if either exits, stop the container.
set -eu
if [ "$(id -u)" = 0 ]; then
  AS_GUACD="su-exec guacproc" AS_NODE="su-exec guacd"
  chown guacd:guacd /data && chmod 700 /data
else AS_GUACD="" AS_NODE=""; fi
$AS_GUACD /opt/guacamole/sbin/guacd -f -b 127.0.0.1 -l "${GUACD_PORT:-4822}" -L "${LOG_LEVEL:-warning}" &
GUACD=$!
$AS_NODE node /app/server/index.js &
NODE=$!
trap 'kill -TERM $GUACD $NODE 2>/dev/null' TERM INT
while kill -0 $GUACD 2>/dev/null && kill -0 $NODE 2>/dev/null; do sleep 2; done
echo "webdesk: a process exited; stopping" >&2
kill -TERM $GUACD $NODE 2>/dev/null || true
wait
exit 1
