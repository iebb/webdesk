// Real SSH connections through a jump host, against two small servers on this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-jump-'));
const { Upstreams, Users } = await import('#server/core/store.js');
const { ctxFor } = await import('#server/core/connections.js');
const { checkJump } = await import('./jump.js');
const { exec, withConn } = await import('./tools.js');
for (const n of ['ann', 'bob']) Users.set(n, { role: 'user' });

const servers = [];
/** An SSH server that takes one password, answers every command with its name, and forwards if told to. */
async function host(name, password, forwards) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const h = { forwarded: [], open: 0, hostKey: 'SHA256:' + crypto.createHash('sha256').update(ssh2.utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '') };
  h.server = new ssh2.Server({ hostKeys: [privateKey] }, (c) => {
    h.open++;
    c.on('error', () => {}).on('close', () => { h.open--; });
    c.on('authentication', (a) => (a.method === 'password' && a.password === password ? a.accept() : a.reject(['password'])));
    c.on('session', (ok) => ok().on('exec', (yes, no, info) => { const s = yes(); s.write(`${name}: ${info.command}`); s.exit(0); s.end(); }));
    c.on('tcpip', (ok, no, info) => {
      if (!forwards) return no();
      h.forwarded.push(info.destPort);
      const s = net.connect(info.destPort, info.destIP, () => { const ch = ok(); s.pipe(ch).pipe(s); ch.on('error', () => {}); }).on('error', () => no());
    });
  });
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r));
  h.port = h.server.address().port; servers.push(h.server);
  return h;
}
test.after(() => servers.forEach((s) => s.close()));
const add = (h, name, password, extra = {}) => Upstreams.create('ann', 'ssh', name, { host: '127.0.0.1', port: h.port, username: 'me', hostKey: h.hostKey, ...extra }, { password });
const as = (u, user = 'ann') => ctxFor(u, { user, csrf: '', publicMode: false });
const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };

test('connects through one and through two jump hosts, and closes them all', async () => {
  const a = await host('a', 'pw-a', true), b = await host('b', 'pw-b', true), c = await host('c', 'pw-c', false);
  const ua = add(a, 'A', 'pw-a'), ub = add(b, 'B', 'pw-b', { jump: ua.id }), uc = add(c, 'C', 'pw-c', { jump: ub.id });
  assert.equal((await withConn(as(ub), (conn) => exec(conn, 'hi'))).stdout, 'b: hi');
  assert.deepEqual(a.forwarded, [b.port]);
  assert.equal((await withConn(as(uc), (conn) => exec(conn, 'hi'))).stdout, 'c: hi');
  assert.deepEqual([a.forwarded, b.forwarded], [[b.port, b.port], [c.port]]);
  await until(() => a.open + b.open + c.open === 0);
});

test('says which hop failed, and leaves nothing open', async () => {
  const a = await host('a', 'pw-a', false), b = await host('b', 'pw-b', false);
  const ua = add(a, 'Bastion', 'wrong'), ub = add(b, 'Inner', 'pw-b', { jump: ua.id });
  await assert.rejects(withConn(as(ub), () => {}), /Jump host "Bastion": Authentication failed/);
  Upstreams.update(ua, { secrets: { password: 'pw-a' } });
  await assert.rejects(withConn(as(ub), () => {}), /could not reach 127\.0\.0\.1/);
  await until(() => a.open === 0);
  Upstreams.remove(ua);
  await assert.rejects(withConn(as(ub), () => {}), /no longer exists/);
});

test('a jump host key that is not trusted yet stops people the connection is shared with', async () => {
  const a = await host('a', 'pw-a', true), b = await host('b', 'pw-b', false);
  const ua = add(a, 'New', 'pw-a', { hostKey: '' }), ub = add(b, 'Shared', 'pw-b', { jump: ua.id });
  Upstreams.setShares(ub, [{ to: 'user:bob', role: 'manage' }]);
  const sent = [], ws = { readyState: 1, send: (s) => sent.push(JSON.parse(s)), on() {}, off() {}, close() {} };
  const { connect } = await import('./connect.js');
  await assert.rejects(connect(as(ub, 'bob'), ws), /Jump host "New"/);
  assert.ok(sent.some((m) => m.t === 'error' && /Ask ann/.test(m.message)) && !sent.some((m) => m.t === 'hostkey'));
  Upstreams.update(ua, { config: { hostKey: a.hostKey } });
  const conn = await connect(as(ub, 'bob'), ws); // trusted now: bob can use it
  assert.equal((await exec(conn, 'hi')).stdout, 'b: hi'); conn.end();
});

test('only the owner picks a jump host, only one of their own, and never a loop', () => {
  const mk = (owner, name, config = {}) => Upstreams.create(owner, 'ssh', name, { host: 'h.example.com', ...config }, {});
  const a = mk('ann', 'a'), b = mk('ann', 'b', { jump: a.id }), bobs = mk('bob', 'x');
  const check = (config, previous, id, access = 'owner') => () => checkJump({ config, previous, owner: 'ann', access, id });
  assert.doesNotThrow(check({ jump: b.id }, {}, 'new'));
  assert.throws(check({ jump: b.id }, a.config, a.id), /lead back/);
  assert.throws(check({ jump: a.id }, a.config, a.id), /lead back/);
  assert.throws(check({ jump: bobs.id }, {}, 'new'), /no longer exists/);
  assert.throws(check({ jump: '' }, b.config, b.id, 'manage'), { status: 403 });
  assert.throws(check({ host: 'other.example.com' }, b.config, b.id, 'manage'), { status: 403 });
  assert.doesNotThrow(check({ jump: a.id, host: 'h.example.com', port: 22 }, { ...b.config, port: 22 }, b.id, 'manage'), 'an unchanged form still saves');
});
