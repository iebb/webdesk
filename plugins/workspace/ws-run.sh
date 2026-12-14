#!/bin/sh
# webdesk workspace launcher. In the container it runs as the unprivileged `webdesk-ws` user (via a
# fixed sudo rule), so agents cannot read the gateway's /data (master key, tokens, other users' secrets).
#   ws-run attach <workspace-id> <agent>      attach to (or start) the workspace's tmux session
#   ws-run resize <workspace-id> <cols> <rows>
# Environment from the gateway: WEBDESK_MCP_URL, WEBDESK_MCP_TOKEN, ANTHROPIC_API_KEY, OPENAI_API_KEY, WEBDESK_WS_ROOT
set -eu
root="${WEBDESK_WS_ROOT:-/workspaces}"
cmd="$1"; id="$2"
case "$id" in *[!A-Za-z0-9_-]*|"") echo "bad workspace id" >&2; exit 2;; esac
home="$root/$id"
sess="ws-$id"

if [ "$cmd" = resize ]; then
  tmux resize-window -t "$sess" -x "$3" -y "$4" 2>/dev/null || true
  exit 0
fi
[ "$cmd" = attach ] || { echo "usage" >&2; exit 2; }
agent="${3:-shell}"

mkdir -p "$home/project" "$home/.config/opencode" "$home/.codex"
chmod 700 "$home"
export HOME="$home" TERM=xterm-256color LANG="${LANG:-C.UTF-8}"
cd "$home/project"

# Point every agent at webdesk's MCP server, so it can reach the connections this workspace allows.
if [ -n "${WEBDESK_MCP_TOKEN:-}" ]; then
  umask 077
  cat > "$home/.webdesk-mcp.json" <<JSON
{ "mcpServers": { "webdesk": { "type": "http", "url": "$WEBDESK_MCP_URL", "headers": { "Authorization": "Bearer $WEBDESK_MCP_TOKEN" } } } }
JSON
  cat > "$home/.codex/config.toml" <<TOML
[mcp_servers.webdesk]
url = "$WEBDESK_MCP_URL"
bearer_token_env_var = "WEBDESK_MCP_TOKEN"
TOML
  cat > "$home/.config/opencode/opencode.json" <<JSON
{ "\$schema": "https://opencode.ai/config.json", "mcp": { "webdesk": { "type": "remote", "url": "$WEBDESK_MCP_URL", "enabled": true, "headers": { "Authorization": "Bearer $WEBDESK_MCP_TOKEN" } } } }
JSON
  umask 022
fi

case "$agent" in
  claude)   run="claude --mcp-config $home/.webdesk-mcp.json" ;;
  codex)    run="codex" ;;
  opencode) run="opencode" ;;
  *)        run="${SHELL:-/bin/sh} -l" ;;
esac
first="$(printf '%s' "$run" | cut -d' ' -f1)"
if [ "$agent" != shell ] && ! command -v "$first" >/dev/null 2>&1; then
  echo "[webdesk] '$first' is not installed on this server; starting a shell instead."
  run="${SHELL:-/bin/sh} -l"
fi
# When the agent exits, keep a shell in the same session.
inner="$run; echo; echo '[webdesk] agent exited — you are in a shell; type exit to end the session.'; exec ${SHELL:-/bin/sh} -l"
if command -v tmux >/dev/null 2>&1; then
  set -- tmux new-session -A -s "$sess" -c "$home/project" "$inner"
else
  set -- sh -c "$inner"
fi
# Give the process a real terminal (util-linux or BSD `script`).
q() { printf "'%s' " "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
if script --version 2>/dev/null | grep -q util-linux; then
  line=""; for a in "$@"; do line="$line$(q "$a")"; done
  exec script -qfec "$line" /dev/null
elif command -v python3 >/dev/null 2>&1; then
  exec python3 -c 'import pty, sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)' "$@"
else
  exec script -q /dev/null "$@"
fi
