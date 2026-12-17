// Open files: tabs, loading, saving and conflicts.
import { t as tr } from '/i18n/index.js';
import { basename, dirname, el } from './dom.js';
import { detectIndent, langFor } from './languages.js';

export function addTabs(ed) {
  Object.assign(ed, { makeTab, activate, renderTabs, openFile, save, reloadCleanTabs });

  const isDirty = ed.isDirty = (t) => !t.readOnly && !t.doc.isClean(t.gen);
  ed.dirtyCount = () => ed.tabs.filter(isDirty).length;
  function makeTab({ key, path, name, text, mode, label, readOnly = false, mtime = null, kind = 'file' }) {
    const doc = ed.CodeMirror.Doc(text, mode, 0, /\r\n/.test(text) ? '\r\n' : null);
    const t = { key, path, name, doc, mode, label, readOnly, mtime, kind, gen: doc.changeGeneration(), ind: kind === 'file' ? detectIndent(text) : null, wasDirty: false, saving: false, conflict: false };
    doc.on('change', () => { const d = isDirty(t); if (d !== t.wasDirty) { t.wasDirty = d; renderTabs(); } ed.updateStatus(); });
    return t;
  }
  function activate(t) {
    ed.active = t || null;
    ed.welcome.hidden = !!ed.active;
    if (ed.active) {
      ed.cm.swapDoc(ed.active.doc);
      ed.cm.setOption('readOnly', ed.active.readOnly);
      ed.cm.setOption('indentWithTabs', !!ed.active.ind?.tabs);
      ed.cm.setOption('indentUnit', ed.active.ind?.unit || 2);
      if (ed.active.kind === 'file') addRecent(ed.active.path);
    } else { ed.cm.swapDoc(ed.blank); ed.cm.setOption('readOnly', 'nocursor'); }
    renderTabs(); ed.updateStatus(); ed.markCurrentRow();
    requestAnimationFrame(() => { ed.cm.refresh(); if (ed.active && !ed.coarse) ed.cm.focus(); });
    ed.updateRepo();
  }
  function renderTabs() {
    const counts = {}; for (const t of ed.tabs) counts[t.name] = (counts[t.name] || 0) + 1;
    ed.tabstrip.replaceChildren(...ed.tabs.map((t) => {
      const tab = el('div', { class: 'ed-tab' + (t === ed.active ? ' ed-active' : '') + (isDirty(t) ? ' ed-dirty' : '') + (t.kind === 'diff' ? ' ed-difftab' : ''), role: 'tab', title: ed.tilde(t.path),
        'aria-selected': String(t === ed.active), onclick: () => activate(t), onauxclick: (e) => { if (e.button === 1) closeTab(t); } },
      el('span', { class: 'ed-tab-name', textContent: t.name }),
      counts[t.name] > 1 ? el('span', { class: 'ed-tab-dir', textContent: basename(dirname(t.path)) }) : null,
      el('button', { type: 'button', class: 'ed-tab-x', title: tr('ssh.ed.close'), 'aria-label': tr('ssh.ed.closeName', { name: t.name }), onclick: (e) => { e.stopPropagation(); closeTab(t); } }));
      return tab;
    }));
    ed.tabstrip.querySelector('.ed-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function closeTab(t) {
    if (isDirty(t)) {
      const v = await ed.modal(tr('ssh.ed.unsavedTitle'), [el('p', { class: 'ed-dlg-text', textContent: tr('ssh.ed.saveBefore', { name: t.name }) })],
        [[tr('ssh.ed.cancel'), null], [tr('ssh.ed.dontSave'), 'discard', 'ed-danger'], [tr('ssh.ed.save'), 'save', 'primary']]);
      if (!v) return;
      if (v === 'save' && !(await save(t))) return;
    }
    const i = ed.tabs.indexOf(t); if (i < 0) return;
    ed.tabs.splice(i, 1);
    if (ed.active === t) activate(ed.tabs[i] || ed.tabs[i - 1] || null); else renderTabs();
  }
  function addRecent(p) { ed.recent = [p, ...ed.recent.filter((x) => x !== p)].slice(0, 30); ed.store.set({ recent: ed.recent }); }

  async function openFile(p) {
    const find = () => ed.tabs.find((t) => t.kind === 'file' && t.path === p);
    let t = find();
    if (!t) {
      let r;
      try { r = await ed.request('read', { path: p }); } catch (e) { ed.toast(`${basename(p)}: ${e.message}`, true); return null; }
      t = find();
      if (!t) {
        const { mode, label } = langFor(basename(p));
        t = makeTab({ key: 'f:' + p, path: p, name: basename(p), text: r.content, mode, label, mtime: r.mtime });
        ed.tabs.push(t);
      }
    }
    activate(t);
    if (ed.phone.matches) ed.drawer(false);
    return t;
  }
  async function reloadTab(t, quiet) {
    try {
      const r = await ed.request('read', { path: t.path });
      const cur = t.doc.getCursor(), scroll = t === ed.active ? ed.cm.getScrollInfo() : null;
      t.doc.setValue(r.content); t.doc.setCursor(cur);
      if (scroll) ed.cm.scrollTo(scroll.left, scroll.top);
      t.mtime = r.mtime; t.gen = t.doc.changeGeneration(); t.conflict = false; t.wasDirty = false;
      renderTabs(); ed.updateStatus();
      if (!quiet) ed.toast(tr('ssh.ed.reloaded', { name: t.name }));
    } catch (e) { ed.toast(`${t.name}: ${e.message}`, true); }
  }
  async function save(t = ed.active, force = false) {
    if (!t || t.readOnly || t.saving) return false;
    const gen = t.doc.changeGeneration(), content = t.doc.getValue();
    t.saving = true; ed.updateStatus();
    try {
      const r = await ed.request('write', { path: t.path, content, ...(force || t.mtime == null ? {} : { expectMtime: t.mtime }) });
      t.saving = false; t.mtime = r.mtime; t.gen = gen; t.conflict = false; t.wasDirty = isDirty(t);
      renderTabs(); ed.updateStatus(); ed.scheduleGit();
      return true;
    } catch (e) {
      t.saving = false; ed.updateStatus();
      if (e.conflict) { t.conflict = true; ed.updateStatus(); return resolveConflict(t, e); }
      ed.toast(tr('ssh.ed.saveFailed', { msg: e.message }), true);
      return false;
    }
  }
  async function resolveConflict(t, e) {
    const v = await ed.modal(tr('ssh.ed.conflictTitle'), [
      el('p', { class: 'ed-dlg-text', textContent: tr(e.mtime == null ? 'ssh.ed.conflictDeleted' : 'ssh.ed.conflictChanged', { path: ed.tilde(t.path) }) }),
      el('p', { class: 'ed-dlg-text ed-muted', textContent: tr('ssh.ed.conflictHelp') }),
    ], [[tr('ssh.ed.keepEditing'), null], [tr('ssh.ed.reload'), 'reload', e.mtime == null ? null : 'ed-danger'], [tr('ssh.ed.overwrite'), 'overwrite', 'primary']]);
    if (v === 'overwrite') return save(t, true);
    if (v === 'reload' && e.mtime != null) await reloadTab(t);
    ed.cm.focus();
    return false;
  }
  // After git changes the worktree, reload tabs that have no unsaved edits.
  async function reloadCleanTabs() {
    for (const t of ed.tabs.filter((x) => x.kind === 'file' && !isDirty(x))) {
      try { const s = await ed.request('stat', { path: t.path }); if (s.mtime !== t.mtime) await reloadTab(t, true); } catch {}
    }
  }
}
