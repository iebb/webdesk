// End-to-end: a real gateway process, three users, one shared connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-share-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js');
const { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret();
for (const [name, role] of [['owner', 'admin'], ['mgr', 'user'], ['viewer', 'user']]) Users.set(name, { password: hashPassword('pw-' + name + '-123456'), totp: secret, role, createdAt: Date.now() });

const port = 20000 + Math.floor(Math.random() * 20000);
const B = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')], {
  env: { ...process.env, WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
await new Promise((res, rej) => { const t = setInterval(() => { if (log.includes('[webdesk]')) { clearInterval(t); res(); } }, 50); setTimeout(() => { clearInterval(t); rej(new Error('server did not start:\n' + log)); }, 10_000); });
process.on('exit', () => srv.kill());

async function signIn(user) {
  const r = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password: 'pw-' + user + '-123456', totp: otplib.authenticator.generate(secret) }) });
  assert.equal(r.status, 200, user);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
  return async (p, method = 'GET', body) => {
    const res = await fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

test('sharing: use vs manage vs owner', async () => {
  try {
  const owner = await signIn('owner'), mgr = await signIn('mgr'), viewer = await signIn('viewer');
  const made = await owner('upstreams', 'POST', { kind: 'vnc', name: 'Lab VNC', values: { host: '10.0.0.5', password: 'vnc-secret' } });
  assert.equal(made.status, 201);
  const id = made.body.id;

  assert.equal((await viewer('upstreams')).body.length, 0, 'not shared yet');
  assert.equal((await viewer(`upstreams/${id}/devices`)).status, 404);
  assert.deepEqual((await owner('directory')).body, ['mgr', 'viewer']);

  assert.equal((await owner(`upstreams/${id}/shares`, 'PUT', { shares: [{ to: 'user:viewer', role: 'use' }, { to: 'user:mgr', role: 'manage' }] })).status, 200);
  assert.equal((await owner(`upstreams/${id}/shares`, 'PUT', { shares: [{ to: 'user:ghost' }] })).status, 400, 'unknown user rejected');

  const seen = (await viewer('upstreams')).body[0];
  assert.equal(seen.access, 'use'); assert.equal(seen.owner, 'owner');
  assert.deepEqual(seen.config, {}, 'use-level sees no config'); assert.deepEqual(seen.secretsSet, []);
  assert.equal(seen.shares, undefined, 'only the owner sees the share list');
  assert.equal((await viewer(`upstreams/${id}/devices`)).status, 200, 'viewer can list and connect');
  assert.equal((await viewer(`upstreams/${id}`, 'PUT', { values: { host: 'evil' } })).status, 403);
  assert.equal((await viewer(`upstreams/${id}/shares`, 'PUT', { shares: [] })).status, 403);
  assert.equal((await viewer(`upstreams/${id}`, 'DELETE')).status, 403);

  const m = (await mgr('upstreams')).body[0];
  assert.equal(m.access, 'manage'); assert.equal(m.config.host, '10.0.0.5');
  assert.equal((await mgr(`upstreams/${id}`, 'PUT', { values: { port: 5901 } })).status, 200, 'manager can edit');
  assert.equal((await mgr(`upstreams/${id}/shares`, 'PUT', { shares: [] })).status, 403, 'manager cannot reshare');
  assert.equal((await mgr(`upstreams/${id}`, 'DELETE')).status, 403, 'manager cannot delete');

  for (const who of [viewer, mgr]) assert.ok(!JSON.stringify((await who('upstreams')).body).includes('vnc-secret'));

  assert.equal((await owner(`upstreams/${id}/shares`, 'PUT', { shares: [{ to: 'everyone', role: 'use' }] })).status, 200);
  assert.equal((await mgr('upstreams')).body[0].access, 'use', 'everyone share replaces the manage share');
  assert.equal((await owner(`upstreams/${id}`, 'DELETE')).status, 200);
  assert.equal((await viewer('upstreams')).body.length, 0);
  } finally { srv.kill(); }
});
