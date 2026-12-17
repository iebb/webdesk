// Connections view: list, share, sign in, remove.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { editUpstream, pickKind } from './connection-form.js';
import { loadUpstreams } from './devices.js';
import { $, h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { kindMark, kindOf } from '../core/kinds.js';
import { memoDialog } from './organizer.js';
import { state } from '../core/state.js';
import { dialog, toast } from '../core/ui.js';

export function renderConnections() {
  if (!state.upstreams.length) return h('div', { class: 'empty' }, h('h3', {}, t('dev.emptyTitle')), h('p', {}, t('conn.emptyText')), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), t('conn.add')));
  return h('div', { class: 'cards' }, h('div', { class: 'card' }, state.upstreams.map((u) => {
    const k = kindOf(u.kind), n = state.devices.get(u.id);
    const status = !u.available ? t('conn.unavailable') : u.signedIn === false ? t('conn.signedOut') : n instanceof Error ? n.message : Array.isArray(n) ? (n.length === 1 ? t('conn.devicesOne', { n: 1 }) : t('conn.devicesMany', { n: n.length })) + (n.some((d) => d.online) ? ' · ' + t('conn.online', { n: n.filter((d) => d.online).length }) : '') : t('common.loading');
    const mine = u.access === 'owner', manage = mine || u.access === 'manage';
    const shareNote = mine ? (u.shares?.length ? t('conn.sharedWith', { list: u.shares.map((x) => { const nm = x.to === 'everyone' ? t('conn.everyone') : x.to.slice(5); return x.role === 'manage' ? t('conn.withManage', { name: nm }) : nm; }).join(', ') }) : '')
      : t('conn.sharedBy', { owner: u.owner }) + (u.access === 'manage' ? ' · ' + t('conn.youCanManage') : '');
    return h('div', { class: 'row' }, h('div', { class: 'kicon' + (k?.icon ? '' : ' mono') }, kindMark(u.kind)),
      h('div', { class: 'grow' }, h('b', {}, u.name), h('span', {}, [`${k?.label || u.kind} · ${status}`, shareNote].filter(Boolean).join(' · ')), state.org.memos[u.id] && h('span', { class: 'memo' }, icon('note'), state.org.memos[u.id].split('\n')[0])),
      h('div', { class: 'racts always' },
        manage && k?.hasLogin && h('button', { class: 'icon-act' + (u.signedIn ? '' : ' attn'), title: u.signedIn ? t('conn.resignIn') : t('conn.signIn'), onclick: () => qrLogin(u) }, icon('qr')),
        manage && k?.hasLogin && u.signedIn && h('button', { class: 'icon-act', title: t('conn.signOut'), onclick: () => signOutUpstream(u) }, icon('logout')),
        h('button', { class: 'icon-act' + (state.org.memos[u.id] ? ' on' : ''), title: t('org.memo'), onclick: () => memoDialog(u.id, u.name, t('org.memoHintConn')) }, icon('note')),
        mine && h('button', { class: 'icon-act' + (u.shares?.length ? ' on' : ''), title: t('conn.share'), onclick: () => shareUpstream(u) }, icon('share')),
        manage && k && h('button', { class: 'icon-act', title: t('common.edit'), onclick: () => editUpstream(k, u) }, icon('pencil')),
        mine && h('button', { class: 'icon-act danger', title: t('common.remove'), onclick: () => removeUpstream(u) }, icon('trash'))));
  })));
}
async function shareUpstream(u) {
  let people = [];
  try { people = await api('directory'); } catch {}
  const shares = (u.shares || []).map((x) => ({ ...x }));
  const listEl = h('div', { class: 'sharelist' });
  const label = (to) => (to === 'everyone' ? t('share.everyone') : to.slice(5));
  const draw = () => listEl.replaceChildren(...(shares.length ? shares.map((x, i) => h('div', { class: 'row' },
    h('div', { class: 'avatar' }, x.to === 'everyone' ? '★' : x.to.slice(5, 6).toUpperCase()), h('div', { class: 'grow' }, h('b', {}, label(x.to))),
    h('select', { onchange: (e) => { x.role = e.target.value; } }, h('option', { value: 'use', selected: x.role === 'use' }, t('share.canUse')), h('option', { value: 'manage', selected: x.role === 'manage' }, t('share.canManage'))),
    h('button', { type: 'button', class: 'btn sm ghost', title: t('share.stop'), onclick: () => { shares.splice(i, 1); draw(); } }, '×')))
    : [h('p', { class: 'muted small' }, t('share.onlyYou'))]));
  const pick = h('select', {}, h('option', { value: '' }, t('share.addPerson')), h('option', { value: 'everyone' }, t('share.everyone')), people.map((n) => h('option', { value: 'user:' + n }, n)));
  pick.addEventListener('change', () => { if (pick.value && !shares.some((x) => x.to === pick.value)) { shares.push({ to: pick.value, role: 'use' }); draw(); } pick.value = ''; });
  draw();
  dialog(t('share.title', { name: u.name }), [
    h('p', { class: 'muted small' }, t('share.desc')),
    listEl, h('div', { style: 'margin-top:10px' }, pick),
    u.kind === 'uu' && h('p', { class: 'muted small' }, t('share.uuNote')),
  ], { submit: t('common.save'), onSubmit: async () => { await api(`upstreams/${u.id}/shares`, { method: 'PUT', body: { shares } }); toast(t('share.updated')); loadUpstreams(); } });
}

async function removeUpstream(u) { if (!confirm(t('conn.removeConfirm', { name: u.name }))) return; await api(`upstreams/${u.id}`, { method: 'DELETE' }); toast(t('conn.removed', { name: u.name })); loadUpstreams(); }
async function signOutUpstream(u) { if (!confirm(t('conn.signOutConfirm', { name: u.name }))) return; await api(`upstreams/${u.id}/login/logout`, { method: 'POST' }); loadUpstreams(); }

export async function qrLogin(u) {
  let stop = false;
  const img = h('img', { class: 'qr', alt: t('conn.qrAlt'), style: 'opacity:.25' });
  const msg = h('p', { class: 'muted' }, t('qr.requesting'));
  dialog(t('conn.qrTitle', { name: u.name }), h('div', { class: 'qrwrap' }, img, msg, h('p', { class: 'muted small' }, t('qr.hint'))), { cancel: t('common.close'), onClose: () => { stop = true; } });
  try {
    const { loginId, qrDataUrl } = await api(`upstreams/${u.id}/login/start`, { method: 'POST', body: {} });
    img.src = qrDataUrl; img.style.opacity = 1; msg.textContent = t('qr.waiting');
    while (!stop) {
      await new Promise((r) => setTimeout(r, 2000));
      if (stop) break;
      const r = await api(`upstreams/${u.id}/login/poll`, { method: 'POST', body: { loginId } });
      if (r.status === 'scanned') msg.textContent = t('qr.scanned');
      if (r.status === 'done') { stop = true; $('#dlg').close(); toast(t('qr.done', { name: u.name })); loadUpstreams(); break; }
      if (r.status === 'expired' || r.status === 'error') { msg.textContent = r.message || t('conn.qrExpired'); img.style.opacity = .2; break; }
    }
  } catch (e) { msg.textContent = e.message; }
}
