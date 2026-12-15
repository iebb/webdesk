// Sign-in methods beyond password+TOTP, plus account and admin management:
//   passkeys (WebAuthn, discoverable, user verification required)
//   Google (OpenID Connect, auth code + PKCE + nonce, ID token signature checked against Google's JWKS)
//   invites (one-time links; the first-run admin invite is printed to the log)
// A Google account only signs in to a gateway user it was explicitly linked to.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { Users, UsersAdmin, Settings, JsonFile } from './store.js';
import * as auth from './auth.js';
import { revokeAllFor } from './agents.js';
import * as plugins from './plugins.js';

// Sign-in methods from plugins (webdesk.signin): an identity the request already carries, such as a
// Cloudflare Access login. A user links it once while signed in; afterwards it signs them in.
const extKey = (pr) => `${pr.plugin}:${pr.id}`;
async function detected(req) {
  const out = [];
  for (const pr of plugins.signinProviders()) {
    try { const id = await pr.detect(req); if (id?.subject) out.push({ pr, key: extKey(pr), subject: String(id.subject).slice(0, 200), label: String(id.label || id.subject).slice(0, 120) }); }
    catch (e) { console.warn(`[signin] ${extKey(pr)}: ${e.message}`); }
  }
  return out;
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => new Uint8Array(Buffer.from(String(s), 'base64url'));
const err = (status, message) => Object.assign(new Error(message), { status });
const TRUST_PROXY = process.env.WEBREMOTE_TRUST_PROXY === '1';

// The public origin: WEBREMOTE_PUBLIC_URL, else derived from the request.
export function originOf(req) {
  if (process.env.WEBREMOTE_PUBLIC_URL) return new URL(process.env.WEBREMOTE_PUBLIC_URL).origin;
  const proto = (TRUST_PROXY && req.headers['x-forwarded-proto']) || (req.socket.encrypted ? 'https' : 'http');
  const host = (TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host;
  return `${proto}://${host}`;
}
const rpIdOf = (req) => new URL(originOf(req)).hostname;

// Short-lived server-side state for multi-step flows.
const pending = new Map();
function put(data, ttl = 5 * 60_000) { const id = crypto.randomBytes(18).toString('base64url'); pending.set(id, { ...data, expires: Date.now() + ttl }); return id; }
function take(id) { const v = pending.get(String(id)); pending.delete(String(id)); return v && v.expires > Date.now() ? v : null; }
setInterval(() => { for (const [k, v] of pending) if (v.expires < Date.now()) pending.delete(k); }, 60_000).unref();

// ---------------- sign in with your phone (QR) ----------------
// The computer asks for a request and shows a QR holding only its public id. You scan it with a phone
// where you're already signed in (on your own device), check that the code matches, and approve. The
// computer, polling with a separate secret only it knows, then gets its own new session. Requests are
// single-use and live for 3 minutes; the phone sees the computer's browser, OS and IP before approving.
const QR_TTL = 3 * 60_000;
const qrs = new Map(); // public id -> { secretHash, code, ip, ua, expires, status, user? }
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
setInterval(() => { for (const [k, v] of qrs) if (v.expires < Date.now() - 60_000) qrs.delete(k); }, 60_000).unref();
export function qrView(id) {
  const q = qrs.get(String(id));
  if (!q || q.expires < Date.now() || q.status !== 'pending') return null;
  return { code: q.code, device: auth.deviceLabel(q.ua), ip: q.ip, expires: q.expires };
}
export function qrDecide(id, user, approve) {
  const q = qrs.get(String(id));
  if (!q || q.expires < Date.now() || q.status !== 'pending') return false;
  q.status = approve ? 'approved' : 'denied'; q.user = user;
  console.log(`[auth] qr sign-in ${approve ? 'approved' : 'denied'} by ${user} for ${auth.deviceLabel(q.ua)} ip=${q.ip}`);
  return true;
}

// ---------------- invites ----------------
const invites = new JsonFile('invites.json', {}); // sha256(token) -> { user, role, expires, by }
const hashTok = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
export function createInvite(user, role, by, ttlMs = 72 * 3_600_000) {
  const token = crypto.randomBytes(24).toString('base64url');
  for (const [k, v] of Object.entries(invites.data)) if (v.user === user || v.expires < Date.now()) delete invites.data[k];
  invites.data[hashTok(token)] = { user, role, by, expires: Date.now() + ttlMs };
  invites.save();
  return token;
}
export function bootstrap(log = console.log) {
  if (Users.list().length) return;
  const token = createInvite('admin', 'admin', 'setup', 24 * 3_600_000);
  const base = process.env.WEBREMOTE_PUBLIC_URL || `http://localhost:${process.env.WEBREMOTE_PORT || 8443}`;
  log(`\n  First-run setup: open ${base.replace(/\/$/, '')}/#invite=${token}\n  (valid 24 h, one use; restart prints a new one until an admin exists)\n`);
}

// ---------------- Google OIDC ----------------
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const googleCfg = () => {
  const id = Settings.get().googleClientId || process.env.GOOGLE_CLIENT_ID;
  const secret = Settings.secrets().googleClientSecret || process.env.GOOGLE_CLIENT_SECRET;
  return id && secret ? { id, secret } : null;
};
let jwks = { at: 0, keys: [] };
async function googleKey(kid) {
  if (Date.now() - jwks.at > 3_600_000 || !jwks.keys.some((k) => k.kid === kid)) {
    const r = await fetch(GOOGLE_JWKS);
    if (!r.ok) throw err(502, 'Could not reach Google');
    jwks = { at: Date.now(), keys: (await r.json()).keys || [] };
  }
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) throw err(401, 'Unknown Google signing key');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}
export async function verifyGoogleIdToken(idToken, { clientId, nonce, now = Date.now(), keyFor = googleKey }) {
  const [h, p, sig] = String(idToken).split('.');
  if (!h || !p || !sig) throw err(401, 'Malformed ID token');
  const header = JSON.parse(Buffer.from(h, 'base64url'));
  if (header.alg !== 'RS256') throw err(401, 'Unexpected ID token algorithm');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), await keyFor(header.kid), Buffer.from(sig, 'base64url'));
  if (!ok) throw err(401, 'Bad ID token signature');
  const c = JSON.parse(Buffer.from(p, 'base64url'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss)) throw err(401, 'Bad issuer');
  if (c.aud !== clientId) throw err(401, 'Bad audience');
  if (!(c.exp * 1000 > now - 60_000)) throw err(401, 'ID token expired');
  if (c.nonce !== nonce) throw err(401, 'Bad nonce');
  if (!c.sub || c.email_verified !== true) throw err(401, 'Google email not verified');
  return c;
}

function redirect(res, to, cookie) {
  res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) });
  res.end();
}
// Land on "/" through a same-site navigation so the SameSite=Strict session cookie is sent.
function landing(res, hash, cookies = []) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
  res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/${hash}"><title>Signing in…</title><p style="font:14px system-ui;padding:24px">Signing in… <a href="/${hash}">continue</a></p>`);
}
const OA_COOKIE = 'wr_oa';
const oaCookie = (v, maxAge) => `${OA_COOKIE}=${v}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.WEBREMOTE_INSECURE_COOKIE === '1' ? '' : '; Secure'}`;

export async function googleRoute(req, res, url) {
  const g = googleCfg();
  if (url.pathname === '/auth/google') {
    if (!g) return landing(res, '#auth-error=' + encodeURIComponent('Google sign-in is not configured.'));
    const mode = url.searchParams.get('mode') === 'link' ? 'link' : 'login';
    let user = null, sid = null;
    if (mode === 'link') {
      const s = auth.sessionOf(req);
      if (!s) return landing(res, '#auth-error=' + encodeURIComponent('Sign in first.'));
      if (!freshOrEnrolling(s)) return landing(res, '#auth-error=' + encodeURIComponent('For safety, sign in again before linking Google.'));
      user = s.user; sid = s.sid;
    }
    const verifier = crypto.randomBytes(32).toString('base64url');
    const nonce = crypto.randomBytes(16).toString('base64url');
    const bind = crypto.randomBytes(16).toString('base64url');
    const redirectUri = originOf(req) + '/auth/google/callback';
    const state = put({ verifier, nonce, bind, mode, user, sid, redirectUri, publicMode: url.searchParams.get('public') !== '0' }, 10 * 60_000);
    const q = new URLSearchParams({
      client_id: g.id, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
      state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      prompt: 'select_account', // never silently reuse whoever is signed in to Google on a shared PC
    });
    return redirect(res, `${GOOGLE_AUTH}?${q}`, oaCookie(bind, 600));
  }
  if (url.pathname === '/auth/google/callback') {
    const clear = oaCookie('', 0);
    const fail = (m) => landing(res, '#auth-error=' + encodeURIComponent(m), [clear]);
    const st = take(url.searchParams.get('state'));
    const cookieBind = String(req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(OA_COOKIE + '='))?.slice(OA_COOKIE.length + 1);
    if (!st || !cookieBind || cookieBind !== st.bind) return fail('Sign-in expired or was started elsewhere. Try again.');
    if (url.searchParams.get('error')) return fail('Google sign-in was cancelled.');
    if (!g) return fail('Google sign-in is not configured.');
    try {
      const r = await fetch(GOOGLE_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: url.searchParams.get('code') || '', client_id: g.id, client_secret: g.secret, redirect_uri: st.redirectUri, grant_type: 'authorization_code', code_verifier: st.verifier }) });
      const tok = await r.json();
      if (!r.ok || !tok.id_token) return fail('Google rejected the sign-in.');
      const c = await verifyGoogleIdToken(tok.id_token, { clientId: g.id, nonce: st.nonce });
      const ip = req.socket.remoteAddress;
      if (st.mode === 'link') {
        const owner = Users.findBy((rec) => (rec.google || []).some((x) => x.sub === c.sub));
        if (owner && owner.name !== st.user) return fail('That Google account is linked to another user.');
        Users.update(st.user, (rec) => { rec.google = (rec.google || []).filter((x) => x.sub !== c.sub).concat({ sub: c.sub, email: c.email, linkedAt: Date.now() }); });
        console.log(`[auth] ${st.user} linked a Google account`);
        return landing(res, '#security', [clear]);
      }
      const found = Users.findBy((rec) => (rec.google || []).some((x) => x.sub === c.sub));
      if (!found) { auth.noteFailure(ip); return fail(`${c.email} is not linked to any user here. Sign in another way and link it under Security.`); }
      Users.update(found.name, (rec) => { const x = rec.google.find((y) => y.sub === c.sub); x.email = c.email; x.lastUsed = Date.now(); });
      const { sid } = auth.createSession(found.name, { publicMode: st.publicMode, ip, ua: req.headers['user-agent'], method: 'google' });
      return landing(res, '', [clear, auth.cookieFor(sid)]);
    } catch (e) {
      console.warn('[auth] google callback failed:', e.message);
      return fail(e.status === 401 ? 'Google sign-in could not be verified.' : 'Google sign-in failed.');
    }
  }
  return false;
}

// ---------------- helpers ----------------
const freshOrEnrolling = (s) => auth.isFresh(s) || !Users.hasMethod(Users.get(s.user));
function accountView(name) {
  const r = Users.get(name) || {};
  return {
    user: name, role: r.role === 'user' ? 'user' : 'admin',
    password: !!(r.password && r.totp),
    passkeys: (r.passkeys || []).map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt, lastUsed: k.lastUsed, synced: !!k.backedUp })),
    google: (r.google || []).map((g) => ({ sub: g.sub, email: g.email, linkedAt: g.linkedAt, lastUsed: g.lastUsed })),
    ext: (r.ext || []).map((x) => ({ provider: x.provider, label: x.label, subject: x.subject, name: plugins.signinProviders().find((pr) => extKey(pr) === x.provider)?.label || x.provider, linkedAt: x.linkedAt, lastUsed: x.lastUsed })),
  };
}

// Routes before sign-in. Returns true if handled.
export async function publicApi(req, res, url, { json, readJson, clientIp }) {
  const p = url.pathname, m = req.method;
  if (p === '/api/auth/methods' && m === 'GET') return json(res, 200, { google: !!googleCfg(), passkey: true, password: true, ext: (await detected(req)).map((d) => ({ key: d.key, label: d.pr.label, identity: d.label })) }), true;
  if (m !== 'POST' || !p.startsWith('/api/auth/')) return false;
  if (!auth.originOk(req)) return json(res, 403, { error: 'Bad origin' }), true;
  const ip = clientIp(req);
  if (p === '/api/auth/passkey/options') {
    const options = await generateAuthenticationOptions({ rpID: rpIdOf(req), userVerification: 'required', timeout: 120_000 });
    return json(res, 200, { flow: put({ challenge: options.challenge, origin: originOf(req), rpID: rpIdOf(req) }), options }), true;
  }
  if (p === '/api/auth/passkey/verify') {
    if (auth.isThrottled(ip)) return json(res, 429, { error: 'Too many attempts. Try again later.' }), true;
    const body = await readJson(req);
    const st = take(body.flow);
    const credId = String(body.response?.id || '');
    const found = credId && Users.findBy((r) => (r.passkeys || []).some((k) => k.id === credId));
    const key = found?.rec.passkeys.find((k) => k.id === credId);
    if (!st || !key) { auth.noteFailure(ip); return json(res, 401, { error: st ? 'This passkey is not registered here.' : 'Sign-in expired. Try again.' }), true; }
    let v;
    try {
      v = await verifyAuthenticationResponse({ response: body.response, expectedChallenge: st.challenge, expectedOrigin: st.origin, expectedRPID: st.rpID, requireUserVerification: true,
        authenticator: { credentialID: fromB64u(key.id), credentialPublicKey: fromB64u(key.publicKey), counter: key.counter || 0, transports: key.transports } });
    } catch (e) { v = { verified: false }; console.warn('[auth] passkey verify:', e.message); }
    if (!v.verified) { auth.noteFailure(ip); return json(res, 401, { error: 'Passkey could not be verified.' }), true; }
    Users.update(found.name, (r) => { const k = r.passkeys.find((x) => x.id === credId); k.counter = v.authenticationInfo.newCounter; k.lastUsed = Date.now(); });
    const { sid, session } = auth.createSession(found.name, { publicMode: body.publicMode, ip, ua: req.headers['user-agent'], method: 'passkey' });
    return json(res, 200, { user: session.user }, { 'Set-Cookie': auth.cookieFor(sid) }), true;
  }
  if (p.startsWith('/api/auth/ext/')) {
    if (auth.isThrottled(ip)) return json(res, 429, { error: 'Too many attempts. Try again later.' }), true;
    const key = decodeURIComponent(p.slice('/api/auth/ext/'.length));
    const body = await readJson(req, 1024);
    const d = (await detected(req)).find((x) => x.key === key);
    if (!d) { auth.noteFailure(ip); return json(res, 401, { error: 'No signed-in identity was found for this method.' }), true; }
    const found = Users.findBy((r) => (r.ext || []).some((x) => x.provider === key && x.subject === d.subject));
    if (!found) { auth.noteFailure(ip); return json(res, 401, { error: `${d.label} is not linked to any user here. Sign in another way and link it under Settings → Account.` }), true; }
    Users.update(found.name, (r) => { const x = r.ext.find((y) => y.provider === key && y.subject === d.subject); x.lastUsed = Date.now(); x.label = d.label; });
    const { sid, session } = auth.createSession(found.name, { publicMode: body.publicMode, ip, ua: req.headers['user-agent'], method: key });
    return json(res, 200, { user: session.user }, { 'Set-Cookie': auth.cookieFor(sid) }), true;
  }
  if (p === '/api/auth/qr/start') {
    if (auth.isThrottled(ip)) return json(res, 429, { error: 'Too many attempts. Try again later.' }), true;
    auth.noteFailure(ip); // each request counts toward the per-IP limit (20 per 15 minutes)
    const id = crypto.randomBytes(18).toString('base64url'), secret = crypto.randomBytes(24).toString('base64url');
    const code = String(crypto.randomInt(0, 100)).padStart(2, '0');
    qrs.set(id, { secretHash: sha(secret), code, ip, ua: String(req.headers['user-agent'] || '').slice(0, 300), expires: Date.now() + QR_TTL, status: 'pending' });
    const url = `${originOf(req)}/#approve=${id}`;
    return json(res, 200, { id, secret, code, url, expiresIn: QR_TTL, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 240 }) }), true;
  }
  if (p === '/api/auth/qr/poll') {
    const body = await readJson(req, 1024);
    const q = qrs.get(String(body.id || ''));
    if (!q || typeof body.secret !== 'string' || sha(body.secret) !== q.secretHash) return json(res, 404, { status: 'expired' }), true;
    if (q.status === 'pending') return json(res, 200, { status: q.expires < Date.now() ? 'expired' : 'pending' }), true;
    qrs.delete(String(body.id));
    if (q.status !== 'approved' || !Users.get(q.user)) return json(res, 200, { status: 'denied' }), true;
    const { sid, session } = auth.createSession(q.user, { publicMode: true, ip, ua: req.headers['user-agent'], method: 'qr' });
    return json(res, 200, { status: 'approved', user: session.user }, { 'Set-Cookie': auth.cookieFor(sid) }), true;
  }
  if (p === '/api/auth/invite') {
    if (auth.isThrottled(ip)) return json(res, 429, { error: 'Too many attempts. Try again later.' }), true;
    const body = await readJson(req, 4096);
    const k = hashTok(body.token);
    const inv = invites.data[k];
    if (!inv || inv.expires < Date.now()) { auth.noteFailure(ip); return json(res, 401, { error: 'This invite link is invalid or has expired.' }), true; }
    delete invites.data[k]; invites.save();
    if (!Users.get(inv.user)) Users.set(inv.user, { role: inv.role, createdAt: Date.now(), passkeys: [], google: [] });
    else { // re-invite = account recovery: old sign-in methods (possibly an attacker's) and sessions are dropped
      Users.update(inv.user, (r) => { r.role = inv.role; delete r.password; delete r.totp; r.passkeys = []; r.google = []; r.ext = []; r.devices = []; });
      auth.logoutAllFor(inv.user); revokeAllFor(inv.user);
    }
    const { sid, session } = auth.createSession(inv.user, { publicMode: body.publicMode, ip, ua: req.headers['user-agent'], method: 'invite' });
    return json(res, 200, { user: session.user }, { 'Set-Cookie': auth.cookieFor(sid) }), true;
  }
  return false;
}

// Routes for a signed-in user (CSRF already checked for writes). Returns true if handled.
export async function accountApi(req, res, parts, s, { json, readJson }) {
  const m = req.method;
  const me = Users.get(s.user);
  const isAdmin = Users.isAdmin(me);
  // Approving a computer's QR sign-in. Only from your own device, and never while enrolling.
  if (parts[0] === 'qr' && parts[1]) {
    if (s.publicMode) return json(res, 403, { error: 'Approve sign-ins from your own device, not a shared computer.' }), true;
    if (!Users.hasMethod(me)) return json(res, 403, { error: 'Add a sign-in method first.' }), true;
    if (m === 'GET') { const v = qrView(parts[1]); return json(res, v ? 200 : 404, v || { error: 'This sign-in request has expired or was already used.' }), true; }
    if (m === 'POST') { const b = await readJson(req, 256); return qrDecide(parts[1], s.user, b.approve === true) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'This sign-in request has expired or was already used.' }), true; }
  }
  if (parts[0] === 'account') {
    if (parts.length === 1 && m === 'GET') return json(res, 200, { ...accountView(s.user), extAvailable: (await detected(req)).map((d) => ({ key: d.key, name: d.pr.label, identity: d.label })), fresh: freshOrEnrolling(s), freshUntil: s.created + auth.FRESH_MS, googleAvailable: !!googleCfg() }), true;
    if (!['GET'].includes(m) && !freshOrEnrolling(s)) return json(res, 403, { error: 'For safety, sign out and sign in again (within 10 minutes) before changing sign-in methods.', reauth: true }), true;
    const remaining = (r, change) => { const c = structuredClone({ password: r.password, totp: r.totp, passkeys: r.passkeys || [], google: r.google || [], ext: r.ext || [] }); change(c); return Users.hasMethod(c); };

    if (parts[1] === 'passkeys' && parts[2] === 'options' && m === 'POST') {
      const options = await generateRegistrationOptions({
        rpName: 'webremote', rpID: rpIdOf(req), userID: me.webauthnId || (Users.update(s.user, (r) => { r.webauthnId = crypto.randomBytes(16).toString('base64url'); }).webauthnId),
        userName: s.user, attestationType: 'none', timeout: 120_000,
        excludeCredentials: (me.passkeys || []).map((k) => ({ id: fromB64u(k.id), type: 'public-key', transports: k.transports })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      return json(res, 200, { flow: put({ challenge: options.challenge, origin: originOf(req), rpID: rpIdOf(req), user: s.user }), options }), true;
    }
    if (parts[1] === 'passkeys' && parts.length === 2 && m === 'POST') {
      const body = await readJson(req);
      const st = take(body.flow);
      if (!st || st.user !== s.user) return json(res, 400, { error: 'Passkey setup expired. Try again.' }), true;
      let v;
      try { v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: st.challenge, expectedOrigin: st.origin, expectedRPID: st.rpID, requireUserVerification: true }); }
      catch (e) { return json(res, 400, { error: 'Passkey could not be verified: ' + e.message }), true; }
      if (!v.verified) return json(res, 400, { error: 'Passkey could not be verified.' }), true;
      const i = v.registrationInfo;
      const id = b64u(i.credentialID);
      if (Users.findBy((r) => (r.passkeys || []).some((k) => k.id === id))) return json(res, 409, { error: 'This passkey is already registered.' }), true;
      const name = String(body.name || '').trim().slice(0, 60) || `Passkey ${new Date().toISOString().slice(0, 10)}`;
      Users.update(s.user, (r) => { r.passkeys = (r.passkeys || []).concat({ id, publicKey: b64u(i.credentialPublicKey), counter: i.counter, transports: body.response?.response?.transports || [], backedUp: !!i.credentialBackedUp, name, createdAt: Date.now() }); });
      console.log(`[auth] ${s.user} added a passkey`);
      return json(res, 201, accountView(s.user)), true;
    }
    if (parts[1] === 'passkeys' && parts[2] && m === 'DELETE') {
      const id = decodeURIComponent(parts[2]);
      if (!remaining(me, (c) => { c.passkeys = c.passkeys.filter((k) => k.id !== id); })) return json(res, 400, { error: 'This is your last sign-in method. Add another one first.' }), true;
      Users.update(s.user, (r) => { r.passkeys = (r.passkeys || []).filter((k) => k.id !== id); });
      return json(res, 200, accountView(s.user)), true;
    }
    if (parts[1] === 'ext' && parts[2] && m === 'POST') {
      const key = decodeURIComponent(parts[2]);
      const d = (await detected(req)).find((x) => x.key === key);
      if (!d) return json(res, 400, { error: 'No identity to link was found in this request.' }), true;
      const other = Users.findBy((r) => (r.ext || []).some((x) => x.provider === key && x.subject === d.subject));
      if (other && other.name !== s.user) return json(res, 409, { error: `${d.label} is already linked to another user.` }), true;
      Users.update(s.user, (r) => { r.ext = (r.ext || []).filter((x) => !(x.provider === key && x.subject === d.subject)).concat({ provider: key, subject: d.subject, label: d.label, linkedAt: Date.now() }); });
      return json(res, 200, accountView(s.user)), true;
    }
    if (parts[1] === 'ext' && parts[2] && parts[3] && m === 'DELETE') {
      const key = decodeURIComponent(parts[2]), sub = decodeURIComponent(parts[3]);
      if (!remaining(me, (c) => { c.ext = c.ext.filter((x) => !(x.provider === key && x.subject === sub)); })) return json(res, 400, { error: 'This is your last sign-in method. Add another one first.' }), true;
      Users.update(s.user, (r) => { r.ext = (r.ext || []).filter((x) => !(x.provider === key && x.subject === sub)); });
      return json(res, 200, accountView(s.user)), true;
    }
    if (parts[1] === 'google' && parts[2] && m === 'DELETE') {
      const sub = decodeURIComponent(parts[2]);
      if (!remaining(me, (c) => { c.google = c.google.filter((g) => g.sub !== sub); })) return json(res, 400, { error: 'This is your last sign-in method. Add another one first.' }), true;
      Users.update(s.user, (r) => { r.google = (r.google || []).filter((g) => g.sub !== sub); });
      return json(res, 200, accountView(s.user)), true;
    }
    if (parts[1] === 'password' && parts[2] === 'totp' && m === 'POST') {
      const secret = auth.newTotpSecret();
      const flow = put({ secret, user: s.user }, 10 * 60_000);
      return json(res, 200, { flow, secret, qrDataUrl: await QRCode.toDataURL(auth.totpUri(s.user, secret), { margin: 1, width: 220 }) }), true;
    }
    if (parts[1] === 'password' && parts.length === 2 && m === 'PUT') {
      const body = await readJson(req, 4096);
      const st = take(body.flow);
      if (!st || st.user !== s.user) return json(res, 400, { error: 'Setup expired. Start again.' }), true;
      if (String(body.password || '').length < 12) return json(res, 400, { error: 'Use at least 12 characters.' }), true;
      if (!auth.checkTotp(body.code, st.secret)) { pending.set(body.flow, st); return json(res, 400, { error: 'That code is not right. Check the time on your phone and try again.' }), true; }
      Users.update(s.user, (r) => { r.password = auth.hashPassword(String(body.password)); r.totp = st.secret; });
      return json(res, 200, accountView(s.user)), true;
    }
    if (parts[1] === 'password' && m === 'DELETE') {
      if (!remaining(me, (c) => { c.password = null; })) return json(res, 400, { error: 'This is your last sign-in method. Add another one first.' }), true;
      Users.update(s.user, (r) => { delete r.password; delete r.totp; });
      return json(res, 200, accountView(s.user)), true;
    }
    return json(res, 404, { error: 'Not found' }), true;
  }

  if (parts[0] === 'admin') {
    if (!isAdmin) return json(res, 403, { error: 'Admins only' }), true;
    if (parts[1] === 'settings' && m === 'GET') {
      const c = Settings.get();
      return json(res, 200, { googleClientId: c.googleClientId || '', googleSecretSet: !!Settings.secrets().googleClientSecret, googleFromEnv: !!process.env.GOOGLE_CLIENT_ID, redirectUri: originOf(req) + '/auth/google/callback' }), true;
    }
    if (parts[1] === 'settings' && m === 'PUT') {
      const b = await readJson(req, 8192);
      Settings.update({ config: { googleClientId: String(b.googleClientId || '').trim().slice(0, 200) }, secrets: b.googleClientSecret ? { googleClientSecret: String(b.googleClientSecret).trim().slice(0, 200) } : undefined });
      return json(res, 200, { ok: true }), true;
    }
    if (parts[1] === 'users' && parts.length === 2 && m === 'GET') {
      return json(res, 200, Users.all().map((u) => ({ name: u.name, role: u.role === 'user' ? 'user' : 'admin', methods: Users.methods(u), createdAt: u.createdAt }))), true;
    }
    if (parts[1] === 'users' && parts.length === 2 && m === 'POST') {
      const b = await readJson(req, 4096);
      const name = String(b.name || '').trim();
      if (!/^[A-Za-z0-9._@-]{2,64}$/.test(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) return json(res, 400, { error: 'Use 2–64 letters, digits, dot, dash, underscore or @.' }), true;
      if (Users.get(name) && !b.recover) return json(res, 409, { error: 'That user already exists.' }), true;
      const token = createInvite(name, b.role === 'admin' ? 'admin' : 'user', s.user);
      return json(res, 201, { link: `${originOf(req)}/#invite=${token}`, expiresInHours: 72 }), true;
    }
    if (parts[1] === 'users' && parts[2] && m === 'DELETE') {
      const name = decodeURIComponent(parts[2]);
      if (name === s.user) return json(res, 400, { error: 'You cannot remove yourself.' }), true;
      UsersAdmin.remove(name); auth.logoutAllFor(name); (await import('./agents.js')).revokeAllFor(name);
      return json(res, 200, { ok: true }), true;
    }
  }
  return false;
}
