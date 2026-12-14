// Sign-in (password + TOTP), in-memory sessions with idle/absolute timeouts,
// CSRF and Origin checks, and login throttling. Built for shared/untrusted PCs:
// no "remember me", session cookie only, and a "public computer" flag that
// viewers use to disable clipboard/file transfer.
import crypto from 'node:crypto';
import otplib from 'otplib';
import { Users } from './store.js';
import * as hooks from './hooks.js';

const { authenticator } = otplib;
authenticator.options = { window: 1 };

export const IDLE_MS = Number(process.env.WEBREMOTE_IDLE_MIN || 15) * 60_000;
export const ABSOLUTE_MS = Number(process.env.WEBREMOTE_ABSOLUTE_HOURS || 8) * 3_600_000;
const SECURE = process.env.WEBREMOTE_INSECURE_COOKIE !== '1';
const COOKIE = SECURE ? '__Host-wr' : 'wr';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [, s, h] = String(stored || 'scrypt$$').split('$');
  const want = Buffer.from(h || '', 'base64');
  const got = crypto.scryptSync(String(pw), Buffer.from(s || '', 'base64'), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });
  return want.length === 32 && crypto.timingSafeEqual(want, got);
}
export const checkTotp = (code, secret) => authenticator.check(String(code || ''), secret);
export const newTotpSecret = () => authenticator.generateSecret();
export const totpUri = (user, secret) => authenticator.keyuri(user, 'webremote', secret);

// ---- throttling: 5 failures per user or 20 per IP within 15 minutes -> locked for the rest of the window
const fails = new Map();
function throttled(key, limit) { const f = fails.get(key); return f && f.until > Date.now() && f.n >= limit; }
function fail(key) { const f = fails.get(key); if (!f || f.until < Date.now()) fails.set(key, { n: 1, until: Date.now() + 15 * 60_000 }); else f.n++; }

// ---- sessions
const sessions = new Map(); // sid -> { user, csrf, created, seen, publicMode, ip, ua }
setInterval(() => { for (const [k, s] of sessions) if (expired(s)) sessions.delete(k); for (const [k, f] of fails) if (f.until < Date.now()) fails.delete(k); }, 60_000).unref();
const expired = (s) => Date.now() - s.seen > IDLE_MS || Date.now() - s.created > ABSOLUTE_MS;

export function login({ user, password, totp, publicMode }, ip, ua) {
  if (throttled('u:' + user, 5) || throttled('ip:' + ip, 20)) return { error: 'Too many attempts. Try again later.' };
  const rec = Users.get(String(user));
  const usable = rec?.password && rec?.totp;
  const ok = usable ? verifyPassword(password, rec.password) : (verifyPassword(password, DUMMY), false);
  const totpOk = ok && authenticator.check(String(totp || ''), rec.totp);
  if (!ok || !totpOk) { fail('u:' + user); fail('ip:' + ip); return { error: 'Invalid user, password or code.' }; }
  return createSession(String(user), { publicMode, ip, ua, method: 'password' });
}
const DUMMY = hashPassword('timing-equalizer');
export const isThrottled = (ip) => throttled('ip:' + ip, 20);
export const noteFailure = (ip) => fail('ip:' + ip);

// Every sign-in method (password+TOTP, passkey, Google, invite) ends here.
export function createSession(user, { publicMode = true, ip, ua, method }) {
  const sid = crypto.randomBytes(32).toString('base64url');
  // Shared vs. trusted is asked by a prompt right after sign-in; until answered the session is treated as shared.
  const s = { user, csrf: crypto.randomBytes(24).toString('base64url'), created: Date.now(), seen: Date.now(), publicMode: true, modeAsked: false, ip, ua: String(ua || '').slice(0, 200), method };
  sessions.set(sid, s);
  console.log(`[auth] login user=${user} method=${method} ip=${ip}`);
  hooks.emit('auth.login', { user, method, ip, ua: s.ua });
  return { sid, session: s };
}
// Changing sign-in methods needs a recent sign-in (or an enrollment session with no method yet).
export const FRESH_MS = 10 * 60_000;
export const isFresh = (s) => Date.now() - s.created < FRESH_MS;

export function cookieFor(sid) {
  return `${COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Strict${SECURE ? '; Secure' : ''}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${SECURE ? '; Secure' : ''}`;

function sidFrom(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE) return v;
  }
  return null;
}

// touch=false for background polling, so it cannot keep an idle session alive.
export function sessionOf(req, touch = true) {
  const sid = sidFrom(req);
  const s = sid && sessions.get(sid);
  if (!s) return null;
  if (expired(s)) { sessions.delete(sid); return null; }
  if (touch) s.seen = Date.now();
  return { sid, ...s, ref: s };
}
// Answer the "whose computer is this?" prompt once; afterwards only tightening to shared is allowed.
export function setMode(s, publicMode) {
  const ref = s.ref;
  if (!ref.modeAsked) { ref.publicMode = publicMode !== false; ref.modeAsked = true; }
  else if (publicMode === true) ref.publicMode = true;
  else return false;
  console.log(`[auth] user=${ref.user} computer=${ref.publicMode ? 'shared' : 'trusted'}`);
  return true;
}
// ---- trusted devices: "My own device" is remembered per browser so the question isn't asked again.
// The cookie holds a random token; the server keeps only its hash, per user, and can forget it.
const DEV_COOKIE = SECURE ? '__Host-wrdev' : 'wrdev';
export const DEVICE_DAYS = 90;
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
export function rememberDevice(user, ua) {
  const id = crypto.randomBytes(6).toString('hex'), token = crypto.randomBytes(32).toString('base64url');
  Users.update(user, (r) => {
    r.devices = (r.devices || []).filter((d) => d.expires > Date.now()).slice(-19);
    r.devices.push({ id, hash: sha(token), label: deviceLabel(ua), created: Date.now(), lastUsed: Date.now(), expires: Date.now() + DEVICE_DAYS * 86_400_000 });
  });
  return `${DEV_COOKIE}=${id}.${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_DAYS * 86400}${SECURE ? '; Secure' : ''}`;
}
export const forgetDeviceCookie = () => `${DEV_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${SECURE ? '; Secure' : ''}`;
function deviceCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) { const [k, v] = part.trim().split('='); if (k === DEV_COOKIE) return v || ''; }
  return null;
}
/** The trusted-device record this browser proves for user, or null. Updates lastUsed. */
export function trustedDevice(req, user) {
  const c = deviceCookie(req); if (!c) return null;
  const [id, token] = c.split('.');
  const d = (Users.get(user)?.devices || []).find((x) => x.id === id);
  if (!d || !token || d.expires < Date.now()) return null;
  const a = Buffer.from(d.hash), b = Buffer.from(sha(token));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  Users.update(user, (r) => { const x = r.devices.find((y) => y.id === id); if (x) x.lastUsed = Date.now(); });
  return d;
}
export const currentDeviceId = (req) => (deviceCookie(req) || '').split('.')[0] || null;
export function forgetDevice(user, id) { Users.update(user, (r) => { r.devices = (r.devices || []).filter((d) => d.id !== id); }); }
export function deviceLabel(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux|CrOS/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

export function logout(req) { const sid = sidFrom(req); if (sid) sessions.delete(sid); }
export function logoutAllFor(user) { for (const [k, s] of sessions) if (s.user === user) sessions.delete(k); }

// Same-origin check for state-changing requests and WebSocket upgrades.
const PUBLIC_HOST = (() => { try { return process.env.WEBREMOTE_PUBLIC_URL ? new URL(process.env.WEBREMOTE_PUBLIC_URL).host : ''; } catch { return ''; } })();
export function originOk(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  const host = PUBLIC_HOST || (process.env.WEBREMOTE_TRUST_PROXY === '1' && req.headers['x-forwarded-host']) || req.headers.host;
  try { return new URL(origin).host === host; } catch { return false; }
}
export function csrfOk(req, s) {
  const t = req.headers['x-csrf-token'];
  return typeof t === 'string' && t.length === s.csrf.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(s.csrf));
}
