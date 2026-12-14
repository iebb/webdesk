#!/bin/sh
# Install the host-side updater (run as root on the docker host, next to docker-compose.yml).
#   sh install.sh [repo-url] [branch]
set -eu
DIR=/opt/webdesk
HERE="$(cd "$(dirname "$0")" && pwd)"
printf 'REPO_URL=%s\nBRANCH=%s\n' "${1:-https://github.com/iebb/webdesk.git}" "${2:-main}" > "$DIR/updater.conf"
install -m 755 "$HERE/update.sh" "$DIR/update.sh"
mkdir -p "$DIR/updates/inbox" "$DIR/updates/outbox"
chown 1000:1000 "$DIR/updates/inbox"; chmod 700 "$DIR/updates/inbox"     # the container's user writes requests
chown root:root "$DIR/updates/outbox"; chmod 755 "$DIR/updates/outbox"    # mounted read-only in the container
for u in webdesk-update.path webdesk-update.service webdesk-update-check.service webdesk-update-check.timer; do install -m 644 "$HERE/$u" /etc/systemd/system/$u; done
systemctl daemon-reload
systemctl enable --now webdesk-update.path webdesk-update-check.timer
"$DIR/update.sh" check || echo "first check failed (is the repository reachable?)"
