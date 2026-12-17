// Google sign-in (OpenID Connect): auth code + PKCE + nonce, ID token signature checked against Google's
// keys. A Google account only signs in to a gateway user it was explicitly linked to.
import crypto from 'node:crypto';
import { Settings, Users } from '../core/store.js';
import { httpError } from '../http/io.js';
import { freshOrEnrolling } from './account.js';
import { put, take } from './flows.js';
import { originOf } from './origin.js';
import * as auth from './sessions.js';

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
export const googleCfg = () => {
  const id = Settings.get().googleClientId || process.env.GOOGLE_CLIENT_ID;
  const secret = Settings.secrets().googleClientSecret || process.env.GOOGLE_CLIENT_SECRET;
  return id && secret ? { id, secret } : null;
};
let jwks = { at: 0, keys: [] };
async function googleKey(kid) {
  if (Date.now() - jwks.at > 3_600_000 || !jwks.keys.some((k) => k.kid === kid)) {
    const r = await fetch(GOOGLE_JWKS);
    if (!r.ok) throw httpError(502, 'Could not reach Google');
    jwks = { at: Date.now(), keys: (await r.json()).keys || [] };
  }
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) throw httpError(401, 'Unknown Google signing key');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}
export async function verifyGoogleIdToken(idToken, { clientId, nonce, now = Date.now(), keyFor = googleKey }) {
  const [h, p, sig] = String(idToken).split('.');
  if (!h || !p || !sig) throw httpError(401, 'Malformed ID token');
  const header = JSON.parse(Buffer.from(h, 'base64url'));
  if (header.alg !== 'RS256') throw httpError(401, 'Unexpected ID token algorithm');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), await keyFor(header.kid), Buffer.from(sig, 'base64url'));
  if (!ok) throw httpError(401, 'Bad ID token signature');
  const c = JSON.parse(Buffer.from(p, 'base64url'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss)) throw httpError(401, 'Bad issuer');
  if (c.aud !== clientId) throw httpError(401, 'Bad audience');
  if (!(c.exp * 1000 > now - 60_000)) throw httpError(401, 'ID token expired');
  if (c.nonce !== nonce) throw httpError(401, 'Bad nonce');
  if (!c.sub || c.email_verified !== true) throw httpError(401, 'Google email not verified');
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
