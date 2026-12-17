// End-to-end: assistant with the user's own credentials.
//  1. own API key + own API server (a mock Messages endpoint)
//  2. own Claude Code login: a fake `claude` CLI on PATH that calls webdesk's MCP (exec tool -> chat approval)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import otplib from 'otplib';
import { WebSocket } from 'ws';

const seen = [];
const mock = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  seen.push({ headers: req.headers, body: JSON.parse(body) });
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'from my server' } });
  ev('content_block_stop', { index: 0 });
  ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } });
  ev('message_stop', {});
  res.end();
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-own-'));
const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
const args = process.argv.slice(2);
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
(async () => {
  out({ type: 'system', subtype: 'init', session_id: 'sess-1' });
  const r = await fetch(process.env.WEBDESK_MCP_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.WEBDESK_MCP_TOKEN },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ssh_exec', arguments: { connection: 'x', command: 'uptime' } } }) });
  const text = (await r.json()).result.content[0].text;
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'tool said: ' + text + ' | resumed=' + args.includes('--resume') + ' | mcp=' + args.includes('--mcp-config') }] } });
  out({ type: 'result', session_id: 'sess-1', is_error: false });
})();
`, { mode: 0o755 });

process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js');
const { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret();
Users.set('bo', { password: hashPassword('pw-bo-1234567890'), totp: secret, role: 'admin', createdAt: Date.now() });
const port = 20000 + Math.floor(Math.random() * 20000);
const B = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, WEBDESK_ALLOW_HTTP_BASEURL: '1', WEBDESK_ALLOW_PRIVATE_BASEURL: '1', WEBDESK_WS_RUNNER: '', WEBDESK_SANDBOX: '', WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1', ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
process.on('exit', () => srv.kill());
await new Promise((res, rej) => { const t = setInterval(() => { if (log.includes('[webdesk]')) { clearInterval(t); res(); } }, 50); setTimeout(() => { clearInterval(t); rej(new Error(log)); }, 10_000); });

test('assistant: own API key/server and own Claude Code login', async () => {
  try {
    const r = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'bo', password: 'pw-bo-1234567890', totp: otplib.authenticator.generate(secret) }) });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
    const api = async (p, method = 'GET', body) => { const x = await fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: x.status, body: await x.json() }; };
    await api('session/mode', 'POST', { publicMode: false });
    assert.equal((await api('assistant')).body.enabled, false, 'no gateway key, nothing of my own yet');
    assert.equal((await api('assistant/me', 'PUT', { provider: 'apikey', apiKey: 'k', baseURL: 'ftp://evil' })).status, 400);
    const mockUrl = `http://127.0.0.1:${mock.address().port}`;
    const put = await api('assistant/me', 'PUT', { provider: 'apikey', apiKey: 'sk-mine', baseURL: mockUrl, model: 'my-model' });
    assert.equal(put.status, 200); assert.equal(put.body.keySet, true); assert.ok(!JSON.stringify(put.body).includes('sk-mine'));
    assert.ok(!fs.readFileSync(path.join(dir, 'users.json'), 'utf8').includes('sk-mine'), 'own key sealed at rest');
    assert.equal((await api('assistant')).body.enabled, true);

    const chat = async (text, onEv = () => {}) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/assistant`, { headers: { origin: B, cookie } });
      const evs = [];
      ws.on('message', (d) => { const m = JSON.parse(d); evs.push(m); onEv(m, ws); });
      await new Promise((res) => ws.on('open', res));
      ws.send(JSON.stringify({ t: 'send', text, scope: { exec: true, files: false } }));
      await new Promise((res, rej) => { const t = setInterval(() => { if (evs.some((e) => e.t === 'done')) { clearInterval(t); res(); } }, 20); setTimeout(() => { clearInterval(t); rej(new Error(JSON.stringify(evs) + log.slice(-800))); }, 20_000); });
      return { evs, ws };
    };
    const a = await chat('hi');
    assert.equal(a.evs.filter((e) => e.t === 'text').map((e) => e.d).join(''), 'from my server');
    assert.equal(seen[0].body.model, 'my-model');
    assert.equal(seen[0].body.fallbacks, undefined, 'no Anthropic-only beta to a custom server');
    assert.ok(seen[0].headers.authorization === 'Bearer sk-mine' || seen[0].headers['x-api-key'] === 'sk-mine');
    a.ws.close();

    // Own Claude Code login, run inside one of my workspaces.
    await api('admin/plugins/workspace', 'PUT', { enabled: true });
    await api('upstreams', 'POST', { kind: 'vnc', name: 'box', values: { host: '10.0.0.9' } });
    const w = await api('upstreams', 'POST', { kind: 'workspace', name: 'Mine', values: { agent: 'shell' } });
    assert.equal((await api('assistant/me', 'PUT', { provider: 'claude-cli', workspace: 'nope' })).status, 400);
    assert.equal((await api('assistant/me', 'PUT', { provider: 'claude-cli', workspace: w.body.id })).status, 200);
    assert.equal((await api('assistant')).body.source, 'claude');
    const b = await chat('check uptime', (m, ws) => { if (m.t === 'tool' && m.needsApproval) ws.send(JSON.stringify({ t: 'approve', id: m.id, ok: false })); });
    const ask = b.evs.find((e) => e.t === 'tool');
    assert.equal(ask?.name, 'ssh_exec'); assert.equal(ask.needsApproval, true);
    const said = b.evs.filter((e) => e.t === 'text').map((e) => e.d).join('');
    assert.match(said, /tool said: The user declined this action/);
    assert.match(said, /resumed=false \| mcp=true/);
    b.ws.send(JSON.stringify({ t: 'send', text: 'again', scope: {} }));
    await new Promise((res) => setTimeout(res, 2500));
    assert.match(b.evs.filter((e) => e.t === 'text').map((e) => e.d).join(''), /resumed=true/, 'second turn resumes the CLI session');
    assert.equal((await api('agents/tokens')).body.tokens.length, 0, 'per-turn chat tokens are revoked');
    b.ws.close();
  } finally { srv.kill(); mock.close(); }
});
