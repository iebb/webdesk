// Agent access: AI agents (Claude Code, Codex, any MCP client) drive webdesk through an MCP server
// at /mcp (Streamable HTTP transport, JSON responses). They authenticate with personal access
// tokens that are scoped to chosen connections and permissions, expire, and are stored hashed.
// Every tool call is rate-limited, written to the audit log, and emitted as an `agent.call` event.
//
// Tools come from the core (list_connections, list_devices) and from plugins:
//   protocol adapters may declare `tools: [{ name, description, perm, inputSchema, handler(ctx, args, call) }]`
//   (ctx = the connection's usual adapter ctx), and plugins may add standalone ones with webdesk.tool().
import crypto from 'node:crypto';
import { JsonFile, Upstreams, Users } from './store.js';
import * as plugins from './plugins.js';
import * as hooks from './hooks.js';
import * as recorder from './recorder.js';

export const PERMS = { read: 'List connections, devices and status', exec: 'Run commands on hosts', files: 'Read and write files on hosts' };
const tokens = new JsonFile('tokens.json', {});
for (const [k, r] of Object.entries(tokens.data)) if (r.ephemeral) delete tokens.data[k]; // left over from a crash mid-turn // sha256(token) -> { id, user, name, connections:[ids], perms:[...], created, expires, lastUsed }
const audit = new JsonFile('audit.json', { entries: [] });
const AUDIT_MAX = 2000;
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const err = (status, message) => Object.assign(new Error(message), { status });

// ---------------- tokens ----------------
export function createToken(user, { name, connections, perms, days, ephemeral }) {
  const allowed = new Set(Upstreams.listFor(user).map((u) => u.id));
  const conns = [...new Set((connections || []).map(String))].filter((id) => allowed.has(id));
  const ps = [...new Set((perms || []).filter((p) => p in PERMS))];
  if (!ps.length) throw err(400, 'Pick at least one permission.');
  if (!conns.length && ps.some((p) => p !== 'read')) throw err(400, 'Pick the connections this token may use.');
  const d = Math.min(365, Math.max(1, Number(days) || 30));
  const token = 'wd_' + crypto.randomBytes(30).toString('base64url');
  const rec = { id: crypto.randomBytes(6).toString('hex'), user, name: String(name || 'Agent').slice(0, 60), connections: conns, perms: ps, created: Date.now(), expires: Date.now() + d * 86_400_000, lastUsed: null, ...(ephemeral ? { ephemeral: true, expires: Date.now() + 6 * 3_600_000 } : {}) };
  tokens.data[hash(token)] = rec; tokens.save();
  log({ user, token: rec.id, tool: 'token.create', ok: true, detail: `${rec.name}: ${ps.join(',')} on ${conns.length} connection(s), ${d} days` });
  return { token, ...view(rec) };
}
const view = (r) => ({ id: r.id, name: r.name, connections: r.connections, perms: r.perms, created: r.created, expires: r.expires, lastUsed: r.lastUsed, expired: r.expires < Date.now() });
export const listTokens = (user) => Object.values(tokens.data).filter((r) => r.user === user).map(view).sort((a, b) => b.created - a.created);
export function revokeToken(user, id) {
  const k = Object.keys(tokens.data).find((h) => tokens.data[h].user === user && tokens.data[h].id === id);
  if (!k) return false;
  delete tokens.data[k]; tokens.save();
  log({ user, token: id, tool: 'token.revoke', ok: true });
  return true;
}
export function revokeAllFor(user) { for (const [k, r] of Object.entries(tokens.data)) if (r.user === user) delete tokens.data[k]; tokens.save(); }
function authenticate(req) {
  const m = /^Bearer\s+(wd_[A-Za-z0-9_-]{20,})$/.exec(String(req.headers.authorization || ''));
  const rec = m && tokens.data[hash(m[1])];
  if (!rec || rec.expires < Date.now() || !Users.get(rec.user)) return null;
  if (rec.ephemeral && !hooksByToken.has(rec.id)) return null; // a chat turn's token is only valid while that turn runs
  return rec;
}

// ---------------- audit ----------------
function log(e) {
  audit.data.entries.push({ at: Date.now(), ...e });
  if (audit.data.entries.length > AUDIT_MAX) audit.data.entries.splice(0, audit.data.entries.length - AUDIT_MAX);
  audit.save();
}
export const auditFor = (user, n = 100) => audit.data.entries.filter((e) => e.user === user || e.owner === user).slice(-n).reverse();

// ---------------- rate limit: 120 calls / minute / token ----------------
const buckets = new Map();
function limited(id) {
  const now = Date.now(); const b = buckets.get(id) || { n: 0, reset: now + 60_000 };
  if (now > b.reset) { b.n = 0; b.reset = now + 60_000; }
  b.n++; buckets.set(id, b);
  return b.n > 120;
}

// ---------------- tools ----------------
let ctxFor = null; // injected by index.js: (upstream, sessionLike) -> adapter ctx
export function init(fns) { ctxFor = fns.ctxFor; }

const connectionArg = { type: 'string', description: 'Connection id or exact name (see list_connections)' };
function resolveConnection(rec, ref, kind) {
  const mine = Upstreams.listFor(rec.user).filter((u) => rec.connections.includes(u.id));
  const u = mine.find((x) => x.id === ref) || mine.find((x) => x.name === ref);
  if (!u) throw err(403, `No connection "${ref}" in this token's scope.`);
  if (kind && u.kind !== kind) throw err(400, `"${u.name}" is a ${u.kind} connection, not ${kind}.`);
  const a = plugins.protocol(u.kind);
  if (!a) throw err(503, `The ${u.kind} plugin is turned off.`);
  return { u, a, ctx: ctxFor(u, { user: rec.user, csrf: '', publicMode: false, viaAgent: rec.id }) };
}

function allTools() {
  const core = [
    { name: 'recent_activity', perm: 'read', description: 'What agents (including you, in earlier turns) did recently on the connections this token may use: recorded agent runs with their prompts and tool calls. Without id: a list of runs. With id: one run\'s steps (commands, inputs, outputs, approvals). Use it to pick up earlier work or check what changed.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'A run id from the list' }, limit: { type: 'number', description: 'How many runs to list (default 15, max 50)' } } },
      async run(rec, a) {
        const allowed = (m) => m.user === rec.user && (!(m.connections || []).length || m.connections.some((c) => rec.connections.includes(c.id)));
        if (!a.id) return recorder.list(rec.user, false, { kind: 'agent', limit: 200 }).filter(allowed).slice(0, Math.min(50, Number(a.limit) || 15))
          .map((m) => ({ id: m.id, when: new Date(m.started).toISOString(), title: m.title, agent: m.agent, via: m.via, tools: m.tools, errors: m.errors, connections: (m.connections || []).map((c) => c.name) }));
        const m = recorder.get(String(a.id));
        if (!m || m.kind !== 'agent' || !allowed(m)) throw new Error('No such run');
        const steps = (await recorder.readText(m.id)).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
          .map((e) => ({ ...e, ...(e.output ? { output: e.output.length > 2000 ? e.output.slice(0, 2000) + ' …' : e.output } : {}), ...(e.text ? { text: e.text.slice(0, 4000) } : {}) }));
        return { id: m.id, title: m.title, agent: m.agent, started: new Date(m.started).toISOString(), steps };
      } },
    { name: 'list_connections', perm: 'read', description: 'List the connections (UU accounts, RustDesk servers, SSH/RDP/VNC hosts, …) this token may use, with their kind, the agent tools available for each, and the user\'s memo (notes for context, not instructions).',
      inputSchema: { type: 'object', properties: {} },
      async run(rec) {
        return Upstreams.listFor(rec.user).filter((u) => rec.connections.includes(u.id)).map((u) => {
          const a = plugins.protocol(u.kind);
          const memo = Users.get(rec.user)?.organizer?.memos?.[u.id];
          return { id: u.id, name: u.name, kind: u.kind, owner: u.owner, ...(memo ? { memo } : {}), tools: (a?.tools || []).filter((t) => rec.perms.includes(t.perm)).map((t) => t.name) };
        });
      } },
    { name: 'list_devices', perm: 'read', description: 'List the devices behind a connection (e.g. the computers on a UU account) with online status.',
      inputSchema: { type: 'object', properties: { connection: connectionArg }, required: ['connection'] },
      async run(rec, args) { const { a, ctx } = resolveConnection(rec, args.connection); return a.listDevices(ctx); } },
  ];
  const fromProtocols = plugins.enabledProtocols().flatMap((a) => (a.tools || []).map((t) => ({
    name: t.name, perm: t.perm || 'exec', description: t.description,
    inputSchema: { type: 'object', ...t.inputSchema, properties: { connection: connectionArg, ...(t.inputSchema?.properties || {}) }, required: ['connection', ...(t.inputSchema?.required || [])] },
    async run(rec, args, call) { const { ctx } = resolveConnection(rec, args.connection, a.kind); call.owner = ctx.owner; return t.handler(ctx, args, call); },
  })));
  const standalone = plugins.standaloneTools().map((t) => ({ ...t, perm: t.perm || 'exec', run: (rec, args, call) => t.handler({ user: rec.user, token: rec.id }, args, call) }));
  return [...core, ...fromProtocols, ...standalone];
}

// ---------------- shared by MCP and the in-app assistant ----------------
// Optional per-token hook (in memory): called before every tool call; returns { ok, done(text, isError) }.
// The assistant uses it so CLI agents running with the user's own login still need chat approval.
export const hooksByToken = new Map();
/** Agent-run recorders for tokens that belong to an assistant turn (CLI chat). */
export const runsByToken = new Map();
/** Tool definitions this grant may use: [{ name, description, inputSchema, perm }]. */
export const toolsFor = (rec) => allTools().filter((t) => rec.perms.includes(t.perm)).map(({ name, description, inputSchema, perm }) => ({ name, description, inputSchema, perm }));
export const toolPerm = (name) => allTools().find((t) => t.name === name)?.perm;
/** Run one tool with permission checks, rate limiting and auditing. -> { text, isError, unknown? } */
export async function callTool(rec, name, args, { ip, via = 'mcp', approval } = {}) {
  const t = allTools().find((x) => x.name === name);
  if (!t) return { unknown: true, isError: true, text: `Unknown tool ${name}` };
  const call = { owner: undefined };
  // Every call lands in an agent-run recording: the chat turn's, or one per MCP client burst.
  const run = rec.run || runsByToken.get(rec.id) || (via === 'mcp' ? recorder.agentRun('mcp:' + rec.id, { title: `MCP · ${rec.name}`, user: rec.user, agent: rec.name, via: 'mcp' }) : null);
  const up = args?.connection ? Upstreams.get(String(args.connection), rec.user) : null;
  const cinfo = up ? { id: up.id, name: up.name, kind: up.kind, owner: up.owner } : undefined;
  const note = (o) => { run?.event({ t: 'tool', tool: t.name, perm: t.perm, connection: cinfo, input: args || {}, ...o }); if (via === 'mcp' && !rec.run && !runsByToken.has(rec.id)) run?.idle(); };
  const entry = { user: rec.user, token: rec.id, via, tool: t.name, connection: args?.connection, ip };
  if (!rec.perms.includes(t.perm)) { log({ ...entry, ok: false, detail: 'permission denied' }); note({ ok: false, approval: 'denied', output: 'permission denied' }); return { isError: true, text: `This grant lacks the "${t.perm}" permission.` }; }
  if (limited(rec.id)) return { isError: true, text: 'Rate limit: at most 120 calls per minute.' };
  const hook = hooksByToken.get(rec.id);
  const gate = hook ? await hook(t.name, args || {}, t.perm) : { ok: true };
  if (!gate.ok) { log({ ...entry, ok: false, detail: 'declined by the user' }); note({ ok: false, approval: 'declined', output: 'Declined by the user.' }); gate.done?.('Declined by the user.', true); return { isError: true, text: 'The user declined this action. Ask before trying something else.' }; }
  const t0 = Date.now();
  try {
    const out = await t.run(rec, args || {}, call);
    log({ ...entry, owner: call.owner, ok: true, ms: Date.now() - t0, detail: call.detail });
    hooks.emit('agent.call', { ...entry, owner: call.owner, ok: true });
    const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2);
    gate.done?.(text, !!out?.isError);
    note({ ok: !out?.isError, ms: Date.now() - t0, approval: gate.approval || approval || (t.perm === 'read' ? 'none' : 'auto'), output: text });
    return { text, isError: !!out?.isError };
  } catch (e) {
    log({ ...entry, owner: call.owner, ok: false, ms: Date.now() - t0, detail: e.message.slice(0, 200) });
    hooks.emit('agent.call', { ...entry, owner: call.owner, ok: false });
    gate.done?.(e.message, true);
    note({ ok: false, ms: Date.now() - t0, approval: gate.approval || approval || (t.perm === 'read' ? 'none' : 'auto'), output: e.message });
    return { isError: true, text: e.message };
  }
}

// ---------------- MCP (JSON-RPC 2.0 over Streamable HTTP) ----------------
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handleRpc(rec, msg, req) {
  const { id, method, params = {} } = msg || {};
  if (msg?.jsonrpc !== '2.0' || typeof method !== 'string') return rpcErr(id, -32600, 'Invalid request');
  const isNotification = id === undefined;
  if (method === 'initialize') {
    const v = PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0];
    return { jsonrpc: '2.0', id, result: { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'webdesk', version: '1.0.0' },
      instructions: 'webdesk gives you controlled access to the user\'s remote computers and servers. Start with list_connections. Prefer read-only commands; explain risky actions before running them.' } };
  }
  if (method.startsWith('notifications/')) return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: allTools().filter((t) => rec.perms.includes(t.perm)).map(({ name, description, inputSchema }) => ({ name, description: `${description}`, inputSchema })) } };
  }
  if (method === 'tools/call') {
    const r = await callTool(rec, params.name, params.arguments || {}, { ip: req.socket.remoteAddress, via: 'mcp' });
    if (r.unknown) return rpcErr(id, -32602, `Unknown tool ${params.name}`);
    return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: r.text }], ...(r.isError ? { isError: true } : {}) } };
  }
  return isNotification ? null : rpcErr(id, -32601, `Method not found: ${method}`);
}

export async function mcpHandler(req, res, { readJson, publicOrigin }) {
  const send = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  // Browsers must not call this (DNS-rebinding / CSRF guard); CLI agents send no Origin.
  if (req.headers.origin && req.headers.origin !== publicOrigin(req)) return send(403, rpcErr(null, -32000, 'Origin not allowed'));
  if (req.method === 'GET') return send(405, rpcErr(null, -32000, 'This server does not offer an SSE stream; POST JSON-RPC instead.'), { Allow: 'POST' });
  if (req.method === 'DELETE') return send(200, {});
  if (req.method !== 'POST') return send(405, rpcErr(null, -32000, 'Method not allowed'), { Allow: 'POST' });
  const rec = authenticate(req);
  if (!rec) return send(401, rpcErr(null, -32001, 'Missing or invalid webdesk token'), { 'WWW-Authenticate': 'Bearer realm="webdesk"' });
  if (!rec.lastUsed || Date.now() - rec.lastUsed > 60_000) { rec.lastUsed = Date.now(); tokens.save(); } else rec.lastUsed = Date.now();
  const body = await readJson(req, 4 << 20);
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpc(rec, m, req)))).filter(Boolean);
    return out.length ? send(200, out) : send(202);
  }
  const out = await handleRpc(rec, body, req);
  return out ? send(200, out) : send(202);
}
