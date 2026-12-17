// Sign in with your phone.
// The computer asks for a request and shows a QR holding only its public id. You scan it with a phone
// where you're already signed in (on your own device), check that the code matches, and approve. The
// computer, polling with a separate secret only it knows, then gets its own new session. Requests are
// single-use and live for 3 minutes; the phone sees the computer's browser, OS and IP before approving.
import crypto from 'node:crypto';
import * as auth from './sessions.js';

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
/** The computer asks for a request. `secret` is only for that computer; `id` goes into the QR. */
export function qrStart(ip, ua) {
  const id = crypto.randomBytes(18).toString('base64url'), secret = crypto.randomBytes(24).toString('base64url');
  const code = String(crypto.randomInt(0, 100)).padStart(2, '0');
  qrs.set(id, { secretHash: sha(secret), code, ip, ua: String(ua || '').slice(0, 300), expires: Date.now() + QR_TTL, status: 'pending' });
  return { id, secret, code, expiresIn: QR_TTL };
}
/** The computer polls: { status, user? }, or null for an unknown request or wrong secret. A decided request is used up. */
export function qrPoll(id, secret) {
  const q = qrs.get(String(id || ''));
  if (!q || typeof secret !== 'string' || sha(secret) !== q.secretHash) return null;
  if (q.status === 'pending') return { status: q.expires < Date.now() ? 'expired' : 'pending' };
  qrs.delete(String(id));
  return { status: q.status, user: q.user };
}
