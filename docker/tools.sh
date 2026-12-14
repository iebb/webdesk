#!/bin/sh
# webdesk add-on installer. Runs as root through one fixed sudo rule; the gateway can only ask for
# the names below. Everything goes into the /tools volume (root-owned, read-only for agents), so
# downloads survive image updates and agents can run the tools but not modify them.
#   tools.sh install|remove <claude-code|codex|opencode|chromium>
set -eu
T="${WEBDESK_TOOLS:-/tools}"
cmd="${1:-}"; id="${2:-}"
case "$cmd" in install|remove) ;; *) echo "usage: tools.sh install|remove <id>" >&2; exit 2;; esac
case "$id" in
  claude-code) pkg=@anthropic-ai/claude-code ;;
  codex)       pkg=@openai/codex ;;
  opencode)    pkg=opencode-ai ;;
  chromium)    pkg= ;;
  *) echo "unknown add-on" >&2; exit 2 ;;
esac
umask 022
mkdir -p "$T/bin"
export HOME=/tmp/webdesk-tools-home npm_config_cache=/tmp/webdesk-npm-cache
mkdir -p "$HOME"
# Downloads get three attempts: registries and mirrors drop connections now and then.
retry() { n=1; until "$@"; do [ $n -ge 3 ] && return 1; echo "retrying ($n)…"; n=$((n+1)); sleep 5; done; }

if [ "$id" = chromium ]; then
  if [ "$cmd" = remove ]; then rm -rf "$T/alpine" "$T/bin/chromium"; echo "removed"; exit 0; fi
  # A private Alpine root under /tools: same musl as the image, so the binaries run from there.
  echo "Downloading Chromium and fonts…"
  retry apk add --root "$T/alpine" --initdb --no-scripts --no-cache --keys-dir /etc/apk/keys \
    --repositories-file /etc/apk/repositories --arch "$(apk --print-arch)" chromium font-noto font-noto-cjk
  mkdir -p "$T/alpine/etc/webdesk"
  cat > "$T/alpine/etc/webdesk/fonts.conf" <<XML
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig><dir>$T/alpine/usr/share/fonts</dir><cachedir>/tmp/webdesk-fontconfig</cachedir></fontconfig>
XML
  cat > "$T/bin/chromium" <<SH
#!/bin/sh
export LD_LIBRARY_PATH="$T/alpine/usr/lib:$T/alpine/lib\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$T/alpine/etc/webdesk/fonts.conf"
exec "$T/alpine/usr/lib/chromium/chromium" "\$@"
SH
  chmod 755 "$T/bin/chromium"
  "$T/bin/chromium" --version
  exit 0
fi

if [ "$cmd" = remove ]; then npm rm -g --prefix "$T/npm" "$pkg"; echo "removed"; exit 0; fi
echo "Downloading $pkg…"
retry npm i -g --prefix "$T/npm" --fetch-retries=5 --fetch-retry-mintimeout=5000 --foreground-scripts --no-audit --no-fund --loglevel=error "$pkg"
rm -rf "$npm_config_cache"
# Some CLIs ship a native binary that the install script fetches; make sure the commands start.
ok=0
for b in "$T/npm/bin/"*; do [ -x "$b" ] || continue; if timeout 30 "$b" --version >/dev/null 2>&1; then ok=1; fi; done
[ "$ok" = 1 ] || { echo "installed, but the command does not start on this server" >&2; exit 1; }
echo "installed"
