// webdesk gateway: static UI + JSON API + WebSocket sessions. Protocols come from plugins (plugins/host.js).
//   WEBREMOTE_PORT (8443), WEBREMOTE_BIND (127.0.0.1), WEBREMOTE_TLS_CERT / WEBREMOTE_TLS_KEY (PEM paths)
// Put it behind a TLS reverse proxy (X-Forwarded-Proto/Host), or give it the cert directly.
// This file only wires the parts together; docs/ARCHITECTURE.md says what lives where.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import * as agents from './agents/agents.js';
import * as auth from './auth/sessions.js';
import { googleRoute } from './auth/google.js';
import { bootstrap } from './auth/invites.js';
import { originOf } from './auth/origin.js';
import * as plugins from './plugins/host.js';
import { api } from './api/index.js';
import { signInApi } from './api/sign-in.js';
import { ctxFor, resolveConnection } from './core/connections.js';
import { json, readJson, urlOf } from './http/io.js';
import { secHeaders, TLS } from './http/security.js';
import { serveStatic } from './http/static.js';
import { attachSockets } from './http/sockets.js';
import { idOf as previewOf } from './previews/address.js';
import * as previews from './previews/gateway.js';

async function handler(req, res) {
  try {
    if (previewOf(req) !== null) return previews.serve(req, res); // an app's own address: nothing of webdesk is served there
    const url = urlOf(req);
    if (!url) { res.writeHead(400); return res.end(); }
    secHeaders(res, url.pathname);
    // For proxies that fetch certificates on demand: may this name have one?
    if (url.pathname === '/.webdesk/cert') { res.writeHead(previews.isLive(String(url.searchParams.get('domain'))) ? 200 : 404); return res.end(); }
    if (url.pathname === '/mcp') return await agents.mcpHandler(req, res, { readJson, publicOrigin: originOf });
    if (url.pathname.startsWith('/auth/google')) { if ((await googleRoute(req, res, url)) !== false) return; }
    if (url.pathname.startsWith('/api/')) {
      if (await signInApi(req, res, url)) return;
      const s = auth.sessionOf(req, url.searchParams.get('bg') !== '1');
      if (!s) return json(res, 401, { error: 'Signed out' });
      return await api(req, res, url, s);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url);
  } catch (e) {
    if (e.code === 'ENOSPC') Object.assign(e, { status: 507, message: "The server's disk is full, so this could not be saved. Free some space and try again." });
    if (!e.status) console.error('[http]', e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Internal error', ...(e.status ? e.extra : {}) });
  }
}

const server = TLS ? https.createServer({ cert: fs.readFileSync(process.env.WEBREMOTE_TLS_CERT), key: fs.readFileSync(process.env.WEBREMOTE_TLS_KEY) }, handler) : http.createServer(handler);
attachSockets(server);

// A mistake in one request or session must not end everybody else's. (An error outside a promise still stops webdesk.)
process.on('unhandledRejection', (e) => console.error('[webdesk] unhandled:', e));

const PORT = Number(process.env.WEBREMOTE_PORT || 8443);
const BIND = process.env.WEBREMOTE_BIND || '127.0.0.1';
agents.init({ ctxFor });
plugins.setResolver(resolveConnection);
await plugins.loadAll();
server.listen(PORT, BIND, () => { bootstrap(); console.log(`[webdesk] ${TLS ? 'https' : 'http'}://${BIND}:${PORT}  protocols: ${plugins.enabledProtocols().map((a) => a.kind).join(', ')}`); });
