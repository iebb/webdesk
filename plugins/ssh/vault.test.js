import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-vault-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const vault = await import('./vault.js');
const { generateKey } = await import('./keys.js');

test('ssh key vault: import, generate, rename, use, delete; private keys never listed', () => {
  const k = generateKey('test');
  const a = vault.importKey('ann', { name: 'Laptop', privateKey: k.privateKey });
  assert.equal(a.name, 'Laptop'); assert.equal(a.publicKey, k.publicKey.split(' ').slice(0, 2).join(' ')); assert.ok(!('sealed' in a));
  assert.throws(() => vault.importKey('ann', { privateKey: k.privateKey }), /already/);
  assert.throws(() => vault.importKey('ann', { privateKey: k.publicKey }), /public key/);
  const g = vault.generate('ann', { name: 'Made here' });
  assert.equal(g.generated, true); assert.match(g.publicKey, /^ssh-ed25519 /);
  assert.equal(vault.list('ann').length, 2); assert.equal(vault.list('bob').length, 0);
  assert.equal(vault.secret('bob', a.id), null, 'keys are per user');
  assert.equal(vault.secret('ann', a.id).privateKey.trim(), k.privateKey.trim());
  assert.equal(vault.rename('ann', { id: a.id, name: '  Work\u0007 ' }).name, 'Work');
  const disk = fs.readFileSync(path.join(dir, 'sshkeys.json'), 'utf8');
  assert.ok(!disk.includes('PRIVATE KEY'), 'sealed at rest');
  assert.ok(!JSON.stringify(vault.list('ann')).includes('PRIVATE KEY'));
  vault.remove('ann', { id: a.id }); assert.equal(vault.list('ann').length, 1);
  assert.throws(() => vault.remove('ann', { id: a.id }), /No such key/);
});
