// Folders and memos for devices.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { $, h } from '../core/dom.js';
import { P, icon } from '../core/icons.js';
import { kindOf } from '../core/kinds.js';
import { openSession } from '../session/session.js';
import { pathLabel, pathOf, setPath } from '../session/session-path.js';
import { renderShell } from './shell.js';
import { state } from '../core/state.js';
import { dialog, pressable, toast } from '../core/ui.js';

export const CATS = [['desktop', 'org.desktop'], ['server', 'org.server'], ['database', 'org.database'], ['network', 'org.network'], ['browser', 'org.browser'], ['agent', 'org.agent'], ['other', 'org.other']];
export const orgKey = (u, d) => `${u.id}:${d.id}`;
async function saveOrg() { try { state.org = await api('organizer', { method: 'PUT', body: state.org }); } catch (e) { toast(e.message, true); } }
export function folderPath(f) { const parts = []; let x = f, n = 0; while (x && n++ < 32) { parts.unshift(x.name); x = state.org.folders.find((y) => y.id === x.parent); } return parts.join(' / '); }
export function newFolder(parent) {
  dialog(t('org.newFolder'), h('label', { class: 'field' }, t('org.folderName'), h('input', { name: 'n', required: true, autocomplete: 'off' })), { submit: t('common.create'), onSubmit: async (fd) => {
    state.org.folders.push({ id: Math.random().toString(36).slice(2, 10), name: String(fd.get('n')).trim() || t('org.newFolder'), parent, collapsed: false });
    await saveOrg(); renderShell();
  } });
}
function folderMenu(f) {
  dialog(f.name, [h('label', { class: 'field' }, t('org.rename'), h('input', { name: 'n', value: f.name, autocomplete: 'off' })),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => { $('#dlg').close(); setTimeout(() => newFolder(f.id), 0); } }, icon('folder'), t('org.subfolder')),
      h('button', { type: 'button', class: 'btn sm danger', onclick: async () => {
        if (!confirm(t('org.deleteConfirm', { name: f.name }))) return;
        const gone = new Set([f.id]); let grew = true;
        while (grew) { grew = false; for (const x of state.org.folders) if (x.parent && gone.has(x.parent) && !gone.has(x.id)) { gone.add(x.id); grew = true; } }
        state.org.folders = state.org.folders.filter((x) => !gone.has(x.id));
        for (const [k, v] of Object.entries(state.org.place)) if (gone.has(v)) delete state.org.place[k];
        $('#dlg').close(); await saveOrg(); renderShell();
      } }, t('org.deleteFolder')))],
  { onSubmit: async (fd) => { f.name = String(fd.get('n')).trim() || f.name; await saveOrg(); renderShell(); } });
}
export function memoDialog(key, title, hint) {
  dialog(t('org.memoFor', { name: title }), [h('textarea', { name: 'memo', rows: 5, placeholder: t('org.memoPlaceholder'), class: 'memo-input' }, state.org.memos[key] || ''), h('p', { class: 'muted small' }, hint)],
    { onSubmit: async (fd) => { const v = String(fd.get('memo') || '').trim(); if (v) state.org.memos[key] = v; else delete state.org.memos[key]; await saveOrg(); renderShell(); } });
}
export function deviceMenu(u, d) {
  const key = orgKey(u, d);
  const opts = [h('option', { value: '' }, t('org.noFolder')), ...state.org.folders.map((f) => h('option', { value: f.id, selected: state.org.place[key] === f.id }, folderPath(f)))];
  const all = kindOf(u.kind)?.actions || [];
  const acts = (d.actions ? all.filter((x) => d.actions.includes(x.id)) : all);
  const open = (d.online !== false || d.probed) && acts.length > 0 && h('div', { class: 'acts', style: 'margin-bottom:6px' }, acts.map((x) => h('button', { type: 'button', class: 'btn sm', onclick: () => { $('#dlg').close(); openSession(u, d, x.id); } }, icon(P[x.icon] ? x.icon : 'monitor'), x.id === 'desktop' ? t('dev.connect') : x.label)));
  const path = pathOf(u, d);
  dialog(d.name, [open,
    path && h('label', { class: 'field' }, t('path.title'), h('select', { name: 'path' }, ['direct', 'server'].map((v) => h('option', { value: v, selected: v === path }, `${pathLabel(v)}: ${t('path.hint.' + v)}`)))),
    h('label', { class: 'field' }, t('org.moveTo'), h('select', { name: 'folder' }, opts)),
    h('label', { class: 'field' }, t('org.memo'), h('textarea', { name: 'memo', rows: 4, placeholder: t('org.memoPlaceholder'), class: 'memo-input' }, state.org.memos[key] || '')),
    h('p', { class: 'muted small' }, t('org.memoHintDev'))],
  { onSubmit: async (fd) => {
    if (path) setPath(u, d, fd.get('path'));
    const f = fd.get('folder'); if (f) state.org.place[key] = f; else delete state.org.place[key];
    const v = String(fd.get('memo') || '').trim(); if (v) state.org.memos[key] = v; else delete state.org.memos[key];
    await saveOrg(); renderShell();
  } });
}

export function folderCard(f, count) {
  const openFolder = () => { state.folder = f.id; state.query = ''; renderShell(); };
  return h('div', { class: 'fcard', onclick: openFolder, title: f.name, ...pressable(openFolder, f.name) },
    h('div', { class: 'fico' }, icon('folder')),
    h('div', { class: 'fmeta' }, h('b', {}, f.name), h('span', {}, count === 1 ? t('org.inFolderOne') : t('org.inFolder', { n: count }))),
    h('button', { class: 'icon-act', title: t('org.more'), onclick: (e) => { e.stopPropagation(); folderMenu(f); } }, icon('dots')));
}
