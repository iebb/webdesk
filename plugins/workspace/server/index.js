// Workspace plugin: AI coding agents (Claude Code, Codex, OpenCode) or a plain shell, running ON the
// webdesk server, with webdesk's MCP server preconfigured so the agent can reach the remote
// servers this workspace is allowed to use (ssh_exec, file tools, …).
//
// Isolation: in the container every workspace runs as its own unprivileged sandbox user (server/sandbox.js,
// docker/sandbox.sh) through a fixed sudo rule. It cannot read /data (master key, tokens, other users'
// secrets) or other workspaces and browsers. Its only path to your machines is the scoped MCP token.
// All workspaces share that one OS user, so by default only admins may create them (plugin setting).
//
// Browser <-> gateway: binary frames = terminal bytes; JSON {t:'resize', cols, rows}; gateway sends {t:'ready'} / {t:'error', message}.
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as agents from '#server/agents/agents.js';
import { Upstreams } from '#server/core/store.js';
import * as addons from '#server/services/addons.js';
import * as sandbox from '#server/services/sandbox.js';
import * as recorder from '#server/core/record.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = process.env.WEBDESK_WS_RUNNER || path.join(HERE, '..', 'ws-run.sh');
const ROOT = process.env.WEBDESK_WS_ROOT || path.join(process.env.WEBREMOTE_DATA_DIR || path.join(HERE, '..', '..', '..', 'data'), 'workspaces');
const PORT = process.env.WEBREMOTE_PORT || 8443;
const AGENTS = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', shell: 'Shell' };
let settings = () => ({});
/** Used by the assistant to run one CLI turn in a workspace (same isolation as interactive sessions). */
export const runAgent = (args, env) => run(args, env);
/** Stop a one-turn run (the gateway cannot signal sudo'd processes directly). */
export const stopAgent = (id) => { try { run(['stop', id], {}).on('error', () => {}); } catch {} };
/** Is the agent CLI (claude|codex) signed in inside this workspace? Resolves 'signed-in' | 'signed-out'. */
export function loginState(id, agent, action = 'status') {
  return new Promise((resolve) => {
    let out = '';
    const p = run([action, String(id).replace(/[^A-Za-z0-9_-]/g, ''), agent], {});
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => resolve('signed-out'));
    p.on('close', () => resolve(out.includes('signed-in') ? 'signed-in' : 'signed-out'));
  });
}
export const canUse = (role) => settings().adminsOnly === false || role === 'admin';

function run(args, env) {
  const full = { PATH: addons.pathWith(), LANG: process.env.LANG || 'C.UTF-8', WEBDESK_WS_ROOT: ROOT, ...env };
  // In the image each workspace runs as its own sandbox user; env passes via the sudoers env_keep list.
  if (sandbox.enabled()) return spawn('sudo', ['-n', '-u', sandbox.userFor('ws', String(args[1])), RUNNER, ...args], { env: full });
  if (!fs.existsSync(ROOT)) fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  return spawn('sh', [RUNNER, ...args], { env: full });
}

// One long-lived MCP token per workspace, scoped to the chosen connections; rotated when the scope changes or it expires.
function mcpToken(ctx) {
  const cfg = ctx.upstream.config, sec = ctx.secrets;
  const wanted = String(cfg.connections || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const mine = Upstreams.listFor(ctx.session.user).filter((u) => u.kind !== 'workspace');
  const conns = (wanted.length ? mine.filter((u) => wanted.includes(u.name) || wanted.includes(u.id)) : mine).map((u) => u.id);
  const perms = ['read', ...(cfg.allowExec !== false ? ['exec'] : []), ...(cfg.allowFiles !== false ? ['files'] : [])];
  const scope = JSON.stringify([conns.sort(), perms]);
  const live = agents.listTokens(ctx.session.user).find((t) => t.id === sec.mcpTokenId && !t.expired);
  if (live && sec.mcpToken && cfg.mcpScope === scope) return { token: sec.mcpToken, count: conns.length };
  if (sec.mcpTokenId) agents.revokeToken(ctx.session.user, sec.mcpTokenId);
  if (!conns.length) return { token: '', count: 0 };
  const t = agents.createToken(ctx.session.user, { name: `Workspace: ${ctx.upstream.name}`, connections: conns, perms, days: 30 });
  ctx.saveSecrets({ mcpToken: t.token, mcpTokenId: t.id });
  ctx.saveConfig({ mcpScope: scope });
  return { token: t.token, count: conns.length };
}

const adapter = {
  kind: 'workspace',
  icon: "M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6A1.5 1.5 0 0 1 4 4.5zM12 7.5l1.1 2.9 2.9 1.1-2.9 1.1L12 15.5l-1.1-2.9-2.9-1.1 2.9-1.1z",
  category: 'agent', monogram: 'AI', order: 80, single: true,
  label: 'Agent workspace',
  description: 'Run Claude Code, Codex or OpenCode on the webdesk server, wired to your other connections.',
  actions: { terminal: { viewer: 'terminal.js', label: 'Open', icon: 'agent' }, login: { viewer: 'terminal.js', label: 'Sign in', icon: 'key' } },
  fields: [
    { key: 'agent', label: 'Agent', type: 'select', options: Object.entries(AGENTS).map(([value, label]) => ({ value, label })), default: 'claude' },
    { key: 'connections', label: 'Connections the agent may use (one name per line; blank = all of yours)', type: 'textarea' },
    { key: 'allowExec', label: 'Allow running commands on those hosts', type: 'checkbox', default: true },
    { key: 'allowFiles', label: 'Allow reading and writing files on those hosts', type: 'checkbox', default: true },
    { key: 'anthropicKey', label: 'ANTHROPIC_API_KEY (Claude Code; blank = sign in inside the terminal)', type: 'password', secret: true },
    { key: 'openaiKey', label: 'OPENAI_API_KEY (Codex / OpenCode)', type: 'password', secret: true },
  ],
  async listDevices(ctx) {
    const a = ctx.upstream.config.agent || 'claude';
    return [{ id: 'main', name: `${AGENTS[a] || a} · ${ctx.upstream.name}`, platform: 'Agent', online: true, actions: ['terminal', ...(['claude', 'codex'].includes(a) ? ['login'] : [])] }];
  },
  async viewerConfig(ctx, deviceId, req, mode) { return { publicMode: ctx.session.publicMode, login: mode === 'login' }; },
  async wsSession(ctx, ws, { query }) {
    const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
    if (settings().adminsOnly !== false && ctx.session.role !== 'admin') { send({ t: 'error', message: 'Agent workspaces are limited to admins on this gateway.' }); return ws.close(1000); }
    if (ctx.access !== 'owner') { send({ t: 'error', message: 'Workspaces cannot be shared; create your own.' }); return ws.close(1000); }
    const id = ctx.upstream.id.replace(/[^A-Za-z0-9_-]/g, '');
    let tok;
    try { tok = mcpToken(ctx); } catch (e) { send({ t: 'error', message: 'Could not create the MCP token: ' + e.message }); return ws.close(1000); }
    const sec = ctx.secrets;
    const env = {
      WEBDESK_MCP_URL: `http://127.0.0.1:${PORT}/mcp`, WEBDESK_MCP_TOKEN: tok.token,
      ...(sec.anthropicKey ? { ANTHROPIC_API_KEY: sec.anthropicKey } : {}), ...(sec.openaiKey ? { OPENAI_API_KEY: sec.openaiKey } : {}),
    };
    const base = ctx.upstream.config.agent || 'claude';
    // ?login=1: a sign-in session for the CLI (Claude subscription / ChatGPT for Codex).
    const login = query.get('login') === '1' && ['claude', 'codex'].includes(base);
    const agentName = login ? base + '-login' : base;
    const need = addons.forAgent(base);
    if (need && !addons.installed(need)) {
      send({ t: 'ready', connections: tok.count });
      const say = (d) => ws.readyState === 1 && ws.send(Buffer.from(String(d).replace(/\r?\n/g, '\r\n')), { binary: true });
      try { await addons.ensure(need, (l) => say('\x1b[90m' + l + '\x1b[0m')); say('\x1b[32mDone.\x1b[0m\r\n'); }
      catch (e) { say(`\x1b[31m${e.message}\x1b[0m\r\nStarting a shell instead.\r\n`); }
      if (ws.readyState !== 1) return;
    }
    const child = run(['attach', id, agentName], env);
    ctx.log(`workspace attach (${ctx.upstream.config.agent}), MCP scope ${tok.count} connection(s)`);
    // Workspace terminals are where agents work: record the screen (output only) when enabled.
    const rec = login ? null : recorder.terminal(ctx, { device: base, cols: Number(query.get('cols')) || 100, rows: Number(query.get('rows')) || 30, title: `${AGENTS[base] || base} · ${ctx.upstream.name}` });
    send({ t: 'ready', connections: tok.count, recording: !!rec });
    const out = (d) => { rec?.output(d); if (ws.readyState === 1) ws.send(d, { binary: true }); };
    child.on('close', () => rec?.close());
    child.stdout.on('data', out); child.stderr.on('data', out);
    child.stdin.on('error', () => {}); // typed just as it ended
    child.on('error', (e) => { send({ t: 'error', message: 'Could not start the workspace: ' + e.message }); ws.close(1000); });
    child.on('close', () => { if (ws.readyState <= 1) ws.close(1000); });
    let size = [Number(query.get('cols')) || 100, Number(query.get('rows')) || 30];
    const resize = () => run(['resize', id, String(size[0]), String(size[1])], {}).on('error', () => {});
    setTimeout(resize, 400);
    ws.on('message', (d, bin) => {
      if (bin) { child.stdin.write(d); return; }
      let m; try { m = JSON.parse(d); } catch { return; }
      if (m.t === 'resize') { size = [Math.min(500, Math.max(10, m.cols | 0)), Math.min(300, Math.max(4, m.rows | 0))]; resize(); rec?.resize(size[0], size[1]); }
    });
    // Closing the tab detaches; the agent keeps running in tmux.
    ws.on('close', () => { rec?.close(); try { child.stdin.end(); child.kill('SIGHUP'); } catch {} }); // EOF ends the tmux client
  },
};

export default function setup(webdesk) {
  webdesk.provide('workspace', { runAgent, stopAgent, loginState, canUse });
  webdesk.settings([{ key: 'adminsOnly', label: 'Only admins may run workspaces (all workspaces share one OS user)', type: 'checkbox' }]);
  settings = () => { const v = webdesk.getSettings(); return { adminsOnly: v.adminsOnly === undefined ? true : !!v.adminsOnly }; };
  webdesk.protocol(adapter);
  // Agents at work go on in tmux when nobody is looking, so they have to be told.
  webdesk.onTurnOff(() => { for (const u of Upstreams.ofKind('workspace')) run(['end', u.id.replace(/[^A-Za-z0-9_-]/g, '')], {}).on('error', () => {}); });
}
