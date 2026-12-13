// webremote gateway: static UI + JSON API + WebSocket sessions for every protocol adapter.
//   WEBREMOTE_PORT (8443), WEBREMOTE_BIND (127.0.0.1), WEBREMOTE_TLS_CERT / WEBREMOTE_TLS_KEY (PEM paths)
// Put it behind a TLS reverse proxy (X-Forwarded-Proto/Host), or give it the cert directly.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { adapters, publicKinds } from './adapters/index.js';
import { Upstreams, Users } from './store.js';
import * as auth from './auth.js';
import * as identity from './identity.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TLS = process.env.WEBREMOTE_TLS_CERT && process.env.WEBREMOTE_TLS_KEY;

const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'", "worker-src 'self' blob:",
  "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');
// The RustDesk frame (and its worker) loads zstd WASM from a data: URL.
const CSP_RD = CSP.replace("connect-src 'self'", "connect-src 'self' data:");

function secHeaders(res, pathname = '') {
  res.setHeader('Content-Security-Policy', pathname === '/rd.html' || pathname.startsWith('/vendor/rdclient/') ? CSP_RD : CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)');
  if (TLS || process.env.WEBREMOTE_HSTS === '1') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

const json = (res, code, body, extra = {}) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};
const clientIp = (req) => (process.env.WEBREMOTE_TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;

async function readJson(req, limit = 256 << 10) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Body too large'), { status: 413 }); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function ctxFor(u, s) {
  return {
    upstream: { id: u.id, kind: u.kind, name: u.name, config: { ...u.config } },
    get secrets() { return Upstreams.secrets(u); },
    session: { user: s.user, csrf: s.csrf, publicMode: s.publicMode },
    saveSecrets: async (o) => { Upstreams.update(u, { secrets: o }); },
    saveConfig: async (o) => { Upstreams.update(u, { config: o }); },
    log: (...a) => console.log(`[${u.kind}:${u.id}]`, ...a),
  };
}

// Split a submitted form into config / secrets using the adapter's field list.
function splitFields(a, values = {}, partial = false) {
  const config = {}, secrets = {};
  for (const f of a.fields) {
    if (!(f.key in values)) { if (!partial && f.default !== undefined) config[f.key] = f.default; continue; }
    let v = values[f.key];
    if (f.type === 'checkbox') v = !!v;
    else if (f.type === 'number') v = v === '' || v == null ? undefined : Number(v);
    else v = v == null ? '' : String(v).slice(0, 64 << 10);
    if (f.secret) { if (v !== '') secrets[f.key] = v; } // empty secret on edit = keep the stored one
    else if (v !== undefined) config[f.key] = v;
  }
  return { config, secrets };
}

async function view(u, s) {
  const a = adapters.get(u.kind);
  const secrets = Upstreams.secrets(u);
  let signedIn = null;
  if (a?.login) signedIn = a.isSignedIn ? !!(await a.isSignedIn(ctxFor(u, s))) : Object.keys(secrets).length > 0;
  return { id: u.id, kind: u.kind, name: u.name, config: u.config, secretsSet: Object.keys(secrets).filter((k) => secrets[k]), signedIn, available: !!a };
}

const logins = new Map(); // loginId -> { upstreamId, owner, state, expires }
const liveSockets = new Map(); // sid -> Set<ws>

async function api(req, res, url, s) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const m = req.method;
  if (m !== 'GET' && !(auth.originOk(req) && auth.csrfOk(req, s))) return json(res, 403, { error: 'CSRF check failed' });

  const rec = Users.get(s.user);
  const enrolling = !Users.hasMethod(rec);
  if (parts[0] === 'me' && m === 'GET') return json(res, 200, { user: s.user, role: rec?.role === 'user' ? 'user' : 'admin', csrf: s.csrf, publicMode: s.publicMode, method: s.method, enrolling, idleMs: auth.IDLE_MS, expiresAt: s.created + auth.ABSOLUTE_MS });
  if (await identity.accountApi(req, res, parts, s, { json, readJson })) return;
  // A user signed in by invite must add a sign-in method before using anything else.
  if (enrolling && parts[0] === 'upstreams') return json(res, 403, { error: 'Add a passkey, Google account or password first.', enroll: true });
  if (parts[0] === 'logout' && m === 'POST') {
    for (const w of liveSockets.get(s.sid) || []) w.close(4401, 'Signed out');
    auth.logout(req);
    return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(), 'Clear-Site-Data': '"cache", "cookies", "storage"' });
  }
  if (parts[0] === 'logout-all' && m === 'POST') {
    for (const [sid, set] of liveSockets) for (const w of set) if (w._wrUser === s.user) w.close(4401, 'Signed out everywhere');
    auth.logoutAllFor(s.user);
    return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(), 'Clear-Site-Data': '"cache", "cookies", "storage"' });
  }
  if (parts[0] === 'kinds' && m === 'GET') return json(res, 200, publicKinds());
  if (parts[0] !== 'upstreams') return json(res, 404, { error: 'Not found' });

  if (parts.length === 1 && m === 'GET') return json(res, 200, await Promise.all(Upstreams.listFor(s.user).map((u) => view(u, s))));
  if (parts.length === 1 && m === 'POST') {
    const body = await readJson(req);
    const a = adapters.get(body.kind);
    if (!a) return json(res, 400, { error: 'Unknown protocol' });
    const { config, secrets } = splitFields(a, body.values);
    const missing = a.fields.filter((f) => f.required && (f.secret ? !secrets[f.key] : config[f.key] === undefined || config[f.key] === ''));
    if (missing.length) return json(res, 400, { error: `Missing: ${missing.map((f) => f.label).join(', ')}` });
    const name = String(body.name || a.label).slice(0, 80);
    const u = Upstreams.create(s.user, a.kind, name, config, secrets);
    console.log(`[api] ${s.user} added ${a.kind} upstream ${u.id}`);
    return json(res, 201, await view(u, s));
  }

  const u = Upstreams.get(parts[1], s.user);
  if (!u) return json(res, 404, { error: 'Upstream not found' });
  const a = adapters.get(u.kind);
  if (!a) return json(res, 503, { error: `Protocol ${u.kind} is not available on this gateway` });
  const ctx = ctxFor(u, s);

  if (parts.length === 2 && m === 'PUT') {
    const body = await readJson(req);
    const { config, secrets } = splitFields(a, body.values || {}, true);
    Upstreams.update(u, { name: body.name ? String(body.name).slice(0, 80) : undefined, config, secrets });
    return json(res, 200, await view(u, s));
  }
  if (parts.length === 2 && m === 'DELETE') {
    if (a.login?.logout) await a.login.logout(ctx).catch((e) => ctx.log('logout failed', e.message));
    Upstreams.remove(u);
    return json(res, 200, { ok: true });
  }
  if (parts[2] === 'devices' && parts.length === 3 && m === 'GET') return json(res, 200, await a.listDevices(ctx));
  if (parts[2] === 'devices' && parts[4] === 'viewer' && m === 'GET') {
    return json(res, 200, { upstream: { id: u.id, kind: u.kind, name: u.name }, viewer: a.viewer, viewerConfig: a.viewerConfig ? await a.viewerConfig(ctx, decodeURIComponent(parts[3]), req) : {} });
  }
  if (parts[2] === 'login' && a.login && m === 'POST') {
    if (parts[3] === 'start') {
      const { qr, state, hint } = await a.login.start(ctx);
      const loginId = crypto.randomBytes(16).toString('base64url');
      logins.set(loginId, { upstreamId: u.id, owner: s.user, state, expires: Date.now() + 5 * 60_000 });
      return json(res, 200, { loginId, hint, qrDataUrl: await QRCode.toDataURL(qr, { margin: 1, width: 280 }) });
    }
    if (parts[3] === 'poll') {
      const body = await readJson(req);
      const l = logins.get(String(body.loginId));
      if (!l || l.owner !== s.user || l.upstreamId !== u.id || l.expires < Date.now()) return json(res, 200, { status: 'expired' });
      const r = await a.login.poll(ctx, l.state);
      if (r.state) l.state = r.state;
      if (r.status === 'done') {
        Upstreams.update(u, { config: r.config, secrets: r.secrets });
        logins.delete(String(body.loginId));
        ctx.log('account signed in');
      }
      if (r.status === 'expired' || r.status === 'error') logins.delete(String(body.loginId));
      return json(res, 200, { status: r.status, message: r.message });
    }
    if (parts[3] === 'logout') {
      if (a.login.logout) await a.login.logout(ctx);
      Upstreams.update(u, { secrets: {}, replaceSecrets: true });
      return json(res, 200, { ok: true });
    }
  }
  if (parts[2] === 'x' && parts[3] && a.action && m === 'POST') return json(res, 200, await a.action(ctx, parts[3], await readJson(req)));
  return json(res, 404, { error: 'Not found' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.resolve(PUBLIC, '.' + p);
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': p.startsWith('/vendor/') ? 'no-cache' : 'no-store' });
  fs.createReadStream(file).pipe(res);
}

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
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Internal error' });
  }
}

const server = TLS ? https.createServer({ cert: fs.readFileSync(process.env.WEBREMOTE_TLS_CERT), key: fs.readFileSync(process.env.WEBREMOTE_TLS_KEY) }, handler) : http.createServer(handler);
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 << 20, handleProtocols: (p) => (p.has('guacamole') ? 'guacamole' : false) });

// /ws/session/<upstreamId>/<deviceId>  and  /ws/proxy/<upstreamId>/<name>
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const [, ws0, type, id, rest] = url.pathname.split('/');
  const s = auth.sessionOf(req);
  const reject = (code, why) => { socket.end(`HTTP/1.1 ${code} ${why}\r\n\r\n`); };
  if (ws0 !== 'ws' || !['session', 'proxy'].includes(type)) return reject(404, 'Not Found');
  if (!s) return reject(401, 'Unauthorized');
  if (!auth.originOk(req)) return reject(403, 'Forbidden');
  const u = Upstreams.get(id, s.user);
  const a = u && adapters.get(u.kind);
  const fn = a && (type === 'session' ? a.wsSession : a.wsProxy);
  if (!fn) return reject(404, 'Not Found');
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws._wrUser = s.user;
    if (!liveSockets.has(s.sid)) liveSockets.set(s.sid, new Set());
    liveSockets.get(s.sid).add(ws);
    let lastTouch = 0;
    ws.on('message', () => { if (Date.now() - lastTouch > 30_000) { lastTouch = Date.now(); auth.sessionOf(req); } }); // input keeps the web session alive
    ws.on('close', () => liveSockets.get(s.sid)?.delete(ws));
    const name = decodeURIComponent(rest || '');
    const opts = type === 'session' ? { deviceId: name, query: url.searchParams } : { name, query: url.searchParams };
    Promise.resolve(fn.call(a, ctxFor(u, s), ws, opts)).catch((e) => { console.error(`[ws ${u.kind}]`, e.message); if (ws.readyState <= 1) ws.close(1011, 'Gateway error'); });
  });
});

// Close remote sessions once their web session has expired.
setInterval(() => {
  for (const [sid, set] of liveSockets) {
    const alive = auth.sessionOf({ headers: { cookie: `__Host-wr=${sid}; wr=${sid}` } }, false);
    if (!alive) { for (const w of set) w.close(4401, 'Session expired'); liveSockets.delete(sid); }
  }
}, 30_000).unref();

const PORT = Number(process.env.WEBREMOTE_PORT || 8443);
const BIND = process.env.WEBREMOTE_BIND || '127.0.0.1';
server.listen(PORT, BIND, () => { identity.bootstrap(); console.log(`[webdesk] ${TLS ? 'https' : 'http'}://${BIND}:${PORT}  protocols: ${[...adapters.keys()].join(', ')}`); });
