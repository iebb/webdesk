#!/bin/sh
# A made-up docker for the stand-in host: enough for the Containers screen. State is kept next to this script.
D=$(dirname "$0"); S="$D/docker-state"; [ -f "$S" ] || printf '4 web\n3 api\n2 worker\n5 db\n6 cache\n7 grafana\n8 prometheus\n' > "$S"
on() { grep -q " $1\$" "$S"; }
id() { printf "$1%.0s" $(seq 64); }
row() { # digit name image ports project service up-since
  if on "$2"; then st=running; s="Up $7"; else st=exited; s="Exited (0) 2 minutes ago"; fi
  l=""; [ -n "$5" ] && l="com.docker.compose.project=$5,com.docker.compose.service=$2" && n="$5-$2-1" || n="$2"
  printf '{"ID":"%s","Names":"%s","Image":"%s","State":"%s","Status":"%s","Ports":"%s","Labels":"%s"}\n' "$(id "$1")" "$n" "$3" "$st" "$s" "$4" "$l"
}
name() { case "$1" in 4*) echo web;; 3*) echo api;; 2*) echo worker;; 5*) echo db;; 6*) echo cache;; 7*) echo grafana;; 8*) echo prometheus;; 9*) echo old-backup;; esac; }
case "$1" in
  version) echo ok;;
  ps)
    row 3 api registry.example.com/shop-api:2.4.0 "127.0.0.1:3000->3000/tcp" shop "" "6 days (healthy)"; row 6 cache redis:8-alpine "6379/tcp" shop "" "3 weeks"
    row 5 db postgres:17 "127.0.0.1:5432->5432/tcp" shop "" "3 weeks (healthy)"; row 4 web nginx:1.29-alpine "0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp" shop "" "3 weeks"; row 2 worker registry.example.com/shop-api:2.4.0 "" shop "" "4 minutes (unhealthy)"
    row 7 grafana grafana/grafana:12.3 "127.0.0.1:3001->3000/tcp" "" "" "2 months"; row 8 prometheus prom/prometheus:v3.8 "127.0.0.1:9090->9090/tcp" "" "" "2 months"; row 9 old-backup alpine:3.22 "" "" "" "";;
  stats)
    while read -r d n; do case $n in api) c=14.20 m="286MiB / 1GiB";; web) c=1.10 m="48.3MiB / 7.75GiB";; worker) c=97.80 m="941MiB / 1GiB";; db) c=8.90 m="412MiB / 7.75GiB";; cache) c=0.60 m="96.1MiB / 7.75GiB";; grafana) c=0.40 m="131MiB / 7.75GiB";; *) c=1.90 m="214MiB / 7.75GiB";; esac
      printf '{"ID":"%s","CPUPerc":"%s%%","MemUsage":"%s"}\n' "$(id "$d" | cut -c1-12)" "$c" "$m"; done < "$S";;
  stop) n=$(name "$2"); grep -v " $n\$" "$S" > "$S.new"; mv "$S.new" "$S"; echo "$2";;
  start) echo "$(echo "$2" | cut -c1) $(name "$2")" >> "$S"; echo "$2";;
  restart) on "$(name "$2")" || exit 1; echo "$2";;
  logs)
    printf '2026-12-24 10:20:30 INFO  worker started, 4 queues\n2026-12-24 10:20:31 INFO  connected to redis at 10.0.0.6:6379\n2026-12-24 10:21:02 WARN  queue "emails" is 1204 jobs behind\n2026-12-24 10:21:40 ERROR job 88213 failed: connect ECONNREFUSED 10.0.0.12:587\n2026-12-24 10:21:40 INFO  retry 1 of 5 in 30s\n2026-12-24 10:22:10 ERROR job 88213 failed: connect ECONNREFUSED 10.0.0.12:587\n'
    for a in "$@"; do last=$a; done; [ "$(name "$last")" = worker ] && while sleep 2; do date '+%Y-%m-%d %H:%M:%S INFO  heartbeat'; done;;
  exec) PS1='root@container:/app# ' exec /bin/sh -i;;
  *) echo "unknown command: $1" >&2; exit 1;;
esac
