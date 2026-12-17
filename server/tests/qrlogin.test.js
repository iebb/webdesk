// End-to-end: sign in with your phone (QR), session lifetimes, sessions surviving a restart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-qr-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js');
const { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret();
Users.set('kim', { password: hashPassword('pw-kim-1234567890'), totp: secret, role: 'admin', createdAt: Date.now() });
const port = 20000 + Math.floor(Math.random() * 20000), B = `http://127.0.0.1:${port}`;
let srv;
const boot = async () => {
srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')], { env: { ...process.env, WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
await new Promise((res, rej) => { const t = setInterval(() => { if (log.includes('[webdesk]')) { clearInterval(t); res(); } }, 50); setTimeout(() => { clearInterval(t); rej(new Error(log)); }, 10_000); });
};
let log = '';
process.on('exit', () => srv?.kill());
await boot();

// A tiny cookie jar per "browser".
function browser() {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const take = (r) => { for (const c of r.headers.getSetCookie?.() || String(r.headers.get('set-cookie') || '').split(/,(?=\s*[\w-]+=)/).filter(Boolean)) { const [kv, ...attrs] = c.split(';'); const [k, v] = kv.split('='); if (/max-age=0/i.test(attrs.join(';'))) jar.delete(k.trim()); else jar.set(k.trim(), v); } };
  let csrf = '';
  const req = async (p, method = 'GET', body) => { const r = await fetch(B + p, { method, headers: { origin: B, cookie: cookie(), 'X-CSRF-Token': csrf, 'Content-Type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0' }, body: body && JSON.stringify(body) }); take(r); return { status: r.status, body: await r.json().catch(() => null) }; };
  return { jar, req, setCsrf: (c) => { csrf = c; }, async login() { await req('/api/login', 'POST', { user: 'kim', password: 'pw-kim-1234567890', totp: otplib.authenticator.generate(secret) }); const me = await req('/api/me'); csrf = me.body.csrf; return me.body; } };
}

test('phone approves a computer; limits per computer type; sessions survive a restart', async () => {
  try {
    const phone = browser();
    await phone.login();
    // A shared phone session may not approve.
    const pc = browser();
    const start = await pc.req('/api/auth/qr/start', 'POST', {});
    assert.equal(start.status, 200); assert.match(start.body.url, /#approve=/); assert.match(start.body.code, /^\d\d$/);
    const { id, secret } = start.body;
    assert.equal((await phone.req(`/api/qr/${id}`)).status, 403, 'not from a shared session');
    await phone.req('/api/session/mode', 'POST', { publicMode: false, remember: false });
    const view = await phone.req(`/api/qr/${id}`);
    assert.equal(view.body.code, start.body.code); assert.equal(view.body.device, 'Chrome on macOS');
    assert.equal((await pc.req('/api/auth/qr/poll', 'POST', { id, secret })).body.status, 'pending');
    assert.equal((await pc.req('/api/auth/qr/poll', 'POST', { id, secret: 'wrong' })).status, 404, 'the public id alone gets nothing');
    assert.equal((await pc.req('/api/me')).status, 401);
    assert.equal((await phone.req(`/api/qr/${id}`, 'POST', { approve: true })).status, 200);
    const done = await pc.req('/api/auth/qr/poll', 'POST', { id, secret });
    assert.equal(done.body.status, 'approved');
    const me = await pc.req('/api/me');
    assert.equal(me.body.user, 'kim'); assert.equal(me.body.method, 'qr'); assert.equal(me.body.modeAsked, false, 'the computer still says whose it is');
    assert.equal((await pc.req('/api/auth/qr/poll', 'POST', { id, secret })).status, 404, 'single use');
    assert.equal((await phone.req(`/api/qr/${id}`, 'POST', { approve: true })).status, 404);
    // Declined
    const s2 = (await browser().req('/api/auth/qr/start', 'POST', {})).body;
    await phone.req(`/api/qr/${s2.id}`, 'POST', { approve: false });
    assert.equal((await browser().req('/api/auth/qr/poll', 'POST', { id: s2.id, secret: s2.secret })).body.status, 'denied');

    // Limits: shared vs own device, set by the admin
    pc.setCsrf(me.body.csrf);
    assert.equal(me.body.idleMs, 15 * 60_000);
    const pol = await phone.req('/api/admin/sessions', 'PUT', { sharedIdleMin: 30, ownIdleHours: 48, ownMaxDays: 14 });
    assert.equal(pol.body.sharedIdleMin, 30);
    assert.equal((await pc.req('/api/me')).body.idleMs, 30 * 60_000);
    const pm = (await phone.req('/api/me')).body;
    assert.equal(pm.idleMs, 48 * 3_600_000);
    assert.ok([...phone.jar.keys()].length > 0);
    assert.equal(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8').includes(phone.jar.get('wr')), false, 'the cookie value is not stored');

    // Restart: both stay signed in
    srv.kill('SIGTERM'); await new Promise((r) => srv.once('exit', r));
    await boot();
    assert.equal((await phone.req('/api/me')).body?.user, 'kim', 'phone still signed in');
    assert.equal((await pc.req('/api/me')).body?.user, 'kim', 'computer still signed in');
  } finally { srv.kill(); }
});
