#!/bin/sh
# Nightly backup of webdesk (run as root on the docker host): the data and workspaces volumes, plus the
# settings in /opt/webdesk (.env holds the master key that decrypts saved secrets, relay/ the TURN secret).
# Each backup is one encrypted file: tar.gz, then AES-256 with a key derived (PBKDF2) from the passphrase in
# $DIR/backup/passphrase. Without that passphrase a backup can't be read, so keep a copy of it elsewhere.
#   backup.sh            make a backup now, keep the newest $KEEP, copy it off this server if configured
# Settings in $DIR/backup/backup.conf (all optional):
#   KEEP=14                         backups to keep here
#   RSYNC_TARGET=user@host:/path    copy each backup there with rsync over SSH (key-based, no password)
#   RCLONE_TARGET=remote:bucket/dir copy each backup there with rclone (S3, R2, Backblaze, Drive, ...)
#   VOLUMES="name1 name2"          default: the volumes webdesk mounts at /data and /workspaces
set -eu
DIR="${WEBDESK_DIR:-/opt/webdesk}"
B="$DIR/backup"; OUT="${BACKUP_DIR:-/var/backups/webdesk}"
KEEP=14; RSYNC_TARGET=; RCLONE_TARGET=; VOLUMES=
[ -f "$B/backup.conf" ] && . "$B/backup.conf"
[ -s "$B/passphrase" ] || { echo "No passphrase in $B/passphrase (run install.sh)" >&2; exit 1; }
umask 077; mkdir -p "$OUT"
if [ -z "$VOLUMES" ]; then
  c="$(cd "$DIR" && docker compose ps -aq webdesk 2>/dev/null | head -1)"
  [ -n "$c" ] || { echo "No webdesk container found; set VOLUMES in $B/backup.conf" >&2; exit 1; }
  VOLUMES="$(docker inspect -f '{{range .Mounts}}{{if eq .Type "volume"}}{{if or (eq .Destination "/data") (eq .Destination "/workspaces")}}{{.Name}} {{end}}{{end}}{{end}}' "$c")"
fi
[ -n "$VOLUMES" ] || { echo "No data volume found" >&2; exit 1; }
stage="$(mktemp -d)"; trap 'rm -rf "$stage"' EXIT
for v in $VOLUMES; do
  src="$(docker volume inspect -f '{{.Mountpoint}}' "$v" 2>/dev/null)" || { echo "skipping missing volume $v" >&2; continue; }
  mkdir -p "$stage/volumes"; ln -s "$src" "$stage/volumes/$v"
done
mkdir -p "$stage/config"
for f in .env docker-compose.yml updater.conf relay; do [ -e "$DIR/$f" ] && cp -a "$DIR/$f" "$stage/config/"; done
date -u +%Y-%m-%dT%H:%M:%SZ > "$stage/created"
name="webdesk-$(date -u +%Y%m%d-%H%M%S).tar.gz.enc"
# -h follows the volume links; JSON files are replaced atomically, so a running webdesk is fine.
tar -chzf - -C "$stage" . | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 600000 -pass "file:$B/passphrase" -out "$OUT/$name.part"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$B/passphrase" -in "$OUT/$name.part" | tar -tzf - >/dev/null # can be read back
mv "$OUT/$name.part" "$OUT/$name"
( cd "$OUT" && sha256sum "$name" > "$name.sha256" )
ls -1t "$OUT"/webdesk-*.tar.gz.enc | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old" "$old.sha256"; done
echo "backup $OUT/$name ($(du -h "$OUT/$name" | cut -f1))"
if [ -n "$RSYNC_TARGET" ]; then rsync -t -e "ssh -o BatchMode=yes" "$OUT/$name" "$OUT/$name.sha256" "$RSYNC_TARGET/" && echo "copied to $RSYNC_TARGET"; fi
if [ -n "$RCLONE_TARGET" ]; then rclone copy "$OUT/$name" "$RCLONE_TARGET" && rclone copy "$OUT/$name.sha256" "$RCLONE_TARGET" && echo "copied to $RCLONE_TARGET"; fi
[ -n "$RSYNC_TARGET$RCLONE_TARGET" ] || echo "note: no off-server copy configured (RSYNC_TARGET or RCLONE_TARGET in $B/backup.conf)"
