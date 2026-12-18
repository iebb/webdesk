# webdesk: one self-contained image. Apache guacd (RDP/VNC) + the Node gateway (UI, auth, plugins).
# guacd listens on loopback only; the gateway is the one public port.
# Node from the official image (Alpine's own package is too old). Node 24 needs a newer C++ runtime than the
# guacd base (Alpine 3.18) has, so node gets its own copy; guacd keeps the system one.
FROM node:24-alpine AS node
RUN apk add --no-cache patchelf && mkdir -p /out/lib && cp /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /out/lib/ \
 && cp /usr/local/bin/node /out/node && patchelf --set-rpath /usr/local/lib/node-runtime /out/node

FROM guacamole/guacd:1.6.0
ARG WEBDESK_REVISION=dev

USER root
COPY --from=node /out/lib/ /usr/local/lib/node-runtime/
COPY --from=node /out/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && node -v \
 && apk add --no-cache tini su-exec tmux util-linux-misc sudo git openssh-client bash curl ca-certificates coreutils \
    libstdc++ libgcc ripgrep \
 && mkdir -p /app /data/plugins /workspaces /tools \
 && chown -R guacd:guacd /data && chmod 700 /data \
 # guacd (RDP/VNC protocol code) runs as its own user: it cannot read /data even if it is exploited
 # or driven by someone who reaches its loopback port.
 && adduser -D -H -s /sbin/nologin guacproc \
 # Each agent workspace and headless browser runs as its own user in group wdsand (docker/sandbox.sh).
 && addgroup -S wdsand \
 && chown root:root /workspaces && chmod 711 /workspaces
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# Agent CLIs and Chromium are add-ons: downloaded on first use into the /tools volume (docker/tools.sh).
COPY server ./server
COPY public ./public
COPY plugins ./plugins
COPY docker/start.sh /usr/local/bin/webdesk-start
COPY docker/tools.sh /usr/local/sbin/webdesk-tools
COPY docker/sandbox.sh /usr/local/sbin/webdesk-sandbox
RUN chown root:root /usr/local/sbin/webdesk-tools /usr/local/sbin/webdesk-sandbox && chmod 0755 /usr/local/sbin/webdesk-tools /usr/local/sbin/webdesk-sandbox /usr/local/bin/webdesk-start /app/plugins/workspace/ws-run.sh /app/plugins/browser/browser-run.sh && find server plugins -name '*.test.js' -delete \
 # The gateway may start the two runners as sandbox users (group wdsand), keeping only these variables.
 && printf '%s\n' \
    'Defaults:guacd !requiretty' \
    'Defaults!/app/plugins/workspace/ws-run.sh env_keep="WEBDESK_MCP_URL WEBDESK_MCP_TOKEN ANTHROPIC_API_KEY OPENAI_API_KEY WEBDESK_WS_ROOT LANG PATH"' \
    'guacd ALL=(%wdsand) NOPASSWD: /app/plugins/workspace/ws-run.sh' \
    'Defaults!/app/plugins/browser/browser-run.sh env_keep="WEBDESK_WS_ROOT WEBDESK_CHROME LANG PATH", closefrom_override' \
    'guacd ALL=(%wdsand) NOPASSWD: /app/plugins/browser/browser-run.sh' \
    'guacd ALL=(root) NOPASSWD: /usr/local/sbin/webdesk-tools, /usr/local/sbin/webdesk-sandbox' > /etc/sudoers.d/webdesk && chmod 440 /etc/sudoers.d/webdesk

ENV WEBREMOTE_DATA_DIR=/data \
    WEBREMOTE_BIND=0.0.0.0 \
    WEBREMOTE_PORT=8080 \
    GUACD_HOST=127.0.0.1 \
    GUACD_PORT=4822 \
    WEBDESK_SANDBOX=/usr/local/sbin/webdesk-sandbox \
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
# Starts as root only to drop into the two service users (docker/start.sh).
VOLUME /data /workspaces /tools
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/auth/methods >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/webdesk-start"]
