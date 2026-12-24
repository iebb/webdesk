// webdesk keeps running, for everyone, when someone sends it nonsense, a line breaks, the disk is full or a file is damaged.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';
import ssh2 from 'ssh2';
import { WebSocket } from 'ws';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-up-')); process.env.WEBREMOTE_DATA_DIR = dir;
const { JsonFile, Users, Upstreams } = await import('../core/store.js'), auth = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret(), password = 'pw-ann-123456789', wait = (ms) => new Promise((r) => setTimeout(r, ms));
Users.set('ann', { password: auth.hashPassword(password), totp: secret, role: 'admin', createdAt: Date.now() });
// A stand-in SSH host with a shell that says nothing.
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const ssh = new ssh2.Server({ hostKeys: [privateKey] }, (c) => c.on('error', () => {}).on('authentication', (a) => a.accept()).on('session', (ok) => { const s = ok(); s.on('pty', (yes) => yes?.()); s.on('shell', (yes) => yes()); }));
await new Promise((r) => ssh.listen(0, '127.0.0.1', r)); test.after(() => ssh.close());
const hostKey = 'SHA256:' + crypto.createHash('sha256').update(ssh2.utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=+$/, '');
const host = Upstreams.create('ann', 'ssh', 'Host', { host: '127.0.0.1', port: ssh.address().port, username: 'x', hostKey }, { password: 'x' });

test('malformed requests, broken lines and garbled messages end that request or session only', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000), B = `http://127.0.0.1:${port}`; let log = '', gone = null;
  const srv = spawn(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { env: { ...process.env, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' } });
  for (const s of [srv.stdout, srv.stderr]) s.on('data', (d) => { log += d; }); srv.on('exit', (c) => { gone = c ?? 'killed'; }); t.after(() => srv.kill());
  for (let i = 0; i < 200 && !log.includes('[webdesk] http'); i++) await wait(50);
  const up = async (what) => { await wait(60); assert.equal(gone, null, `${what} stopped webdesk: ${log.slice(-400)}`); assert.equal((await fetch(B + '/api/auth/methods')).status, 200, what); };
  const ask = (text, then = 'end') => new Promise((ok) => { const s = net.connect(port, '127.0.0.1', () => { s.write(text); if (then === 'reset') setImmediate(() => s.resetAndDestroy()); }); let b = ''; s.on('data', (d) => { b += d; if (then !== 'reset') { ok(b); s.destroy(); } }); s.on('error', () => {}); s.on('close', () => ok(b)); });
  const upgrade = `Host: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n`;

  for (const [line, code] of [['GET //', 404], ['GET //css/base.css', 200], ['GET /\\', 404], ['GET /%E0%A4%A', 400], ['GET http://[', 400], ['OPTIONS *', 400]]) {
    assert.match(await ask(`${line} HTTP/1.1\r\nHost: x\r\n\r\n`), new RegExp(`^HTTP/1.1 ${code} `), line); await up(line);
  }
  await ask(`GET // HTTP/1.1\r\n${upgrade}\r\n`); await up('a socket at //');
  await Promise.all(Array.from({ length: 200 }, () => ask(`GET /ws/nope HTTP/1.1\r\n${upgrade}\r\n`, 'reset'))); await up('a line that broke while the answer was sent');
  for (const body of ['null', '5', '"x"', '{']) assert.equal((await fetch(B + '/api/login', { method: 'POST', headers: { origin: B }, body })).status, 400, body);

  const r = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B }, body: JSON.stringify({ user: 'ann', password, totp: otplib.authenticator.generate(secret) }) }); assert.equal(r.status, 200);
  const signedIn = `Origin: ${B}\r\nCookie: ${r.headers.get('set-cookie').split(';')[0]}\r\n`;
  const garbled = { 'a broken frame': [0xf1, 0x80, 1, 2, 3, 4], 'a message that is too large': [0x82, 0xff, 0, 0, 0, 1, 0, 0, 0, 0, 1, 2, 3, 4], 'text that is not text': [0x81, 0x82, 0, 0, 0, 0, 0xff, 0xfe] };
  for (const p of ['/ws/assistant', `/ws/session/${host.id}/shell`, `/ws/session/${host.id}/%E0%A4%A`]) for (const [what, bytes] of Object.entries(garbled)) {
    const s = net.connect(port, '127.0.0.1'); s.on('error', () => {}); let got = ''; s.on('data', (d) => { got += d; });
    s.write(`GET ${p} HTTP/1.1\r\n${upgrade}${signedIn}\r\n`); for (let i = 0; i < 100 && !got; i++) await wait(10);
    assert.match(got, /^HTTP\/1.1 101 /); s.write(Buffer.from(bytes)); await up(`${what} at ${p}`); s.destroy();
  }
  const ws = new WebSocket(`${B.replace('http', 'ws')}/ws/session/${host.id}/shell`, { headers: { origin: B, cookie: r.headers.get('set-cookie').split(';')[0] } }), ended = new Promise((ok) => ws.on('close', ok));
  await new Promise((ok) => ws.on('message', (m) => { if (String(m).includes('"ready"')) ok(); })); ws.send('null'); assert.equal(await ended, 1011); await up('a message that is no object');
});

test('a one-time code works once', () => {
  const at = (ms) => otplib.authenticator.clone({ epoch: Date.now() + ms }).generate(secret), sign = (totp) => auth.login({ user: 'ann', password, totp }, '10.0.0.1', 'test');
  const code = at(0); assert.ok(sign(code).sid); assert.match(sign(code).error, /used already/); assert.match(sign(at(-30_000)).error, /used already/, 'an earlier one neither');
  assert.ok(sign(at(30_000)).sid, 'the next one does'); assert.match(sign('000000').error, /Invalid/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'users.json'))).ann.totpUsed > 0, 'also after a restart');
});

test('a damaged file is replaced by its copy, or started over, or stops webdesk with a clear reason', () => {
  const at = (n) => path.join(dir, n), quiet = mock.method(console, 'warn', () => {});
  const f = new JsonFile('people.json', {}, { vital: true }); f.data.ann = 1; f.save(); f.data.bob = 2; f.save(); delete f.data.ann; f.save();
  for (const damage of ['', '{"bob":', 'null']) { fs.writeFileSync(at('people.json'), damage); assert.deepEqual(new JsonFile('people.json', {}, { vital: true }).data, { bob: 2 }, 'nobody who was removed comes back'); assert.deepEqual(JSON.parse(fs.readFileSync(at('people.json'))), { bob: 2 }); }
  for (const n of ['people.json', 'people.copy.json']) fs.writeFileSync(at(n), '');
  assert.throws(() => new JsonFile('people.json', {}, { vital: true }), /people\.json is damaged\. Restore it from a backup/);
  fs.writeFileSync(at('visits.json'), ''); assert.deepEqual(new JsonFile('visits.json', { none: true }).data, { none: true }); assert.ok(fs.existsSync(at('visits.json.damaged')));
  fs.writeFileSync(at('old.json'), '{"a":1}'); new JsonFile('old.json', {}, { vital: true }); assert.equal(fs.readFileSync(at('old.copy.json'), 'utf8'), '{\n  "a": 1\n}', 'files of an older version get a copy at the start');
  quiet.mock.restore();
});

test('with a full disk nothing already saved is lost, and signing in and recorded terminals go on', async () => {
  const recorder = await import('../../plugins/activity/server/recorder.js'), ctx = { session: { user: 'ann' }, owner: 'ann', upstream: host };
  const rec = recorder.terminal(ctx, {}); rec.output('before'); await recorder.readText(rec.id);
  const users = fs.readFileSync(path.join(dir, 'users.json'), 'utf8'), full = () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
  const mocks = [mock.method(fs, 'writeFileSync', full), mock.method(fs, 'writeSync', full), mock.method(console, 'warn', () => {}), mock.method(console, 'error', () => {})];
  try {
    assert.throws(() => Users.update('ann', (r) => { r.x = 1; }), /ENOSPC/); assert.equal(fs.readFileSync(path.join(dir, 'users.json'), 'utf8'), users); assert.ok(!fs.existsSync(path.join(dir, 'users.json.tmp')));
    assert.ok(auth.createSession('ann', { ip: '10.0.0.1', method: 'test' }).sid);
    rec.output('while full'); await recorder.readText(rec.id); rec.output('still going'); await wait(50); rec.close();
    assert.equal(recorder.isLive(rec.id), false); assert.equal(recorder.get(rec.id).interrupted, true);
  } finally { for (const m of mocks) m.mock.restore(); }
  assert.match(await recorder.readText(rec.id), /before/);
});
