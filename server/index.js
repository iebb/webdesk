// webdesk gateway: static UI + JSON API + WebSocket sessions. Protocols come from plugins (plugins.js).
//   WEBREMOTE_PORT (8443), WEBREMOTE_BIND (127.0.0.1), WEBREMOTE_TLS_CERT / WEBREMOTE_TLS_KEY (PEM paths)
// Put it behind a TLS reverse proxy (X-Forwarded-Proto/Host), or give it the cert directly.
// This file only wires the parts together; docs/ARCHITECTURE.md says what lives where.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import * as agents from './agents.js';
import * as auth from './auth.js';
import * as identity from './identity.js';
import * as plugins from './plugins.js';
import { api } from './api/index.js';
import { ctxFor, resolveConnection } from './connections.js';
import { clientIp, json, readJson } from './http/io.js';
import { secHeaders, TLS } from './http/security.js';
import { serveStatic } from './http/static.js';
import { attachSockets } from './sockets.js';

async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  secHeaders(res, url.pathname);
  try {
    if (url.pathname === '/api/login' && req.method === 'POST') {
      if (!auth.originOk(req)) return json(res, 403, { error: 'Bad origin' });
      const r = auth.login(await readJson(req, 4096), clientIp(req), String(req.headers['user-agent'] || '').slice(0, 200));
      if (r.error) return json(res, 401, { error: r.error });
      return json(res, 200, { user: r.session.user, csrf: r.session.csrf, publicMode: r.session.publicMode }, { 'Set-Cookie': auth.cookieFor(r.sid) });
    }
    if (url.pathname === '/mcp') return await agents.mcpHandler(req, res, { readJson, publicOrigin: identity.originOf });
    if (url.pathname.startsWith('/auth/google')) { if ((await identity.googleRoute(req, res, url)) !== false) return; }
    if (url.pathname.startsWith('/api/auth/') && (await identity.publicApi(req, res, url, { json, readJson, clientIp }))) return;
    if (url.pathname.startsWith('/api/')) {
      const s = auth.sessionOf(req, url.searchParams.get('bg') !== '1');
      if (!s) return json(res, 401, { error: 'Signed out' });
      return await api(req, res, url, s);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url);
  } catch (e) {
    if (!e.status) console.error('[http]', e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Internal error', ...(e.status ? e.extra : {}) });
  }
}

const server = TLS ? https.createServer({ cert: fs.readFileSync(process.env.WEBREMOTE_TLS_CERT), key: fs.readFileSync(process.env.WEBREMOTE_TLS_KEY) }, handler) : http.createServer(handler);
attachSockets(server);

const PORT = Number(process.env.WEBREMOTE_PORT || 8443);
const BIND = process.env.WEBREMOTE_BIND || '127.0.0.1';
agents.init({ ctxFor });
plugins.setResolver(resolveConnection);
await plugins.loadAll();
server.listen(PORT, BIND, () => { identity.bootstrap(); console.log(`[webdesk] ${TLS ? 'https' : 'http'}://${BIND}:${PORT}  protocols: ${plugins.enabledProtocols().map((a) => a.kind).join(', ')}`); });
