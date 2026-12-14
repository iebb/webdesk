#!/bin/sh
# webdesk host-side updater. Runs as root on the host (systemd), never inside the container.
#   update.sh check    fetch the repo, write outbox/available.json (latest commit + changes)
#   update.sh apply    handle inbox/request.json: build the requested commit, restart, health-check,
#                      roll back to the previous image if the new one does not come up healthy.
# The container can only write inbox/ (one small JSON file); results go to outbox/, which the
# container mounts read-only. Only commits from REPO_URL can ever be deployed.
set -eu
DIR="${WEBDESK_DIR:-/opt/webdesk}"
. "$DIR/updater.conf"                      # REPO_URL, BRANCH
REPO="$DIR/repo" IN="$DIR/updates/inbox" OUT="$DIR/updates/outbox"
mkdir -p "$OUT"; chmod 755 "$OUT"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$OUT/log.txt" >&2; tail -n 200 "$OUT/log.txt" > "$OUT/log.tmp" && mv "$OUT/log.tmp" "$OUT/log.txt"; }
status() { printf '{"state":"%s","message":"%s","at":"%s"}\n' "$1" "$(printf %s "$2" | tr -d '"\\\n' | cut -c1-300)" "$(date -u +%FT%TZ)" > "$OUT/status.tmp"; mv "$OUT/status.tmp" "$OUT/status.json"; }
current() { docker inspect -f '{{ index .Config.Labels "org.webdesk.revision" }}' webdesk:local 2>/dev/null || true; }

fetch() {
  if [ ! -d "$REPO/.git" ]; then git clone --quiet --no-checkout --filter=blob:none "$REPO_URL" "$REPO"; fi
  git -C "$REPO" remote set-url origin "$REPO_URL"
  git -C "$REPO" fetch --quiet --prune origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
}

check() {
  fetch || { status error "Cannot reach $REPO_URL"; exit 1; }
  latest="$(git -C "$REPO" rev-parse "origin/$BRANCH")"
  cur="$(current)"
  { printf '{"latest":"%s","current":"%s","branch":"%s","checked":"%s","changes":[' "$latest" "$cur" "$BRANCH" "$(date -u +%FT%TZ)"
    if [ -n "$cur" ] && git -C "$REPO" cat-file -e "$cur^{commit}" 2>/dev/null; then range="$cur..$latest"; else range="-20 $latest"; fi
    # shellcheck disable=SC2086
    git -C "$REPO" log --format='%h%x09%s' $range -- 2>/dev/null | head -50 | tr -d '"\\' | awk -F'\t' 'BEGIN{n=0}{printf "%s{\"id\":\"%s\",\"subject\":\"%s\"}", (n++?",":""), $1, substr($2,1,160)}'
    printf ']}\n'; } > "$OUT/available.tmp"
  mv "$OUT/available.tmp" "$OUT/available.json"
  # A successful check clears an earlier "cannot reach" error.
  grep -q '"state":"error","message":"Cannot reach' "$OUT/status.json" 2>/dev/null && status idle "" || true
}

apply() {
  req="$IN/request.json"
  [ -f "$req" ] && [ ! -L "$req" ] || exit 0
  ref="$(head -c 512 "$req" | sed -n 's/.*"ref" *: *"\([A-Za-z0-9._\/-]\{1,80\}\)".*/\1/p')"
  rm -f "$req"
  [ -n "$ref" ] || { status error "Invalid update request"; exit 1; }
  status running "Fetching $ref"; log "update requested: $ref"
  fetch || { status error "Cannot reach $REPO_URL"; exit 1; }
  [ "$ref" = latest ] && ref="origin/$BRANCH"
  # Only commits on the configured branch of the configured repository.
  sha="$(git -C "$REPO" rev-parse --verify --quiet "$ref^{commit}")" || { status error "Unknown version $ref"; exit 1; }
  git -C "$REPO" merge-base --is-ancestor "$sha" "origin/$BRANCH" || { status error "Version is not on $BRANCH"; exit 1; }
  rm -rf "$DIR/build" && mkdir -p "$DIR/build" && git -C "$REPO" archive "$sha" | tar -x -C "$DIR/build"
  short="$(git -C "$REPO" rev-parse --short "$sha")"
  status running "Building $short"; log "building $short"
  docker image inspect webdesk:local >/dev/null 2>&1 && docker tag webdesk:local webdesk:previous
  if ! docker build --quiet --label "org.webdesk.revision=$sha" --build-arg "WEBDESK_REVISION=$short" -t webdesk:local "$DIR/build" >>"$OUT/log.txt" 2>&1; then
    status error "Build failed for $short (still running the previous version)"; log "build failed"; exit 1
  fi
  status running "Restarting on $short"; log "restarting"
  ( cd "$DIR" && docker compose up -d --no-build webdesk ) >>"$OUT/log.txt" 2>&1
  for i in $(seq 1 30); do
    h="$(docker inspect -f '{{.State.Health.Status}}' webdesk-webdesk-1 2>/dev/null || echo none)"
    [ "$h" = healthy ] && { status done "Updated to $short"; log "healthy on $short"; check || true; exit 0; }
    sleep 5
  done
  log "not healthy after update; rolling back"
  if docker image inspect webdesk:previous >/dev/null 2>&1; then
    docker tag webdesk:previous webdesk:local && ( cd "$DIR" && docker compose up -d --no-build webdesk ) >>"$OUT/log.txt" 2>&1
  fi
  status error "$short did not start; rolled back to the previous version"; exit 1
}

case "${1:-}" in check) check ;; apply) apply ;; *) echo "usage: update.sh check|apply" >&2; exit 2 ;; esac
