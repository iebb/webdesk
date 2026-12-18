#!/bin/sh
# Install the nightly backup (run as root on the docker host): sh install.sh
# Creates a random passphrase in /opt/webdesk/backup/passphrase if there is none. Keep a copy of it in your
# password manager: without it, the backups can't be read.
set -eu
DIR=/opt/webdesk; HERE="$(cd "$(dirname "$0")" && pwd)"
umask 077; mkdir -p "$DIR/backup"
[ -s "$DIR/backup/passphrase" ] || openssl rand -base64 33 | tr -d '\n' > "$DIR/backup/passphrase"
install -m 700 "$HERE/backup.sh" "$DIR/backup/backup.sh"; install -m 700 "$HERE/restore.sh" "$DIR/backup/restore.sh"
[ -f "$DIR/backup/backup.conf" ] || printf '# See backup.sh. Set an off-server copy:\n# RSYNC_TARGET=user@host:/path\n# RCLONE_TARGET=remote:bucket/webdesk\nKEEP=14\n' > "$DIR/backup/backup.conf"
for u in webdesk-backup.service webdesk-backup.timer; do install -m 644 "$HERE/$u" /etc/systemd/system/$u; done
systemctl daemon-reload; systemctl enable --now webdesk-backup.timer
"$DIR/backup/backup.sh"
