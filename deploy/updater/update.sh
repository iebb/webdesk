#!/bin/sh
# webdesk host-side updater. Runs as root on the host (systemd), never inside the container.
#   update.sh check    fetch the repo, write outbox/available.json (latest commit + changes)
#   update.sh apply    handle inbox/request.json: build the requested commit, restart, health-check,
#                      roll back to the previous image if the new one does not come up healthy.
# The container can only write inbox/ (one small JSON file); results go to outbox/, which the
# container mounts read-only. Only commits from REPO_URL can ever be deployed, and only once their tests
# have passed on GitHub. Optional settings in updater.conf:
#   CI_CHECK=test      name of the check that must pass (default: test); CI_CHECK= turns this off
#   CI_API=https://…   API address of the repository (default: worked out from a github.com REPO_URL)
set -eu
DIR="${WEBDESK_DIR:-/opt/webdesk}"
. "$DIR/updater.conf"                      # REPO_URL, BRANCH
CI_CHECK="${CI_CHECK-test}"
slug="$(printf %s "$REPO_URL" | sed -n 's#^https://github\.com/\([A-Za-z0-9._-]*/[A-Za-z0-9._-]*\)$#\1#p' | sed 's/\.git$//')"
CI_API="${CI_API:-${slug:+https://api.github.com/repos/$slug}}"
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

# passed | failed | pending | none (no such check yet) | unreachable
ci_state() {
  r="$(curl -fsS -m 20 -H 'Accept: application/vnd.github+json' "$CI_API/commits/$1/check-runs?check_name=$CI_CHECK" 2>/dev/null)" || { echo unreachable; return; }
  r="$(printf %s "$r" | tr -d ' \n\r\t')"
  case "$r" in *'"total_count":0,'*) echo none; return ;; *'"total_count":'*) ;; *) echo unreachable; return ;; esac
  states="$(printf %s "$r" | grep -oE '"status":"[a-z_]+"' | sort -u)"
  results="$(printf %s "$r" | grep -oE '"conclusion":("[a-z_]+"|null)' | sort -u)"
  if [ "$states" != '"status":"completed"' ]; then echo pending
  elif [ "$results" = '"conclusion":"success"' ]; then echo passed
  else echo failed; fi
}

# Wait (up to 15 minutes) for the commit's tests; anything but a pass stops the update.
require_ci() {
  [ -n "$CI_CHECK" ] || return 0
  [ -n "$CI_API" ] || { status error "Cannot check tests for this repository. Set CI_API, or CI_CHECK= to skip, in updater.conf"; exit 1; }
  n=0
  while :; do
    c="$(ci_state "$1")"
    case "$c" in
      passed) log "tests passed for $2"; return 0 ;;
      failed) status error "Tests failed for $2, so it was not installed"; log "tests failed for $2"; exit 1 ;;
    esac
    n=$((n + 1))
    if [ "$n" -gt 30 ]; then status error "No passing tests found for $2 ($c), so it was not installed"; log "gave up waiting for tests of $2: $c"; exit 1; fi
    status running "Waiting for the tests of $2"; sleep 30
  done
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
  short="$(git -C "$REPO" rev-parse --short "$sha")"
  require_ci "$sha" "$short"
  rm -rf "$DIR/build" && mkdir -p "$DIR/build" && git -C "$REPO" archive "$sha" | tar -x -C "$DIR/build"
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
