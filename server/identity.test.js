import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-id-'));
const { verifyGoogleIdToken, publicApi, createInvite } = await import('./identity.js');
const { Users } = await import('./store.js');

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

function fakeReq(body) {
  const req = [Buffer.from(JSON.stringify(body))];
  Object.assign(req, { method: 'POST', headers: { origin: 'http://h', host: 'h', 'user-agent': 't' }, socket: { remoteAddress: '1.2.3.4' } });
  return req;
}
const helpers = (out) => ({
  json: (res, code, body, extra) => Object.assign(out, { code, body, extra }),
  readJson: async (req) => JSON.parse(Buffer.concat([...req]).toString()),
  clientIp: (req) => req.socket.remoteAddress,
});

test('invite: one use, creates the user, then rejected', async () => {
  const token = createInvite('alice', 'user', 'test');
  const out = {};
  await publicApi(fakeReq({ token }), {}, new URL('http://h/api/auth/invite'), helpers(out));
  assert.equal(out.code, 200);
  assert.match(String(out.extra['Set-Cookie']), /wr=/);
  assert.equal(Users.get('alice').role, 'user');
  const again = {};
  await publicApi(fakeReq({ token }), {}, new URL('http://h/api/auth/invite'), helpers(again));
  assert.equal(again.code, 401);
});

test('passkey sign-in rejects unknown credentials and stale flows', async () => {
  const out = {};
  await publicApi(fakeReq({ flow: 'nope', response: { id: 'x' } }), {}, new URL('http://h/api/auth/passkey/verify'), helpers(out));
  assert.equal(out.code, 401);
  const opt = {};
  await publicApi(fakeReq({}), {}, new URL('http://h/api/auth/passkey/options'), helpers(opt));
  assert.equal(opt.code, 200);
  assert.equal(opt.body.options.userVerification, 'required');
});
