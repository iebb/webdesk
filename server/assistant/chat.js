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
//
// Where the model comes from (per user, Security → Assistant; falls back to the gateway's setting):
//   gateway    the admin's Anthropic API key (and optional Anthropic-compatible API server)
//   apikey     the user's own API key, optionally with their own API server (https only)
//   claude-cli / codex-cli   the user's own Claude Code or Codex login, signed in inside one of their
//              agent workspaces; each turn runs the CLI there with only webdesk's MCP tools allowed, and
//              exec/file tools still wait for approval in the chat (agents.hooksByToken).
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import * as record from '../core/record.js';
import * as plugins from '../plugins/host.js';
import { resolve } from './config.js';
import { turn } from './turn-api.js';
import { turnCli } from './turn-cli.js';

function stopTurn(st) {
  st.abort?.abort();
  try { st.child?.kill('SIGTERM'); } catch {}
  if (st.child && st.cliWs) try { plugins.service('workspace').stopAgent(st.cliWs); } catch {}
}

export async function handleSocket(ws, s, { origin }) {
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  if (resolve(s.user).error) { send({ t: 'error', message: resolve(s.user).error }); return ws.close(1000); }
  const st = { messages: [], busy: false, abort: null, pending: new Map(), uiPending: new Map(), cliSession: null, child: null };
  ws.on('close', () => { stopTurn(st); for (const p of st.pending.values()) p(false); });

  ws.on('message', async (raw, bin) => {
    if (bin) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'approve') { st.pending.get(m.id)?.(!!m.ok); st.pending.delete(m.id); return; }
    if (m.t === 'ui_result') { st.uiPending.get(m.id)?.(String(m.result ?? 'done').slice(0, 4000)); st.uiPending.delete(m.id); return; }
    if (m.t === 'stop') { stopTurn(st); for (const p of st.pending.values()) p(false); st.pending.clear(); return; }
    if (m.t === 'reset') { st.messages = []; st.cliSession = null; return; }
    if (m.t !== 'send' || st.busy) return;
    const text = String(m.text || '').trim().slice(0, 20000);
    if (!text) return;
    st.busy = true;
    const r = resolve(s.user);
    // Record the turn: prompt, every tool call (in agents.callTool) and the reply.
    let reply = '';
    st.run = record.agentRun('chat:' + crypto.randomBytes(8).toString('hex'), { title: text, user: s.user, agent: r.kind === 'cli' ? (r.agent === 'claude' ? 'Claude Code' : 'Codex') : r.model || 'assistant', via: 'chat' });
    st.run.event({ t: 'prompt', text: text.slice(0, 20000), scope: { exec: !!m.scope?.exec, files: !!m.scope?.files, autoApprove: !!m.scope?.autoApprove } });
    const sendRec = (o) => { if (o.t === 'text' && typeof o.d === 'string') reply += o.d; if (o.t === 'error') st.run?.event({ t: 'note', text: o.message }); send(o); };
    try { if (r.error) throw new Error(r.error); await (r.kind === 'cli' ? turnCli : turn)(ws, s, st, text, m.scope || {}, sendRec, r); }
    catch (e) {
      const msg = e instanceof Anthropic.AuthenticationError ? (r.own ? 'Your API key was rejected. Update it under Sign-in & security → Assistant.' : 'The Anthropic API key was rejected. An admin can update it under Admin.')
        : e instanceof Anthropic.RateLimitError ? 'Rate limited by the Anthropic API. Try again shortly.'
        : e?.name === 'AbortError' || e instanceof Anthropic.APIUserAbortError ? null
        : e instanceof Anthropic.APIError ? (r.own && r.baseURL ? `The API server answered with an error (${e.status ?? 'no response'}).` : `Anthropic API error ${e.status}: ${e.message}`) : e.message;
      if (msg) send({ t: 'error', message: msg });
      send({ t: 'done', stop: 'error' });
    } finally {
      st.busy = false; st.abort = null;
      if (reply) st.run?.event({ t: 'reply', text: reply.slice(0, 64 << 10) });
      st.run?.close(); st.run = null;
    }
  });
}
