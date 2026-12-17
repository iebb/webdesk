import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-id-'));
const { verifyGoogleIdToken } = await import('../auth/google.js');
const { createInvite } = await import('../auth/invites.js');
const { signInApi } = await import('../api/sign-in.js');
const { call } = await import('./call.js');
const { Users } = await import('../core/store.js');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
function idToken(claims, { alg = 'RS256', key = privateKey } = {}) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = enc({ alg, kid: 'k1' }), p = enc(claims);
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
}
const good = { iss: 'https://accounts.google.com', aud: 'cid', sub: '123', email: 'a@b.c', email_verified: true, nonce: 'n1', exp: Math.floor(Date.now() / 1000) + 600 };
const opts = { clientId: 'cid', nonce: 'n1', keyFor: async () => publicKey };

test('Google ID token: valid token passes', async () => {
  assert.equal((await verifyGoogleIdToken(idToken(good), opts)).sub, '123');
});
test('Google ID token: every check rejects', async () => {
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  for (const [why, tok] of [
    ['signature', idToken(good, { key: other })],
    ['audience', idToken({ ...good, aud: 'evil' })],
    ['issuer', idToken({ ...good, iss: 'https://evil' })],
    ['nonce', idToken({ ...good, nonce: 'x' })],
    ['expiry', idToken({ ...good, exp: 1 })],
    ['unverified email', idToken({ ...good, email_verified: false })],
    ['alg', idToken(good, { alg: 'none' })],
  ]) await assert.rejects(verifyGoogleIdToken(tok, opts), undefined, why);
});

const post = (path, body) => call(signInApi, { path: '/api/auth/' + path, body, headers: { origin: 'http://h', host: 'h' } });

test('invite: one use, creates the user, then rejected', async () => {
  const token = createInvite('alice', 'user', 'test');
  const out = await post('invite', { token });
  assert.equal(out.code, 200);
  assert.match(String(out.headers['Set-Cookie']), /wr=/);
  assert.equal(Users.get('alice').role, 'user');
  assert.equal((await post('invite', { token })).code, 401);
});

test('passkey sign-in rejects unknown credentials and stale flows', async () => {
  assert.equal((await post('passkey/verify', { flow: 'nope', response: { id: 'x' } })).code, 401);
  const opt = await post('passkey/options', {});
  assert.equal(opt.code, 200);
  assert.equal(opt.body.options.userVerification, 'required');
});

test('sign-in routes refuse another origin; other paths are left to the signed-in API', async () => {
  const out = await call(signInApi, { path: '/api/auth/passkey/options', body: {}, headers: { origin: 'http://evil', host: 'h' } });
  assert.equal(out.code, 403);
  assert.equal(await signInApi({ method: 'GET', headers: {} }, {}, new URL('http://h/api/me')), false);
});
