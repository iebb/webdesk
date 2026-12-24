// Serves previewed apps, each at an address of its own (address.js), to the browser that opened them.
//
//   1. A plugin has a way to reach an app and calls register(). The preview lives until it calls close().
//   2. The browser asks webdesk for GET /api/previews/<id>, which needs the sign-in cookie of the same web session.
//      It is sent on to /.webdesk/open at the preview's address with a ticket that works once.
//   3. That sets a cookie for this preview only, and from then on every request is passed to the app.
import crypto from 'node:crypto';
import http from 'node:http';
import tls from 'node:tls';
import { pipeline } from 'node:stream';
import { subKey } from '../core/store.js';
import { httpError } from '../http/io.js';
import { idOf, originOf, randomId, stableId } from './address.js';
import { COOKIES, toApp, toBrowser } from './headers.js';

const TICKET_MS = 30_000, DIAL_MS = 20_000, MAX_PER_SESSION = 20;
const live = new Map();    // id -> Set of previews: the same app may be open in two of the user's browsers
const tickets = new Map(); // ticket -> { entry, frame, path, expires }

/** Keeps a few connections to the app open, over whatever stream dial() gives. */
class AppAgent extends http.Agent {
  constructor(dial) { super({ keepAlive: true, maxSockets: 64, maxFreeSockets: 8 }); this.dial = dial; }
  createConnection(opts, cb) { this.dial().then((s) => cb(null, s), cb); }
}
const nothing = function () { return this; };
/** An SSH channel lacks the parts of a socket that Node's HTTP client calls. */
const asSocket = (s) => { for (const k of ['setKeepAlive', 'setNoDelay', 'setTimeout', 'ref', 'unref']) if (typeof s[k] !== 'function') s[k] = nothing; return s; };

const sameText = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const proofOf = (e, kind) => crypto.createHmac('sha256', subKey('preview')).update(JSON.stringify([e.id, e.session, kind])).digest('base64url');

/**
 * Offer an app for preview.
 *   user, session (the web session's secret), shared (a shared computer), scope (which connection)
 *   target: { https, host, port }       connect(): Promise<stream> to it
 *   onVisit(path), onCert(ok): optional news for the viewer: a page was opened in the frame; the app's certificate is (not) valid
 */
export function register({ user, session, shared, scope, target, connect, onVisit, onCert }) {
  const { https, host, port } = target, name = host.includes(':') ? `[${host}]` : host;
  const where = port === (https ? 443 : 80) ? name : `${name}:${port}`;
  if ([...live.values()].reduce((n, set) => n + [...set].filter((e) => e.session === session).length, 0) >= MAX_PER_SESSION) throw httpError(429, `At most ${MAX_PER_SESSION} previews at a time. Close one first.`);
  const e = {
    id: shared ? randomId() : stableId(user, scope, !!https, host, port), session, shared: !!shared, onVisit, sockets: new Set(),
    target: { origin: `${https ? 'https' : 'http'}://${where}`, host: where, loopback: ['localhost', '127.0.0.1', '::1'].includes(host) },
  };
  let certTold = false;
  e.dial = () => new Promise((resolve, reject) => {
    let done = false;
    const end = (err, s) => { if (done) { s?.destroy(); return; } done = true; clearTimeout(timer); if (err) reject(err); else resolve(s); };
    const timer = setTimeout(() => end(new Error(`${where} did not answer in time.`)), DIAL_MS);
    connect().then((raw) => {
      raw.on('error', () => {});
      if (!https) return end(null, asSocket(raw));
      // Local apps rarely have a certificate a browser would accept. Use it, and let the viewer say so.
      const s = tls.connect({ socket: raw, servername: /^[\d.]+$|:/.test(host) ? undefined : host, rejectUnauthorized: false }, () => { if (!certTold) { certTold = true; onCert?.(s.authorized); } end(null, s); });
      s.on('error', (x) => end(new Error(`${where} did not accept a secure connection (${x.message}). Try http:// instead.`)));
    }, end);
  });
  e.agent = new AppAgent(e.dial);
  if (!live.has(e.id)) live.set(e.id, new Set());
  live.get(e.id).add(e);
  return { id: e.id, address: e.target.origin, close() {
    const set = live.get(e.id); set?.delete(e); if (set && !set.size) live.delete(e.id);
    e.agent.destroy(); for (const s of e.sockets) s.destroy();
  } };
}

/** Where to send the browser to open a preview of this web session at a path. Null when there is none. */
export function ticketUrl({ id, session, frame, path }) {
  const e = [...(live.get(id) || [])].find((x) => x.session === session), origin = originOf(id);
  if (!e || !origin) return null;
  if (e.shared && !frame) throw httpError(403, 'On a shared computer, previews open inside webdesk only.');
  const now = Date.now(); for (const [k, t] of tickets) if (t.expires < now) tickets.delete(k);
  const ticket = crypto.randomBytes(24).toString('base64url');
  tickets.set(ticket, { e, frame, path: localPath(path), expires: now + TICKET_MS });
  return `${origin}/.webdesk/open?t=${ticket}`;
}
/** A path on the preview's own address, whatever was asked for. */
function localPath(p) { try { const u = new URL(String(p || '/'), 'http://x'); return u.origin === 'http://x' ? u.pathname.replace(/^\/{2,}/, '/') + u.search + u.hash : '/'; } catch { return '/'; } }

export const isLive = (host) => live.has(idOf({ headers: { host } }) || '-') || host === checkHost();
const checkId = () => stableId('check'), checkHost = () => originOf(checkId())?.replace(/^https?:\/\/|:\d+$/g, '');
const pong = (n) => crypto.createHmac('sha256', subKey('preview-ping')).update(String(n).slice(0, 100)).digest('hex');
/** Does the wildcard address lead here? -> null, or what is wrong: { problem: 'dns' | 'cert' | 'connect' | 'other', detail } */
export async function check() {
  const n = crypto.randomBytes(12).toString('hex');
  try {
    const r = await fetch(`${originOf(checkId())}/.webdesk/ping?n=${n}`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    return (await r.text().catch(() => '')) === pong(n) ? null : { problem: 'other', detail: `HTTP ${r.status}` };
  } catch (err) {
    const c = String(err.cause?.code || err.name || '');
    return { problem: /ENOTFOUND|EAI_AGAIN|ENODATA/.test(c) ? 'dns' : /CERT|SSL|TLS|SIGNED|SIGNATURE|ISSUER/.test(c) ? 'cert' : 'connect', detail: c };
  }
}

// ---------------- requests at a preview's address ----------------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function page(res, code, title, text, link) {
  if (res.headersSent) return res.destroy();
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>:root{color-scheme:light dark;font:15px/1.5 system-ui,sans-serif}body{display:grid;place-content:center;min-height:90vh;margin:0 20px;text-align:center}h1{font-size:18px;margin:0 0 6px}p{margin:0;opacity:.75;max-width:460px}a{color:inherit}</style><div><h1>${esc(title)}</h1><p>${esc(text)}</p>${link ? `<p style="margin-top:12px"><a href="${esc(link)}">Open webdesk</a></p>` : ''}</div>`);
}

/** The preview this request may see: { e, frame } or null. */
function allowed(req, id) {
  const jar = Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  const prefix = originOf(id).startsWith('https:') ? '__Host-' : '';
  for (const kind of ['frame', 'tab']) for (const e of live.get(id) || []) if (jar[prefix + COOKIES[kind]] && sameText(jar[prefix + COOKIES[kind]], proofOf(e, kind))) return { e, frame: kind === 'frame' };
  return null;
}
/** Only the app's own pages may load from it. Other sites, and other previews, may link to it but nothing more. */
function outsider(req) {
  const site = req.headers['sec-fetch-site'];
  return (site === 'same-site' || site === 'cross-site') && !(req.headers['sec-fetch-mode'] === 'navigate' && (req.method === 'GET' || req.method === 'HEAD'));
}
const viewOf = ({ e, frame }) => ({ target: e.target, origin: originOf(e.id), frame, shared: e.shared });

export function serve(req, res) {
  const id = idOf(req);
  let url; try { url = new URL(req.url, 'http://x'); } catch { url = null; }
  if (!url || !req.url.startsWith('/')) { res.writeHead(400); return res.end(); }
  if (url.pathname === '/.webdesk/ping') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end(pong(url.searchParams.get('n'))); }
  if (url.pathname === '/.webdesk/end') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Clear-Site-Data': '"cache", "storage"' }); return res.end(); }
  if (url.pathname === '/.webdesk/open') return enter(id, url, res);
  const hit = id && allowed(req, id);
  if (!hit) {
    return req.headers['sec-fetch-dest'] === 'iframe' && live.has(id)
      ? page(res, 403, 'This browser blocks previews inside webdesk', 'Use the button in the bar above to open the app in a new tab.')
      : page(res, 404, 'Open this app from webdesk', 'A preview is open for as long as its tab in webdesk is.', process.env.WEBREMOTE_PUBLIC_URL);
  }
  if (outsider(req) || (hit.e.shared && req.headers['service-worker'])) { res.writeHead(403); return res.end(); }
  forward(req, res, hit);
}

function enter(id, url, res) {
  const key = url.searchParams.get('t'), t = tickets.get(key);
  tickets.delete(key);
  if (!t || t.e.id !== id || t.expires < Date.now() || !live.get(id)?.has(t.e)) return page(res, 403, 'This link has expired', 'Open the app from webdesk again.', process.env.WEBREMOTE_PUBLIC_URL);
  const secure = originOf(id).startsWith('https:'), kind = t.frame ? 'frame' : 'tab';
  const cookie = `${secure ? '__Host-' : ''}${COOKIES[kind]}=${proofOf(t.e, kind)}; Path=/; HttpOnly; ${t.frame ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax' + (secure ? '; Secure' : '')}`;
  res.writeHead(302, { Location: t.path, 'Set-Cookie': cookie, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

function forward(req, res, hit, again = false) {
  const { e, frame } = hit, v = viewOf(hit);
  const up = http.request({ agent: e.agent, method: req.method, path: req.url, headers: toApp(req.headers, v), setHost: false });
  const bare = !req.headers['content-length'] && !req.headers['transfer-encoding'];
  up.on('response', (r) => {
    if (frame && req.headers['sec-fetch-dest'] === 'iframe' && (r.statusCode < 300 || r.statusCode >= 400)) e.onVisit?.(req.url);
    res.writeHead(r.statusCode, r.statusMessage, toBrowser(r.headers, v));
    pipeline(r, res, () => {});
  });
  up.on('error', (err) => {
    if (res.destroyed) return;
    // The app may close a kept connection just as it is used again. That request never got there: send it once more.
    if (!again && up.reusedSocket && bare && ['GET', 'HEAD'].includes(req.method) && !res.headersSent) return forward(req, res, hit, true);
    page(res, 502, `Can't reach ${e.target.host}`, /^HPE_/.test(err.code || '') ? `It doesn't speak HTTP. If it expects a secure connection, use https://${e.target.host}` : err.message);
  });
  res.on('close', () => { if (!res.writableFinished) up.destroy(); });
  if (bare) up.end(); else pipeline(req, up, () => {});
}

export async function serveUpgrade(req, socket, head) {
  const id = idOf(req), hit = id && allowed(req, id);
  const refuse = (code, why) => socket.end(`HTTP/1.1 ${code} ${why}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.on('error', () => {});
  if (!hit) return refuse(404, 'Not Found');
  if (String(req.headers.upgrade).toLowerCase() !== 'websocket' || req.method !== 'GET' || !req.url.startsWith('/')) return refuse(400, 'Bad Request');
  if (req.headers.origin !== originOf(id)) return refuse(403, 'Forbidden');
  const { e } = hit, v = viewOf(hit);
  let app; try { app = await e.dial(); } catch { return refuse(502, 'Bad Gateway'); }
  if (socket.destroyed || !live.get(id)?.has(e)) { app.destroy(); return socket.destroy(); }
  const both = [socket, app], close = () => { for (const s of both) { e.sockets.delete(s); s.destroy(); } };
  for (const s of both) { e.sockets.add(s); s.on('error', close).on('close', close); }
  const up = http.request({ createConnection: () => app, method: 'GET', path: req.url, headers: { ...toApp(req.headers, v), connection: 'Upgrade', upgrade: 'websocket' }, setHost: false });
  const reply = (r) => `HTTP/1.1 ${r.statusCode} ${r.statusMessage}\r\n` + Object.entries(toBrowser(r.headers, v)).flatMap(([k, x]) => [].concat(x).map((y) => `${k}: ${y}\r\n`)).join('');
  up.on('error', close);
  up.on('response', (r) => { socket.write(reply(r) + 'Connection: close\r\n\r\n'); r.on('end', () => socket.end()).pipe(socket, { end: false }); });
  up.on('upgrade', (r, _, early) => {
    socket.setTimeout(0); socket.setNoDelay(true); socket.setKeepAlive(true, 30_000);
    socket.write(reply(r) + 'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    if (early.length) socket.write(early);
    if (head.length) app.write(head);
    socket.pipe(app).pipe(socket);
  });
  up.end();
}
