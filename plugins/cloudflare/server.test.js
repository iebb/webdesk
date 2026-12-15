import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyAccessJwt } from './server.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (claims, head = { alg: 'RS256', kid: 'k1' }, key = privateKey) => { const d = `${enc(head)}.${enc(claims)}`; return `${d}.${crypto.sign('RSA-SHA256', Buffer.from(d), key).toString('base64url')}`; };
const team = 'acme.cloudflareaccess.com', aud = 'aud123', getKeys = async () => [jwk];
const now = Date.now(), good = { aud: [aud], iss: `https://${team}`, exp: Math.floor(now / 1000) + 300, sub: 'u-1', email: 'a@b.c' };

test('Cloudflare Access JWT: accepts a valid token, refuses forged or mismatched ones', async () => {
  assert.equal((await verifyAccessJwt(sign(good), { team, aud, getKeys, now })).email, 'a@b.c');
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  for (const [tok, why] of [
    [sign(good, undefined, other), /signature/], [sign({ ...good, aud: ['x'] }), /audience/], [sign({ ...good, iss: 'https://evil.cloudflareaccess.com' }), /issuer/],
    [sign({ ...good, exp: Math.floor(now / 1000) - 1 }), /expired/], [sign(good, { alg: 'none', kid: 'k1' }), /algorithm/], [sign(good, { alg: 'RS256', kid: 'nope' }), /key/], ['a.b', /malformed/],
  ]) await assert.rejects(verifyAccessJwt(tok, { team, aud, getKeys, now }), why);
  await assert.rejects(verifyAccessJwt(sign(good), { team: 'evil.com', aud, getKeys, now }), /configured/);
});
