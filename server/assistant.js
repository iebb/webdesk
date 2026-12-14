// In-app assistant: a Claude agent the signed-in user chats with in the web UI. It can:
//   - use the same tools agents get over MCP (SSH commands and files, browser control, listing resources),
//     acting as the user, limited to the connections and permissions chosen in the chat;
//   - organize resources (memos, folders) and act in the user's tab (open a session, switch views).
// Risky tools (exec / files) need the user's approval in the chat unless they turned on auto-approve,
// which is never allowed on a shared computer. Conversations live only in memory.
//
// WebSocket /ws/assistant (cookie + Origin checked like every other socket):
//   browser -> {t:'send', text, scope:{connections:[ids]|null, exec, files, autoApprove}} | {t:'approve', id, ok} | {t:'ui_result', id, result} | {t:'stop'} | {t:'reset'}
//   gateway -> {t:'text', d} | {t:'thinking', d} | {t:'tool', id, name, input, needsApproval} | {t:'tool_result', id, text, isError}
//              {t:'ui_call', id, name, input} | {t:'done', stop} | {t:'error', message} | {t:'notice', message}
import Anthropic from '@anthropic-ai/sdk';
import crypto from 'node:crypto';
import { Settings, Upstreams, Users } from './store.js';
import * as agents from './agents.js';

export const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh'];

export function config() {
  const c = Settings.get().assistant || {};
  const key = Settings.secrets().anthropicApiKey || process.env.ANTHROPIC_API_KEY || '';
  return { enabled: c.enabled !== false && !!key, configured: !!key, model: MODELS.includes(c.model) ? c.model : 'claude-opus-5-5', effort: EFFORTS.includes(c.effort) ? c.effort : 'medium', key };
}
export function saveConfig({ enabled, model, effort, apiKey }) {
  const cur = Settings.get().assistant || {};
  Settings.update({
    config: { assistant: { ...cur, ...(enabled !== undefined ? { enabled: !!enabled } : {}), ...(MODELS.includes(model) ? { model } : {}), ...(EFFORTS.includes(effort) ? { effort } : {}) } },
    secrets: apiKey ? { anthropicApiKey: String(apiKey).trim().slice(0, 300) } : undefined,
  });
}

// ---------- tools that are not part of the MCP registry ----------
const UI_TOOLS = [
  { name: 'open_session', description: 'Open a session to a resource in the user\'s browser tab (desktop, terminal, editor, files, ... as offered by list_devices). Use when the user wants to see or use a machine themselves.',
    input_schema: { type: 'object', properties: { connection: { type: 'string', description: 'Connection id' }, device: { type: 'string', description: 'Device id from list_devices' }, action: { type: 'string', description: 'desktop | terminal | editor | files | agent | …' } }, required: ['connection', 'device'] } },
  { name: 'show_view', description: 'Switch the user\'s tab to a page: resources, connections, security or admin.',
    input_schema: { type: 'object', properties: { view: { type: 'string', enum: ['devices', 'connections', 'security', 'admin'] } }, required: ['view'] } },
];
const ORG_TOOLS = [
  { name: 'set_memo', description: 'Set or clear the user\'s private memo on a connection or on one device ("<connectionId>:<deviceId>"). Memos on connections are shown to agents as instructions.',
    input_schema: { type: 'object', properties: { key: { type: 'string' }, memo: { type: 'string', description: 'Empty to clear' } }, required: ['key', 'memo'] } },
  { name: 'create_folder', description: 'Create a folder in the user\'s resource tree. Returns its id.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, parent: { type: 'string', description: 'Parent folder id (optional)' } }, required: ['name'] } },
  { name: 'move_resource', description: 'Put a device ("<connectionId>:<deviceId>") into a folder, or back to the type groups with folder = "".',
    input_schema: { type: 'object', properties: { key: { type: 'string' }, folder: { type: 'string' } }, required: ['key', 'folder'] } },
  { name: 'list_folders', description: 'List the user\'s folders and where devices are placed.', input_schema: { type: 'object', properties: {} } },
];
function orgTool(user, name, a) {
  const rec = Users.get(user); const org = rec?.organizer || { folders: [], place: {}, memos: {} };
  const save = () => Users.update(user, (r) => { r.organizer = org; });
  if (name === 'list_folders') return JSON.stringify({ folders: org.folders, place: org.place }, null, 2);
  if (name === 'set_memo') { const k = String(a.key || '').slice(0, 200); const v = String(a.memo || '').trim().slice(0, 4000); if (v) org.memos[k] = v; else delete org.memos[k]; save(); return v ? 'Memo saved.' : 'Memo cleared.'; }
  if (name === 'create_folder') {
    const id = crypto.randomBytes(5).toString('hex');
    const parent = a.parent && org.folders.some((f) => f.id === a.parent) ? a.parent : null;
    org.folders.push({ id, name: String(a.name || 'Folder').slice(0, 80), parent, collapsed: false }); save(); return JSON.stringify({ id });
  }
  if (name === 'move_resource') {
    const k = String(a.key || '').slice(0, 200);
    if (a.folder && !org.folders.some((f) => f.id === a.folder)) throw new Error('No such folder');
    if (a.folder) org.place[k] = a.folder; else delete org.place[k]; save(); return 'Moved.';
  }
  throw new Error('Unknown tool');
}

function systemPrompt(user, s) {
  return [
    'You are the webdesk assistant. webdesk is a self-hosted gateway that gives the user one place to reach their remote desktops (UU Remote, RustDesk, RDP, VNC), servers (SSH terminals, files, a code editor), agent workspaces and headless browsers.',
    'You act on the user\'s behalf with the tools provided. Start with list_connections when you need to know what exists; read connection memos and follow them.',
    'Prefer read-only investigation first. Before anything destructive or hard to undo (deleting data, restarting services, force-pushing, changing firewall rules), say what you will do and why. Commands run non-interactively without a TTY.',
    'When the user wants to look at or use a machine themselves, use open_session. Keep answers short and concrete; use Markdown code blocks for commands and output.',
    s.publicMode ? 'The user is on a shared computer: do not reveal secrets or long sensitive outputs unless they ask.' : '',
    `The user is "${user}".`,
  ].filter(Boolean).join('\n');
}

const sessions = new Map(); // ws -> state

export async function handleSocket(ws, s, { origin }) {
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const cfg = config();
  if (!cfg.enabled) { send({ t: 'error', message: cfg.configured ? 'The assistant is turned off on this gateway.' : 'The assistant is not set up yet. An admin can add an Anthropic API key under Admin.' }); return ws.close(1000); }
  const st = { messages: [], busy: false, abort: null, pending: new Map(), uiPending: new Map() };
  sessions.set(ws, st);
  ws.on('close', () => { st.abort?.abort(); for (const p of st.pending.values()) p(false); sessions.delete(ws); });

  ws.on('message', async (raw, bin) => {
    if (bin) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'approve') { st.pending.get(m.id)?.(!!m.ok); st.pending.delete(m.id); return; }
    if (m.t === 'ui_result') { st.uiPending.get(m.id)?.(String(m.result ?? 'done').slice(0, 4000)); st.uiPending.delete(m.id); return; }
    if (m.t === 'stop') { st.abort?.abort(); for (const p of st.pending.values()) p(false); st.pending.clear(); return; }
    if (m.t === 'reset') { st.messages = []; return; }
    if (m.t !== 'send' || st.busy) return;
    const text = String(m.text || '').trim().slice(0, 20000);
    if (!text) return;
    st.busy = true;
    try { await turn(ws, s, st, text, m.scope || {}, send); }
    catch (e) {
      const msg = e instanceof Anthropic.AuthenticationError ? 'The Anthropic API key was rejected. An admin can update it under Admin.'
        : e instanceof Anthropic.RateLimitError ? 'Rate limited by the Anthropic API. Try again shortly.'
        : e?.name === 'AbortError' || e instanceof Anthropic.APIUserAbortError ? null
        : e instanceof Anthropic.APIError ? `Anthropic API error ${e.status}: ${e.message}` : e.message;
      if (msg) send({ t: 'error', message: msg });
      send({ t: 'done', stop: 'error' });
    } finally { st.busy = false; st.abort = null; }
  });
}

async function turn(ws, s, st, text, scope, send) {
  const cfg = config();
  const client = new Anthropic({ apiKey: cfg.key });
  const mine = Upstreams.listFor(s.user).map((u) => u.id);
  const conns = Array.isArray(scope.connections) ? scope.connections.filter((id) => mine.includes(id)) : mine;
  const perms = ['read', ...(scope.exec ? ['exec'] : []), ...(scope.files ? ['files'] : [])];
  const grant = { id: 'chat:' + s.sid.slice(0, 8), user: s.user, connections: conns, perms, expires: Infinity };
  const autoApprove = !!scope.autoApprove && !s.publicMode;
  const reg = agents.toolsFor(grant);
  const tools = [
    ...reg.map((t) => ({ name: t.name, description: t.description, input_schema: { type: 'object', ...t.inputSchema }, eager_input_streaming: true })),
    ...ORG_TOOLS.map((t) => ({ ...t, eager_input_streaming: true })), ...UI_TOOLS.map((t) => ({ ...t, eager_input_streaming: true })),
  ];
  const schemaOf = Object.fromEntries(tools.map((t) => [t.name, t.input_schema]));
  st.messages.push({ role: 'user', content: text });

  for (let step = 0; step < 40; step++) {
    st.abort = new AbortController();
    const stream = client.beta.messages.stream({
      model: cfg.model, max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: cfg.effort },
      cache_control: { type: 'ephemeral' },
      system: systemPrompt(s.user, s), tools, messages: st.messages,
    }, { signal: st.abort.signal });
    stream.on('text', (d) => send({ t: 'text', d }));
    stream.on('thinking', (d) => send({ t: 'thinking', d }));
    const msg = await stream.finalMessage();
    st.messages.push({ role: 'assistant', content: msg.content });
    if (msg.stop_reason === 'refusal') { send({ t: 'notice', message: 'The model declined this request.' }); send({ t: 'done', stop: 'refusal' }); return; }
    if (msg.stop_reason === 'pause_turn') continue;
    if (msg.stop_reason === 'max_tokens') { send({ t: 'notice', message: 'The reply was cut off (too long).' }); send({ t: 'done', stop: 'max_tokens' }); return; }
    if (msg.stop_reason !== 'tool_use') { send({ t: 'done', stop: msg.stop_reason }); return; }

    // Run every tool call of this turn and return all results in one user message.
    const results = await Promise.all(msg.content.filter((b) => b.type === 'tool_use').map(async (b) => {
      const input = b.input && typeof b.input === 'object' ? b.input : null;
      const missing = input ? (schemaOf[b.name]?.required || []).filter((k) => input[k] === undefined) : ['(input)'];
      if (!input || missing.length) return { type: 'tool_result', tool_use_id: b.id, is_error: true, content: `INVALID_INPUT: missing ${missing.join(', ')}` };
      const perm = agents.toolPerm(b.name);
      const needsApproval = (perm === 'exec' || perm === 'files') && !autoApprove;
      send({ t: 'tool', id: b.id, name: b.name, input, needsApproval });
      if (needsApproval) {
        const ok = await new Promise((res) => st.pending.set(b.id, res));
        if (!ok) { send({ t: 'tool_result', id: b.id, text: 'Declined by the user.', isError: true }); return { type: 'tool_result', tool_use_id: b.id, is_error: true, content: 'The user declined this action. Ask before trying something else.' }; }
      }
      let r;
      if (UI_TOOLS.some((t) => t.name === b.name)) {
        send({ t: 'ui_call', id: b.id, name: b.name, input });
        const out = await new Promise((res) => { st.uiPending.set(b.id, res); setTimeout(() => res('The browser did not answer.'), 20_000); });
        r = { text: out, isError: false };
      } else if (ORG_TOOLS.some((t) => t.name === b.name)) {
        try { r = { text: orgTool(s.user, b.name, input), isError: false }; } catch (e) { r = { text: e.message, isError: true }; }
      } else {
        r = await agents.callTool(grant, b.name, input, { via: 'chat' });
      }
      const clipped = r.text.length > 60_000 ? r.text.slice(0, 60_000) + '\n[truncated]' : r.text;
      send({ t: 'tool_result', id: b.id, text: clipped.slice(0, 8000), isError: r.isError });
      return { type: 'tool_result', tool_use_id: b.id, content: clipped, ...(r.isError ? { is_error: true } : {}) };
    }));
    st.messages.push({ role: 'user', content: results });
  }
  send({ t: 'notice', message: 'Stopped after 40 steps.' });
  send({ t: 'done', stop: 'step_limit' });
}
