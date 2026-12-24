// One chat turn through the user's own Claude Code or Codex sign-in.
import crypto from 'node:crypto';
import readline from 'node:readline';
import * as agents from '../agents/agents.js';
import * as hooks from '../core/hooks.js';
import { Upstreams, Users } from '../core/store.js';
import * as plugins from '../plugins/host.js';

const PORT = process.env.WEBREMOTE_PORT || 8443;
// ---------- CLI turn: the user's own Claude Code / Codex login in their agent workspace ----------
export async function turnCli(ws, s, st, text, scope, send, r) {
  const wsUp = Upstreams.get(r.workspace, s.user);
  if (!wsUp || wsUp.kind !== 'workspace' || wsUp.owner !== s.user) throw new Error('That agent workspace no longer exists. Pick another under Sign-in & security → Assistant.');
  const wmod = plugins.service('workspace');
  const addons = await import('../services/addons.js');
  const need = addons.forAgent(r.agent);
  if (!addons.installed(need)) { send({ t: 'notice', message: `Downloading ${addons.CATALOG[need].label} (first use only)…` }); await addons.ensure(need); }
  if (!wmod.canUse(Users.isAdmin(Users.get(s.user)) ? 'admin' : 'user')) throw new Error('Agent workspaces are limited to admins on this gateway.');
  // A one-turn MCP token, scoped like the API path, with chat approval for exec/file tools.
  const mine = Upstreams.listFor(s.user).filter((u) => u.kind !== 'workspace').map((u) => u.id);
  const conns = Array.isArray(scope.connections) ? scope.connections.filter((id) => mine.includes(id)) : mine;
  const perms = ['read', ...(conns.length && scope.exec ? ['exec'] : []), ...(conns.length && scope.files ? ['files'] : [])];
  const tok = agents.createToken(s.user, { name: st.unattended ? 'Scheduled task (CLI)' : 'Assistant chat (CLI)', connections: conns, perms, days: 1, ephemeral: true });
  const autoApprove = !!scope.autoApprove && !s.publicMode;
  if (st.run) agents.runsByToken.set(tok.id, st.run);
  agents.hooksByToken.set(tok.id, async (name, input, perm) => {
    const id = 'cli_' + crypto.randomBytes(6).toString('hex');
    const needs = (perm === 'exec' || perm === 'files') && !autoApprove;
    send({ t: 'tool', id, name, input, needsApproval: needs });
    if (needs) hooks.emit('agent.approval', { user: s.user, tool: name, connection: input.connection ? Upstreams.get(String(input.connection), s.user)?.name : undefined, input, via: 'chat' });
    const ok = needs ? await new Promise((res) => st.pending.set(id, res)) : true;
    return { ok, approval: needs ? 'user' : perm === 'read' ? 'none' : 'auto', done: (out, isError) => send({ t: 'tool_result', id, text: String(out).slice(0, 8000), isError }) };
  });
  const env = { WEBDESK_MCP_URL: `http://127.0.0.1:${PORT}/mcp`, WEBDESK_MCP_TOKEN: tok.token };
  const id = wsUp.id.replace(/[^A-Za-z0-9_-]/g, '');
  let said = false, err = '', failed = '';
  try {
    await new Promise((resolve) => {
      const child = wmod.runAgent(['run', id, r.agent, text, st.cliSession || ''], env);
      st.child = child; st.stopAgent = () => wmod.stopAgent(id);
      child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      child.on('error', (e) => { failed = e.message; resolve(); });
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        let e; try { e = JSON.parse(line); } catch { return; }
        // Claude Code stream-json
        if (e.type === 'system' && e.session_id) st.cliSession = e.session_id;
        if (e.type === 'assistant' && Array.isArray(e.message?.content)) for (const b of e.message.content) if (b.type === 'text' && b.text) { send({ t: 'text', d: (said ? '\n\n' : '') + b.text }); said = true; }
        if (e.type === 'result') { if (e.session_id) st.cliSession = e.session_id; if (e.is_error && e.result) failed = String(e.result); }
        // Codex --json
        if (e.type === 'thread.started' && e.thread_id) st.cliSession = e.thread_id;
        if (e.type === 'item.completed' && e.item?.type === 'agent_message' && e.item.text) { send({ t: 'text', d: (said ? '\n\n' : '') + e.item.text }); said = true; }
        if ((e.type === 'turn.failed' || e.type === 'error') && (e.error?.message || e.message)) failed = String(e.error?.message || e.message);
      });
      child.on('close', (code) => { if (code && !said && !failed) failed = err.trim().split('\n').slice(-3).join(' ') || `exited with code ${code}`; resolve(); });
    });
  } finally {
    st.child = null;
    agents.hooksByToken.delete(tok.id);
    agents.runsByToken.delete(tok.id);
    agents.revokeToken(s.user, tok.id);
  }
  if (failed) {
    const login = /log ?in|auth|unauthori|credential|api key|not signed/i.test(failed);
    send({ t: 'error', message: login ? `${r.agent === 'claude' ? 'Claude Code' : 'Codex'} is not signed in. Sign in under Settings → Assistant & agents (${r.agent === 'claude' ? 'Claude subscription' : 'ChatGPT subscription'}), then try again.` : failed.slice(0, 400) });
  }
  send({ t: 'done', stop: failed ? 'error' : 'end_turn' });
}
