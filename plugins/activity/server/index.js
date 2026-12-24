// Activity & recording plugin. Everything here is optional: turn the plugin off under Admin → Plugins
// and nothing is recorded, the Activity page disappears and agents lose the recent_activity tool.
//
// It plugs into three extension points:
//   webdesk.recorder(sink)  receives terminal output, desktop streams and agent-run events from the core
//   webdesk.page(...)       the Activity page (public/page.js)
//   webdesk.tool(...)       recent_activity, so agents can read what earlier runs did
import { pipeline } from 'node:stream';
import * as rec from './recorder.js';

const LABELS = { en: 'Activity', 'zh-CN': '活动', 'zh-TW': '活動', ja: 'アクティビティ', ko: '활동', es: 'Actividad' };

export default function setup(webdesk) {
  webdesk.settings([
    { key: 'agents', label: 'Record agent runs (prompts, every tool call with input, output and approval, replies)', type: 'checkbox', default: true },
    { key: 'terminals', label: 'Record SSH and agent-workspace terminals (screen output, never keystrokes)', type: 'checkbox', default: true },
    { key: 'desktops', label: 'Record RDP and VNC desktops (larger files)', type: 'checkbox', default: false },
    { key: 'skip', label: 'Never record these connections (one name per line)', type: 'textarea', default: '' },
    { key: 'retentionDays', label: 'Keep recordings for (days)', type: 'number', default: 30 },
    { key: 'maxMB', label: 'Total size limit (MB); oldest recordings go first', type: 'number', default: 2048 },
  ]);
  const skipped = (ctx) => String(webdesk.getSettings().skip || '').split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean).includes(String(ctx.upstream?.name || '').toLowerCase());

  webdesk.recorder({
    terminal: (ctx, o) => (skipped(ctx) ? null : rec.terminal(ctx, o)),
    desktop: (ctx, o) => (skipped(ctx) ? null : rec.desktop(ctx, o)),
    agentRun: (key, meta) => rec.agentRun(key, meta),
    records: (kind) => rec.wanted(kind),
  });

  webdesk.page({ id: 'activity', path: 'activity', label: 'Activity', labels: LABELS, icon: 'activity', module: 'page.js' });

  const admin = (ctx) => ctx.role === 'admin';
  const visible = (ctx, id) => { const m = rec.get(id); if (!m || !rec.canSee(m, ctx.user, admin(ctx))) throw Object.assign(new Error('Not found'), { status: 404 }); return m; };
  webdesk.route('GET', '/recordings', (ctx, q) => rec.list(ctx.user, admin(ctx), { kind: ['agent', 'terminal', 'desktop'].includes(q.kind) ? q.kind : '', q: q.q || '', since: Number(q.since) || 0 }));
  webdesk.route('GET', '/summary', (ctx) => rec.summary(ctx.user, admin(ctx)));
  webdesk.route('GET', '/policy', () => rec.policy());
  webdesk.route('GET', '/recordings/:id', (ctx) => ({ ...visible(ctx, ctx.params.id), live: rec.isLive(ctx.params.id), canDelete: admin(ctx) }));
  webdesk.route('DELETE', '/recordings/:id', (ctx) => {
    visible(ctx, ctx.params.id);
    if (!admin(ctx)) throw Object.assign(new Error('Only an admin can delete recordings.'), { status: 403 });
    if (!rec.remove(ctx.params.id)) throw Object.assign(new Error('This recording is still running.'), { status: 409 });
    return { ok: true };
  });
  // The recording itself, decrypted. ?download=1 saves it as a file (.jsonl, asciicast .cast, Guacamole .guac).
  webdesk.route('GET', '/recordings/:id/data', async (ctx, q, req, res) => {
    const m = visible(ctx, ctx.params.id);
    if (ctx.publicMode) throw Object.assign(new Error('Recordings can only be played on your own device, not a shared computer.'), { status: 403 });
    const o = await rec.open(m.id);
    const ext = { agent: 'jsonl', terminal: 'cast', desktop: 'guac' }[m.kind];
    const name = `${String(m.title || m.kind).replace(/[^\w.@-]+/g, '-').slice(0, 60)}-${new Date(m.started).toISOString().slice(0, 16).replace(/[:T]/g, '')}.${ext}`;
    res.writeHead(200, { 'Content-Type': q.download ? 'application/octet-stream' : o.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      ...(q.download ? { 'Content-Disposition': `attachment; filename="${name}"` } : {}) });
    pipeline(o.stream, res, () => {});
  });

  webdesk.tool({
    name: 'recent_activity', perm: 'read',
    description: 'What agents (including you, in earlier turns) did recently on the connections this token may use: recorded agent runs with their prompts and tool calls. Without id: a list of runs (optionally filtered by text, e.g. a command or host). With id: one run\'s steps (commands, inputs, outputs, approvals). Use it to pick up earlier work or to check what changed.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'A run id from the list' }, search: { type: 'string', description: 'Only runs whose title, commands or connections contain this text' }, limit: { type: 'number', description: 'How many runs to list (default 15, max 50)' } } },
    async handler(c, a) {
      const allowed = (m) => m.user === c.user && (!(m.connections || []).length || m.connections.some((x) => c.connections.includes(x.id)));
      if (!a.id) return rec.list(c.user, false, { kind: 'agent', q: a.search || '', limit: 300 }).filter(allowed).slice(0, Math.min(50, Number(a.limit) || 15))
        .map((m) => ({ id: m.id, when: new Date(m.started).toISOString(), title: m.title, agent: m.agent, via: m.via, tools: m.tools, errors: m.errors, connections: (m.connections || []).map((x) => x.name), commands: m.commands || [] }));
      const m = rec.get(String(a.id));
      if (!m || m.kind !== 'agent' || !allowed(m)) throw new Error('No such run');
      const steps = (await rec.readText(m.id)).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
        .map((e) => ({ ...e, ...(e.output ? { output: e.output.length > 2000 ? e.output.slice(0, 2000) + ' …' : e.output } : {}), ...(e.text ? { text: e.text.slice(0, 4000) } : {}) }));
      return { id: m.id, title: m.title, agent: m.agent, started: new Date(m.started).toISOString(), steps };
    },
  });
}
