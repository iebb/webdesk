# webdesk: one self-contained image. Apache guacd (RDP/VNC) + the Node gateway (UI, auth, plugins).
# guacd listens on loopback only; the gateway is the one public port.
FROM guacamole/guacd:1.6.0

# Agent CLIs preinstalled for the workspace plugin (space-separated npm packages; empty = none).
ARG AGENT_PACKAGES="@anthropic-ai/claude-code @openai/codex opencode-ai"

USER root
RUN apk add --no-cache nodejs npm tini tmux util-linux-misc sudo git openssh-client bash curl ca-certificates \
    libstdc++ libgcc ripgrep chromium font-noto font-noto-cjk \
 && mkdir -p /app /data/plugins /workspaces \
 && chown -R guacd:guacd /data && chmod 700 /data \
 # Agents run as their own user, with their own volume, and cannot read /data.
 && adduser -D -h /workspaces -s /bin/bash webdesk-ws \
 && chown webdesk-ws:webdesk-ws /workspaces && chmod 711 /workspaces
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# Agent CLIs: run their install scripts (they fetch native binaries), then make sure every declared
# command is linked onto PATH and actually starts; a CLI that can't run here is removed, not left broken.
RUN if [ -n "$AGENT_PACKAGES" ]; then \
      npm i -g --foreground-scripts --no-audit --no-fund $AGENT_PACKAGES || true; \
      for pkg in $AGENT_PACKAGES; do \
        dir="$(npm root -g)/$pkg"; [ -f "$dir/package.json" ] || continue; \
        node -e 'const p=require(process.argv[1]);const b=typeof p.bin==="string"?{[p.name.split("/").pop()]:p.bin}:(p.bin||{});for(const[k,v]of Object.entries(b))console.log(k+" "+v)' "$dir/package.json" | \
        while read -r name rel; do chmod +x "$dir/$rel" 2>/dev/null; ln -sf "$dir/$rel" "/usr/local/bin/$name"; \
          if timeout 20 "/usr/local/bin/$name" --version >/dev/null 2>&1; then echo "agent CLI ok: $name"; else echo "agent CLI unusable, removed: $name"; rm -f "/usr/local/bin/$name"; fi; done; \
      done; npm cache clean --force; fi
COPY server ./server
COPY public ./public
COPY plugins ./plugins
COPY docker/start.sh /usr/local/bin/webdesk-start
RUN chmod 0755 /usr/local/bin/webdesk-start /app/plugins/workspace/ws-run.sh /app/plugins/browser/browser-run.sh && find server plugins -name '*.test.js' -delete \
 # The gateway may start exactly one program as webdesk-ws, keeping only these variables.
 && printf '%s\n' \
    'Defaults:guacd !requiretty' \
    'Defaults!/app/plugins/workspace/ws-run.sh env_keep="WEBDESK_MCP_URL WEBDESK_MCP_TOKEN ANTHROPIC_API_KEY OPENAI_API_KEY WEBDESK_WS_ROOT LANG PATH"' \
    'guacd ALL=(webdesk-ws) NOPASSWD:SETENV: /app/plugins/workspace/ws-run.sh' \
    'Defaults!/app/plugins/browser/browser-run.sh env_keep="WEBDESK_WS_ROOT LANG PATH"' \
    'guacd ALL=(webdesk-ws) NOPASSWD: /app/plugins/browser/browser-run.sh' > /etc/sudoers.d/webdesk && chmod 440 /etc/sudoers.d/webdesk

ENV WEBREMOTE_DATA_DIR=/data \
    WEBREMOTE_BIND=0.0.0.0 \
    WEBREMOTE_PORT=8080 \
    GUACD_HOST=127.0.0.1 \
    GUACD_PORT=4822 \
    WEBDESK_WS_USER=webdesk-ws \
    WEBDESK_WS_ROOT=/workspaces \
    WEBDESK_WS_RUNNER=/app/plugins/workspace/ws-run.sh \
    WEBDESK_BROWSER_RUNNER=/app/plugins/browser/browser-run.sh \
    WEBDESK_BROWSER_NO_SANDBOX=1 \
    USE_BUILTIN_RIPGREP=0 \
    NODE_ENV=production
USER guacd
VOLUME /data /workspaces
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/auth/methods >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/webdesk-start"]
