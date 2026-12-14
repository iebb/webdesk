#!/bin/sh
# webdesk sandbox users. Runs as root through one fixed sudo rule. Every agent workspace and every
# headless browser gets its own unprivileged OS user (group wdsand), so one user's agent or browser
# cannot read another's files, tokens, /proc/<pid>/environ or tmux sessions.
#   sandbox.sh user <ws|br> <id>     ensure the user and its home exist; prints the user name
#   sandbox.sh wipe br <id>          delete a browser profile
set -eu
cmd="${1:-}"; kind="${2:-}"; id="${3:-}"
case "$id" in *[!A-Za-z0-9_-]*|"") echo "bad id" >&2; exit 2;; esac
[ "${#id}" -le 64 ] || { echo "bad id" >&2; exit 2; }
case "$kind" in
  ws) dir="/workspaces/$id" ;;
  br) dir="/workspaces/browsers/$id" ;;
  *) echo "bad kind" >&2; exit 2 ;;
esac
name="wd$(printf '%s:%s' "$kind" "$id" | sha256sum | cut -c1-14)"
case "$cmd" in
  user)
    if ! id -u "$name" >/dev/null 2>&1; then
      adduser -D -H -s /bin/bash -G wdsand -h "$dir" "$name" >/dev/null 2>&1 || id -u "$name" >/dev/null
    fi
    mkdir -p /workspaces/browsers && chown root:root /workspaces /workspaces/browsers && chmod 711 /workspaces /workspaces/browsers
    [ -L "$dir" ] && { echo "refusing symlink" >&2; exit 1; }
    mkdir -p "$dir"
    # After a container is recreated the user may come back with another uid: re-own its files.
    [ "$(stat -c %u "$dir")" = "$(id -u "$name")" ] || chown -R -h "$name:wdsand" "$dir"
    chmod 700 "$dir"
    echo "$name" ;;
  wipe)
    [ "$kind" = br ] || exit 2
    [ -L "$dir" ] || rm -rf "$dir"
    id -u "$name" >/dev/null 2>&1 && deluser "$name" >/dev/null 2>&1 || true ;;
  *) echo "usage" >&2; exit 2 ;;
esac
