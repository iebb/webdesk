import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-test-'));
const { encode, scan } = await import('../../plugins/guacamole/server/index.js');
const { seal, unseal, Upstreams } = await import('../core/store.js');

test('guacamole encode counts code points', () => {
  assert.equal(encode('select', 'rdp'), '6.select,3.rdp;');
  assert.equal(encode('key', '密码', '😀'), '3.key,2.密码,1.😀;');
  assert.equal(encode(''), '0.;');
});

test('guacamole scan finds only complete instructions', () => {
  const two = encode('size', 1, 2) + encode('sync', 123);
  assert.equal(scan(two).end, two.length);
  const partial = two + '4.blob,1.0,3.ab';
  assert.equal(scan(partial).end, two.length);
  const { instructions } = scan(encode('args', 'VERSION_1_5_0', 'hostname') + encode('ready', '$abc'), true);
  assert.deepEqual(instructions, [['args', 'VERSION_1_5_0', 'hostname'], ['ready', '$abc']]);
  const emoji = encode('x', '😀😀');
  assert.equal(scan(emoji + emoji.slice(0, 7)).end, emoji.length);
  assert.throws(() => scan('abc.def;'));
});

test('secrets are sealed per upstream and owner', () => {
  const b = seal({ a: 1 }, 'upstream:x:alice');
  assert.deepEqual(unseal(b, 'upstream:x:alice'), { a: 1 });
  assert.throws(() => unseal(b, 'upstream:x:bob'));
});

test('upstreams: several per kind, isolated per owner, secrets merge', () => {
  const a = Upstreams.create('alice', 'uu', 'UU personal', {}, {});
  const b = Upstreams.create('alice', 'uu', 'UU work', {}, { token: 'the-secret-token' });
  Upstreams.create('bob', 'uu', 'UU bob', {}, {});
  assert.equal(Upstreams.listFor('alice').filter((u) => u.kind === 'uu').length, 2);
  assert.equal(Upstreams.get(a.id, 'bob'), undefined);
  Upstreams.update(b, { secrets: { refresh: 'r1' } });
  assert.deepEqual(Upstreams.secrets(b), { token: 'the-secret-token', refresh: 'r1' });
  Upstreams.update(b, { secrets: {}, replaceSecrets: true });
  assert.deepEqual(Upstreams.secrets(b), {});
  assert.ok(!fs.readFileSync(path.join(process.env.WEBREMOTE_DATA_DIR, 'upstreams.json'), 'utf8').includes('the-secret-token'));
});
