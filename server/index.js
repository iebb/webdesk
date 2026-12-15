// webdesk gateway: static UI + JSON API + WebSocket sessions. Protocols come from plugins (server/plugins.js).
//   WEBREMOTE_PORT (8443), WEBREMOTE_BIND (127.0.0.1), WEBREMOTE_TLS_CERT / WEBREMOTE_TLS_KEY (PEM paths)
// Put it behind a TLS reverse proxy (X-Forwarded-Proto/Host), or give it the cert directly.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import * as plugins from './plugins.js';
import * as hooks from './hooks.js';
import * as agents from './agents.js';
import * as assistant from './assistant.js';
import { parseSessions } from './importers.js';
import * as addons from './addons.js';
import * as updates from './updates.js';
import * as record from './record.js';
import { Upstreams, Users, Thumbs } from './store.js';
import * as auth from './auth.js';
import * as identity from './identity.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TLS = process.env.WEBREMOTE_TLS_CERT && process.env.WEBREMOTE_TLS_KEY;

const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'", "worker-src 'self' blob:",
  "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');
// A plugin may add sources to CSP directives for its own pages only (plugin.json "csp").
function cspFor(pathname) {
  const m = /^\/plugins\/([a-z0-9-]+)\//.exec(pathname);
  const extra = m && plugins.cspExtra(m[1]);
  if (!extra) return CSP;
  return CSP.split('; ').map((d) => { const [name] = d.split(' '); const add = (extra[name] || []).filter((x) => /^(data:|blob:|'wasm-unsafe-eval'|https:\/\/[\w.-]+(:\d+)?|wss:\/\/[\w.-]+(:\d+)?)$/.test(x)); return add.length ? `${d} ${add.join(' ')}` : d; }).join('; ');
}

function secHeaders(res, pathname = '') {
  res.setHeader('Content-Security-Policy', cspFor(pathname));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)');
  if (TLS || process.env.WEBREMOTE_HSTS === '1' || /^https:/.test(process.env.WEBREMOTE_PUBLIC_URL || '')) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

const json = (res, code, body, extra = {}) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};
// Behind a proxy, the client is the hop the proxy appended (the rightmost entry); entries to the left are
// whatever the client sent and must not be trusted (they would let anyone dodge the login throttle).
const clientIp = (req) => (process.env.WEBREMOTE_TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;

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
    session: { user: s.user, csrf: s.csrf, publicMode: s.publicMode, viaAgent: s.viaAgent || null, role: Users.isAdmin(Users.get(s.user)) ? 'admin' : 'user' },
    access: Upstreams.access(u, s.user), // 'owner' | 'manage' | 'use'
    owner: u.owner,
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
  const a = plugins.protocol(u.kind);
  const secrets = Upstreams.secrets(u);
  let signedIn = null;
  if (a?.login) signedIn = a.isSignedIn ? !!(await a.isSignedIn(ctxFor(u, s))) : Object.keys(secrets).length > 0;
  const access = Upstreams.access(u, s.user);
  const canManage = access === 'owner' || access === 'manage';
  return { id: u.id, kind: u.kind, name: u.name, owner: u.owner, access, config: canManage ? u.config : {}, secretsSet: canManage ? Object.keys(secrets).filter((k) => secrets[k]) : [],
    shares: access === 'owner' ? (u.shares || []) : undefined, signedIn, available: !!a };
}

const logins = new Map(); // loginId -> { upstreamId, owner, state, expires }
const liveSockets = new Map(); // sid -> Set<ws>

async function api(req, res, url, s) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const m = req.method;
  if (m !== 'GET' && !(auth.originOk(req) && auth.csrfOk(req, s))) return json(res, 403, { error: 'CSRF check failed' });

  const rec = Users.get(s.user);
  const enrolling = !Users.hasMethod(rec);
  // A browser remembered as the user's own device skips the "whose computer" question.
  if (parts[0] === 'me' && m === 'GET' && !s.modeAsked && !enrolling && auth.trustedDevice(req, s.user)) { auth.setMode(s, false); s.publicMode = false; s.modeAsked = true; }
  if (parts[0] === 'me' && m === 'GET') {
    const lim = auth.limitsOf(s.ref);
    // Own device: keep the cookie across browser restarts, for as long as the session may live.
    return json(res, 200, { user: s.user, role: Users.isAdmin(rec) ? 'admin' : 'user', csrf: s.csrf, publicMode: s.ref.publicMode, modeAsked: s.ref.modeAsked, method: s.method, enrolling, idleMs: lim.idleMs, expiresAt: s.created + lim.maxMs },
      s.ref.publicMode === false ? { 'Set-Cookie': auth.cookieFor(s.sid, s.ref) } : {});
  }
  if (parts[0] === 'session' && parts[1] === 'mode' && m === 'POST') {
    const b = await readJson(req, 1024);
    if (!auth.setMode(s, b.publicMode !== false)) return json(res, 400, { error: 'This session is already trusted; sign out to change it.' });
    // Tightening to shared closes live sessions so their clipboard/file settings are re-applied.
    if (b.publicMode !== false) for (const w of liveSockets.get(s.sid) || []) if (s.modeAsked) w.close(4409, 'Switched to shared mode');
    // Own device: remember it in this browser (unless asked not to). Shared: forget this browser.
    let cookie;
    if (b.publicMode === false && b.remember !== false) cookie = auth.rememberDevice(s.user, req.headers['user-agent']);
    if (b.publicMode !== false) { const id = auth.currentDeviceId(req); if (id) auth.forgetDevice(s.user, id); cookie = auth.forgetDeviceCookie(); }
    const cookies = [auth.cookieFor(s.sid, s.ref), ...(cookie ? [cookie] : [])];
    return json(res, 200, { publicMode: s.ref.publicMode }, { 'Set-Cookie': cookies });
  }
  if (parts[0] === 'devices') {
    const cur = auth.currentDeviceId(req);
    if (m === 'GET') return json(res, 200, (rec?.devices || []).filter((d) => d.expires > Date.now()).map(({ id, label, created, lastUsed, expires }) => ({ id, label, created, lastUsed, expires, current: id === cur })));
    if (m === 'DELETE' && parts[1]) { auth.forgetDevice(s.user, parts[1]); return json(res, 200, { ok: true }, parts[1] === cur ? { 'Set-Cookie': auth.forgetDeviceCookie() } : {}); }
  }
  if (await identity.accountApi(req, res, parts, s, { json, readJson })) return;
  // A user signed in by invite must add a sign-in method before using anything else.
  if (enrolling && parts[0] === 'upstreams') return json(res, 403, { error: 'Add a passkey, Google account or password first.', enroll: true });
  if (parts[0] === 'logout' && m === 'POST') {
    for (const w of liveSockets.get(s.sid) || []) w.close(4401, 'Signed out');
    auth.logout(req);
    hooks.emit('auth.logout', { user: s.user, all: false });
    return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(), 'Clear-Site-Data': s.publicMode ? '"cache", "cookies", "storage"' : '"cache", "storage"' });
  }
  if (parts[0] === 'logout-all' && m === 'POST') {
    for (const [sid, set] of liveSockets) for (const w of set) if (w._wrUser === s.user) w.close(4401, 'Signed out everywhere');
    auth.logoutAllFor(s.user);
    hooks.emit('auth.logout', { user: s.user, all: true });
    return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(), 'Clear-Site-Data': s.publicMode ? '"cache", "cookies", "storage"' : '"cache", "storage"' });
  }
  if (parts[0] === 'kinds' && m === 'GET') return json(res, 200, plugins.publicKinds());
  // Personal preferences (theme, …), stored on the server because the browser keeps nothing.
  if (parts[0] === 'prefs') {
    const PREF_LANGS = ['auto', 'en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es'];
    if (m === 'GET') return json(res, 200, rec?.prefs || {});
    if (m === 'PUT') {
      // Merge: a PUT may carry theme, lang, or both; omitted fields keep their stored value.
      const b = await readJson(req, 4096); const next = {};
      if (b.theme !== undefined) next.theme = String(b.theme || 'system').replace(/[^a-z-]/g, '').slice(0, 30);
      if (b.lang !== undefined) { if (!PREF_LANGS.includes(b.lang)) return json(res, 400, { error: 'Unsupported language' }); next.lang = b.lang; }
      let prefs = {};
      Users.update(s.user, (r) => { r.prefs = { ...(r.prefs || {}), ...next }; prefs = r.prefs; });
      return json(res, 200, prefs);
    }
  }
  // Screen snapshots of remote desktops (small JPEGs taken by the viewer), shown on device cards.
  // Plugin pages for the sidebar, and whether sessions are being recorded (for the ● REC badge).
  if (parts[0] === 'pages' && m === 'GET') return json(res, 200, plugins.pagesFor(Users.isAdmin(rec) ? 'admin' : 'user').map(({ plugin, id, path: p2, label, labels, icon, module }) => ({ plugin, id, path: p2, label, labels, icon, module })));
  if (parts[0] === 'recording' && m === 'GET') return json(res, 200, { agent: record.records('agent'), terminal: record.records('terminal'), desktop: record.records('desktop') });
  if (parts[0] === 'thumbs') {
    if (m === 'GET') return json(res, 200, Thumbs.forUser(s.user));
    if (m === 'POST' && parts[1] && parts[2]) {
      if (!Upstreams.get(parts[1], s.user)) return json(res, 404, { error: 'Not found' });
      const b = await readJson(req, 400 << 10);
      if (typeof b.image !== 'string' || !/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.image) || b.image.length > 300_000) return json(res, 400, { error: 'Bad image' });
      Thumbs.put(s.user, parts[1], decodeURIComponent(parts[2]).slice(0, 200), b.image);
      return json(res, 200, { ok: true });
    }
  }
  // Organizer: the user's own folder tree, where each device/connection sits, and memos.
  //   { folders: [{ id, name, parent|null }], place: { "<upstream>:<device>": folderId }, memos: { "<upstream>" | "<upstream>:<device>": text } }
  if (parts[0] === 'organizer') {
    if (m === 'GET') return json(res, 200, rec?.organizer || { folders: [], place: {}, memos: {} });
    if (m === 'PUT') {
      const b = await readJson(req, 512 << 10);
      const folders = (Array.isArray(b.folders) ? b.folders : []).slice(0, 500).map((f) => ({ id: String(f.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24), name: String(f.name || 'Folder').slice(0, 80), parent: f.parent ? String(f.parent).slice(0, 24) : null, collapsed: !!f.collapsed })).filter((f) => f.id);
      const ids = new Set(folders.map((f) => f.id));
      for (const f of folders) { // drop dangling parents and cycles
        if (f.parent && !ids.has(f.parent)) f.parent = null;
        let p = f.parent, n = 0; while (p && n++ < 64) { if (p === f.id) { f.parent = null; break; } p = folders.find((x) => x.id === p)?.parent; }
      }
      const clean = (o, max, valid) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 5000).filter(([k, v]) => k.length <= 200 && valid(v)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, max) : v]));
      const organizer = { folders, place: clean(b.place, 24, (v) => typeof v === 'string' && ids.has(v)), memos: clean(b.memos, 4000, (v) => typeof v === 'string' && v.trim()) };
      Users.update(s.user, (r) => { r.organizer = organizer; });
      return json(res, 200, organizer);
    }
  }
  // In-app assistant: status for everyone, settings for admins.
  if (parts[0] === 'assistant' && parts[1] === 'subscription') {
    const role = Users.isAdmin(rec) ? 'admin' : 'user';
    if (m === 'GET') return json(res, 200, await assistant.subscriptionStatus(s.user, role));
    if (m === 'POST') {
      if (s.publicMode) return json(res, 403, { error: 'Sign in with your subscription on your own device, not a shared computer.' });
      const b = await readJson(req, 1024), agent = String(b.agent || '');
      if (b.action === 'signout') return json(res, 200, await assistant.signOutSubscription(s.user, role, agent));
      return json(res, 200, await assistant.useSubscription(s.user, role, agent));
    }
  }
  if (parts[0] === 'assistant' && parts[1] === 'me') {
    if (m === 'PUT') { if (s.publicMode) return json(res, 403, { error: 'Set up your own assistant credentials on your own device, not a shared computer.' }); await assistant.saveUserConfig(s.user, await readJson(req, 8192)); }
    return json(res, 200, assistant.publicUser(s.user));
  }
  if (parts[0] === 'assistant' && m === 'GET') { const r = assistant.resolve(s.user); return json(res, 200, { enabled: !r.error, model: r.model || (r.agent === 'claude' ? 'Claude Code' : r.agent === 'codex' ? 'Codex' : ''), source: r.kind === 'cli' ? r.agent : r.own ? 'own-key' : 'gateway', publicMode: s.publicMode }); }
  if (parts[0] === 'admin' && parts[1] === 'sessions') {
    if (!Users.isAdmin(rec)) return json(res, 403, { error: 'Admins only' });
    if (m === 'PUT') return json(res, 200, auth.saveSessionPolicy(await readJson(req, 1024)));
    return json(res, 200, { ...auth.sessionPolicy(), defaults: auth.SESSION_DEFAULTS });
  }
  if (parts[0] === 'admin' && parts[1] === 'updates') {
    if (!Users.isAdmin(rec)) return json(res, 403, { error: 'Admins only' });
    if (m === 'POST') {
      if (!auth.isFresh(s)) return json(res, 403, { error: 'For safety, sign out and sign in again (within 10 minutes) to update.', reauth: true });
      const b = await readJson(req, 1024);
      updates.request(b.ref || 'latest', s.user);
    }
    return json(res, 200, updates.status());
  }
  if (parts[0] === 'admin' && parts[1] === 'addons') {
    if (!Users.isAdmin(rec)) return json(res, 403, { error: 'Admins only' });
    if (m === 'PUT' && !parts[2]) { const b = await readJson(req, 1024); addons.setAutoInstall(b.autoInstall); }
    if (m === 'POST' && parts[2] && ['install', 'remove'].includes(parts[3])) { addons.start(parts[3], parts[2]).catch(() => {}); }
    return json(res, 200, { autoInstall: addons.autoInstall(), items: addons.status() });
  }
  if (parts[0] === 'admin' && parts[1] === 'assistant') {
    if (!Users.isAdmin(rec)) return json(res, 403, { error: 'Admins only' });
    if (m === 'PUT') assistant.saveConfig(await readJson(req, 8192));
    const c = assistant.config();
    return json(res, 200, { enabled: c.enabled, configured: c.configured, model: c.model, effort: c.effort, baseURL: c.baseURL, models: assistant.MODELS, efforts: assistant.EFFORTS, keyFromEnv: !!process.env.ANTHROPIC_API_KEY && !(await import('./store.js')).Settings.secrets().anthropicApiKey });
  }
  // Agent access tokens and the audit log.
  if (parts[0] === 'agents') {
    if (parts[1] === 'tokens' && m === 'GET') return json(res, 200, { tokens: agents.listTokens(s.user), perms: agents.PERMS });
    if (parts[1] === 'tokens' && m === 'POST') {
      if (s.publicMode) return json(res, 403, { error: 'Create agent tokens on your own device, not a shared computer.' });
      if (!auth.isFresh(s)) return json(res, 403, { error: 'For safety, sign out and sign in again (within 10 minutes) to create a token.', reauth: true });
      return json(res, 201, agents.createToken(s.user, await readJson(req, 16 << 10)));
    }
    if (parts[1] === 'tokens' && parts[2] && m === 'DELETE') return json(res, agents.revokeToken(s.user, parts[2]) ? 200 : 404, { ok: true });
    if (parts[1] === 'audit' && m === 'GET') return json(res, 200, agents.auditFor(s.user, 100));
  }
  // Names of the other users, for the share picker.
  if (parts[0] === 'directory' && m === 'GET') return json(res, 200, Users.list().filter((n) => n !== s.user).sort());
  if (parts[0] === 'admin' && parts[1] === 'plugins') {
    if (!Users.isAdmin(rec)) return json(res, 403, { error: 'Admins only' });
    if (m === 'GET' && parts.length === 2) return json(res, 200, plugins.adminList());
    if (m === 'PUT' && parts[2]) {
      const b = await readJson(req, 64 << 10);
      if (!plugins.plugins.has(parts[2])) return json(res, 404, { error: 'No such plugin' });
      if (typeof b.enabled === 'boolean') plugins.setEnabled(parts[2], b.enabled);
      if (b.values) plugins.saveSettings(parts[2], b.values);
      return json(res, 200, plugins.adminList().find((p) => p.id === parts[2]));
    }
  }
  // Plugin JSON routes: /api/plugins/<id>/<path...>  (signed-in users; CSRF checked above for writes)
  if (parts[0] === 'plugins' && parts[1]) {
    const r = plugins.findRoute(parts[1], m, '/' + parts.slice(2).join('/'));
    if (!r) return json(res, 404, { error: 'Not found' });
    const body = m === 'GET' || m === 'DELETE' ? Object.fromEntries(url.searchParams) : await readJson(req);
    const out = await r.handler({ user: s.user, role: Users.isAdmin(rec) ? 'admin' : 'user', publicMode: s.publicMode, params: r.params, upstreams: () => Upstreams.listFor(s.user).map((x) => ({ id: x.id, kind: x.kind, name: x.name, owner: x.owner })) }, body, req, res);
    if (res.headersSent || res.writableEnded) return; // the handler answered itself (stream, file)
    return json(res, 200, out ?? { ok: true });
  }
  // Import sessions from other clients (Termius, SSH config, PuTTY, MobaXterm, .rdp, Remmina, CSV).
  if (parts[0] === 'import' && m === 'POST') {
    if (enrolling) return json(res, 403, { error: 'Add a sign-in method first.', enroll: true });
    const sig = (kind, v) => `${kind}|${String(v.host).toLowerCase()}|${v.port || ''}|${v.username || ''}`;
    const existing = new Set(Upstreams.listFor(s.user).filter((u) => u.owner === s.user).map((u) => sig(u.kind, u.config)));
    if (parts[1] === 'preview') {
      const b = await readJson(req, 6 << 20);
      const files = (Array.isArray(b.files) ? b.files : []).slice(0, 50);
      const out = [];
      for (const f of files) {
        const { format, items } = parseSessions(f.text, String(f.name || '').slice(0, 200));
        for (const it of items) out.push({ ...it, source: String(f.name || 'pasted').slice(0, 200), format, available: !!plugins.protocol(it.kind), duplicate: existing.has(sig(it.kind, it.values)) });
      }
      return json(res, 200, { items: out.slice(0, 1000) });
    }
    if (parts[1] === 'apply') {
      const b = await readJson(req, 2 << 20);
      const org = rec?.organizer || { folders: [], place: {}, memos: {} };
      const folderId = (path) => { // find or create each level of "A/B/C"
        let parent = null;
        for (const name of path) {
          let f = org.folders.find((x) => x.name === name && (x.parent || null) === parent);
          if (!f) { if (org.folders.length >= 500) break; f = { id: crypto.randomBytes(5).toString('hex'), name, parent, collapsed: false }; org.folders.push(f); }
          parent = f.id;
        }
        return parent;
      };
      let created = 0; const skipped = [];
      for (const it of (Array.isArray(b.items) ? b.items : []).slice(0, 500)) {
        const a = plugins.protocol(it?.kind);
        if (!a) { skipped.push(`${it?.name}: protocol not available`); continue; }
        const v = it.values || {};
        const values = { host: v.host, port: v.port, username: v.username, ...(v.domain ? { domain: v.domain } : {}) }; // never secrets
        const { config } = splitFields(a, values, true);
        for (const f of a.fields) if (!(f.key in config) && f.default !== undefined && !f.secret) config[f.key] = f.default;
        if (!config.host || !/^[A-Za-z0-9._:\-\[\]%]{1,253}$/.test(config.host)) { skipped.push(`${it.name}: bad host`); continue; }
        if (existing.has(sig(a.kind, config))) { skipped.push(`${it.name}: already exists`); continue; }
        const u = Upstreams.create(s.user, a.kind, String(it.name || config.host).slice(0, 80), config, {});
        existing.add(sig(a.kind, config)); created++;
        const fid = Array.isArray(it.folder) && it.folder.length ? folderId(it.folder.map((x) => String(x).slice(0, 80)).slice(0, 8)) : null;
        if (fid) org.place[`${u.id}:${a.kind === 'ssh' ? 'shell' : 'host'}`] = fid;
        if (it.memo) org.memos[u.id] = String(it.memo).slice(0, 4000);
        hooks.emit('upstream.create', { user: s.user, upstream: { id: u.id, kind: u.kind, name: u.name } });
      }
      Users.update(s.user, (r) => { r.organizer = org; });
      console.log(`[import] ${s.user} imported ${created} connection(s)`);
      return json(res, 200, { created, skipped });
    }
  }
  if (parts[0] !== 'upstreams') return json(res, 404, { error: 'Not found' });

  if (parts.length === 1 && m === 'GET') return json(res, 200, await Promise.all(Upstreams.listFor(s.user).map((u) => view(u, s))));
  if (parts.length === 1 && m === 'POST') {
    const body = await readJson(req);
    const a = plugins.protocol(body.kind);
    if (!a) return json(res, 400, { error: 'Unknown protocol' });
    const { config, secrets } = splitFields(a, body.values);
    if (a.validate) Object.assign(config, (await a.validate({ config, secrets, stored: {}, user: s.user, owner: s.user, access: 'owner', previous: {} }))?.config || {});
    const missing = a.fields.filter((f) => f.required && (f.secret ? !secrets[f.key] : config[f.key] === undefined || config[f.key] === ''));
    if (missing.length) return json(res, 400, { error: `Missing: ${missing.map((f) => f.label).join(', ')}` });
    const name = String(body.name || a.label).slice(0, 80);
    const u = Upstreams.create(s.user, a.kind, name, config, secrets);
    console.log(`[api] ${s.user} added ${a.kind} upstream ${u.id}`);
    hooks.emit('upstream.create', { user: s.user, upstream: { id: u.id, kind: u.kind, name: u.name } });
    return json(res, 201, await view(u, s));
  }

  const u = Upstreams.get(parts[1], s.user);
  if (!u) return json(res, 404, { error: 'Upstream not found' });
  const a = plugins.protocol(u.kind);
  if (!a) return json(res, 503, { error: `Protocol ${u.kind} is not available on this gateway` });
  const ctx = ctxFor(u, s);
  const canManage = ctx.access === 'owner' || ctx.access === 'manage';
  const denied = () => json(res, 403, { error: ctx.access === 'use' ? `Only ${u.owner} or a manager can change this shared connection.` : 'Not allowed' });
  if (parts[2] === 'shares' && m === 'PUT') {
    if (ctx.access !== 'owner') return json(res, 403, { error: 'Only the owner can change sharing.' });
    const b = await readJson(req, 32 << 10);
    const seen = new Set(); const shares = [];
    for (const x of Array.isArray(b.shares) ? b.shares : []) {
      const to = String(x.to || ''); const role = x.role === 'manage' ? 'manage' : 'use';
      if (seen.has(to)) continue;
      if (to !== 'everyone' && !(to.startsWith('user:') && Users.get(to.slice(5)) && to.slice(5) !== u.owner)) return json(res, 400, { error: `Unknown user ${to.slice(5) || to}` });
      seen.add(to); shares.push({ to, role });
    }
    Upstreams.setShares(u, shares);
    ctx.log(`sharing set by ${s.user}: ${shares.map((x) => `${x.to}=${x.role}`).join(', ') || 'private'}`);
    hooks.emit('upstream.update', { user: s.user, upstream: { id: u.id, kind: u.kind, name: u.name } });
    return json(res, 200, await view(u, s));
  }

  if (parts.length === 2 && m === 'PUT') {
    if (!canManage) return denied();
    const body = await readJson(req);
    const { config, secrets } = splitFields(a, body.values || {}, true);
    if (a.validate) Object.assign(config, (await a.validate({ config, secrets, stored: Upstreams.secrets(u), user: s.user, owner: u.owner, access: ctx.access, previous: u.config }))?.config || {});
    Upstreams.update(u, { name: body.name ? String(body.name).slice(0, 80) : undefined, config, secrets });
    hooks.emit('upstream.update', { user: s.user, upstream: { id: u.id, kind: u.kind, name: u.name } });
    return json(res, 200, await view(u, s));
  }
  if (parts.length === 2 && m === 'DELETE') {
    if (ctx.access !== 'owner') return json(res, 403, { error: 'Only the owner can delete this connection.' });
    if (a.login?.logout) await a.login.logout(ctx).catch((e) => ctx.log('logout failed', e.message));
    Upstreams.remove(u);
    hooks.emit('upstream.delete', { user: s.user, upstream: { id: u.id, kind: u.kind, name: u.name } });
    return json(res, 200, { ok: true });
  }
  if (parts[2] === 'devices' && parts.length === 3 && m === 'GET') return json(res, 200, await a.listDevices(ctx));
  if (parts[2] === 'devices' && parts[4] === 'viewer' && m === 'GET') {
    // ?mode=<action> picks one of the protocol's actions (desktop, terminal, files, ...).
    const mode = a.resolvedActions[url.searchParams.get('mode')] ? url.searchParams.get('mode') : a.defaultAction;
    return json(res, 200, { upstream: { id: u.id, kind: u.kind, name: u.name }, viewer: a.resolvedActions[mode].viewer, mode, viewerConfig: a.viewerConfig ? await a.viewerConfig(ctx, decodeURIComponent(parts[3]), req, mode) : {} });
  }
  if (parts[2] === 'login' && a.login && m === 'POST') {
    if (!canManage) return denied();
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
  if (parts[2] === 'x' && parts[3] && a.action && m === 'POST') {
    // Plugin actions are for owners and managers unless the plugin opts a specific action in for 'use' shares.
    if (ctx.access === 'use' && !(a.sharedActions || []).includes(parts[3])) return denied();
    return json(res, 200, await a.action(ctx, parts[3], await readJson(req)));
  }
  return json(res, 404, { error: 'Not found' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.wasm', '.txt']);
// Static files: an ETag from size+mtime so browsers revalidate (304, no body) instead of downloading
// again; brotli/gzip for text, cached in memory per file version. Hashed font files never change.
const packed = new Map(); // file -> { tag, br, gz }
function pack(file, st) {
  const tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  let e = packed.get(file);
  if (!e || e.tag !== tag) {
    e = { tag };
    if (COMPRESSIBLE.has(path.extname(file)) && st.size > 1024 && st.size < (8 << 20)) {
      const buf = fs.readFileSync(file);
      e.br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
      e.gz = zlib.gzipSync(buf, { level: 9 });
    }
    if (packed.size > 2000) packed.clear();
    packed.set(file, e);
  }
  return e;
}
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  let file;
  const pm = /^\/plugins\/([a-z0-9-]+)\/(.+)$/.exec(p);
  if (pm) file = plugins.staticFile(pm[1], pm[2]);
  else { file = path.resolve(PUBLIC, '.' + p); if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = null; }
  // App pages (/resources, /settings/keys, /open/…) are all the single-page app.
  if (!file && (/^\/(resources|connections|settings|admin|open)(\/|$)/.test(p) || plugins.pageByPath(p.split('/')[1] || ''))) file = path.join(PUBLIC, 'index.html');
  if (!file) { res.writeHead(404); return res.end('Not found'); }
  const st = fs.statSync(file), e = pack(file, st);
  const immutable = /-[0-9a-f]{8,}\.woff2$/.test(file);
  const head = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: e.tag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === e.tag) { res.writeHead(304, head); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  if (e.br && /\bbr\b/.test(ae)) { res.writeHead(200, { ...head, 'Content-Encoding': 'br', 'Content-Length': e.br.length }); return res.end(req.method === 'HEAD' ? undefined : e.br); }
  if (e.gz && /\bgzip\b/.test(ae)) { res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': e.gz.length }); return res.end(req.method === 'HEAD' ? undefined : e.gz); }
  res.writeHead(200, { ...head, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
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
  if (ws0 !== 'ws' || !['session', 'proxy', 'assistant'].includes(type)) return reject(404, 'Not Found');
  if (!s) return reject(401, 'Unauthorized');
  if (!auth.originOk(req)) return reject(403, 'Forbidden');
  if (type === 'assistant') {
    return wss.handleUpgrade(req, socket, head, (ws) => {
      ws._wrUser = s.user;
      if (!liveSockets.has(s.sid)) liveSockets.set(s.sid, new Set());
      liveSockets.get(s.sid).add(ws);
      ws.on('close', () => liveSockets.get(s.sid)?.delete(ws));
      assistant.handleSocket(ws, s, {}).catch((e) => { console.error('[assistant]', e.message); ws.close(1011); });
    });
  }
  const u = Upstreams.get(id, s.user);
  const a = u && plugins.protocol(u.kind);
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
    const opts = type === 'session' ? { deviceId: name, query: url.searchParams, action: url.searchParams.get('mode') || a.defaultAction } : { name, query: url.searchParams };
    if (type === 'session') {
      const ev = { user: s.user, owner: u.owner, upstream: { id: u.id, kind: u.kind, name: u.name }, deviceId: name, action: opts.action };
      if (u.owner !== s.user) console.log(`[share] ${s.user} opened ${u.kind}:${u.id} (owned by ${u.owner}) ${opts.action}`);
      const t0 = Date.now();
      hooks.emit('session.open', ev);
      ws.on('close', () => hooks.emit('session.close', { ...ev, durationMs: Date.now() - t0 }));
    }
    Promise.resolve(fn.call(a, ctxFor(u, s), ws, opts)).catch((e) => { console.error(`[ws ${u.kind}]`, e.message); if (ws.readyState <= 1) ws.close(1011, 'Gateway error'); });
  });
});

// Keep-alive: proxies such as Cloudflare close WebSockets after ~100 s without traffic (an idle
// terminal), so ping every 30 s; a socket that misses two pings in a row is dead and is dropped.
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws._wrMissed >= 2) { ws.terminate(); continue; }
    ws._wrMissed = (ws._wrMissed || 0) + 1;
    if (!ws._wrPong) { ws._wrPong = true; ws.on('pong', () => { ws._wrMissed = 0; }); }
    try { ws.ping(); } catch {}
  }
}, 30_000).unref();

// Close remote sessions once their web session has expired.
setInterval(() => {
  for (const [sid, set] of liveSockets) {
    const alive = auth.sessionOf({ headers: { cookie: `__Host-wr=${sid}; wr=${sid}` } }, false);
    if (!alive) { for (const w of set) w.close(4401, 'Session expired'); liveSockets.delete(sid); }
  }
}, 30_000).unref();

const PORT = Number(process.env.WEBREMOTE_PORT || 8443);
const BIND = process.env.WEBREMOTE_BIND || '127.0.0.1';
agents.init({ ctxFor });
plugins.setResolver((user, ref, { kind, need = 'use' } = {}) => {
  const list = Upstreams.listFor(user);
  const u = list.find((x) => x.id === ref) || list.find((x) => x.name === ref);
  if (!u) throw Object.assign(new Error(`No connection "${ref}".`), { status: 404 });
  if (kind && u.kind !== kind) throw Object.assign(new Error(`"${u.name}" is not a ${kind} connection.`), { status: 400 });
  const rank = { use: 1, manage: 2, owner: 3 }, access = Upstreams.access(u, user);
  if ((rank[access] || 0) < rank[need]) throw Object.assign(new Error(`You need ${need} access to "${u.name}".`), { status: 403 });
  const adapter = plugins.protocol(u.kind);
  if (!adapter) throw Object.assign(new Error(`The ${u.kind} plugin is turned off.`), { status: 503 });
  return { ctx: ctxFor(u, { user, csrf: '', publicMode: false }), adapter };
});
await plugins.loadAll();
server.listen(PORT, BIND, () => { identity.bootstrap(); console.log(`[webdesk] ${TLS ? 'https' : 'http'}://${BIND}:${PORT}  protocols: ${plugins.enabledProtocols().map((a) => a.kind).join(', ')}`); });
