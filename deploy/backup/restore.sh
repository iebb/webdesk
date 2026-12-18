#!/bin/sh
# Restore a webdesk backup made by backup.sh (run as root on the docker host).
#   restore.sh <file.tar.gz.enc> [passphrase-file]     the passphrase defaults to /opt/webdesk/backup/passphrase
# Stops webdesk, replaces the volumes' contents and the files in /opt/webdesk, then starts it again.
# The current state is kept in /var/backups/webdesk/before-restore-<time>.tar.gz first.
set -eu
FILE="${1:?usage: restore.sh <file.tar.gz.enc> [passphrase-file]}"
DIR="${WEBDESK_DIR:-/opt/webdesk}"; PASS="${2:-$DIR/backup/passphrase}"
[ -s "$PASS" ] || { echo "No passphrase file $PASS" >&2; exit 1; }
if [ -f "$FILE.sha256" ]; then ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" ); fi
umask 077; work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$PASS" -in "$FILE" | tar -xzf - -C "$work"
echo "backup from $(cat "$work/created")"
cd "$DIR" && docker compose stop webdesk
mkdir -p /var/backups/webdesk
keep="/var/backups/webdesk/before-restore-$(date -u +%Y%m%d-%H%M%S).tar.gz"
set --; for v in "$work"/volumes/*; do set -- "$@" "$(docker volume inspect -f '{{.Mountpoint}}' "$(basename "$v")" 2>/dev/null || true)"; done
tar -czf "$keep" "$DIR/.env" "$@" 2>/dev/null || true; echo "previous state saved to $keep"
for v in "$work"/volumes/*; do
  name="$(basename "$v")"; docker volume create "$name" >/dev/null
  dst="$(docker volume inspect -f '{{.Mountpoint}}' "$name")"
  find "$dst" -mindepth 1 -delete; cp -a "$v/." "$dst/"
done
cp -a "$work/config/." "$DIR/"
docker compose up -d
echo "restored; check: docker ps, and sign in"
