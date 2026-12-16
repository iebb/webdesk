#!/bin/sh
# Adds the TURN relay used by "Via server" connections (coturn, in Docker) next to webdesk.
#   sudo sh deploy/relay/install.sh <public-ip> [webdesk-dir]
# Opens UDP+TCP 3478 and UDP 49160-49259 on <public-ip>; allow them in your firewall.
set -eu
IP="${1:?usage: install.sh <public-ip> [webdesk-dir]}"; DIR="${2:-/opt/webdesk}"
case "$IP" in *[!0-9.]*) echo "Give the server's public IPv4 address" >&2; exit 2;; esac
umask 077
mkdir -p "$DIR/relay"
[ -s "$DIR/relay/relay.env" ] || printf 'WEBDESK_TURN_URLS=turn:%s:3478?transport=udp,turn:%s:3478?transport=tcp\nWEBDESK_TURN_SECRET=%s\n' "$IP" "$IP" "$(openssl rand -hex 32)" > "$DIR/relay/relay.env"
SECRET="$(sed -n 's/^WEBDESK_TURN_SECRET=//p' "$DIR/relay/relay.env")"
# The relay address is the public one when this machine has it, else the address behind NAT.
LOCAL="$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
cat > "$DIR/relay/turnserver.conf" <<CONF
listening-port=3478
listening-ip=$LOCAL
relay-ip=$LOCAL
external-ip=$IP/$LOCAL
min-port=49160
max-port=49259
fingerprint
use-auth-secret
static-auth-secret=$SECRET
realm=webdesk
stale-nonce=600
user-quota=24
total-quota=90
no-tls
no-dtls
no-cli
no-multicast-peers
no-software-attribute
log-file=stdout
simple-log
# Never a way into this server or private networks.
denied-peer-ip=$IP
denied-peer-ip=$LOCAL
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
CONF
chown 65534:65534 "$DIR/relay/turnserver.conf"
cat > "$DIR/relay/docker-compose.yml" <<'YML'
name: webdesk-relay
services:
  relay:
    image: coturn/coturn:4.6-alpine
    network_mode: host
    restart: unless-stopped
    user: "65534:65534"
    cap_drop: [ALL]
    cap_add: [NET_BIND_SERVICE] # the binary carries this file capability and won't start without it
    security_opt: ["no-new-privileges:true"]
    read_only: true
    tmpfs: ["/var/lib/coturn", "/var/tmp", "/tmp"]
    volumes: ["./turnserver.conf:/etc/coturn/turnserver.conf:ro"]
    command: ["-c", "/etc/coturn/turnserver.conf", "--pidfile=/tmp/turn.pid"]
    mem_limit: 128m
    pids_limit: 64
    logging: { driver: json-file, options: { max-size: "5m", max-file: "2" } }
YML
cd "$DIR/relay" && docker compose up -d
echo "Relay started. Add this to the webdesk service in $DIR/docker-compose.yml, then run docker compose up -d:"
echo '    env_file: [.env, ./relay/relay.env]'
