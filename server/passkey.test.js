// End-to-end passkey test with a software authenticator (ES256, "none" attestation):
// register through accountApi, then sign in through publicApi, then reject a replayed challenge.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-pk-'));
process.env.WEBREMOTE_PUBLIC_URL = 'https://desk.example.com';
const { publicApi, accountApi } = await import('./identity.js');
const { Users } = await import('./store.js');

// --- minimal CBOR encoder (uint, negint, bytes, text, map) ---
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}
function cbor(v) {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('cbor: unsupported');
}

const ORIGIN = 'https://desk.example.com', RPID = 'desk.example.com';
const rpHash = crypto.createHash('sha256').update(RPID).digest();
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
const credId = crypto.randomBytes(16);
let counter = 0;
const b64u = (b) => Buffer.from(b).toString('base64url');
const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
const FLAGS_UP_UV = 0x01 | 0x04, FLAG_AT = 0x40;

function register(options) {
  const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
  const cnt = Buffer.alloc(4); cnt.writeUInt32BE(counter);
  const idLen = Buffer.alloc(2); idLen.writeUInt16BE(credId.length);
  const authData = Buffer.concat([rpHash, Buffer.from([FLAGS_UP_UV | FLAG_AT]), cnt, Buffer.alloc(16), idLen, credId, cose]);
  const att = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
    response: { clientDataJSON: b64u(clientData('webauthn.create', options.challenge)), attestationObject: b64u(att), transports: ['hybrid'] } };
}
function assertion(options, userId) {
  counter++;
  const cnt = Buffer.alloc(4); cnt.writeUInt32BE(counter);
  const authData = Buffer.concat([rpHash, Buffer.from([FLAGS_UP_UV]), cnt]);
  const cd = clientData('webauthn.get', options.challenge);
  const sig = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(cd).digest()]), privateKey);
  return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
    response: { clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(sig), userHandle: userId } };
}

function req(method, body) {
  const r = [Buffer.from(JSON.stringify(body || {}))];
  return Object.assign(r, { method, headers: { origin: ORIGIN, host: RPID, 'user-agent': 't' }, socket: { remoteAddress: '9.9.9.9' } });
}
const out = () => { const o = {}; o.h = { json: (res, code, body, extra) => Object.assign(o, { code, body, extra }), readJson: async (rq) => JSON.parse(Buffer.concat([...rq]).toString()), clientIp: () => '9.9.9.9' }; return o; };

test('passkey: register, sign in, reject replay', async () => {
  Users.set('bob', { role: 'user', createdAt: Date.now(), passkeys: [], google: [] });
  const s = { user: 'bob', csrf: 'c', created: Date.now(), sid: 'x' };

  const o1 = out();
  await accountApi(req('POST'), {}, ['account', 'passkeys', 'options'], s, o1.h);
  assert.equal(o1.code, 200);
  assert.equal(o1.body.options.authenticatorSelection.residentKey, 'required');
  const o2 = out();
  await accountApi(req('POST', { flow: o1.body.flow, response: register(o1.body.options), name: 'Test key' }), {}, ['account', 'passkeys'], s, o2.h);
  assert.equal(o2.code, 201, JSON.stringify(o2.body));
  assert.equal(Users.get('bob').passkeys.length, 1);

  const o3 = out();
  await publicApi(req('POST'), {}, new URL(ORIGIN + '/api/auth/passkey/options'), o3.h);
  const resp = assertion(o3.body.options, o1.body.options.user.id);
  const o4 = out();
  await publicApi(req('POST', { flow: o3.body.flow, response: resp, publicMode: true }), {}, new URL(ORIGIN + '/api/auth/passkey/verify'), o4.h);
  assert.equal(o4.code, 200, JSON.stringify(o4.body));
  assert.equal(o4.body.user, 'bob');
  assert.match(String(o4.extra['Set-Cookie']), /HttpOnly; SameSite=Strict/);
  assert.equal(Users.get('bob').passkeys[0].counter, counter);

  // The same flow id cannot be used twice.
  const o5 = out();
  await publicApi(req('POST', { flow: o3.body.flow, response: resp }), {}, new URL(ORIGIN + '/api/auth/passkey/verify'), o5.h);
  assert.equal(o5.code, 401);

  // Removing the last method is refused.
  const s2 = { ...s, created: Date.now() };
  const o6 = out();
  await accountApi(req('DELETE'), {}, ['account', 'passkeys', b64u(credId)], s2, o6.h);
  assert.equal(o6.code, 400);
  assert.match(o6.body.error, /last sign-in method/);
});
