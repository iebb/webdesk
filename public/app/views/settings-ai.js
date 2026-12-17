// Settings: assistant source, subscriptions, agent tokens.
import { lang, t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { chat } from './chat.js';
import { loadUpstreams } from './devices.js';
import { $, h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { kindOf } from '../core/kinds.js';
import { go } from '../core/router.js';
import { openSession } from '../session/session.js';
import { loadSecurity } from './settings.js';
import { renderShell } from './shell.js';
import { state } from '../core/state.js';
import { copy, dialog, toast } from '../core/ui.js';

// Per-user assistant source: gateway key, own API key / API server, or own Claude Code / Codex login.
export async function loadAsst() {
  const card = $('#asstcard'); if (!card) return;
  let a; try { a = await api('assistant/me'); } catch (e) { card.replaceChildren(h('h3', {}, t('asst.title')), h('p', { class: 'desc' }, e.message)); return; }
  const opts = [['gateway', t('asst.p.gateway')], ['apikey', t('asst.p.apikey')], ['claude-cli', t('asst.p.claude')], ['codex-cli', t('asst.p.codex')]];
  const sel = h('select', { name: 'provider' }, opts.map(([v, l]) => h('option', { value: v, selected: a.provider === v, disabled: v === 'gateway' && !a.gatewayAvailable }, l)));
  const keyBox = h('div', {},
    h('label', { class: 'field' }, t('asst.apiKey'), h('input', { name: 'apiKey', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: a.keySet ? t('chat.keySaved') : 'sk-ant-…' })),
    h('label', { class: 'field' }, t('asst.baseUrl'), h('input', { name: 'baseURL', type: 'url', value: a.baseURL, placeholder: 'https://api.anthropic.com', autocomplete: 'off', spellcheck: 'false' })),
    a.keySet && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'clearKey' }), t('asst.clearKey')));
  const cliBox = h('div', {},
    a.workspaces.length ? h('label', { class: 'field' }, t('asst.workspace'), h('select', { name: 'workspace' }, a.workspaces.map((w) => h('option', { value: w.id, selected: a.workspace === w.id }, w.name))))
      : h('p', { class: 'muted small' }, t('asst.noWorkspace')),
    h('p', { class: 'muted small' }, t('asst.cliHint')));
  const modelBox = h('label', { class: 'field' }, t('asst.model'), h('input', { name: 'model', value: a.model, placeholder: 'claude-opus-5-5', autocomplete: 'off', spellcheck: 'false' }));
  const sync = () => { keyBox.hidden = sel.value !== 'apikey'; cliBox.hidden = !sel.value.endsWith('-cli'); modelBox.hidden = sel.value.endsWith('-cli'); };
  sel.addEventListener('change', sync); sync();
  const subs = h('div', { class: 'subs' }, h('div', { class: 'skeleton', style: 'height:96px' }));
  loadSubs(subs);
  card.replaceChildren(h('h3', {}, t('asst.title')), h('p', { class: 'desc' }, t('asst.desc')),
    h('div', { class: 'sublabel' }, t('sub.title')), subs,
    h('details', { class: 'asst-more', open: !['claude-cli', 'codex-cli'].includes(a.provider) && a.provider !== 'gateway' }, h('summary', {}, t('sub.other')),
    h('form', { autocomplete: 'off', onsubmit: async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      try {
        await api('assistant/me', { method: 'PUT', body: { provider: f.get('provider'), apiKey: f.get('apiKey') || '', baseURL: f.get('baseURL') || '', model: f.get('model') || '', workspace: f.get('workspace') || '', clearKey: f.get('clearKey') === 'on' } });
        state.assistant = await api('assistant'); chat.ws?.close(); toast(t('common.saved')); renderShell(); go('security');
      } catch (x) { toast(x.message, true); }
    } },
      h('label', { class: 'field' }, t('asst.provider'), sel), keyBox, cliBox, modelBox,
      h('button', { class: 'btn primary sm', type: 'submit', disabled: state.me.publicMode, title: state.me.publicMode ? t('asst.shared') : '' }, t('common.save')),
      state.me.publicMode && h('p', { class: 'muted small' }, t('asst.shared')))));
}
// Subscriptions: the chat runs Claude Code (Claude Pro/Max) or Codex (ChatGPT) signed in with the
// user's own account, in a private workspace the gateway creates for it.
async function loadSubs(box) {
  let st; try { st = await api('assistant/subscription'); } catch (e) { box.replaceChildren(h('p', { class: 'muted small' }, e.message)); return; }
  if (st.unavailable) { box.replaceChildren(h('p', { class: 'muted small' }, st.unavailable)); return; }
  const shared = state.me.publicMode;
  const act = async (agent, action) => {
    try {
      const r = await api('assistant/subscription', { method: 'POST', body: { agent, action } });
      state.assistant = await api('assistant'); chat.ws?.close();
      return r;
    } catch (e) { toast(e.message, true); return null; }
  };
  const signIn = async (agent) => {
    const r = await act(agent, 'use'); if (!r) return;
    await loadUpstreams();
    const u = state.upstreams.find((x) => x.id === r.workspace.id);
    if (!u) return toast(t('sub.notFound'), true);
    toast(t('sub.followSteps'));
    openSession(u, { id: 'main', name: r.workspace.name }, 'login');
  };
  const row = (agent, title, plan) => {
    const s = st[agent];
    const chip = s.active && s.signedIn ? h('span', { class: 'chip ok' }, t('sub.inUse')) : s.signedIn ? h('span', { class: 'chip' }, t('sub.signedIn')) : h('span', { class: 'chip' }, t('sub.notSignedIn'));
    return h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('agent')),
      h('div', { class: 'grow' }, h('b', {}, title, ' ', chip), h('span', {}, plan)),
      !shared && h('div', { class: 'acts' },
        !s.signedIn && h('button', { class: 'btn sm primary', onclick: () => signIn(agent) }, t('sub.signIn')),
        s.signedIn && !s.active && h('button', { class: 'btn sm primary', onclick: async () => { if (await act(agent, 'use')) { toast(t('sub.nowUsing', { name: title })); renderShell(); loadSecurity(); } } }, t('sub.use')),
        s.signedIn && h('button', { class: 'btn sm', onclick: () => signIn(agent) }, t('sub.reSignIn')),
        s.signedIn && h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(t('sub.signOutConfirm', { name: title })) && await act(agent, 'signout')) { renderShell(); loadSecurity(); } } }, t('sub.signOut'))));
  };
  box.replaceChildren(
    row('claude', 'Claude', t('sub.claudePlan')),
    row('codex', 'ChatGPT · Codex', t('sub.codexPlan')),
    h('div', { class: 'row' }, h('p', { class: 'muted small', style: 'margin:0;flex:1' }, shared ? t('asst.shared') : t('sub.hint')),
      h('button', { class: 'btn sm ghost', onclick: () => loadSubs(box) }, icon('refresh'), t('sub.check'))));
}

export async function loadAgents() {
  const card = $('#agentcard'); if (!card) return;
  let data, log;
  try { [data, log] = await Promise.all([api('agents/tokens'), api('agents/audit')]); } catch (e) { card.replaceChildren(h('h3', {}, t('agents.title')), h('p', { class: 'desc' }, e.message)); return; }
  const names = new Map(state.upstreams.map((u) => [u.id, u.name]));
  const endpoint = `${location.origin}/mcp`;
  const ago = (ts) => (ts ? new Date(ts).toLocaleString(lang()) : t('agents.never'));
  card.replaceChildren(...[h('h3', {}, t('agents.title')),
    h('p', { class: 'desc' }, t('agents.desc')),
    h('div', { class: 'codeline' }, endpoint),
    data.tokens.map((tk) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('agent')),
      h('div', { class: 'grow' }, h('b', {}, tk.name, ' ', tk.expired && h('span', { class: 'chip warn' }, t('agents.expired'))),
        h('span', {}, [tk.perms.join(' · '), tk.connections.map((id) => names.get(id) || t('agents.removed')).join(', ') || t('agents.noConns'), t('agents.lastUsed', { when: ago(tk.lastUsed) }), t('agents.expires', { date: new Date(tk.expires).toLocaleDateString(lang()) })].join(' · '))),
      h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(t('agents.revokeConfirm', { name: tk.name }))) { await api(`agents/tokens/${tk.id}`, { method: 'DELETE' }); loadAgents(); } } }, t('agents.revoke'))))),
    h('div', { class: 'row' }, h('button', { class: 'btn sm primary', disabled: state.me.publicMode, title: state.me.publicMode ? t('agents.ownDevice') : '', onclick: () => newToken(data.perms) }, icon('plus'), t('agents.new')),
      state.me.publicMode && h('span', { class: 'muted small' }, t('agents.notShared'))),
    log.length > 0 && h('div', { class: 'audit' }, h('h3', { style: 'margin-top:14px;font-size:13px' }, t('agents.activity')),
      log.slice(0, 25).map((e) => h('div', { class: 'row' }, h('span', { class: e.ok ? 'ok' : 'bad' }, e.ok ? '✓' : '✕'),
        h('div', { class: 'grow' }, h('b', { class: 'mono' }, e.tool), h('span', {}, [e.detail, e.connection && (names.get(e.connection) || e.connection), e.owner && e.owner !== state.me.user && t('agents.owner', { owner: e.owner })].filter(Boolean).join(' · '))),
        h('span', { class: 'muted' }, new Date(e.at).toLocaleTimeString(lang())))))].flat().filter(Boolean));
}

function newToken(perms) {
  const eligible = state.upstreams.filter((u) => (kindOf(u.kind) || {}).kind);
  dialog(t('agents.new'), [
    h('label', { class: 'field' }, t('common.name'), h('input', { name: 'name', required: true, placeholder: t('agents.namePh'), autocomplete: 'off' })),
    h('div', { class: 'field' }, t('agents.conns'), h('div', { class: 'checks' }, eligible.length ? eligible.map((u) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'c', value: u.id }), `${u.name} `, h('span', { class: 'muted small' }, `${kindOf(u.kind)?.label || u.kind}${u.access !== 'owner' ? ' · ' + t('conn.sharedBy', { owner: u.owner }) : ''}`))) : h('span', { class: 'muted small' }, t('agents.noConnsYet')))),
    h('div', { class: 'field' }, t('agents.perms'), h('div', { class: 'checks' }, Object.entries(perms).map(([k, d]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'p', value: k, checked: k === 'read' }), h('b', {}, k), ' ', h('span', { class: 'muted small' }, d))))),
    h('label', { class: 'field' }, t('agents.days'), h('input', { name: 'days', type: 'number', min: '1', max: '365', value: '30' })),
    h('p', { class: 'muted small' }, t('agents.sshNote')),
  ], { submit: t('common.create'), onSubmit: async (fd) => {
    const tk = await api('agents/tokens', { method: 'POST', body: { name: fd.get('name'), connections: fd.getAll('c'), perms: fd.getAll('p'), days: fd.get('days') } });
    const cmd = `claude mcp add --transport http webdesk ${location.origin}/mcp --header "Authorization: Bearer ${tk.token}"`;
    setTimeout(() => dialog(t('agents.created'), [
      h('p', { class: 'muted' }, t('agents.copyNow')),
      h('div', { class: 'tokbox' }, h('b', {}, t('agents.token')), h('code', {}, tk.token), h('b', {}, 'Claude Code'), h('code', {}, cmd),
        h('b', {}, t('agents.anyClient')), h('code', {}, `URL ${location.origin}/mcp · header Authorization: Bearer ${tk.token}`)),
      h('div', { class: 'acts', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn sm', onclick: () => copy(tk.token) }, t('agents.copyToken')), h('button', { type: 'button', class: 'btn sm', onclick: () => copy(cmd) }, t('agents.copyCmd'))),
    ], { cancel: t('common.done'), onClose: () => loadAgents() }), 0);
  } });
}
