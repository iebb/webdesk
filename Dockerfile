# webdesk: one self-contained image. Apache guacd (RDP/VNC/SSH) + the Node gateway (UI, auth,
# UU / RustDesk / guacd adapters). guacd listens on loopback only; the gateway is the one port.
FROM guacamole/guacd:1.6.0

USER root
RUN apk add --no-cache nodejs npm tini \
 && mkdir -p /app /data/plugins && chown -R guacd:guacd /data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && apk del npm
COPY server ./server
COPY public ./public
COPY plugins ./plugins
COPY docker/start.sh /usr/local/bin/webdesk-start
RUN chmod 0755 /usr/local/bin/webdesk-start && find server plugins -name '*.test.js' -delete && mkdir -p /data/plugins

ENV WEBREMOTE_DATA_DIR=/data \
    WEBREMOTE_BIND=0.0.0.0 \
    WEBREMOTE_PORT=8080 \
    GUACD_HOST=127.0.0.1 \
    GUACD_PORT=4822 \
    NODE_ENV=production
USER guacd
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/auth/methods >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/webdesk-start"]
