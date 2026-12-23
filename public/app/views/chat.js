// Assistant chat panel.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { md } from '../core/markdown.js';
import { go } from '../core/router.js';
import { openSession } from '../session/session.js';
import { renderShell } from './shell.js';
import { state } from '../core/state.js';

export const chat = { open: false, ws: null, items: [], busy: false, exec: true, files: true, autoApprove: false, el: null, list: null };
export function toggleChat() { chat.open = !chat.open; if (chat.open) ensureChatSocket(); renderShell(); }
function ensureChatSocket() {
  if (chat.ws && chat.ws.readyState <= 1) return;
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/assistant`);
  chat.ws = ws;
  let cur = null; // the assistant message being streamed
  const bubble = () => { if (!cur) { cur = { role: 'assistant', text: '', thinking: '' }; chat.items.push(cur); } return cur; };
  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'text') { bubble().text += m.d; }
    else if (m.t === 'thinking') { bubble().thinking += m.d; }
    else if (m.t === 'tool') { cur = null; chat.items.push({ role: 'tool', id: m.id, name: m.name, input: m.input, needsApproval: m.needsApproval, state: m.needsApproval ? 'ask' : 'run' }); }
    else if (m.t === 'tool_result') { const it = chat.items.find((x) => x.id === m.id); if (it) { it.state = m.isError ? 'err' : 'ok'; it.result = m.text; } }
    else if (m.t === 'ui_call') { const r = await runUiTool(m.name, m.input); ws.send(JSON.stringify({ t: 'ui_result', id: m.id, result: r })); }
    else if (m.t === 'notice' || m.t === 'error') { cur = null; chat.items.push({ role: 'notice', text: m.message, bad: m.t === 'error' }); }
    else if (m.t === 'done') { cur = null; chat.busy = false; }
    drawChat();
  };
  ws.onclose = () => { chat.busy = false; chat.ws = null; drawChat(); };
}
async function runUiTool(name, input) {
  if (name === 'show_view') { const pv = state.pages.find((x) => x.path === input.view); go(pv ? 'pg:' + pv.path : input.view === 'devices' ? 'devices' : input.view); return `Showing ${input.view}.`; }
  if (name === 'open_session') {
    const u = state.upstreams.find((x) => x.id === input.connection || x.name === input.connection);
    if (!u) return 'No such connection in this browser.';
    let list = state.devices.get(u.id); if (!Array.isArray(list)) { try { list = await api(`upstreams/${u.id}/devices`); state.devices.set(u.id, list); } catch (e) { return e.message; } }
    const d = list.find((x) => [x.id, x.name, x.address].includes(input.device));
    if (!d) return 'No such device.';
    openSession(u, d, input.action || ''); return `Opened ${d.name} (${input.action || 'default'}) in the user's tab.`;
  }
  return 'Unknown UI tool.';
}
function sendChat(text) {
  if (!text.trim() || chat.busy) return;
  ensureChatSocket();
  chat.items.push({ role: 'user', text });
  chat.busy = true;
  const go2 = () => chat.ws.send(JSON.stringify({ t: 'send', text, scope: { connections: null, exec: chat.exec, files: chat.files, autoApprove: chat.autoApprove } }));
  if (chat.ws.readyState === 1) go2(); else chat.ws.addEventListener('open', go2, { once: true });
  drawChat();
}
function toolSummary(it) {
  const a = it.input || {};
  const target = a.connection ? (state.upstreams.find((u) => u.id === a.connection)?.name || a.connection) : '';
  const what = a.command || a.url || a.path || a.view || a.device || a.name || a.key || '';
  return [it.name, target && `· ${target}`, what && `· ${String(what).slice(0, 120)}`].filter(Boolean).join(' ');
}
export function chatPanel() {
  if (!chat.el) {
    chat.list = h('div', { class: 'chat-list' });
    const input = h('textarea', { rows: 2, placeholder: t('chat.placeholder'), onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(input.value); input.value = ''; } } });
    const sendBtn = h('button', { class: 'icon-act send', title: t('chat.send'), onclick: () => { if (chat.busy) chat.ws?.send(JSON.stringify({ t: 'stop' })); else { sendChat(input.value); input.value = ''; } } }, icon('play'));
    chat.sendBtn = sendBtn;
    const toggle = (key, label, title) => h('label', { class: 'chip toggle', title }, h('input', { type: 'checkbox', checked: chat[key], disabled: key === 'autoApprove' && state.me.publicMode, onchange: (e) => { chat[key] = e.target.checked; } }), label);
    chat.el = h('aside', { class: 'chat' },
      h('div', { class: 'chat-head' }, icon('agent'), h('b', {}, t('chat.title')), h('span', { class: 'muted small' }, state.assistant?.model || ''),
        h('div', { class: 'racts always' },
          h('button', { class: 'icon-act', title: t('chat.new'), onclick: () => { chat.items = []; chat.ws?.send(JSON.stringify({ t: 'reset' })); drawChat(); } }, icon('plus')),
          h('button', { class: 'icon-act', title: t('common.close'), onclick: () => toggleChat() }, icon('x')))),
      h('div', { class: 'chat-scope' }, toggle('exec', t('chat.allowExec'), t('chat.allowExecHint')), toggle('files', t('chat.allowFiles'), ''), toggle('autoApprove', t('chat.autoApprove'), state.me.publicMode ? t('chat.autoApproveShared') : t('chat.autoApproveHint'))),
      chat.list,
      h('div', { class: 'chat-input' }, input, sendBtn));
  }
  drawChat();
  return chat.el;
}
function drawChat() {
  if (!chat.list) return;
  const stick = chat.list.scrollHeight - chat.list.scrollTop - chat.list.clientHeight < 60;
  chat.list.replaceChildren(...(chat.items.length ? chat.items.map((it) => {
    if (it.role === 'user') return h('div', { class: 'msg user' }, it.text);
    if (it.role === 'notice') return h('div', { class: 'msg notice' + (it.bad ? ' bad' : '') }, it.text);
    if (it.role === 'tool') return h('div', { class: `msg tool ${it.state}` },
      h('div', { class: 'tool-line' }, icon(it.state === 'ok' ? 'terminal' : it.state === 'err' ? 'x' : 'agent'), h('span', { class: 'mono' }, toolSummary(it))),
      it.state === 'ask' && h('div', { class: 'acts' },
        h('button', { class: 'btn sm', onclick: () => { it.state = 'run'; chat.ws?.send(JSON.stringify({ t: 'approve', id: it.id, ok: false })); drawChat(); } }, t('chat.deny')),
        h('button', { class: 'btn sm primary', onclick: () => { it.state = 'run'; chat.ws?.send(JSON.stringify({ t: 'approve', id: it.id, ok: true })); drawChat(); } }, t('chat.approve'))),
      it.result && h('details', {}, h('summary', {}, t('chat.output')), h('pre', {}, it.result)));
    return h('div', { class: 'msg assistant' }, it.thinking && h('details', { class: 'thinking' }, h('summary', {}, t('chat.thinking')), h('p', {}, it.thinking)), md(it.text || (chat.busy ? '…' : '')));
  }) : [h('div', { class: 'chat-empty' }, h('b', {}, t('chat.emptyTitle')), h('p', { class: 'muted small' }, t('chat.emptyText')),
      ...[t('chat.ex1'), t('chat.ex2'), t('chat.ex3')].map((x) => h('button', { class: 'chip ex', onclick: () => sendChat(x) }, x)))]));
  if (chat.busy) chat.list.append(h('div', { class: 'msg typing' }, h('i'), h('i'), h('i')));
  if (stick) chat.list.scrollTop = chat.list.scrollHeight;
  chat.sendBtn?.replaceChildren(icon(chat.busy ? 'x' : 'play'));
  if (chat.sendBtn) chat.sendBtn.title = chat.busy ? t('chat.stop') : t('chat.send');
}
