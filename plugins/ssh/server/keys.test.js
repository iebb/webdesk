import test from 'node:test';
import assert from 'node:assert/strict';
import ssh2 from 'ssh2';
import { inspectKey, generateKey, MAX_KEY_BYTES } from './keys.js';

const { utils } = ssh2;
// ssh2 makes about 1 unreadable Ed25519 key in 256 (see generateKey), so tests must skip those too.
function goodEd25519(opts = {}) {
  for (;;) { const k = utils.generateKeyPairSync('ed25519', opts); if (!(utils.parseKey(k.private, opts.passphrase) instanceof Error)) return k; }
}

test('accepts strong keys and reports type and fingerprint only', () => {
  const ed = goodEd25519();
  const info = inspectKey(ed.private);
  assert.equal(info.type, 'ssh-ed25519');
  assert.match(info.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
  assert.ok(!JSON.stringify(info).includes('PRIVATE'));
  const rsa = utils.generateKeyPairSync('rsa', { bits: 3072 });
  assert.equal(inspectKey(rsa.private).bits, 3072);
});

test('encrypted keys need the right passphrase', () => {
  const enc = goodEd25519({ passphrase: 'correct horse', cipher: 'aes256-ctr' });
  assert.throws(() => inspectKey(enc.private), /encrypted/i);
  assert.throws(() => inspectKey(enc.private, 'wrong'), /does not unlock/);
  assert.equal(inspectKey(enc.private, 'correct horse').encrypted, true);
});

test('refuses weak, wrong and oversized input with safe messages', () => {
  const ed = goodEd25519();
  assert.throws(() => inspectKey(ed.public), /public key/);
  assert.throws(() => inspectKey(utils.generateKeyPairSync('rsa', { bits: 1024 }).private), /1024 bits/);
  assert.throws(() => inspectKey('hello'), /does not look like/);
  assert.throws(() => inspectKey(''), /empty/);
  assert.throws(() => inspectKey('-----BEGIN OPENSSH PRIVATE KEY-----\n' + 'A'.repeat(MAX_KEY_BYTES) + '\n-----END OPENSSH PRIVATE KEY-----'), /too large/);
  const junk = '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAnotakey\n-----END OPENSSH PRIVATE KEY-----';
  try { inspectKey(junk); assert.fail('should throw'); } catch (e) { assert.equal(e.status, 400); assert.ok(!e.message.includes('AAAA'), 'never echoes key material'); }
});

test('server-side generation yields a usable OpenSSH ed25519 key', () => {
  const k = generateKey('webdesk-test; rm -rf /');
  assert.match(k.privateKey, /^-----BEGIN OPENSSH PRIVATE KEY-----/);
  assert.match(k.publicKey, /^ssh-ed25519 AAAA\S+ webdesk-testrm-rf$/);
  assert.equal(k.info.type, 'ssh-ed25519');
  assert.equal(inspectKey(k.privateKey).fingerprint, k.info.fingerprint);
});

test('generation replaces a malformed key from ssh2, and gives up if it never gets a good one', () => {
  const bad = { private: '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAAnotakey\n-----END OPENSSH PRIVATE KEY-----', public: 'ssh-ed25519 AAAA x' };
  let calls = 0;
  const k = generateKey('x', (type, opts) => (++calls <= 2 ? bad : goodEd25519(opts)));
  assert.equal(calls, 3);
  assert.equal(inspectKey(k.privateKey).fingerprint, k.info.fingerprint);
  assert.throws(() => generateKey('x', () => bad), /could not be read/);
});
