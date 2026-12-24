// End to end: a user is removed, and someone new gets the same name. Nothing of the old account may be left for them,
// and the removed person has no way back in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';
import { WebSocket } from 'ws';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-gone-')); process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js'), { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret(), long = Date.now() - 86_400_000;
for (const [n, role] of [['ann', 'admin'], ['bob', 'admin'], ['eve', 'user']]) Users.set(n, { password: hashPassword('pw-123456789012'), totp: secret, role, createdAt: long });
// Left behind by an older version: keys of a user who is gone, and of an earlier person called eve.
const { generate } = await import('../../plugins/ssh/server/vault.js'); generate('ghost', { name: 'ghost key' }); generate('eve', { name: 'from the earlier eve' }); generate('eve', { name: 'her own' });
const keyFile = path.join(dir, 'sshkeys.json'), saved = JSON.parse(fs.readFileSync(keyFile)); saved.eve[0].createdAt = long - 1000; fs.writeFileSync(keyFile, JSON.stringify(saved));

const port = 20000 + Math.floor(Math.random() * 20000), B = `http://127.0.0.1:${port}`; let log = '';
const srv = spawn(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { env: { ...process.env, WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' } });
for (const s of [srv.stdout, srv.stderr]) s.on('data', (d) => { log += d; }); test.after(() => srv.kill());
for (let i = 0; i < 200 && !log.includes('[webdesk] http'); i++) await new Promise((r) => setTimeout(r, 50));
const post = (p, body) => fetch(B + '/api/' + p, { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function session(r) {
  if (r.status !== 200) return null;
  const cookie = r.headers.get('set-cookie').split(';')[0], { csrf } = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
  const f = async (p, method = 'GET', body) => { const x = await fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: x.status, body: await x.json().catch(() => null) }; };
  f.cookie = cookie; return f;
}
const signIn = async (user) => session(await post('login', { user, password: 'pw-123456789012', totp: otplib.authenticator.generate(secret) }));
const tokenOf = (r) => r.body.link.split('invite=')[1];

test('keys left behind by an older version are deleted at the start; others are kept', async () => {
  assert.deepEqual((await (await signIn('eve'))('plugins/ssh/keys')).body.map((k) => k.name), ['her own']);
  assert.ok(!fs.readFileSync(keyFile, 'utf8').includes('ghost')); assert.match(log, /deleted 2 SSH key\(s\) of removed users/);
});

test('a removed user leaves nothing behind for the next person with that name, and has no way back', async () => {
  const ann = await signIn('ann'), bob = await signIn('bob'); await bob('session/mode', 'POST', { publicMode: false });
  await bob('plugins/ssh/keys/generate', 'POST', { name: 'bob key' });
  const shared = (await ann('upstreams', 'POST', { kind: 'vnc', name: 'Shared', values: { host: '10.0.0.1' } })).body; await ann(`upstreams/${shared.id}/shares`, 'PUT', { shares: [{ to: 'everyone', role: 'use' }] });
  await bob(`thumbs/${shared.id}/host`, 'POST', { image: 'data:image/jpeg;base64,AAAA' }); assert.equal(Object.keys((await bob('thumbs')).body).length, 1);
  await bob('snippets', 'POST', { name: 'x', command: 'secret' }); await bob('plugins/automation/tasks', 'POST', { name: 'Bob task', prompt: 'x', when: { kind: 'hours', every: 1 } });
  const agent = (await bob('agents/tokens', 'POST', { name: 'bot', perms: ['read'], connections: [], days: 1 })).body.token;
  const mcp = () => fetch(B + '/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + agent, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_connections', arguments: {} } }) });
  assert.equal((await mcp()).status, 200); await new Promise((r) => setTimeout(r, 100));
  assert.ok((await bob('plugins/activity/recordings')).body.length > 0 && (await bob('agents/audit')).body.length > 0, 'bob sees his own history');
  const recovery = tokenOf(await ann('admin/users', 'POST', { name: 'bob', role: 'admin', recover: true })), friend = tokenOf(await bob('admin/users', 'POST', { name: 'friend', role: 'admin' }));
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/session/${shared.id}/host`, { headers: { origin: B, cookie: bob.cookie } }); await new Promise((r) => ws.on('open', r)); const closed = new Promise((r) => ws.on('close', r));

  assert.equal((await ann('admin/users/bob', 'DELETE')).status, 200); await closed;
  assert.equal((await bob('me')).status, 401); assert.equal(await signIn('bob'), null); assert.equal((await mcp()).status, 401);
  for (const token of [recovery, friend]) assert.notEqual((await post('auth/invite', { token })).status, 200, 'links from before are void');

  const next = await session(await post('auth/invite', { token: tokenOf(await ann('admin/users', 'POST', { name: 'bob', role: 'user' })) }));
  const see = async (p) => (await next(p)).body;
  assert.deepEqual([await see('plugins/ssh/keys'), await see('thumbs'), await see('snippets'), await see('plugins/activity/recordings'), await see('agents/audit'), (await see('plugins/automation/tasks')).tasks, (await see('agents/tokens')).tokens], [[], {}, [], [], [], [], []]);
  assert.ok((await ann('plugins/activity/recordings')).body.some((m) => m.user === 'bob'), 'admins still have the history');
});
