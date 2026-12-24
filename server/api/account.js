// The signed-in user's own sign-in methods, and approving another computer's sign-in.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import { accountView, freshOrEnrolling, keepsMethod } from '../auth/account.js';
import { detected } from '../auth/external.js';
import { put, restore, take } from '../auth/flows.js';
import { googleCfg } from '../auth/google.js';
import { originOf, rpIdOf } from '../auth/origin.js';
import { qrDecide, qrView } from '../auth/phone.js';
import * as auth from '../auth/sessions.js';
import { Users } from '../core/store.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => new Uint8Array(Buffer.from(String(s), 'base64url'));

/** A route that changes sign-in methods: needs a recent sign-in. */
const change = (method, path, handler) => route(method, path, (c) => {
  if (!freshOrEnrolling(c.s)) throw httpError(403, 'For safety, sign out and sign in again (within 10 minutes) before changing sign-in methods.', { reauth: true });
  return handler(c);
});
/** Remove a sign-in method, unless it is the last one. */
function drop(user, edit) {
  if (!keepsMethod(user, edit)) throw httpError(400, 'This is your last sign-in method. Add another one first.');
  Users.update(user, edit);
  return accountView(user);
}

// Approving a computer's QR sign-in. Only from your own device, and never while enrolling.
const canApprove = ({ s, enrolling }) => {
  if (s.publicMode) throw httpError(403, 'Approve sign-ins from your own device, not a shared computer.');
  if (enrolling) throw httpError(403, 'Add a sign-in method first.');
};
const used = () => httpError(404, 'This sign-in request has expired or was already used.');

export default [
  route('GET', '/qr/:id', (c) => { canApprove(c); const v = qrView(c.params.id); if (!v) throw used(); return v; }),
  route('POST', '/qr/:id', async (c) => { canApprove(c); const b = await c.body(256); if (!qrDecide(c.params.id, c.user, b.approve === true)) throw used(); }),

  route('GET', '/account', async ({ req, s, user }) => ({ ...accountView(user), extAvailable: (await detected(req)).map((d) => ({ key: d.key, name: d.pr.label, identity: d.label })), fresh: freshOrEnrolling(s), freshUntil: s.created + auth.FRESH_MS, googleAvailable: !!googleCfg() })),

  change('POST', '/account/passkeys/options', async ({ req, user, rec }) => {
    const options = await generateRegistrationOptions({
      rpName: 'webremote', rpID: rpIdOf(req), // The stored id is the base64url text of the user handle, so passkeys made before keep matching.
      userID: fromB64u(rec.webauthnId || Users.update(user, (r) => { r.webauthnId = crypto.randomBytes(16).toString('base64url'); }).webauthnId),
      userName: user, attestationType: 'none', timeout: 120_000,
      excludeCredentials: (rec.passkeys || []).map((k) => ({ id: k.id, transports: k.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    return { flow: put({ challenge: options.challenge, origin: originOf(req), rpID: rpIdOf(req), user }), options };
  }),
  change('POST', '/account/passkeys', async ({ user, body: read, send }) => {
    const body = await read();
    const st = take(body.flow);
    if (!st || st.user !== user) throw httpError(400, 'Passkey setup expired. Try again.');
    let v;
    try { v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: st.challenge, expectedOrigin: st.origin, expectedRPID: st.rpID, requireUserVerification: true }); }
    catch (e) { throw httpError(400, 'Passkey could not be verified: ' + e.message); }
    if (!v.verified) throw httpError(400, 'Passkey could not be verified.');
    const i = v.registrationInfo, id = i.credential.id;
    if (Users.findBy((r) => (r.passkeys || []).some((k) => k.id === id))) throw httpError(409, 'This passkey is already registered.');
    const name = String(body.name || '').trim().slice(0, 60) || `Passkey ${new Date().toISOString().slice(0, 10)}`;
    Users.update(user, (r) => { r.passkeys = (r.passkeys || []).concat({ id, publicKey: b64u(i.credential.publicKey), counter: i.credential.counter, transports: body.response?.response?.transports || [], backedUp: !!i.credentialBackedUp, name, createdAt: Date.now() }); });
    console.log(`[auth] ${user} added a passkey`);
    send(201, accountView(user));
  }),
  change('DELETE', '/account/passkeys/:id', ({ user, params }) => drop(user, (r) => { r.passkeys = (r.passkeys || []).filter((k) => k.id !== params.id); })),

  change('POST', '/account/ext/:key', async ({ req, user, params: { key } }) => {
    const d = (await detected(req)).find((x) => x.key === key);
    if (!d) throw httpError(400, 'No identity to link was found in this request.');
    const other = Users.findBy((r) => (r.ext || []).some((x) => x.provider === key && x.subject === d.subject));
    if (other && other.name !== user) throw httpError(409, `${d.label} is already linked to another user.`);
    Users.update(user, (r) => { r.ext = (r.ext || []).filter((x) => !(x.provider === key && x.subject === d.subject)).concat({ provider: key, subject: d.subject, label: d.label, linkedAt: Date.now() }); });
    return accountView(user);
  }),
  change('DELETE', '/account/ext/:key/:subject', ({ user, params: { key, subject } }) => drop(user, (r) => { r.ext = (r.ext || []).filter((x) => !(x.provider === key && x.subject === subject)); })),
  change('DELETE', '/account/google/:sub', ({ user, params }) => drop(user, (r) => { r.google = (r.google || []).filter((g) => g.sub !== params.sub); })),

  change('POST', '/account/password/totp', async ({ user }) => {
    const secret = auth.newTotpSecret();
    return { flow: put({ secret, user }, 10 * 60_000), secret, qrDataUrl: await QRCode.toDataURL(auth.totpUri(user, secret), { margin: 1, width: 220 }) };
  }),
  change('PUT', '/account/password', async ({ user, body: read }) => {
    const body = await read(4096);
    const st = take(body.flow);
    if (!st || st.user !== user) throw httpError(400, 'Setup expired. Start again.');
    if (String(body.password || '').length < 12) throw httpError(400, 'Use at least 12 characters.');
    const step = auth.totpStep(body.code, st.secret);
    if (step === null) { restore(body.flow, st); throw httpError(400, 'That code is not right. Check the time on your phone and try again.'); }
    Users.update(user, (r) => { r.password = auth.hashPassword(String(body.password)); r.totp = st.secret; r.totpUsed = step; });
    return accountView(user);
  }),
  change('DELETE', '/account/password', ({ user }) => drop(user, (r) => { delete r.password; delete r.totp; })),
];
