// Signing in: the only API routes that work without a session.
//   password + authenticator code, passkeys, plugin identities, phone QR, invites. (Google: auth/google.js)
import QRCode from 'qrcode';
import { generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { dispatch, route } from '../http/router.js';
import { clientIp, httpError, json } from '../http/io.js';
import { detected } from '../auth/external.js';
import { put, take } from '../auth/flows.js';
import { googleCfg } from '../auth/google.js';
import { redeemInvite } from '../auth/invites.js';
import { originOf, rpIdOf } from '../auth/origin.js';
import { qrPoll, qrStart } from '../auth/phone.js';
import * as auth from '../auth/sessions.js';
import { Users } from '../core/store.js';

const fromB64u = (s) => new Uint8Array(Buffer.from(String(s), 'base64url'));
const notThrottled = (ip) => { if (auth.isThrottled(ip)) throw httpError(429, 'Too many attempts. Try again later.'); };
const refuse = (ip, message) => { auth.noteFailure(ip); return httpError(401, message); };
function signIn({ req, ip, send }, user, method, publicMode, extra = {}) {
  const { sid, session } = auth.createSession(user, { publicMode, ip, ua: req.headers['user-agent'], method });
  send(200, { ...extra, user: session.user }, { 'Set-Cookie': auth.cookieFor(sid) });
}

const routes = [
  route('POST', '/login', async ({ req, ip, body, send }) => {
    const r = auth.login(await body(4096), ip, String(req.headers['user-agent'] || '').slice(0, 200));
    if (r.error) throw httpError(401, r.error);
    send(200, { user: r.session.user, csrf: r.session.csrf, publicMode: r.session.publicMode }, { 'Set-Cookie': auth.cookieFor(r.sid) });
  }),

  route('GET', '/auth/methods', async ({ req }) => ({ google: !!googleCfg(), passkey: true, password: true, ext: (await detected(req)).map((d) => ({ key: d.key, label: d.pr.label, identity: d.label })) })),

  route('POST', '/auth/passkey/options', async ({ req }) => {
    const options = await generateAuthenticationOptions({ rpID: rpIdOf(req), userVerification: 'required', timeout: 120_000 });
    return { flow: put({ challenge: options.challenge, origin: originOf(req), rpID: rpIdOf(req) }), options };
  }),
  route('POST', '/auth/passkey/verify', async (c) => {
    const { ip } = c;
    notThrottled(ip);
    const body = await c.body();
    const st = take(body.flow);
    const credId = String(body.response?.id || '');
    const found = credId && Users.findBy((r) => (r.passkeys || []).some((k) => k.id === credId));
    const key = found?.rec.passkeys.find((k) => k.id === credId);
    if (!st || !key) throw refuse(ip, st ? 'This passkey is not registered here.' : 'Sign-in expired. Try again.');
    let v;
    try {
      v = await verifyAuthenticationResponse({ response: body.response, expectedChallenge: st.challenge, expectedOrigin: st.origin, expectedRPID: st.rpID, requireUserVerification: true,
        authenticator: { credentialID: fromB64u(key.id), credentialPublicKey: fromB64u(key.publicKey), counter: key.counter || 0, transports: key.transports } });
    } catch (e) { v = { verified: false }; console.warn('[auth] passkey verify:', e.message); }
    if (!v.verified) throw refuse(ip, 'Passkey could not be verified.');
    Users.update(found.name, (r) => { const k = r.passkeys.find((x) => x.id === credId); k.counter = v.authenticationInfo.newCounter; k.lastUsed = Date.now(); });
    signIn(c, found.name, 'passkey', body.publicMode);
  }),

  // An identity found by a plugin (webdesk.signin), linked to a user earlier.
  route('POST', '/auth/ext/:key', async (c) => {
    const { req, ip, params: { key } } = c;
    notThrottled(ip);
    const body = await c.body(1024);
    const d = (await detected(req)).find((x) => x.key === key);
    if (!d) throw refuse(ip, 'No signed-in identity was found for this method.');
    const found = Users.findBy((r) => (r.ext || []).some((x) => x.provider === key && x.subject === d.subject));
    if (!found) throw refuse(ip, `${d.label} is not linked to any user here. Sign in another way and link it under Settings → Account.`);
    Users.update(found.name, (r) => { const x = r.ext.find((y) => y.provider === key && y.subject === d.subject); x.lastUsed = Date.now(); x.label = d.label; });
    signIn(c, found.name, key, body.publicMode);
  }),

  route('POST', '/auth/qr/start', async ({ req, ip }) => {
    notThrottled(ip);
    auth.noteFailure(ip); // each request counts toward the per-IP limit (20 per 15 minutes)
    const q = qrStart(ip, req.headers['user-agent']);
    const url = `${originOf(req)}/#approve=${q.id}`;
    return { ...q, url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 240 }) };
  }),
  route('POST', '/auth/qr/poll', async (c) => {
    const body = await c.body(1024);
    const q = qrPoll(body.id, body.secret);
    if (!q) return c.send(404, { status: 'expired' });
    if (q.status === 'pending' || q.status === 'expired') return q;
    if (q.status !== 'approved' || !Users.get(q.user)) return { status: 'denied' };
    signIn(c, q.user, 'qr', true, { status: 'approved' });
  }),

  route('POST', '/auth/invite', async (c) => {
    notThrottled(c.ip);
    const body = await c.body(4096);
    const user = redeemInvite(body.token);
    if (!user) throw refuse(c.ip, 'This invite link is invalid or has expired.');
    signIn(c, user, 'invite', body.publicMode);
  }),
];

/** Returns false when the path is not a sign-in route. */
export async function signInApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1);
  if (parts[0] !== 'auth' && parts[0] !== 'login') return false;
  if (req.method !== 'GET' && !auth.originOk(req)) { json(res, 403, { error: 'Bad origin' }); return true; }
  return dispatch(routes, parts, { req, res, url, ip: clientIp(req) });
}
