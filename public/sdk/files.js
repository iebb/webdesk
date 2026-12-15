// Generic file browser for any plugin that can list and move files (SFTP today; UU and RustDesk
// file transfer could plug in the same way). The plugin supplies a provider:
//   { home, list(path) -> [{name,size,mtime,dir,link}], download(path, onProgress) -> Blob,
//     upload(filePath, File, onProgress), mkdir(path), rename(from, to), remove(path, isDir) }
// Optional: provider.paths = { join(dir, name), parent(path) -> path | null, crumbs(path) -> [{label, path}] }
// for hosts whose paths are not POSIX (Windows drives and backslashes); entries may carry their own
// full `path` (used instead of joining).
// provider.downloadFolders = true: folders can be downloaded too; download(path, onProgress(n, total), { dir: true })
// then returns the folder as a zip Blob, saved as <name>.zip.
// Works with touch (tap to open, ⋯ for the menu), right-click menus, and drag-and-drop uploads of
// files and whole folders (subfolders are created with mkdir, then files uploaded into them).
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('sdk', strings);

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const k of kids.flat()) if (k != null && k !== false) e.append(k); return e; };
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
  const root = el('div', { className: 'fb' }, bar, list, status, fileInput, dirInput);
  container.append(root);

  const setStatus = (t, bad = false) => { status.textContent = t || ''; status.className = 'fb-status' + (bad ? ' bad' : '') + (t ? ' on' : ''); };
  async function run(fn, ok) { try { await fn(); if (ok) setStatus(ok); await go(cwd, true); } catch (e) { setStatus(e.message, true); } }

  async function go(path, keepStatus) {
    if (!keepStatus) setStatus(t('sdk.files.loading'));
    try { entries = await provider.list(path); cwd = path; render(); if (!keepStatus) setStatus(''); }
    catch (e) { setStatus(`${path}: ${e.message}`, true); }
  }
  function render() {
    crumbs.replaceChildren();
    crumbsOf(cwd).forEach((c, i) => { if (i) crumbs.append(el('span', { textContent: '›' })); crumbs.append(el('button', { type: 'button', textContent: c.label, onclick: () => go(c.path) })); });
    crumbs.scrollLeft = crumbs.scrollWidth;
    const shown = entries.filter((x) => showHidden || !x.name.startsWith('.'))
      .sort((a, b) => (b.dir - a.dir) || (sortBy === 'mtime' ? b.mtime - a.mtime : sortBy === 'size' ? b.size - a.size : a.name.localeCompare(b.name, undefined, { numeric: true })));
    list.replaceChildren(
      el('div', { className: 'fb-row fb-head' },
        ...[['name', t('sdk.files.name')], ['size', t('sdk.files.size')], ['mtime', t('sdk.files.modified')]].map(([k, l]) => el('button', { type: 'button', className: 'fb-' + k + (sortBy === k ? ' on' : ''), textContent: l, onclick: () => { sortBy = k; render(); } })), el('span')),
      ...(shown.length ? shown.map(row) : [el('div', { className: 'fb-empty', textContent: t('sdk.files.empty') })]));
  }
  function row(x) {
    const full = x.path || join(cwd, x.name);
    const open = () => (x.dir ? go(full) : download(full, x));
    const menu = el('button', { type: 'button', className: 'fb-more', textContent: '⋯', title: t('sdk.files.more'), 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); actions(x, full, menu); } });
    return el('div', { className: 'fb-row' + (x.dir ? ' dir' : ''), role: 'listitem', tabIndex: 0, ondblclick: open,
      oncontextmenu: (e) => { e.preventDefault(); actions(x, full, null, e.clientX, e.clientY); },
      onkeydown: (e) => { if (e.key === 'Enter') open(); else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); actions(x, full, menu); } },
      onclick: (e) => { if (matchMedia('(pointer: coarse)').matches) open(); } },
    el('span', { className: 'fb-name' }, el('i', { className: x.dir ? 'ic-dir' : 'ic-file' }), el('span', { textContent: x.name + (x.link ? ' →' : '') })),
    el('span', { className: 'fb-size', textContent: x.dir ? '' : size(x.size) }),
    el('span', { className: 'fb-mtime', textContent: date(x.mtime) }), menu);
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
  // items: [{ file, rel }] where rel is "name" or "folder/sub/name". Folders are created first (an
  // existing folder is fine), then the files are uploaded one by one into them.
  async function uploadFiles(items) {
    items = items.filter((x) => x.rel && !x.rel.split('/').some((p) => !p || p === '.' || p === '..'));
    if (!items.length) return;
    const base = cwd, dirs = new Set();
    for (const { rel } of items) { const parts = rel.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/')); }
    const pathOf = (rel) => rel.split('/').reduce((acc, part) => join(acc, part), base);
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
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  list.addEventListener('scroll', closeMenu, { passive: true });

  go(cwd);
  return { go, dispose: () => { closeMenu(); root.remove(); }, focus: () => list.querySelector('.fb-row[tabindex]')?.focus() };
}
