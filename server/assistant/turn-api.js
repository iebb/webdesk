// One chat turn through the Anthropic API.
import Anthropic from '@anthropic-ai/sdk';
import * as agents from '../agents/agents.js';
import * as hooks from '../core/hooks.js';
import { Upstreams } from '../core/store.js';
import { assertPublicHost } from './baseurl.js';
import { systemPrompt } from './prompt.js';
import { ORG_TOOLS, UI_TOOLS, orgTool } from './tools.js';

export async function turn(ws, s, st, text, scope, send, cfg) {
  if (cfg.own) await assertPublicHost(cfg.baseURL);
  const client = new Anthropic({ apiKey: cfg.key, ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}) });
  const mine = Upstreams.listFor(s.user).map((u) => u.id);
  const conns = Array.isArray(scope.connections) ? scope.connections.filter((id) => mine.includes(id)) : mine;
  const perms = ['read', ...(scope.exec ? ['exec'] : []), ...(scope.files ? ['files'] : [])];
  const grant = { id: `${s.via || 'chat'}:${s.sid.slice(0, 8)}`, user: s.user, connections: conns, perms, expires: Infinity, run: st.run };
  const autoApprove = !!scope.autoApprove && !s.publicMode;
  const reg = agents.toolsFor(grant);
  const tools = [
    ...reg.map((t) => ({ name: t.name, description: t.description, input_schema: { type: 'object', ...t.inputSchema }, eager_input_streaming: true })),
    ...(st.unattended ? [] : [...ORG_TOOLS, ...UI_TOOLS]).map((t) => ({ ...t, eager_input_streaming: true })),
  ];
  const schemaOf = Object.fromEntries(tools.map((t) => [t.name, t.input_schema]));
  st.messages.push({ role: 'user', content: text });

  for (let step = 0; step < 40; step++) {
    if (st.stopped) throw Object.assign(new Error('Stopped'), { name: 'AbortError' }); // while a tool was running
    st.abort = new AbortController();
    const stream = client.beta.messages.stream({
      model: cfg.model, max_tokens: 16000,
      ...(cfg.baseURL ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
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
      if (needsApproval) hooks.emit('agent.approval', { user: s.user, tool: b.name, connection: input.connection ? Upstreams.get(String(input.connection), s.user)?.name : undefined, input, via: 'chat' });
      if (needsApproval) {
        const ok = await new Promise((res) => st.pending.set(b.id, res));
        if (!ok) { st.run?.event({ t: 'tool', tool: b.name, perm, input, ok: false, approval: 'declined', output: 'Declined by the user.' }); send({ t: 'tool_result', id: b.id, text: 'Declined by the user.', isError: true }); return { type: 'tool_result', tool_use_id: b.id, is_error: true, content: 'The user declined this action. Ask before trying something else.' }; }
      }
      let r;
      if (UI_TOOLS.some((t) => t.name === b.name)) {
        send({ t: 'ui_call', id: b.id, name: b.name, input });
        const out = await new Promise((res) => { st.uiPending.set(b.id, res); setTimeout(() => res('The browser did not answer.'), 20_000); });
        r = { text: out, isError: false };
        st.run?.event({ t: 'tool', tool: b.name, perm: 'ui', input, ok: true, approval: 'none', output: out });
      } else if (ORG_TOOLS.some((t) => t.name === b.name)) {
        try { r = { text: orgTool(s.user, b.name, input), isError: false }; } catch (e) { r = { text: e.message, isError: true }; }
        st.run?.event({ t: 'tool', tool: b.name, perm: 'organizer', input, ok: !r.isError, approval: 'none', output: r.text });
      } else {
        r = await agents.callTool(grant, b.name, input, { via: s.via || 'chat', approval: needsApproval ? 'user' : perm === 'read' ? 'none' : 'auto' });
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
