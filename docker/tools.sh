#!/bin/sh
# webdesk add-on installer. Runs as root through one fixed sudo rule; the gateway can only ask for
# the names below. Everything goes into the /tools volume (root-owned, read-only for agents), so
# downloads survive image updates and agents can run the tools but not modify them.
#   tools.sh install|remove <claude-code|codex|opencode|chromium>
set -eu
# Always /tools when run as root (the caller cannot redirect it); a path of your choice otherwise.
if [ "$(id -u)" = 0 ]; then T=/tools; else T="${WEBDESK_TOOLS:-/tools}"; fi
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
# A private, fresh HOME and cache: nothing in a shared /tmp can feed npm a config or registry.
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
export HOME="$work/home" npm_config_cache="$work/cache" npm_config_userconfig=/dev/null npm_config_globalconfig=/dev/null npm_config_registry=https://registry.npmjs.org/
mkdir -p "$HOME"
# Downloads get three attempts: registries and mirrors drop connections now and then.
# Never run downloaded code (install scripts, version checks) as root: as root, use nobody.
U=""; if [ "$(id -u)" = 0 ] && command -v su-exec >/dev/null 2>&1; then U="su-exec nobody"; chown nobody "$work" "$HOME"; fi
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
<fontconfig><dir>$T/alpine/usr/share/fonts</dir><cachedir prefix="xdg">fontconfig</cachedir></fontconfig>
XML
  cat > "$T/bin/chromium" <<SH
#!/bin/sh
export LD_LIBRARY_PATH="$T/alpine/usr/lib:$T/alpine/lib\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$T/alpine/etc/webdesk/fonts.conf"
exec "$T/alpine/usr/lib/chromium/chromium" "\$@"
SH
  chmod 755 "$T/bin/chromium"
  $U "$T/bin/chromium" --version
  exit 0
fi

# npm works on a private copy of /tools/npm as an unprivileged user; root then swaps it in, root-owned.
mkdir -p "$T/npm"; cp -a "$T/npm" "$work/npm"; [ -z "$U" ] || chown -R nobody "$work/npm"
if [ "$cmd" = remove ]; then $U npm rm -g --prefix "$work/npm" "$pkg"
else
  echo "Downloading $pkg…"
  retry $U npm i -g --prefix "$work/npm" --fetch-retries=5 --fetch-retry-mintimeout=5000 --foreground-scripts --no-audit --no-fund --loglevel=error "$pkg"
fi
chown -R -h root:root "$work/npm"; chmod -R go-w "$work/npm"
rm -rf "$T/npm.old"; mv "$T/npm" "$T/npm.old"; mv "$work/npm" "$T/npm"; rm -rf "$T/npm.old"
[ "$cmd" = remove ] && { echo "removed"; exit 0; }
# Some CLIs ship a native binary that the install script fetches; make sure the commands start.
ok=0
for b in "$T/npm/bin/"*; do [ -x "$b" ] || continue; if timeout 30 $U "$b" --version >/dev/null 2>&1; then ok=1; fi; done
[ "$ok" = 1 ] || { echo "installed, but the command does not start on this server" >&2; exit 1; }
echo "installed"
