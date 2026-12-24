// Terminals that keep running: a real SSH server, real sockets on the gateway's side, and a pretend browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';

process.env.WEBREMOTE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-shells-'));
const { Upstreams, Users } = await import('#server/core/store.js');
const { ctxFor } = await import('#server/core/connections.js');
const auth = await import('#server/auth/sessions.js');
const hooks = await import('#server/core/hooks.js');
const { terminal } = await import('./terminal.js');
const shells = await import('./shells.js');
for (const n of ['ann', 'bob']) Users.set(n, { role: 'user' });

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const host = { shells: [], clients: new Set() }; // each shell: { ch, input, size, closed }
const server = new ssh2.Server({ hostKeys: [privateKey] }, (c) => {
  host.clients.add(c); c.on('error', () => {}).on('close', () => host.clients.delete(c));
  c.on('authentication', (a) => (a.method === 'password' && a.password === 'pw' ? a.accept() : a.reject(['password'])));
  c.on('session', (ok) => {
    const sh = { input: '', size: null, closed: false }; const s = ok();
    s.on('pty', (yes, no, i) => { sh.size = [i.cols, i.rows]; yes(); }).on('window-change', (yes, no, i) => { sh.size = [i.cols, i.rows]; yes?.(); });
    s.on('shell', (yes) => { sh.ch = yes(); host.shells.push(sh); sh.ch.write('$ '); sh.ch.on('data', (d) => { sh.input += d; sh.ch.write(d); }).on('close', () => { sh.closed = true; }); });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
test.after(() => { server.close(); for (const c of host.clients) c.end(); });
const hostKey = 'SHA256:' + crypto.createHash('sha256').update(ssh2.utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '');
const add = (name, secrets = { password: 'pw' }, owner = 'ann') => Upstreams.create(owner, 'ssh', name, { host: '127.0.0.1', port: server.address().port, username: 'me', hostKey }, secrets);

class Browser extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.bufferedAmount = 0; this.sent = []; this.out = ''; }
  send(d) { if (typeof d === 'string') { const m = JSON.parse(d); this.sent.push(m); if (m.t === 'prompt') setImmediate(() => this.say({ t: 'answers', answers: ['pw'] })); } else this.out += d; }
  close(code) { if (this.readyState > 1) return; this.readyState = 3; this.code = code; this.emit('close', code); }
  say(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
  type(s) { this.emit('message', Buffer.from(s), true); }
  last(t) { return this.sent.filter((m) => m.t === t).pop(); }
}
const until = async (ok, what = '') => { for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail('timed out ' + what); };
async function open(u, { user = 'ann', session = 's1', q = '' } = {}) {
  const b = new Browser(); b.ctx = ctxFor(u, { user, csrf: session, publicMode: false });
  await terminal(b.ctx, b, new URLSearchParams(q + '&cols=80&rows=24'), 'terminal');
  await until(() => b.last('ready') || b.last('error'), 'ready');
  return b;
}
const shellOf = () => host.shells.at(-1);

test('a dropped browser loses nothing: the next one gets the same screen, and what came meanwhile', async () => {
  const u = add('A'), a = await open(u), sh = shellOf();
  await until(() => a.out.includes('$ ')); a.type('make'); await until(() => a.out.includes('make'));
  assert.equal(a.last('ready').restored, false); a.close(1006);
  sh.ch.write('\r\n\x1b[31mbuilding\x1b[0m 日本語 😀|\r\n'); await new Promise((r) => setTimeout(r, 50));
  assert.equal(shells.running(a.ctx), 1); assert.equal(sh.closed, false);
  const b = await open(u, { session: 'another computer', q: 'cols=100&rows=30' });
  assert.equal(b.last('ready').id, a.last('ready').id); assert.equal(b.last('ready').restored, true);
  assert.ok(b.last('screen').data.startsWith('$ make\r\n\x1b[31mbuilding\x1b[0m 日本語 😀|'), b.last('screen').data);
  await until(() => sh.size.join() === '100,30', 'the new size reaches the host');
  b.type('x'); await until(() => sh.input === 'makex' && b.out === 'x', 'typing goes on');
  b.say({ t: 'end' }); await until(() => sh.closed, 'ended'); assert.equal(shells.running(b.ctx), 0);
  await until(() => host.clients.size === 0, 'and disconnected');
});

test('full-screen programs come back with their modes', async () => {
  const u = add('Vim'), a = await open(u), sh = shellOf();
  sh.ch.write('\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[?25l\x1b[2J\x1b[Hedit'); await until(() => a.out.includes('edit')); a.close(1001);
  const b = await open(u), { data } = b.last('screen');
  for (const s of ['\x1b[?1049h', '\x1b[?1000h', '\x1b[?1006h', '\x1b[?25l', 'edit']) assert.ok(data.includes(s), JSON.stringify(s));
  b.say({ t: 'end' });
});

test('a program that asks the terminal something gets one answer, browser or not', async () => {
  const u = add('Q'), a = await open(u), sh = shellOf();
  sh.ch.write('\x1b[6n'); await new Promise((r) => setTimeout(r, 50)); assert.equal(sh.input, '', 'the browser answers this one');
  a.close(1006); sh.ch.write('\x1b[6n'); await until(() => /^\x1b\[1;\d+R$/.test(sh.input), 'answered here');
  (await open(u)).say({ t: 'end' });
});

test('one browser at a time: opening it elsewhere takes over; a second tab gets its own', async () => {
  const u = add('Two'), a = await open(u), b = await open(u);
  assert.notEqual(a.last('ready').id, b.last('ready').id, 'someone is looking at the first');
  b.say({ t: 'shells' }); assert.deepEqual(b.last('shells').list.map((x) => [x.open, x.here]), [[true, false], [true, true]]);
  const c = await open(u, { q: 'shell=' + a.last('ready').id });
  assert.equal(c.last('ready').id, a.last('ready').id); assert.ok(a.last('taken')); assert.equal(a.code, 4410);
  a.type('ghost'); await new Promise((r) => setTimeout(r, 30)); assert.ok(!host.shells.some((s) => s.input.includes('ghost')), 'the old browser is out');
  c.say({ t: 'end', id: b.last('ready').id }); await until(() => b.last('exit')); assert.equal(c.last('shells').list.length, 1);
  const d = await open(u, { q: 'shell=nope' }); assert.equal(d.last('ready').gone, true);
  for (const x of [c, d]) x.say({ t: 'end' });
});

test('others never see it, even on a shared connection', async () => {
  const u = add('Shared'); Upstreams.setShares(u, [{ to: 'user:bob', role: 'manage' }]);
  const a = await open(u); a.close(1006);
  const b = await open(u, { user: 'bob', q: 'shell=' + a.last('ready').id });
  assert.equal(b.last('ready').gone, true); assert.notEqual(b.last('ready').id, a.last('ready').id);
  b.say({ t: 'shells' }); assert.equal(b.last('shells').list.length, 1);
  Upstreams.setShares(u, []); shells.sweep(); await until(() => b.last('exit'), 'losing access ends it'); assert.equal(shells.running(a.ctx), 1);
  Upstreams.remove(u); shells.sweep(); assert.equal(shells.running(a.ctx), 0);
});

test('a terminal that needed a typed password stays with the sign-in that typed it', async () => {
  const u = add('Ask', {}), { session } = auth.createSession('ann', { ip: '1.1.1.1', method: 'test' });
  const a = await open(u, { session: session.csrf }); assert.ok(a.last('prompt')); a.close(1006); shells.sweep();
  const other = await open(u, { session: 'other' }); assert.ok(other.last('prompt'), 'asked again'); assert.notEqual(other.last('ready').id, a.last('ready').id);
  const b = await open(u, { session: session.csrf }); assert.equal(b.last('ready').id, a.last('ready').id); b.close(1006);
  auth.logoutAllFor('ann'); hooks.emit('auth.logout', { user: 'ann', all: false });
  await until(() => shells.running(a.ctx) === 0, 'signing out ends it');
});

test('ends: the program, the host, the time limit, signing out everywhere', async () => {
  const u = add('Ends'), a = await open(u); shellOf().ch.exit(3); shellOf().ch.end();
  await until(() => a.last('exit')); assert.equal(a.last('exit').code, 3); assert.equal(a.code, 1000);
  const b = await open(u); for (const c of host.clients) c.end(); await until(() => b.last('lost'), 'host lost');
  const c = await open(u); c.close(1006); shells.sweep(Date.now() + 23 * 3_600_000); assert.equal(shells.running(c.ctx), 1);
  shells.sweep(Date.now() + 25 * 3_600_000); assert.equal(shells.running(c.ctx), 0);
  const d = await open(u); hooks.emit('auth.logout', { user: 'ann', all: true }); await until(() => d.last('exit'));
  shells.setKeepHours(() => 0); const e = await open(u); e.close(1006); assert.equal(shells.running(e.ctx), 0); shells.setKeepHours(() => 24);
});

test('a flood of output nobody watches is slowed down, and arrives in order', async () => {
  const u = add('Flood'), a = await open(u), sh = shellOf(); a.close(1006);
  const line = 'x'.repeat(78) + '\r\n', t = Date.now(); for (let i = 0; i < 3000; i++) sh.ch.write(line.repeat(40)); // 9.6 MB
  sh.ch.write('the end'); await new Promise((r) => setTimeout(r, 300));
  const early = await open(u); assert.ok(!early.last('screen').data.endsWith('the end'), 'still held back'); // watched again: full speed
  await until(() => early.out.endsWith('the end'), 'the rest'); assert.ok(Date.now() - t < 10_000);
  early.say({ t: 'end' });
});

test('closing the browser while connecting leaves nothing open', async () => {
  const u = add('Quick'), b = new Browser(), p = terminal(ctxFor(u, { user: 'ann', csrf: 's', publicMode: false }), b, new URLSearchParams(''), 'terminal');
  b.close(1001); await p; await until(() => host.clients.size === 0, 'closed'); assert.equal(shells.running(ctxFor(u, { user: 'ann', csrf: 's' })), 0);
});
