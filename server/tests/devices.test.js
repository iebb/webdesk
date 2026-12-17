// End-to-end: "My own device" is remembered per browser; shared is not; forget works.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-dev-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js');
const { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret();
Users.set('kim', { password: hashPassword('pw-kim-1234567890'), totp: secret, role: 'admin', createdAt: Date.now() });
const port = 20000 + Math.floor(Math.random() * 20000), B = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')], { env: { ...process.env, WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
process.on('exit', () => srv.kill());
await new Promise((res, rej) => { const t = setInterval(() => { if (log.includes('[webdesk]')) { clearInterval(t); res(); } }, 50); setTimeout(() => { clearInterval(t); rej(new Error(log)); }, 10_000); });

// A tiny cookie jar per "browser".
function browser() {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const take = (r) => { for (const c of r.headers.getSetCookie?.() || String(r.headers.get('set-cookie') || '').split(/,(?=\s*[\w-]+=)/).filter(Boolean)) { const [kv, ...attrs] = c.split(';'); const [k, v] = kv.split('='); if (/max-age=0/i.test(attrs.join(';'))) jar.delete(k.trim()); else jar.set(k.trim(), v); } };
  let csrf = '';
  const req = async (p, method = 'GET', body) => { const r = await fetch(B + p, { method, headers: { origin: B, cookie: cookie(), 'X-CSRF-Token': csrf, 'Content-Type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0' }, body: body && JSON.stringify(body) }); take(r); return { status: r.status, body: await r.json().catch(() => null) }; };
  return { jar, req, async login() { await req('/api/login', 'POST', { user: 'kim', password: 'pw-kim-1234567890', totp: otplib.authenticator.generate(secret) }); const me = await req('/api/me'); csrf = me.body.csrf; return me.body; } };
}

test('own device remembered; shared never; forget works', async () => {
  try {
    const a = browser();
    assert.equal((await a.login()).modeAsked, false, 'first time: asked');
    await a.req('/api/session/mode', 'POST', { publicMode: false, remember: true });
    assert.ok([...a.jar.keys()].some((k) => k.endsWith('wrdev')), 'device cookie set');
    assert.ok(!fs.readFileSync(path.join(dir, 'users.json'), 'utf8').includes(a.jar.get('wrdev').split('.')[1]), 'only the hash is stored');
    await a.req('/api/logout', 'POST');
    const again = await a.login();
    assert.equal(again.modeAsked, true, 'remembered: not asked'); assert.equal(again.publicMode, false);
    const devs = (await a.req('/api/devices')).body;
    assert.equal(devs.length, 1); assert.equal(devs[0].current, true); assert.equal(devs[0].label, 'Chrome on macOS');

    const b = browser();
    assert.equal((await b.login()).modeAsked, false, 'another browser is asked');
    await b.req('/api/session/mode', 'POST', { publicMode: true });
    assert.ok(![...b.jar.keys()].some((k) => k.endsWith('wrdev')), 'shared: nothing remembered');

    // Forgery and other users' cookies don't count
    const c = browser(); c.jar.set('wrdev', devs[0].id + '.forged');
    assert.equal((await c.login()).modeAsked, false);

    // Switching a trusted browser to shared forgets it
    await a.req('/api/session/mode', 'POST', { publicMode: true });
    await a.req('/api/logout', 'POST');
    assert.equal((await a.login()).modeAsked, false);
    assert.equal((await a.req('/api/devices')).body.length, 0);
  } finally { srv.kill(); }
});
