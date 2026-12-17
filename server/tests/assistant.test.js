// End-to-end: the in-app assistant against a mock Anthropic Messages endpoint (SSE), on a real gateway.
// Turn 1: the model calls list_connections (read: runs without approval), then answers.
// Turn 2: the model calls ssh_exec (exec: needs approval); the user denies it; the model sees the denial.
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

const requests = [];
const sse = (res, events) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const [ev, data] of events) res.write(`event: ${ev}\ndata: ${JSON.stringify({ type: ev, ...data })}\n\n`); res.end(); };
const msg = (id) => ['message_start', { message: { id, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } }];
const text = (i, t) => [['content_block_start', { index: i, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: i, delta: { type: 'text_delta', text: t } }], ['content_block_stop', { index: i }]];
const tool = (i, id, name, input) => [['content_block_start', { index: i, content_block: { type: 'tool_use', id, name, input: {} } }], ['content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }], ['content_block_stop', { index: i }]];
const end = (reason) => [['message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 5 } }], ['message_stop', {}]];
const mock = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const b = JSON.parse(body); requests.push({ headers: req.headers, body: b });
  const last = b.messages[b.messages.length - 1];
  const results = Array.isArray(last.content) ? last.content.filter((x) => x.type === 'tool_result') : [];
  const userText = typeof last.content === 'string' ? last.content : '';
  if (userText.includes('connections')) return sse(res, [msg('m1'), ...text(0, 'Let me look. '), ...tool(1, 'tu1', 'list_connections', {}), ...end('tool_use')]);
  if (userText.includes('uptime')) return sse(res, [msg('m3'), ...tool(0, 'tu2', 'ssh_exec', { connection: 'nope', command: 'uptime' }), ...end('tool_use')]);
  if (results.length) return sse(res, [msg('m2'), ...text(0, results[0].is_error ? 'OK, I will not run it.' : 'You have these connections.'), ...end('end_turn')]);
  return sse(res, [msg('m0'), ...text(0, 'Hi'), ...end('end_turn')]);
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-ai-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const { Users } = await import('../core/store.js');
const { hashPassword } = await import('../auth/sessions.js');
const secret = otplib.authenticator.generateSecret();
Users.set('amy', { password: hashPassword('pw-amy-123456789'), totp: secret, role: 'admin', createdAt: Date.now() });
const port = 20000 + Math.floor(Math.random() * 20000);
const B = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.js')], { env: { ...process.env, WEBREMOTE_DATA_DIR: dir, WEBREMOTE_PORT: String(port), WEBREMOTE_INSECURE_COOKIE: '1', ANTHROPIC_BASE_URL: `http://127.0.0.1:${mock.address().port}`, ANTHROPIC_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
process.on('exit', () => srv.kill());
await new Promise((res, rej) => { const t = setInterval(() => { if (log.includes('[webdesk]')) { clearInterval(t); res(); } }, 50); setTimeout(() => { clearInterval(t); rej(new Error(log)); }, 10_000); });

test('assistant chat: streaming, tools, approval', async () => {
  try {
    const r = await fetch(B + '/api/login', { method: 'POST', headers: { origin: B, 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'amy', password: 'pw-amy-123456789', totp: otplib.authenticator.generate(secret) }) });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const me = await (await fetch(B + '/api/me', { headers: { cookie } })).json();
    const api = (p, method = 'GET', body) => fetch(B + '/api/' + p, { method, headers: { origin: B, cookie, 'X-CSRF-Token': me.csrf, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((x) => x.json());
    assert.equal((await api('assistant')).enabled, false, 'off until a key is set');
    await api('admin/assistant', 'PUT', { enabled: true, apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'low' });
    assert.equal((await api('assistant')).enabled, true);
    await api('upstreams', 'POST', { kind: 'vnc', name: 'box', values: { host: '10.1.1.1' } });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/assistant`, { headers: { origin: B, cookie } });
    const events = [];
    ws.on('message', (d) => { const m = JSON.parse(d); events.push(m); if (m.t === 'tool' && m.needsApproval) ws.send(JSON.stringify({ t: 'approve', id: m.id, ok: false })); });
    await new Promise((res) => ws.on('open', res));
    const waitDone = (n) => new Promise((res, rej) => { const t = setInterval(() => { if (events.filter((e) => e.t === 'done').length >= n) { clearInterval(t); res(); } }, 20); setTimeout(() => { clearInterval(t); rej(new Error('timeout: ' + JSON.stringify(events))); }, 15_000); });

    ws.send(JSON.stringify({ t: 'send', text: 'what connections do I have?', scope: { exec: true, files: false } }));
    await waitDone(1);
    const txt = events.filter((e) => e.t === 'text').map((e) => e.d).join('');
    assert.equal(txt, 'Let me look. You have these connections.');
    const toolEv = events.find((e) => e.t === 'tool');
    assert.equal(toolEv.name, 'list_connections'); assert.equal(toolEv.needsApproval, false);
    assert.match(events.find((e) => e.t === 'tool_result').text, /"name": "box"/);

    ws.send(JSON.stringify({ t: 'send', text: 'check uptime', scope: { exec: true, files: false } }));
    await waitDone(2);
    const ask = events.filter((e) => e.t === 'tool').pop();
    assert.equal(ask.name, 'ssh_exec'); assert.equal(ask.needsApproval, true);
    assert.equal(events.filter((e) => e.t === 'tool_result').pop().text, 'Declined by the user.');
    assert.match(events.filter((e) => e.t === 'text').map((e) => e.d).join(''), /I will not run it/);

    // What the gateway sent to the API
    const first = requests[0];
    assert.equal(first.body.model, 'claude-opus-5-5');
    assert.deepEqual(first.body.thinking, { type: 'adaptive', display: 'summarized' });
    assert.deepEqual(first.body.output_config, { effort: 'low' });
    assert.equal(first.body.fallbacks, 'default');
    assert.match(first.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    assert.ok(first.headers['x-api-key'] === 'sk-ant-test' || first.headers.authorization === 'Bearer sk-ant-test', 'the admin-configured key is sent');
    const names = first.body.tools.map((t) => t.name);
    for (const n of ['list_connections', 'ssh_exec', 'open_session', 'set_memo']) assert.ok(names.includes(n), n);
    assert.ok(!names.includes('ssh_write_file'), 'files tools withheld when files=false');
    assert.ok(first.body.tools.every((t) => t.eager_input_streaming === true));
    const turn2 = requests.find((x) => x.body.messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_result' && c.is_error)));
    assert.ok(turn2, 'denial returned to the model as an error tool_result');
    const audit = await api('agents/audit');
    assert.ok(audit.some((e) => e.tool === 'list_connections' && e.via === 'chat'));
    ws.close();
  } finally { srv.kill(); mock.close(); }
});
