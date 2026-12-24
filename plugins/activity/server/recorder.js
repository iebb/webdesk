// Session recording, built for a world where agents do much of the work.
//
// Three kinds, one index, one Activity page:
//   agent     every agent run (assistant chat turn, CLI turn, MCP client): the prompt, each tool call with
//             its input, output, approval and timing, and the reply. JSON lines.
//   terminal  SSH and agent-workspace terminals: output and resizes as asciicast v2 (never keystrokes, so
//             passwords typed at prompts are not stored). Agents typing in a workspace show up here too.
//   desktop   RDP/VNC: the Guacamole protocol stream the gateway already relays (same format guacd writes).
//
// At rest every recording is gzip-compressed, then sealed in chunks with AES-256-GCM under a key
// derived from the master key for that recording (chunk = [len u32][iv 12][tag 16][data]); the chunk
// number is the AAD, so chunks cannot be reordered. Index: data/recordings.json. Files: data/recordings/.
// Retention: deleted after N days, oldest first when over the size cap. Admins choose what is recorded.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { JsonFile, Settings, DATA, subKey, Users } from '#server/core/store.js';

const DIR = path.join(DATA, 'recordings');
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
const index = new JsonFile('recordings.json', {}, { vital: true }); // id -> meta
const EXT = { agent: 'jsonl', terminal: 'cast', desktop: 'guac' };
const fileOf = (id, kind) => path.join(DIR, `${id}.${EXT[kind]}.gz.sealed`);
const live = new Map(); // id -> Recorder

export const DEFAULTS = { agents: true, terminals: true, desktops: false, retentionDays: 30, maxMB: 2048 };
// Stored as this plugin's settings (Admin → Plugins → Activity).
const stored = () => Settings.get().pluginSettings?.activity || {};
const bool = (v, d) => (v === undefined || v === '' ? d : v === true || v === 'true' || v === 'on');
export function policy() {
  const c = stored();
  const num = (v, lo, hi, d) => { const n = Number(v); return v !== '' && Number.isFinite(n) && n >= lo ? Math.min(hi, Math.round(n)) : d; };
  return {
    agents: bool(c.agents, DEFAULTS.agents), terminals: bool(c.terminals, DEFAULTS.terminals), desktops: bool(c.desktops, DEFAULTS.desktops),
    retentionDays: num(c.retentionDays, 1, 3650, DEFAULTS.retentionDays), maxMB: num(c.maxMB, 50, 1 << 20, DEFAULTS.maxMB),
  };
}
export function savePolicy(b = {}) {
  const all = Settings.get().pluginSettings || {};
  Settings.update({ config: { pluginSettings: { ...all, activity: { ...stored(), ...b } } } });
  return policy();
}
export const wanted = (kind) => { const p = policy(); return kind === 'agent' ? p.agents : kind === 'terminal' ? p.terminals : p.desktops; };

// ---- sealed, compressed writer ----
class Recorder {
  constructor(meta) {
    this.meta = meta; this.id = meta.id; this.t0 = Date.now(); this.n = 0; this.bytes = 0; this.closed = false; this.pending = [];
    this.key = subKey('recording:' + this.id);
    this.fd = fs.openSync(fileOf(this.id, meta.kind), 'wx', 0o600);
    this.gz = zlib.createGzip({ level: 6 });
    this.gz.on('data', (c) => this.pending.push(c));
    this.flushTimer = setInterval(() => this.gz.flush(() => this.drain()), 5000).unref();
    live.set(this.id, this);
  }
  drain() {
    if (!this.pending.length || this.fd == null) return;
    const data = Buffer.concat(this.pending.splice(0));
    const iv = crypto.randomBytes(12), aad = Buffer.alloc(4); aad.writeUInt32BE(this.n++);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv); c.setAAD(aad);
    const ct = Buffer.concat([c.update(data), c.final()]);
    const head = Buffer.alloc(4); head.writeUInt32BE(ct.length);
    try { fs.writeSync(this.fd, Buffer.concat([head, iv, c.getAuthTag(), ct])); this.bytes += 32 + ct.length; } catch (e) { this.fail(e); }
  }
  /** The disk is full, or gone: what was recorded so far stays, and the session goes on without being recorded. */
  fail(e) {
    console.error(`[recorder] stopped recording ${this.id}: ${e.message}`);
    try { fs.closeSync(this.fd); } catch { /* closed */ } this.fd = null; this.close({ interrupted: true });
  }
  write(s) {
    if (this.closed) return;
    this.gz.write(s);
    this.meta.events = (this.meta.events || 0) + 1;
    if (this.pending.reduce((n, c) => n + c.length, 0) > 256 << 10) this.drain();
  }
  elapsed() { return (Date.now() - this.t0) / 1000; }
  close(extra = {}) {
    if (this.closed) return;
    this.closed = true; clearInterval(this.flushTimer); live.delete(this.id);
    this.gz.once('end', () => { // readable side done: every compressed byte has been emitted
      this.drain();
      if (this.fd != null) { try { fs.closeSync(this.fd); } catch { /* closed */ } this.fd = null; }
      const m = index.data[this.id];
      if (m) { Object.assign(m, extra, { ended: Date.now(), bytes: this.bytes, events: this.meta.events || 0 }); index.trySave(); }
    });
    this.gz.end();
  }
}

function start(kind, meta) {
  if (!wanted(kind)) return null;
  const id = crypto.randomBytes(9).toString('base64url');
  const m = { id, kind, started: Date.now(), ended: null, bytes: 0, events: 0, ...meta };
  index.data[id] = m; index.trySave();
  try { return new Recorder(m); } catch (e) { delete index.data[id]; index.trySave(); console.error('[recorder]', e.message); return null; }
}
const who = (ctx) => ({ user: ctx.session.user, viaAgent: ctx.session.viaAgent || null, owner: ctx.owner, connection: { id: ctx.upstream.id, name: ctx.upstream.name, kind: ctx.upstream.kind } });

// ---- terminals: asciicast v2 ----
export function terminal(ctx, { device = '', cols = 80, rows = 24, title = '' } = {}) {
  const r = start('terminal', { ...who(ctx), device, title: title || ctx.upstream.name, cols, rows });
  if (!r) return null;
  r.write(JSON.stringify({ version: 2, width: cols, height: rows, timestamp: Math.floor(Date.now() / 1000), title: r.meta.title }) + '\n');
  const dec = new (globalThis.TextDecoder)('utf-8');
  return {
    id: r.id,
    output(chunk) { const s = typeof chunk === 'string' ? chunk : dec.decode(chunk, { stream: true }); if (s) r.write(JSON.stringify([+r.elapsed().toFixed(3), 'o', s]) + '\n'); },
    resize(c, rw) { r.write(JSON.stringify([+r.elapsed().toFixed(3), 'r', `${c}x${rw}`]) + '\n'); },
    close() { r.close(); },
  };
}

// ---- desktops: the Guacamole instruction stream from guacd (server -> browser) ----
export function desktop(ctx, { protocol, width, height }) {
  const r = start('desktop', { ...who(ctx), device: protocol, title: ctx.upstream.name, width, height });
  if (!r) return null;
  return { id: r.id, output(s) { r.write(s); }, close() { r.close(); } };
}

// ---- agent runs: JSON lines ----
// One run per assistant turn (closed at the end of the turn) or per MCP client burst (closed after
// 10 minutes without calls). Events: {t:'prompt'|'tool'|'reply'|'note', at, ...}.
const runs = new Map(); // key -> { r, timer }
const CAP = 64 << 10;
const cap = (s) => { s = typeof s === 'string' ? s : JSON.stringify(s ?? null); return s.length > CAP ? s.slice(0, CAP) + `\n… [${s.length - CAP} more characters not recorded]` : s; };
export function agentRun(key, meta) {
  const hit = runs.get(key);
  if (hit) { clearTimeout(hit.timer); return hit.api; }
  const r = start('agent', { title: String(meta.title || 'Agent run').slice(0, 200), user: meta.user, agent: meta.agent, via: meta.via, owner: meta.user, connections: [], approvals: 0, tools: 0, errors: 0 });
  const api = {
    id: r?.id || null,
    event(e) {
      if (!r) return;
      const rec = { at: Date.now(), ...e };
      if (e.input !== undefined) { const j = JSON.stringify(e.input ?? null); rec.input = j.length > CAP ? cap(j) : e.input; }
      if (e.output !== undefined) rec.output = cap(e.output);
      r.write(JSON.stringify(rec) + '\n');
      const m = index.data[r.id];
      if (m && e.t === 'tool') {
        m.tools++; if (e.ok === false) m.errors++; if (e.approval === 'user') m.approvals++;
        if (e.connection && !m.connections.some((c) => c.id === e.connection.id)) m.connections.push(e.connection);
        const cmd = e.input && typeof e.input === 'object' ? e.input.command || e.input.path || e.input.url : null;
        if (cmd && (m.commands ||= []).length < 20) m.commands.push(String(cmd).slice(0, 200));
        if (e.connection?.owner && e.connection.owner !== m.user) m.owners = [...new Set([...(m.owners || []), e.connection.owner])];
      }
    },
    close(extra) { clearTimeout(runs.get(key)?.timer); runs.delete(key); r?.close(extra); },
    idle(ms = 10 * 60_000) { const h = runs.get(key); if (h) { clearTimeout(h.timer); h.timer = setTimeout(() => api.close(), ms).unref(); } },
  };
  runs.set(key, { api, timer: null });
  return api;
}

// ---- reading ----
/** Admins see everything. Others: what they did, or what was done on their connections, since they got their account. */
export function canSee(m, user, isAdmin) {
  return isAdmin || ((m.user === user || m.owner === user || (m.owners || []).includes(user)) && m.started >= Users.since(user));
}
export function list(user, isAdmin, { kind, q, since = 0, limit = 200 } = {}) {
  const ql = String(q || '').toLowerCase();
  return Object.values(index.data).filter((m) => canSee(m, user, isAdmin) && (!kind || m.kind === kind) && m.started >= since
    && (!ql || `${m.title} ${m.user} ${m.agent || ''} ${m.connection?.name || ''} ${(m.connections || []).map((c) => c.name).join(' ')} ${(m.commands || []).join(' ')}`.toLowerCase().includes(ql)))
    .sort((a, b) => b.started - a.started).slice(0, Math.min(1000, limit)).map((m) => ({ ...m, live: live.has(m.id) }));
}
export const isLive = (id) => live.has(id);
/** Counts for the Activity header: last 24 hours and last 7 days. */
export function summary(user, isAdmin) {
  const now = Date.now(), out = {};
  for (const [k, span] of [['day', 86_400_000], ['week', 7 * 86_400_000]]) {
    const xs = Object.values(index.data).filter((m) => canSee(m, user, isAdmin) && m.started >= now - span);
    const agents = xs.filter((m) => m.kind === 'agent');
    out[k] = { runs: agents.length, steps: agents.reduce((n, m) => n + (m.tools || 0), 0), approvals: agents.reduce((n, m) => n + (m.approvals || 0), 0),
      errors: agents.reduce((n, m) => n + (m.errors || 0), 0), terminals: xs.filter((m) => m.kind === 'terminal').length, desktops: xs.filter((m) => m.kind === 'desktop').length };
  }
  out.live = Object.values(index.data).filter((m) => live.has(m.id) && canSee(m, user, isAdmin)).length;
  out.policy = policy();
  return out;
}
export const get = (id) => (Object.hasOwn(index.data, id) ? index.data[id] : null);

/** The decrypted, decompressed recording as a stream (works on recordings still being written). */
export async function open(id) {
  const m = get(id); if (!m) return null;
  const r = live.get(id);
  if (r) await new Promise((res) => r.gz.flush(() => { r.drain(); res(); }));
  const key = subKey('recording:' + id);
  const buf = fs.readFileSync(fileOf(id, m.kind));
  // A recording still being written, or cut off by a crash, has no gzip ending: give what is there and end normally.
  const gunzip = zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
  let off = 0, n = 0;
  try {
    while (off + 32 <= buf.length) {
      const len = buf.readUInt32BE(off); if (off + 32 + len > buf.length) break;
      const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(off + 4, off + 16));
      const aad = Buffer.alloc(4); aad.writeUInt32BE(n++); d.setAAD(aad); d.setAuthTag(buf.subarray(off + 16, off + 32));
      gunzip.write(Buffer.concat([d.update(buf.subarray(off + 32, off + 32 + len)), d.final()]));
      off += 32 + len;
    }
  } catch { /* tampered or truncated chunk: stop there */ }
  gunzip.end();
  return { meta: m, stream: gunzip, type: { agent: 'application/x-ndjson', terminal: 'application/x-asciicast', desktop: 'application/x-guacamole' }[m.kind] };
}
/** Whole recording as text (agent runs, for the activity tool). */
export async function readText(id, max = 4 << 20) {
  const o = await open(id); if (!o) return '';
  return new Promise((resolve) => { let s = ''; o.stream.on('data', (d) => { if (s.length < max) s += d; }); o.stream.on('end', () => resolve(s)); o.stream.on('error', () => resolve(s)); });
}
export function remove(id) {
  const m = get(id); if (!m || live.has(id)) return false;
  try { fs.unlinkSync(fileOf(id, m.kind)); } catch {}
  delete index.data[id]; index.trySave(); return true;
}

// ---- retention ----
export function prune(now = Date.now()) {
  const p = policy(), cutoff = now - p.retentionDays * 86_400_000;
  for (const m of Object.values(index.data)) if (!live.has(m.id) && m.started < cutoff) remove(m.id);
  let total = Object.values(index.data).reduce((n, m) => n + (m.bytes || 0), 0);
  for (const m of Object.values(index.data).sort((a, b) => a.started - b.started)) {
    if (total <= p.maxMB * 1048576) break;
    if (!live.has(m.id)) { total -= m.bytes || 0; remove(m.id); }
  }
  // Recordings left open by a crash: mark them ended so they show as finished.
  for (const m of Object.values(index.data)) if (!m.ended && !live.has(m.id)) { m.ended = m.started; m.interrupted = true; }
  index.trySave();
}
prune();
setInterval(prune, 3_600_000).unref();
process.once('exit', () => { for (const r of live.values()) { try { r.gz.flushSync?.(); r.drain(); } catch {} } });
