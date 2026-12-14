#!/bin/sh
# webdesk headless-browser launcher. In the container each browser runs as its own unprivileged
# sandbox user (docker/sandbox.sh, fixed sudo rule), so pages and the browser profile can't reach the gateway's /data.
#   browser-run.sh start <upstream-id> <width> <height> [nosandbox]
#        exec Chromium headless; the gateway speaks DevTools over fds 3 and 4 (no TCP port).
#   browser-run.sh wipe <upstream-id>     delete the profile (connection deleted)
#   browser-run.sh stop <upstream-id>     stop this browser's Chromium
# Every argument is validated here; nothing is passed through a shell.
set -eu
root="${WEBDESK_WS_ROOT:-/workspaces}"
cmd="${1:-}"; id="${2:-}"
case "$id" in *[!A-Za-z0-9_-]*|"") echo "bad browser id" >&2; exit 2;; esac
dir="$root/browsers/$id"

if [ "$cmd" = wipe ]; then rm -rf "$dir"; exit 0; fi
stop_old() {
  lock="$dir/SingletonLock"
  if [ -L "$lock" ]; then
    pid="$(readlink "$lock" | sed 's/.*-//')"
    case "$pid" in *[!0-9]*|"") ;; *)
      if [ -r "/proc/$pid/cmdline" ]; then args="$(tr '\0' ' ' < "/proc/$pid/cmdline")"; else args="$(ps -p "$pid" -o command= 2>/dev/null || true)"; fi
      case "$args" in *"--user-data-dir=$dir"*) kill "$pid" 2>/dev/null || true; sleep 1; kill -9 "$pid" 2>/dev/null || true;; esac
    esac
    rm -f "$lock" "$dir/SingletonSocket" "$dir/SingletonCookie"
  fi
}
# The gateway cannot signal sudo'd processes; it asks the sandbox user to stop its own browser.
if [ "$cmd" = stop ]; then stop_old; exit 0; fi
[ "$cmd" = start ] || { echo "usage: browser-run.sh start|wipe <id> …" >&2; exit 2; }
w="${3:-1280}"; h="${4:-800}"; nosb="${5:-}"
case "$w$h" in *[!0-9]*|"") echo "bad size" >&2; exit 2;; esac

chrome="${WEBDESK_CHROME:-}"
if [ -z "$chrome" ]; then
  for c in "${WEBDESK_TOOLS:-/tools}/bin/chromium" chromium chromium-browser google-chrome-stable google-chrome \
           "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
           "/Applications/Chromium.app/Contents/MacOS/Chromium"; do
    if [ -x "$c" ] || command -v "$c" >/dev/null 2>&1; then chrome="$c"; break; fi
  done
fi
[ -n "$chrome" ] || { echo "webdesk: Chromium is not installed on this server" >&2; exit 127; }

mkdir -p "$dir"
chmod 700 "$dir"
# A previous Chromium that outlived the gateway still holds the profile; stop it, or the new
# process would just hand its URL to the old one and exit.
stop_old

export HOME="$dir"
# DevTools over fds 3/4 (--remote-debugging-pipe): no TCP port that other local processes could use.
set -- --headless=new --remote-debugging-pipe \
  "--user-data-dir=$dir" --no-first-run --no-default-browser-check \
  "--window-size=$w,$h" --hide-scrollbars --mute-audio --disable-dev-shm-usage \
  --disable-background-networking --disable-component-update --disable-sync \
  --disable-default-apps --disable-extensions --disable-breakpad --disable-crash-reporter \
  --disable-features=Translate,MediaRouter,OptimizationHints,DialMediaRouteProvider \
  --password-store=basic --use-mock-keychain --metrics-recording-only \
  about:blank
# Docker usually has no user namespaces for Chromium's sandbox; the gateway asks for nosandbox
# when WEBDESK_BROWSER_NO_SANDBOX=1. Chromium also refuses to sandbox as root.
if [ "$nosb" = nosandbox ] || [ "$(id -u)" = 0 ]; then set -- --no-sandbox "$@"; fi
exec "$chrome" "$@"
