// The file tree, and creating, renaming and deleting files.
import { t as tr } from '/i18n/index.js';
import { basename, dirname, el, icon, join } from './dom.js';

export function addTree(ed) {
  Object.assign(ed, { loadDir, renderTree, markCurrentRow, refreshTree, setRoot, newEntry });

  async function loadDir(p, force) {
    if (!force && ed.dirs.has(p) && !(ed.dirs.get(p) instanceof Error)) return ed.dirs.get(p);
    try {
      const r = await ed.request('list', { path: p });
      const list = r.entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      ed.dirs.set(p, list); return list;
    } catch (e) { ed.dirs.set(p, e); throw e; }
  }
  function renderTree() {
    const frag = document.createDocumentFragment();
    const note = (text, depth, bad) => el('div', { class: 'ed-row ed-note' + (bad ? ' ed-bad' : ''), style: `padding-left:${22 + depth * 14}px`, textContent: text });
    const walk = (dir, depth) => {
      const list = ed.dirs.get(dir);
      if (!list) return frag.append(note(tr('ssh.ed.loading'), depth));
      if (list instanceof Error) return frag.append(note(list.message, depth, true));
      if (!list.length) return frag.append(note(tr('ssh.ed.empty'), depth));
      for (const x of list) {
        const full = join(dir, x.name);
        frag.append(treeRow(x, full, depth));
        if (x.dir && ed.expanded.has(full)) walk(full, depth + 1);
      }
    };
    walk(ed.treeRoot, 0);
    ed.tree.replaceChildren(frag);
    markCurrentRow();
  }
  function treeRow(x, full, depth) {
    const mark = ed.gitMarks.get(full);
    const open = () => (x.dir ? toggleDir(full) : ed.openFile(full));
    const row = el('div', {
      class: 'ed-row' + (x.dir ? ' ed-dir' : '') + (x.dir && ed.expanded.has(full) ? ' ed-open' : '') + (x.name.startsWith('.') ? ' ed-dot' : '') + (mark ? ' ed-g-' + mark.cls : ''),
      role: 'treeitem', tabIndex: 0, title: ed.tilde(full), style: `padding-left:${4 + depth * 14}px`,
      onclick: (e) => { if (!e.target.closest('.ed-more')) open(); },
      onkeydown: (e) => { if (e.key === 'Enter') open(); else if (e.key === 'ArrowDown') row.nextElementSibling?.focus(); else if (e.key === 'ArrowUp') row.previousElementSibling?.focus(); },
      oncontextmenu: (e) => rowMenu(e, x, full),
    },
    el('span', { class: 'ed-twisty' }), icon(x.dir ? 'folder' : 'file'),
    el('span', { class: 'ed-name', textContent: x.name + (x.link ? ' ↗' : '') }),
    mark ? el('span', { class: 'ed-mark', textContent: mark.letter }) : null,
    el('button', { type: 'button', class: 'ed-more', title: tr('ssh.ed.more'), 'aria-label': tr('ssh.ed.moreActions'), onclick: (e) => rowMenu(e, x, full) }, icon('more')));
    row.dataset.path = full;
    return row;
  }
  function markCurrentRow() {
    for (const r of ed.tree.querySelectorAll('.ed-current')) r.classList.remove('ed-current');
    if (ed.active?.kind === 'file') for (const r of ed.tree.querySelectorAll('.ed-row')) if (r.dataset.path === ed.active.path) r.classList.add('ed-current');
  }
  async function toggleDir(p) {
    if (ed.expanded.has(p)) { ed.expanded.delete(p); renderTree(); return; }
    ed.expanded.add(p);
    if (!ed.dirs.has(p) || ed.dirs.get(p) instanceof Error) { ed.dirs.delete(p); renderTree(); await loadDir(p).catch(() => {}); }
    renderTree();
  }
  async function refreshTree() {
    const want = [...ed.dirs.keys()].filter((d) => d === ed.treeRoot || ed.expanded.has(d));
    ed.dirs.clear();
    await Promise.all(want.map((d) => loadDir(d).catch(() => {})));
    renderTree();
    ed.rootCache.clear(); ed.updateRepo(true);
  }
  async function setRoot(p) {
    if (!p || !p.startsWith('/')) { ed.toast(tr('ssh.ed.absPath'), true); ed.pathInput.value = ed.tilde(ed.treeRoot); return; }
    p = p.length > 1 ? p.replace(/\/+$/, '') : p;
    try { await loadDir(p, true); } catch (e) { ed.toast(`${p}: ${e.message}`, true); ed.pathInput.value = ed.tilde(ed.treeRoot); return; }
    ed.treeRoot = p; ed.expanded = new Set([p]); ed.pathInput.value = ed.tilde(p);
    ed.store.set({ root: p });
    renderTree(); ed.updateStatus(); ed.updateRepo();
  }
  async function newEntry(dir, isDir) {
    const name = await ed.ask(tr(isDir ? 'ssh.ed.newFolder' : 'ssh.ed.newFile'), tr('ssh.ed.inDir', { dir: ed.tilde(dir) }), '', false);
    if (!name) return;
    if (name.includes('\0') || name === '.' || name === '..') return ed.toast(tr('ssh.ed.badName'), true);
    const p = join(dir, name);
    try { await ed.request(isDir ? 'mkdir' : 'create', { path: p }); } catch (e) { return ed.toast(`${name}: ${e.message}`, true); }
    ed.expanded.add(dir); await loadDir(dir, true).catch(() => {}); renderTree(); ed.scheduleGit();
    if (!isDir) ed.openFile(p);
  }
  async function renameEntry(x, full) {
    const name = await ed.ask(tr('ssh.ed.rename'), ed.tilde(full), x.name);
    if (!name || name === x.name) return;
    const to = join(dirname(full), name);
    try { await ed.request('rename', { from: full, to }); } catch (e) { return ed.toast(tr('ssh.ed.renameFailed', { msg: e.message }), true); }
    const moved = (p) => (p === full ? to : p.startsWith(full + '/') ? to + p.slice(full.length) : null);
    for (const t of ed.tabs) { const n = t.kind === 'file' && moved(t.path); if (n) { t.path = n; t.key = 'f:' + n; t.name = basename(n); } }
    ed.expanded = new Set([...ed.expanded].map((p) => moved(p) || p));
    for (const k of [...ed.dirs.keys()]) if (moved(k)) ed.dirs.delete(k);
    await loadDir(dirname(full), true).catch(() => {}); renderTree(); ed.renderTabs(); ed.updateStatus(); ed.scheduleGit();
  }
  async function deleteEntry(x, full) {
    if (!(await ed.confirmBox(tr('ssh.ed.deleteTitle', { name: x.name }), tr(x.dir ? 'ssh.ed.deleteDir' : 'ssh.ed.deleteFile', { path: ed.tilde(full) }), tr('ssh.ed.delete'), true))) return;
    try { await ed.request('remove', { path: full, recursive: x.dir }); } catch (e) { return ed.toast(tr('ssh.ed.deleteFailed', { msg: e.message }), true); }
    for (const t of [...ed.tabs]) if (t.kind === 'file' && (t.path === full || t.path.startsWith(full + '/')) && !ed.isDirty(t)) { ed.tabs.splice(ed.tabs.indexOf(t), 1); if (ed.active === t) ed.activate(ed.tabs[ed.tabs.length - 1] || null); }
    ed.renderTabs();
    await loadDir(dirname(full), true).catch(() => {}); renderTree(); ed.scheduleGit();
  }
  function rowMenu(e, x, full) {
    ed.menu(e, [
      x.dir && [tr('ssh.ed.openAsRoot'), () => setRoot(full)],
      x.dir && [tr('ssh.ed.newFileDots'), () => newEntry(full, false)],
      x.dir && [tr('ssh.ed.newFolderDots'), () => newEntry(full, true)],
      !x.dir && [tr('ssh.ed.open'), () => ed.openFile(full)],
      ['-'],
      [tr('ssh.ed.renameDots'), () => renameEntry(x, full)],
      [tr('ssh.ed.deleteDots'), () => deleteEntry(x, full), 'ed-danger'],
      !ed.publicMode && ['-'],
      !ed.publicMode && navigator.clipboard && [tr('ssh.ed.copyPath'), () => navigator.clipboard.writeText(full).then(() => ed.toast(tr('ssh.ed.pathCopied')), () => ed.toast(tr('ssh.ed.copyFailed'), true))],
    ]);
  }
}
