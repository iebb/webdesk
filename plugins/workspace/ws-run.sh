#!/bin/sh
# webdesk workspace launcher. In the container each workspace runs as its own unprivileged sandbox
# user (docker/sandbox.sh, fixed sudo rule), so agents cannot read the gateway's /data (master key, tokens, other users' secrets).
#   ws-run attach <workspace-id> <agent>      attach to (or start) the workspace's tmux session
#   ws-run resize <workspace-id> <cols> <rows>
#   ws-run stop <workspace-id>                 stop a running one-turn `run`
#   ws-run end <workspace-id>                  stop everything that runs in the workspace
#   ws-run status <workspace-id> <claude|codex>   is the CLI signed in here? prints signed-in|signed-out
#   ws-run signout <workspace-id> <claude|codex>  forget the CLI login stored in this workspace
#   ws-run run <workspace-id> <claude|codex> <prompt> [resume-id]   one non-interactive turn, JSON lines on stdout
# Environment from the gateway: WEBDESK_MCP_URL, WEBDESK_MCP_TOKEN, ANTHROPIC_API_KEY, OPENAI_API_KEY, WEBDESK_WS_ROOT
set -eu
root="${WEBDESK_WS_ROOT:-/workspaces}"
cmd="$1"; id="$2"
case "$id" in *[!A-Za-z0-9_-]*|"") echo "bad workspace id" >&2; exit 2;; esac
home="$root/$id"
sess="ws-$id"

# The gateway cannot signal sudo'd processes; it asks the sandbox user to stop its own run instead.
if [ "$cmd" = stop ] || [ "$cmd" = end ]; then
  if [ "$cmd" = end ]; then for s in "$sess" "$sess-login"; do tmux kill-session -t "=$s" 2>/dev/null || true; done; fi
  pid="$(cat "$home/.webdesk-run.pid" 2>/dev/null || true)"
  case "$pid" in *[!0-9]*|"") exit 0;; esac
  kill -TERM "$pid" 2>/dev/null || true; rm -f "$home/.webdesk-run.pid"; exit 0
fi
# Subscription logins live in the workspace home (Claude Code: ~/.claude/.credentials.json or the
# oauthAccount in ~/.claude.json; Codex: ~/.codex/auth.json). Only presence is reported, never content.
if [ "$cmd" = status ] || [ "$cmd" = signout ]; then
  case "${3:-}" in
    claude) files="$home/.claude/.credentials.json" ;;
    codex)  files="$home/.codex/auth.json" ;;
    *) echo "bad agent" >&2; exit 2 ;;
  esac
  if [ "$cmd" = signout ]; then
    rm -f "$files"
    [ "$3" = claude ] && [ -f "$home/.claude.json" ] && command -v python3 >/dev/null 2>&1 && python3 -I -c 'import json,sys;p=sys.argv[1];d=json.load(open(p));d.pop("oauthAccount",None);json.dump(d,open(p,"w"))' "$home/.claude.json" 2>/dev/null
    tmux kill-session -t "$sess-login" 2>/dev/null || true
    echo signed-out; exit 0
  fi
  if [ -s "$files" ] || { [ "$3" = claude ] && grep -q '"oauthAccount"' "$home/.claude.json" 2>/dev/null; }; then echo signed-in; else echo signed-out; fi
  exit 0
fi
if [ "$cmd" = resize ]; then
  tmux resize-window -t "$sess" -x "$3" -y "$4" 2>/dev/null || true
  exit 0
fi
case "$cmd" in attach|run) ;; *) echo "usage" >&2; exit 2;; esac
agent="${3:-shell}"

mkdir -p "$home/project" "$home/.config/opencode" "$home/.codex"
chmod 700 "$home"
export PATH="${WEBDESK_TOOLS:-/tools}/bin:${WEBDESK_TOOLS:-/tools}/npm/bin:$PATH"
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

# One assistant turn using the agent CLI's own login in this workspace (no TTY, JSON lines out).
# Only webdesk's MCP tools are allowed; everything else the CLI would do on this server is refused.
if [ "$cmd" = run ]; then
  prompt="${4:-}"; resume="${5:-}"
  case "$resume" in *[!A-Za-z0-9_-]*) echo "bad session id" >&2; exit 2;; esac
  case "$agent" in
    claude)
      set -- claude -p --output-format stream-json --verbose --mcp-config "$home/.webdesk-mcp.json" --allowedTools mcp__webdesk
      [ -n "$resume" ] && set -- "$@" --resume "$resume"
      set -- "$@" -- "$prompt" ;;
    codex)
      if [ -n "$resume" ]; then set -- codex exec resume --json --skip-git-repo-check -- "$resume" "$prompt"
      else set -- codex exec --json --skip-git-repo-check -- "$prompt"; fi ;;
    *) echo "unsupported agent" >&2; exit 2 ;;
  esac
  command -v "$1" >/dev/null 2>&1 || { echo "[webdesk] '$1' is not installed on this server." >&2; exit 127; }
  echo $$ > "$home/.webdesk-run.pid"
  exec "$@" </dev/null
fi

case "$agent" in
  claude)   run="claude --mcp-config $home/.webdesk-mcp.json" ;;
  codex)    run="codex" ;;
  opencode) run="opencode" ;;
  # Sign-in sessions for the assistant: Claude Code asks to log in on first start (choose your
  # Claude subscription); Codex uses the device-code flow, which works from a remote browser.
  claude-login) run="claude" ;;
  codex-login)  run="codex login --device-auth" ;;
  *)        run="${SHELL:-/bin/sh} -l" ;;
esac
first="$(printf '%s' "$run" | cut -d' ' -f1)"
if [ "$agent" != shell ] && ! command -v "$first" >/dev/null 2>&1; then
  echo "[webdesk] '$first' is not installed on this server; starting a shell instead."
  run="${SHELL:-/bin/sh} -l"
fi
# When the agent exits, keep a shell in the same session.
inner="$run; echo; echo '[webdesk] agent exited — you are in a shell; type exit to end the session.'; exec ${SHELL:-/bin/sh} -l"
case "$agent" in *-login)
  inner="$run; echo; echo '[webdesk] Sign-in finished. You can close this tab and go back to Settings.'; exec ${SHELL:-/bin/sh} -l"
  sess="$sess-login"; tmux kill-session -t "$sess" 2>/dev/null || true ;;
esac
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
