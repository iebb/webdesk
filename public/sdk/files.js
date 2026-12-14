// Generic file browser for any plugin that can list and move files (SFTP today; UU and RustDesk
// file transfer could plug in the same way). The plugin supplies a provider:
//   { home, list(path) -> [{name,size,mtime,dir,link}], download(path, onProgress) -> Blob,
//     upload(filePath, File, onProgress), mkdir(path), rename(from, to), remove(path, isDir) }
// Optional: provider.paths = { join(dir, name), parent(path) -> path | null, crumbs(path) -> [{label, path}] }
// for hosts whose paths are not POSIX (Windows drives and backslashes); entries may carry their own
// full `path` (used instead of joining).
// provider.downloadFolders = true: folders can be downloaded too; download(path, onProgress(n, total), { dir: true })
// then returns the folder as a zip Blob, saved as <name>.zip.
// Works with touch (tap to open, long-press menu via the ⋯ button) and drag-and-drop uploads.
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
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true, onchange: () => { uploadFiles([...fileInput.files]); fileInput.value = ''; } });
  const tool = (label, fn, cls = '') => el('button', { type: 'button', className: 'btn sm ' + cls, textContent: label, onclick: fn });
  const bar = el('div', { className: 'fb-bar' },
    Object.assign(tool('↑', () => { const up = parent(cwd); if (up != null && up !== cwd) go(up); }, 'ghost'), { title: t('sdk.files.up') }), crumbs,
    el('div', { className: 'fb-tools' },
      tool(t('sdk.files.refresh'), () => go(cwd), 'ghost'),
      tool(t(showHidden ? 'sdk.files.hideDot' : 'sdk.files.showDot'), (e) => { showHidden = !showHidden; e.target.textContent = t(showHidden ? 'sdk.files.hideDot' : 'sdk.files.showDot'); render(); }, 'ghost'),
      tool(t('sdk.files.newFolder'), async () => { const n = prompt(t('sdk.files.folderName')); if (n) await run(() => provider.mkdir(join(cwd, n)), t('sdk.files.created', { name: n })); }),
      tool(t('sdk.files.upload'), () => fileInput.click(), 'primary')));
  const root = el('div', { className: 'fb' }, bar, list, status, fileInput);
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
    crumbsOf(cwd).forEach((c, i) => crumbs.append(i ? el('span', { textContent: '›' }) : null, el('button', { type: 'button', textContent: c.label, onclick: () => go(c.path) })));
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
    const menu = el('button', { type: 'button', className: 'fb-more', textContent: '⋯', title: t('sdk.files.more'), onclick: (e) => { e.stopPropagation(); actions(x, full); } });
    return el('div', { className: 'fb-row' + (x.dir ? ' dir' : ''), role: 'listitem', tabIndex: 0, ondblclick: open, onkeydown: (e) => { if (e.key === 'Enter') open(); },
      onclick: (e) => { if (matchMedia('(pointer: coarse)').matches) open(); } },
    el('span', { className: 'fb-name' }, el('i', { className: x.dir ? 'ic-dir' : 'ic-file' }), el('span', { textContent: x.name + (x.link ? ' →' : '') })),
    el('span', { className: 'fb-size', textContent: x.dir ? '' : size(x.size) }),
    el('span', { className: 'fb-mtime', textContent: date(x.mtime) }), menu);
  }
  function actions(x, full) {
    // The typed action word is accepted in English or in the UI language.
    const word = (w) => t('sdk.files.word' + w);
    const is = (w, s) => [w.toLowerCase(), word(w).toLowerCase()].includes(s);
    const first = word(x.dir ? 'Open' : 'Download');
    const choices = x.dir && provider.downloadFolders ? `${first} / ${word('Download')}` : first;
    const pick = prompt(t('sdk.files.actions', { name: x.name, first: choices, rename: word('Rename'), delete: word('Delete') }), first)?.trim().toLowerCase();
    if (!pick) return;
    if (x.dir && provider.downloadFolders && is('Download', pick)) return download(full, x);
    if (is('Open', pick) || is('Download', pick)) return x.dir ? go(full) : download(full, x);
    if (is('Rename', pick)) { const n = prompt(t('sdk.files.newName'), x.name); if (n && n !== x.name) run(() => provider.rename(full, join(parent(full) ?? cwd, n)), t('sdk.files.renamed', { name: n })); }
    if (is('Delete', pick) && confirm(t(x.dir ? 'sdk.files.deleteDirConfirm' : 'sdk.files.deleteConfirm', { name: x.name }))) run(() => provider.remove(full, x.dir), t('sdk.files.deleted', { name: x.name }));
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
  async function uploadFiles(files) {
    for (const f of files) {
      try { await provider.upload(join(cwd, f.name), f, (n) => setStatus(t('sdk.files.uploading', { name: f.name, pct: pct(n, f.size) }))); setStatus(t('sdk.files.uploaded', { name: f.name })); }
      catch (e) { setStatus(`${f.name}: ${e.message}`, true); return; }
    }
    go(cwd, true);
  }
  root.addEventListener('dragover', (e) => { e.preventDefault(); root.classList.add('drop'); });
  root.addEventListener('dragleave', () => root.classList.remove('drop'));
  root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); uploadFiles([...e.dataTransfer.files]); });

  go(cwd);
  return { go, dispose: () => root.remove(), focus: () => list.querySelector('.fb-row[tabindex]')?.focus() };
}
