# webdesk: one self-contained image. Apache guacd (RDP/VNC) + the Node gateway (UI, auth, plugins).
# guacd listens on loopback only; the gateway is the one public port.
FROM guacamole/guacd:1.6.0
ARG WEBDESK_REVISION=dev

USER root
RUN apk add --no-cache nodejs npm tini tmux util-linux-misc sudo git openssh-client bash curl ca-certificates \
    libstdc++ libgcc ripgrep \
 && mkdir -p /app /data/plugins /workspaces /tools \
 && chown -R guacd:guacd /data && chmod 700 /data \
 # Agents run as their own user, with their own volume, and cannot read /data.
 && adduser -D -h /workspaces -s /bin/bash webdesk-ws \
 && chown webdesk-ws:webdesk-ws /workspaces && chmod 711 /workspaces
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# Agent CLIs and Chromium are add-ons: downloaded on first use into the /tools volume (docker/tools.sh).
COPY server ./server
COPY public ./public
COPY plugins ./plugins
COPY docker/start.sh /usr/local/bin/webdesk-start
COPY docker/tools.sh /usr/local/sbin/webdesk-tools
RUN chown root:root /usr/local/sbin/webdesk-tools && chmod 0755 /usr/local/sbin/webdesk-tools /usr/local/bin/webdesk-start /app/plugins/workspace/ws-run.sh /app/plugins/browser/browser-run.sh && find server plugins -name '*.test.js' -delete \
 # The gateway may start exactly one program as webdesk-ws, keeping only these variables.
 && printf '%s\n' \
    'Defaults:guacd !requiretty' \
    'Defaults!/app/plugins/workspace/ws-run.sh env_keep="WEBDESK_MCP_URL WEBDESK_MCP_TOKEN ANTHROPIC_API_KEY OPENAI_API_KEY WEBDESK_WS_ROOT LANG PATH"' \
    'guacd ALL=(webdesk-ws) NOPASSWD: /app/plugins/workspace/ws-run.sh' \
    'Defaults!/app/plugins/browser/browser-run.sh env_keep="WEBDESK_WS_ROOT LANG PATH"' \
    'guacd ALL=(webdesk-ws) NOPASSWD: /app/plugins/browser/browser-run.sh' \
    'Defaults!/usr/local/sbin/webdesk-tools env_keep="WEBDESK_TOOLS"' \
    'guacd ALL=(root) NOPASSWD: /usr/local/sbin/webdesk-tools' > /etc/sudoers.d/webdesk && chmod 440 /etc/sudoers.d/webdesk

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
    WEBDESK_TOOLS=/tools \
    WEBDESK_TOOLS_SCRIPT=/usr/local/sbin/webdesk-tools \
    WEBDESK_TOOLS_SUDO=1 \
    PATH=/tools/bin:/tools/npm/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    USE_BUILTIN_RIPGREP=0 \
    WEBDESK_REVISION=$WEBDESK_REVISION \
    NODE_ENV=production
USER guacd
VOLUME /data /workspaces /tools
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/auth/methods >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/webdesk-start"]
