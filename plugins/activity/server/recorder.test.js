import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-rec-'));
process.env.WEBREMOTE_DATA_DIR = dir;
const recorder = await import('./recorder.js');
const ctx = (user, owner = user) => ({ session: { user }, owner, upstream: { id: 'u1', name: 'Build server', kind: 'ssh' } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = async (id) => recorder.readText(id);

test('terminal: asciicast v2, sealed and compressed at rest, readable while live and after', async () => {
  const t = recorder.terminal(ctx('ann'), { cols: 100, rows: 30, title: 'me@build' });
  t.output(Buffer.from('SECRET-OUTPUT 中文\r\n')); t.resize(120, 40);
  const live = await text(t.id);
  assert.match(live, /SECRET-OUTPUT/, 'readable while recording');
  t.close(); await wait(50);
  const lines = (await text(t.id)).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].version, 2); assert.equal(lines[0].width, 100);
  assert.equal(lines[1][1], 'o'); assert.equal(lines[1][2], 'SECRET-OUTPUT 中文\r\n');
  assert.deepEqual(lines[2].slice(1), ['r', '120x40']);
  const raw = fs.readFileSync(fs.readdirSync(path.join(dir, 'recordings')).map((f) => path.join(dir, 'recordings', f)).find((f) => f.includes(t.id)));
  assert.ok(!raw.includes('SECRET-OUTPUT'), 'not plaintext on disk');
  const m = recorder.get(t.id); assert.ok(m.ended && m.bytes > 0 && m.events === 3);
});

test('agent run: prompt, tool calls with approvals and connections, reply', async () => {
  const run = recorder.agentRun('chat:x', { title: 'restart nginx', user: 'ann', agent: 'claude-opus-5-5', via: 'chat' });
  run.event({ t: 'prompt', text: 'restart nginx' });
  run.event({ t: 'tool', tool: 'run_command', connection: { id: 'u2', name: 'Web', kind: 'ssh', owner: 'bob' }, input: { command: 'sudo systemctl restart nginx' }, output: 'ok', ok: true, approval: 'user', ms: 120 });
  run.event({ t: 'tool', tool: 'read_file', input: { path: '/x' }, output: 'x'.repeat(70000), ok: false });
  run.event({ t: 'reply', text: 'Done.' });
  run.close(); await wait(50);
  const m = recorder.get(run.id);
  assert.equal(m.tools, 2); assert.equal(m.errors, 1); assert.equal(m.approvals, 1); assert.deepEqual(m.owners, ['bob']);
  const ev = (await text(run.id)).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(ev.map((e) => e.t), ['prompt', 'tool', 'tool', 'reply']);
  assert.match(ev[2].output, /more characters not recorded/);
  // access: the user, the owner of a touched connection, admins; nobody else
  assert.ok(recorder.canSee(m, 'ann', false)); assert.ok(recorder.canSee(m, 'bob', false)); assert.ok(!recorder.canSee(m, 'eve', false)); assert.ok(recorder.canSee(m, 'eve', true));
  assert.ok(recorder.list('bob', false, { kind: 'agent' }).some((x) => x.id === run.id));
  assert.ok(!recorder.list('eve', false).some((x) => x.id === run.id));
});

test('policy switches recording off; retention removes old recordings', async () => {
  recorder.savePolicy({ terminals: false });
  assert.equal(recorder.wanted('terminal'), false);
  assert.equal(recorder.terminal(ctx('ann')), null);
  recorder.savePolicy({ terminals: true, retentionDays: 1 });
  const t = recorder.terminal(ctx('ann')); t.output('x'); t.close(); await wait(50);
  recorder.prune(Date.now() + 2 * 86_400_000);
  assert.equal(recorder.get(t.id), null);
});

test('a tampered chunk stops reading there', async () => {
  const t = recorder.terminal(ctx('ann')); t.output('hello'); t.close(); await wait(50);
  const f = path.join(dir, 'recordings', fs.readdirSync(path.join(dir, 'recordings')).find((x) => x.startsWith(t.id)));
  const b = fs.readFileSync(f); b[b.length - 1] ^= 1; fs.writeFileSync(f, b);
  assert.equal(await text(t.id), '');
});

test('a large size cap (over 2 GB) does not wipe recordings', async () => {
  recorder.savePolicy({ maxMB: 4096, retentionDays: 30 });
  const t = recorder.terminal(ctx('ann')); t.output('keep me'); t.close(); await wait(50);
  recorder.prune();
  assert.ok(recorder.get(t.id), 'kept');
});

test('a recording that is still running can be read, and its stream ends', async () => {
  const run = recorder.agentRun('live-read', { title: 'Live', user: 'ann', agent: 'x', via: 'mcp' });
  run.event({ t: 'note', text: 'still going' });
  const { stream } = await recorder.open(run.id);
  const text = await new Promise((resolve, reject) => {
    let s = ''; const timer = setTimeout(() => reject(new Error('the stream never ended')), 3000);
    stream.on('data', (d) => { s += d; }).on('error', reject).on('end', () => { clearTimeout(timer); resolve(s); });
  });
  assert.match(text, /still going/);
  run.close();
});
