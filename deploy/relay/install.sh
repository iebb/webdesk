#!/bin/sh
# Adds the TURN relay used by "Via server" connections (coturn, in Docker) next to webdesk.
#   sudo sh deploy/relay/install.sh <public-ip> [webdesk-dir] [tls-name]
# tls-name: a DNS name that points straight at this server (not through a CDN) with a Let's Encrypt
# certificate in /etc/letsencrypt/live. Adds TURN over TLS on TCP 5349, for networks that block TURN.
# Opens UDP+TCP 3478 and UDP 49160-49259 on <public-ip>; allow them in your firewall.
set -eu
IP="${1:?usage: install.sh <public-ip> [webdesk-dir] [tls-name]}"; DIR="${2:-/opt/webdesk}"; NAME="${3:-}"
case "$IP" in *[!0-9.]*) echo "Give the server's public IPv4 address" >&2; exit 2;; esac
case "$NAME" in *[!A-Za-z0-9.-]*) echo "Bad TLS name" >&2; exit 2;; esac
umask 077
mkdir -p "$DIR/relay"
[ -s "$DIR/relay/relay.env" ] || printf 'WEBDESK_TURN_URLS=turn:%s:3478?transport=udp,turn:%s:3478?transport=tcp\nWEBDESK_TURN_SECRET=%s\n' "$IP" "$IP" "$(openssl rand -hex 32)" > "$DIR/relay/relay.env"
TLS="no-tls"
if [ -n "$NAME" ]; then
  LIVE="/etc/letsencrypt/live/$NAME"; [ -s "$LIVE/privkey.pem" ] || { echo "No certificate in $LIVE" >&2; exit 1; }
  # Copies only this certificate for the relay's user, now and after each renewal.
  HOOK=/etc/letsencrypt/renewal-hooks/deploy/webdesk-relay.sh; mkdir -p "$(dirname "$HOOK")"
  cat > "$HOOK" <<HOOKSH
#!/bin/sh
set -eu
case "\${RENEWED_LINEAGE:-$LIVE}" in "$LIVE") ;; *) exit 0;; esac
install -o 65534 -g 65534 -m 600 "$LIVE/fullchain.pem" "$DIR/relay/tls/cert.pem"
install -o 65534 -g 65534 -m 600 "$LIVE/privkey.pem" "$DIR/relay/tls/key.pem"
cd "$DIR/relay" && docker compose restart relay >/dev/null 2>&1 || true
HOOKSH
  chmod 700 "$HOOK"; mkdir -p "$DIR/relay/tls"; chown 65534:65534 "$DIR/relay/tls"; "$HOOK"
  TLS="tls-listening-port=5349
cert=/etc/coturn/tls/cert.pem
pkey=/etc/coturn/tls/key.pem
no-tlsv1
no-tlsv1_1"
  grep -q "turns:$NAME" "$DIR/relay/relay.env" || sed -i "s#^WEBDESK_TURN_URLS=.*#&,turns:$NAME:5349?transport=tcp#" "$DIR/relay/relay.env"
fi
mkdir -p "$DIR/relay/tls"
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
$TLS
no-dtls
no-cli
no-multicast-peers
no-software-attribute
log-file=stdout
simple-log
# No way into private networks. Don't add an IPv6 range such as "::-ffff:...": coturn matches it
# against every IPv4 peer and then relays nothing. The relay is IPv4-only, so IPv6 peers fail anyway.
# coturn always accepts its own relay address as a peer, so that one can't be blocked here.
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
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
    volumes: ["./turnserver.conf:/etc/coturn/turnserver.conf:ro", "./tls:/etc/coturn/tls:ro"]
    command: ["-c", "/etc/coturn/turnserver.conf", "--pidfile=/tmp/turn.pid"]
    mem_limit: 128m
    pids_limit: 64
    logging: { driver: json-file, options: { max-size: "5m", max-file: "2" } }
YML
cd "$DIR/relay" && docker compose up -d --force-recreate
echo "Relay started. Add this to the webdesk service in $DIR/docker-compose.yml, then run docker compose up -d:"
echo '    env_file: [.env, ./relay/relay.env]'
