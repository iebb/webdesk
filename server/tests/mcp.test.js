// End-to-end: agent tokens + MCP over a real gateway process. The SSH parts run against the dev lab
// (docker compose -f dev/docker-compose.yml up -d → 127.0.0.1:2222) and are skipped when it is down.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';
import ssh2 from 'ssh2';
import crypto from 'node:crypto';

const lab = await new Promise((res) => { const s = net.connect(2222, '127.0.0.1'); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); });
let labKey = null;
if (lab) labKey = await new Promise((res) => { const c = new ssh2.Client(); c.on('error', () => res(null)); c.connect({ host: '127.0.0.1', port: 2222, username: 'x', password: 'x', readyTimeout: 5000, hostVerifier: (k) => { res('SHA256:' + crypto.createHash('sha256').update(k).digest('base64').replace(/=+$/, '')); return false; } }); });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-mcp-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js');
const { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret();
Users.set('ops', { password: hashPassword('pw-ops-123456789'), totp: secret, role: 'admin', createdAt: Date.now() });

const port = 20000 + Math.floor(Math.random() * 20000);
const B = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')], { env: { ...process.env, WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
process.on('exit', () => srv.kill());
await new Promise((res, rej) => { const t = setInterval(() => { if (log.includes('[webdesk]')) { clearInterval(t); res(); } }, 50); setTimeout(() => { clearInterval(t); rej(new Error(log)); }, 10_000); });

const r = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'ops', password: 'pw-ops-123456789', totp: otplib.authenticator.generate(secret) }) });
const cookie = r.headers.get('set-cookie').split(';')[0];
const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
const api = async (p, method = 'GET', body) => { const x = await fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: x.status, body: await x.json().catch(() => null) }; };
let rpcId = 0;
const mcp = async (token, method, params, headers = {}) => {
  const x = await fetch(B + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  return { status: x.status, body: await x.json().catch(() => null) };
};
const call = async (token, name, args) => { const x = await mcp(token, 'tools/call', { name, arguments: args }); return { ...x.body.result, text: x.body.result?.content?.[0]?.text }; };

test('agent tokens and MCP', async () => {
  try {
    const up = await api('upstreams', 'POST', { kind: 'ssh', name: 'lab', values: { host: '127.0.0.1', port: 2222, username: 'demo', password: 'demo-password-123', hostKey: labKey || 'SHA256:none' } });
    assert.equal(up.status, 201);
    const other = await api('upstreams', 'POST', { kind: 'vnc', name: 'not-in-scope', values: { host: '10.9.9.9' } });

    // Tokens need a trusted (own-device) session.
    assert.equal((await api('agents/tokens', 'POST', { name: 'x', perms: ['read'], connections: [] })).status, 403);
    assert.equal((await api('session/mode', 'POST', { publicMode: false })).status, 200);
    assert.equal((await api('agents/tokens', 'POST', { name: 'x', perms: ['exec'], connections: [] })).status, 400, 'exec needs connections');
    const full = (await api('agents/tokens', 'POST', { name: 'ci', perms: ['read', 'exec', 'files'], connections: [up.body.id], days: 7 })).body;
    const ro = (await api('agents/tokens', 'POST', { name: 'ro', perms: ['read'], connections: [up.body.id] })).body;
    assert.match(full.token, /^wd_/);
    assert.ok(!fs.readFileSync(path.join(dir, 'tokens.json'), 'utf8').includes(full.token), 'stored hashed');

    // Transport guards.
    assert.equal((await mcp(null, 'initialize', {})).status, 401);
    assert.equal((await mcp('wd_' + 'x'.repeat(40), 'initialize', {})).status, 401);
    assert.equal((await mcp(full.token, 'initialize', {}, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await fetch(B + '/mcp')).status, 405);

    const init = await mcp(full.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.deepEqual(init.body.result.serverInfo, { name: 'webdesk', version: JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version });
    assert.equal((await mcp(full.token, 'notifications/initialized')).status, 200);
    const names = (await mcp(full.token, 'tools/list', {})).body.result.tools.map((t) => t.name);
    for (const n of ['list_connections', 'list_devices', 'ssh_exec', 'ssh_list', 'ssh_read_file', 'ssh_write_file']) assert.ok(names.includes(n), n);
    const roNames = (await mcp(ro.token, 'tools/list', {})).body.result.tools.map((t) => t.name);
    for (const n of ['list_connections', 'list_devices']) assert.ok(roNames.includes(n), n);
    for (const n of ['ssh_exec', 'ssh_write_file', 'ssh_read_file', 'browser_navigate', 'browser_click']) assert.ok(!roNames.includes(n), 'read-only token must not get ' + n);

    const conns = JSON.parse((await call(full.token, 'list_connections', {})).text);
    assert.deepEqual(conns.map((c) => c.name), ['lab'], 'only the scoped connection');
    assert.equal((await call(full.token, 'list_devices', { connection: other.body.id })).isError, true, 'out of scope');
    assert.equal((await call(ro.token, 'ssh_exec', { connection: 'lab', command: 'id' })).isError, true, 'no exec permission');

    if (lab && labKey) {
      const ex = JSON.parse((await call(full.token, 'ssh_exec', { connection: 'lab', command: 'echo hello-agent; exit 3' })).text);
      assert.equal(ex.stdout.trim(), 'hello-agent'); assert.equal(ex.exit_code, 3);
      const cwd = JSON.parse((await call(full.token, 'ssh_exec', { connection: 'lab', command: 'pwd', cwd: '/tmp' })).text);
      assert.equal(cwd.stdout.trim(), '/tmp');
      const f = `/tmp/webdesk-mcp-${Date.now()}.txt`;
      assert.equal((await call(full.token, 'ssh_write_file', { connection: 'lab', path: f, content: 'line1\n' })).isError, undefined);
      await call(full.token, 'ssh_write_file', { connection: 'lab', path: f, content: 'line2\n', append: true });
      assert.equal((await call(full.token, 'ssh_read_file', { connection: 'lab', path: f })).text, 'line1\nline2\n');
      assert.ok(JSON.parse((await call(full.token, 'ssh_list', { connection: 'lab', path: '/tmp' })).text).some((x) => f.endsWith(x.name)));
      assert.equal((await call(full.token, 'ssh_read_file', { connection: 'lab', path: 'relative.txt' })).isError, true);
    } else console.log('# lab SSH not running: skipped live ssh_* checks');

    // The recorded run is linked to the connection even though the agent used its name.
    const runs = (await api('plugins/activity/recordings?kind=agent')).body;
    assert.ok(runs.some((x) => (x.connections || []).some((c) => c.id === up.body.id)), 'run linked to its connection');

    // Revocation and audit.
    assert.equal((await api(`agents/tokens/${ro.id}`, 'DELETE')).status, 200);
    assert.equal((await mcp(ro.token, 'tools/list', {})).status, 401);
    const audit = (await api('agents/audit')).body;
    assert.ok(audit.some((e) => e.tool === 'ssh_exec' && e.detail?.startsWith('cmd: ')) || !lab);
    assert.ok(audit.some((e) => e.tool === 'ssh_exec' && e.ok === false), 'denied call audited');
    assert.ok(audit.some((e) => e.tool === 'token.revoke'));
  } finally { srv.kill(); }
});
