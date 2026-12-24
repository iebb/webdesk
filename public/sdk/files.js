// Generic file browser for any plugin that can list and move files (SFTP today; UU and RustDesk
// file transfer could plug in the same way). The plugin supplies a provider:
//   { home, list(path) -> [{name,size,mtime,dir,link}], download(path, onProgress) -> Blob,
//     upload(filePath, File, onProgress), mkdir(path), rename(from, to), remove(path, isDir) }
// Optional: provider.paths = { join(dir, name), parent(path) -> path | null, crumbs(path) -> [{label, path}] }
// for hosts whose paths are not POSIX (Windows drives and backslashes); entries may carry their own
// full `path` (used instead of joining). provider.ignoreCase = true when Report.txt and report.txt are the same file there.
// provider.downloadFolders = true: folders can be downloaded too; download(path, onProgress(n, total), { dir: true })
// then returns the folder as a zip Blob, saved as <name>.zip.
// Works with touch (tap to open, ⋯ for the menu), right-click menus, and drag-and-drop uploads of
// files and whole folders (subfolders are created with mkdir, then files uploaded into them).
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
import { zipParts } from './zip.js';
register('sdk', strings);

const el = (tag, props = {}, ...kids) => { const { dataset, ...rest } = props; const attrs = Object.entries(rest).filter(([k]) => k.includes('-')); for (const [k] of attrs) delete rest[k]; const e = Object.assign(document.createElement(tag), rest); for (const [k, v] of attrs) if (v != null) e.setAttribute(k, v); if (dataset) Object.assign(e.dataset, dataset); for (const k of kids.flat()) if (k != null && k !== false) e.append(k); return e; };
const POSIX = {
  join: (a, b) => (a.endsWith('/') ? a : a + '/') + b,
  parent: (p) => (p === '/' ? '/' : p.replace(/\/[^/]+\/?$/, '') || '/'),
  crumbs: (p) => { const parts = p.split('/').filter(Boolean); return [{ label: '/', path: '/' }, ...parts.map((name, i) => ({ label: name, path: '/' + parts.slice(0, i + 1).join('/') }))]; },
};
const size = (n) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : n < 1 << 30 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const date = (t) => (t ? new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function createFileBrowser(container, provider, { title = '' } = {}) {
  const { join, parent, crumbs: crumbsOf } = { ...POSIX, ...(provider.paths || {}) };
  let cwd = provider.home ?? '/', entries = [], showHidden = false, sortBy = 'name';
  // Multi-select: checkbox, Ctrl/⌘-click to toggle, Shift-click for a range. Keys are full paths.
  const selected = new Map(); let anchor = null, shownNow = [];
  const crumbs = el('div', { className: 'fb-crumbs' });
  const list = el('div', { className: 'fb-list', role: 'list' });
  const status = el('div', { className: 'fb-status' });
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true, onchange: () => { uploadFiles([...fileInput.files].map((file) => ({ file, rel: file.name }))); fileInput.value = ''; } });
  // webkitdirectory: every file of the chosen folder, with webkitRelativePath "folder/sub/file".
  const dirInput = el('input', { type: 'file', multiple: true, hidden: true, onchange: () => { uploadFiles([...dirInput.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name }))); dirInput.value = ''; } });
  dirInput.setAttribute('webkitdirectory', '');
  const tool = (label, fn, cls = '') => el('button', { type: 'button', className: 'btn sm ' + cls, textContent: label, onclick: fn });
  const bar = el('div', { className: 'fb-bar' },
    Object.assign(tool('↑', () => { const up = parent(cwd); if (up != null && up !== cwd) go(up); }, 'ghost'), { title: t('sdk.files.up') }), crumbs,
    el('div', { className: 'fb-tools' },
      tool(t('sdk.files.refresh'), () => go(cwd), 'ghost'),
      tool(t(showHidden ? 'sdk.files.hideDot' : 'sdk.files.showDot'), (e) => { showHidden = !showHidden; e.target.textContent = t(showHidden ? 'sdk.files.hideDot' : 'sdk.files.showDot'); render(); }, 'ghost'),
      tool(t('sdk.files.newFolder'), async () => { const n = prompt(t('sdk.files.folderName')); if (n) await run(() => provider.mkdir(join(cwd, n)), t('sdk.files.created', { name: n })); }),
      tool(t('sdk.files.uploadFolder'), () => dirInput.click()),
      tool(t('sdk.files.upload'), () => fileInput.click(), 'primary')));
  const selBar = el('div', { className: 'fb-sel', hidden: true });
  const askBar = el('div', { className: 'fb-sel fb-ask', hidden: true });
  const root = el('div', { className: 'fb' }, bar, askBar, selBar, list, status, fileInput, dirInput);
  container.append(root);

  const setStatus = (t, bad = false) => { status.textContent = t || ''; status.className = 'fb-status' + (bad ? ' bad' : '') + (t ? ' on' : ''); };
  async function run(fn, ok) { try { await fn(); if (ok) setStatus(ok); await go(cwd, true); } catch (e) { setStatus(e.message, true); } }

  async function go(path, keepStatus) {
    if (!keepStatus) setStatus(t('sdk.files.loading'));
    try { entries = await provider.list(path); if (path !== cwd) selected.clear(); cwd = path; render(); if (!keepStatus) setStatus(''); }
    catch (e) { setStatus(`${path}: ${e.message}`, true); }
  }
  function render() {
    crumbs.replaceChildren();
    crumbsOf(cwd).forEach((c, i) => { if (i) crumbs.append(el('span', { textContent: '›' })); crumbs.append(el('button', { type: 'button', textContent: c.label, onclick: () => go(c.path) })); });
    crumbs.scrollLeft = crumbs.scrollWidth;
    const shown = entries.filter((x) => showHidden || !x.name.startsWith('.'))
      .sort((a, b) => (b.dir - a.dir) || (sortBy === 'mtime' ? b.mtime - a.mtime : sortBy === 'size' ? b.size - a.size : String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, { numeric: true })));
    shownNow = shown;
    for (const k of [...selected.keys()]) if (!shown.some((x) => (x.path || join(cwd, x.name)) === k)) selected.delete(k);
    const all = shown.length > 0 && shown.every((x) => selected.has(x.path || join(cwd, x.name)));
    const head = el('input', { type: 'checkbox', className: 'fb-check', checked: all, 'aria-label': t('sdk.files.selectAll'), onclick: (e) => e.stopPropagation(),
      onchange: () => { if (all) selected.clear(); else for (const x of shown) selected.set(x.path || join(cwd, x.name), x); render(); } });
    head.indeterminate = !all && selected.size > 0;
    drawSel();
    list.replaceChildren(
      el('div', { className: 'fb-row fb-head', role: 'listitem' },
        el('span', { className: 'fb-name' }, head, el('button', { type: 'button', className: 'fb-name' + (sortBy === 'name' ? ' on' : ''), textContent: t('sdk.files.name'), onclick: () => { sortBy = 'name'; render(); } })),
        ...[['size', t('sdk.files.size')], ['mtime', t('sdk.files.modified')]].map(([k, l]) => el('button', { type: 'button', className: 'fb-' + k + (sortBy === k ? ' on' : ''), textContent: l, onclick: () => { sortBy = k; render(); } })), el('span')),
      ...(shown.length ? shown.map(row) : [el('div', { className: 'fb-empty', role: 'listitem', textContent: t('sdk.files.empty') })]));
  }
  function row(x) {
    const full = x.path || join(cwd, x.name);
    const open = () => (x.dir ? go(full) : download(full, x));
    const menu = el('button', { type: 'button', className: 'fb-more', textContent: '⋯', title: t('sdk.files.more'), 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); actions(x, full, menu); } });
    const on = selected.has(full);
    const toggle = (range) => {
      if (range && anchor != null) {
        const keys = shownNow.map((y) => y.path || join(cwd, y.name)), a = keys.indexOf(anchor), b = keys.indexOf(full);
        if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.set(keys[i], shownNow[i]);
      } else if (selected.has(full)) selected.delete(full); else selected.set(full, x);
      anchor = full; render();
      list.querySelectorAll('.fb-row[tabindex]').forEach((r) => { if (r.dataset.path === full) r.focus(); });
    };
    const box = el('input', { type: 'checkbox', className: 'fb-check', checked: on, 'aria-label': t('sdk.files.select', { name: x.name }), onclick: (e) => { e.stopPropagation(); toggle(e.shiftKey); } });
    return el('div', { className: 'fb-row' + (x.dir ? ' dir' : '') + (on ? ' sel' : ''), role: 'listitem', tabIndex: 0, ondblclick: open, dataset: { path: full },
      oncontextmenu: (e) => { e.preventDefault(); actions(x, full, null, e.clientX, e.clientY); },
      onkeydown: (e) => { if (e.key === ' ' && e.target === e.currentTarget) { e.preventDefault(); toggle(e.shiftKey); } else if (e.key === 'Enter') open(); else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); actions(x, full, menu); } },
      onclick: (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) { e.preventDefault(); toggle(e.shiftKey); return; }
        if (matchMedia('(pointer: coarse)').matches) { if (selected.size) toggle(false); else open(); }
      } },
    el('span', { className: 'fb-name' }, box, el('i', { className: x.dir ? 'ic-dir' : 'ic-file' }), el('span', { textContent: x.name + (x.link ? ' →' : '') })),
    el('span', { className: 'fb-size', textContent: x.dir ? '' : size(x.size) }),
    el('span', { className: 'fb-mtime', textContent: date(x.mtime) }), menu);
  }
  function drawSel() {
    selBar.hidden = !selected.size;
    if (!selected.size) return selBar.replaceChildren();
    selBar.replaceChildren(el('span', { className: 'fb-selcount', textContent: t('sdk.files.selected', { n: selected.size }) }),
      el('div', { className: 'fb-tools' },
        tool(t('sdk.files.downloadZip'), () => downloadSelection(), 'primary'),
        tool(t('sdk.files.delete'), () => deleteSelection(), 'danger'),
        tool(t('sdk.files.clear'), () => { selected.clear(); render(); }, 'ghost')));
  }
  // Selected files and folders -> one zip. Folders are walked with list (symlinks skipped), files
  // fetched with the provider's own download. Same limits as folder downloads.
  async function downloadSelection() {
    const picks = [...selected].map(([full, x]) => ({ full, x }));
    const files = []; let total = 0;
    const add = (abs, rel, x) => {
      files.push({ abs, path: rel, size: x.size, mtime: x.mtime }); total += x.size;
      if (files.length > 20_000) throw new Error(t('sdk.files.tooMany'));
      if (total > 4 * 1024 ** 3) throw new Error(t('sdk.files.tooLarge'));
    };
    const walk = async (abs, rel) => {
      for (const e of await provider.list(abs)) {
        if (e.link) continue;
        const a = e.path || join(abs, e.name), r = rel + '/' + e.name;
        if (e.dir) await walk(a, r); else add(a, r, e);
      }
    };
    const name = picks.length === 1 ? picks[0].x.name.replace(/[\\/:]+$/, '') + '.zip' : (crumbsOf(cwd).pop()?.label || 'files').replace(/[\\/:]+/g, '') + '.zip';
    try {
      setStatus(t('sdk.files.preparing'));
      for (const { full, x } of picks) { if (x.link && x.dir) continue; if (x.dir) await walk(full, x.name); else add(full, x.name, x); }
      let done = 0;
      for (const f of files) {
        const blob = await provider.download(f.abs, (n) => setStatus(t('sdk.files.downloading', { name, pct: pct(done + n, total) })));
        f.parts = [new Uint8Array(await blob.arrayBuffer())]; done += f.size;
      }
      const url = URL.createObjectURL(new Blob(zipParts(files), { type: 'application/zip' }));
      el('a', { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setStatus(t('sdk.files.downloaded', { name }));
    } catch (e) { setStatus(e.message, true); }
  }
  async function deleteSelection() {
    const picks = [...selected.entries()];
    if (!confirm(t('sdk.files.deleteManyConfirm', { n: picks.length }))) return;
    let n = 0;
    for (const [full, x] of picks) {
      try { await provider.remove(full, x.dir); selected.delete(full); n++; }
      catch (e) { setStatus(`${x.name}: ${e.message}`, true); return go(cwd, true); }
    }
    setStatus(t('sdk.files.deletedN', { n })); go(cwd, true);
  }

  // A small popup menu at the ⋯ button (or the right-click point). Arrow keys move, Enter picks, Esc closes.
  let openMenu = null;
  const closeMenu = () => { if (!openMenu) return; openMenu.el.remove(); removeEventListener('pointerdown', openMenu.outside, true); const back = openMenu.back; openMenu = null; back?.focus?.(); };
  function actions(x, full, anchor, cx, cy) {
    closeMenu();
    const items = [
      x.dir && [t('sdk.files.open'), () => go(full)],
      (!x.dir || provider.downloadFolders) && [x.dir ? t('sdk.files.downloadZip') : t('sdk.files.download'), () => download(full, x)],
      [t('sdk.files.rename'), () => { const n = prompt(t('sdk.files.newName'), x.name); if (n && n !== x.name) run(() => provider.rename(full, join(parent(full) ?? cwd, n)), t('sdk.files.renamed', { name: n })); }],
      [t('sdk.files.copyPath'), () => navigator.clipboard?.writeText(full).then(() => setStatus(t('sdk.files.pathCopied')), () => setStatus(full))],
      [t('sdk.files.delete'), () => { if (confirm(t(x.dir ? 'sdk.files.deleteDirConfirm' : 'sdk.files.deleteConfirm', { name: x.name }))) run(() => provider.remove(full, x.dir), t('sdk.files.deleted', { name: x.name })); }, 'danger'],
    ].filter(Boolean);
    const buttons = items.map(([label, fn, cls]) => el('button', { type: 'button', role: 'menuitem', className: 'fb-mi' + (cls ? ' ' + cls : ''), textContent: label, tabIndex: -1, onclick: () => { closeMenu(); fn(); } }));
    const m = el('div', { className: 'fb-menu', role: 'menu', 'aria-label': x.name, onkeydown: (e) => {
      const i = buttons.indexOf(document.activeElement);
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); buttons[(i + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); buttons[e.key === 'Home' ? 0 : buttons.length - 1].focus(); }
    } }, el('div', { className: 'fb-mtitle', textContent: x.name }), ...buttons);
    root.append(m);
    const box = root.getBoundingClientRect(), r = anchor ? anchor.getBoundingClientRect() : { left: cx, right: cx, top: cy, bottom: cy };
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(6, Math.min((anchor ? r.right - w : r.left) - box.left, box.width - w - 6)) + 'px';
    m.style.top = Math.max(6, (r.bottom + h + 6 > box.bottom ? r.top - h - 4 : r.bottom + 4) - box.top) + 'px';
    const outside = (e) => { if (!m.contains(e.target)) closeMenu(); };
    addEventListener('pointerdown', outside, true);
    openMenu = { el: m, outside, back: anchor || document.activeElement };
    buttons[0].focus();
  }
  const pct = (n, total) => Math.round((n / Math.max(1, total)) * 100);
  async function download(full, x) {
    let fname = x.name;
    try {
      fname = x.dir ? x.name.replace(/[\\/:]+$/, '') + '.zip' : x.name;
      const blob = await provider.download(full, (n, total) => setStatus(t('sdk.files.downloading', { name: fname, pct: pct(n, total ?? x.size) })), { dir: !!x.dir });
      const url = URL.createObjectURL(blob);
      el('a', { href: url, download: fname }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000); // the file only lives in memory
      setStatus(t('sdk.files.downloaded', { name: fname }));
    } catch (e) { setStatus(e.message, true); }
  }
  // A question in a bar above the list. -> the key of the answer, or '' for Cancel, Esc and another question.
  let settle = null;
  function ask(text, answers) {
    settle?.('');
    return new Promise((resolve) => {
      settle = (v) => { settle = null; askBar.hidden = true; askBar.replaceChildren(); resolve(v); };
      const buttons = [...answers, ['', t('sdk.prompt.cancel')]].map(([key, label, cls]) => tool(label, () => settle(key), cls));
      askBar.replaceChildren(el('div', { className: 'fb-question', role: 'alertdialog', 'aria-label': text, onkeydown: (e) => { if (e.key === 'Escape') settle(''); } },
        el('span', { className: 'fb-selcount', textContent: text }), el('div', { className: 'fb-tools' }, ...buttons)));
      askBar.hidden = false; buttons[buttons.length - 1].focus();
    });
  }
  /** The files of an upload that are there already. Only looks into folders that exist. */
  async function taken(items, base, pathOf) {
    const same = (n) => (provider.ignoreCase ? n.toLowerCase() : n), up = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf('/'))), last = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
    const names = new Map(); // folder of the upload -> the names in it
    const namesIn = async (dir) => {
      if (!names.has(dir)) names.set(dir, new Set(!dir || (await namesIn(up(dir))).has(same(last(dir))) ? (await provider.list(dir ? pathOf(dir) : base)).map((x) => same(x.name)) : []));
      return names.get(dir);
    };
    const out = [];
    for (const x of items) if ((await namesIn(up(x.rel))).has(same(last(x.rel)))) out.push(x);
    return out;
  }
  // items: [{ file, rel }] where rel is "name" or "folder/sub/name". Folders are created first (an
  // existing folder is fine), then the files are uploaded one by one into them.
  async function uploadFiles(items) {
    items = items.filter((x) => x.rel && !x.rel.split('/').some((p) => !p || p === '.' || p === '..'));
    if (!items.length) return;
    const base = cwd, dirs = new Set();
    const pathOf = (rel) => rel.split('/').reduce((acc, part) => join(acc, part), base);
    let there; try { there = await taken(items, base, pathOf); } catch (e) { return setStatus(e.message, true); }
    if (there.length) {
      const answer = await ask(there.length > 1 ? t('sdk.files.existN', { n: there.length, name: there[0].rel }) : t('sdk.files.exists', { name: there[0].rel }),
        [['replace', t('sdk.files.replace'), 'danger'], items.length > there.length && ['skip', t('sdk.files.skip')]].filter(Boolean));
      if (!answer) return;
      if (answer === 'skip') items = items.filter((x) => !there.includes(x));
    }
    for (const { rel } of items) { const parts = rel.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/')); }
    for (const d of [...dirs].sort((a, b) => a.split('/').length - b.split('/').length)) {
      try { await provider.mkdir(pathOf(d)); } catch { /* already there, or the upload below reports it */ }
    }
    let i = 0;
    for (const { file, rel } of items) {
      i++;
      const name = items.length > 1 ? `${rel} (${i}/${items.length})` : file.name;
      try { await provider.upload(pathOf(rel), file, (n) => setStatus(t('sdk.files.uploading', { name, pct: pct(n, file.size) }))); }
      catch (e) { setStatus(`${rel}: ${e.message}`, true); go(base, true); return; }
    }
    setStatus(items.length > 1 ? t('sdk.files.uploadedN', { n: items.length }) : t('sdk.files.uploaded', { name: items[0].file.name }));
    go(base, true);
  }
  // Dropped folders arrive as directory entries: read them recursively (readEntries returns batches).
  async function dropped(dt) {
    const entries = [...(dt.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.length) return [...dt.files].map((file) => ({ file, rel: file.name }));
    const out = [];
    const walk = async (entry, prefix) => {
      if (out.length > 20_000) throw new Error(t('sdk.files.tooMany'));
      if (entry.isFile) { out.push({ file: await new Promise((res, rej) => entry.file(res, rej)), rel: prefix + entry.name }); return; }
      if (!entry.isDirectory) return;
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await walk(child, prefix + entry.name + '/');
      }
    };
    for (const e of entries) await walk(e, '');
    return out;
  }
  root.addEventListener('dragover', (e) => { e.preventDefault(); root.classList.add('drop'); });
  root.addEventListener('dragleave', () => root.classList.remove('drop'));
  root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); dropped(e.dataTransfer).then(uploadFiles, (err) => setStatus(err.message, true)); });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (openMenu) closeMenu(); else if (selected.size) { selected.clear(); render(); } }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'a' && !/INPUT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); for (const x of shownNow) selected.set(x.path || join(cwd, x.name), x); render(); }
  });
  list.addEventListener('scroll', closeMenu, { passive: true });

  go(cwd);
  return { go, dispose: () => { closeMenu(); root.remove(); }, focus: () => list.querySelector('.fb-row[tabindex]')?.focus() };
}
