// Generic file browser for any plugin that can list and move files (SFTP today; UU and RustDesk
// file transfer could plug in the same way). The plugin supplies a provider:
//   { home, list(path) -> [{name,size,mtime,dir,link}], download(path, onProgress) -> Blob,
//     upload(dirPath, File, onProgress), mkdir(path), rename(from, to), remove(path, isDir) }
// Works with touch (tap to open, long-press menu via the ⋯ button) and drag-and-drop uploads.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const k of kids.flat()) if (k != null && k !== false) e.append(k); return e; };
const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;
const parent = (p) => (p === '/' ? '/' : p.replace(/\/[^/]+\/?$/, '') || '/');
const size = (n) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : n < 1 << 30 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const date = (t) => (t ? new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function createFileBrowser(container, provider, { title = '' } = {}) {
  let cwd = provider.home || '/', entries = [], showHidden = false, sortBy = 'name';
  const crumbs = el('div', { className: 'fb-crumbs' });
  const list = el('div', { className: 'fb-list', role: 'list' });
  const status = el('div', { className: 'fb-status' });
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true, onchange: () => { uploadFiles([...fileInput.files]); fileInput.value = ''; } });
  const tool = (label, fn, cls = '') => el('button', { type: 'button', className: 'btn sm ' + cls, textContent: label, onclick: fn });
  const bar = el('div', { className: 'fb-bar' },
    tool('↑', () => go(parent(cwd)), 'ghost'), crumbs,
    el('div', { className: 'fb-tools' },
      tool('Refresh', () => go(cwd), 'ghost'),
      tool(showHidden ? 'Hide dotfiles' : 'Show dotfiles', (e) => { showHidden = !showHidden; e.target.textContent = showHidden ? 'Hide dotfiles' : 'Show dotfiles'; render(); }, 'ghost'),
      tool('New folder', async () => { const n = prompt('Folder name'); if (n) await run(() => provider.mkdir(join(cwd, n)), `Created ${n}`); }),
      tool('Upload', () => fileInput.click(), 'primary')));
  const root = el('div', { className: 'fb' }, bar, list, status, fileInput);
  container.append(root);

  const setStatus = (t, bad = false) => { status.textContent = t || ''; status.className = 'fb-status' + (bad ? ' bad' : '') + (t ? ' on' : ''); };
  async function run(fn, ok) { try { await fn(); if (ok) setStatus(ok); await go(cwd, true); } catch (e) { setStatus(e.message, true); } }

  async function go(path, keepStatus) {
    if (!keepStatus) setStatus('Loading…');
    try { entries = await provider.list(path); cwd = path; render(); if (!keepStatus) setStatus(''); }
    catch (e) { setStatus(`${path}: ${e.message}`, true); }
  }
  function render() {
    crumbs.replaceChildren();
    const parts = cwd.split('/').filter(Boolean);
    crumbs.append(el('button', { type: 'button', textContent: '/', onclick: () => go('/') }));
    parts.forEach((name, i) => crumbs.append(el('span', { textContent: '›' }), el('button', { type: 'button', textContent: name, onclick: () => go('/' + parts.slice(0, i + 1).join('/')) })));
    crumbs.scrollLeft = crumbs.scrollWidth;
    const shown = entries.filter((x) => showHidden || !x.name.startsWith('.'))
      .sort((a, b) => (b.dir - a.dir) || (sortBy === 'mtime' ? b.mtime - a.mtime : sortBy === 'size' ? b.size - a.size : a.name.localeCompare(b.name, undefined, { numeric: true })));
    list.replaceChildren(
      el('div', { className: 'fb-row fb-head' },
        ...[['name', 'Name'], ['size', 'Size'], ['mtime', 'Modified']].map(([k, l]) => el('button', { type: 'button', className: 'fb-' + k + (sortBy === k ? ' on' : ''), textContent: l, onclick: () => { sortBy = k; render(); } })), el('span')),
      ...(shown.length ? shown.map(row) : [el('div', { className: 'fb-empty', textContent: 'Empty folder. Drop files here to upload.' })]));
  }
  function row(x) {
    const full = join(cwd, x.name);
    const open = () => (x.dir ? go(full) : download(full, x));
    const menu = el('button', { type: 'button', className: 'fb-more', textContent: '⋯', title: 'More', onclick: (e) => { e.stopPropagation(); actions(x, full); } });
    return el('div', { className: 'fb-row' + (x.dir ? ' dir' : ''), role: 'listitem', tabIndex: 0, ondblclick: open, onkeydown: (e) => { if (e.key === 'Enter') open(); },
      onclick: (e) => { if (matchMedia('(pointer: coarse)').matches) open(); } },
    el('span', { className: 'fb-name' }, el('i', { className: x.dir ? 'ic-dir' : 'ic-file' }), el('span', { textContent: x.name + (x.link ? ' →' : '') })),
    el('span', { className: 'fb-size', textContent: x.dir ? '' : size(x.size) }),
    el('span', { className: 'fb-mtime', textContent: date(x.mtime) }), menu);
  }
  function actions(x, full) {
    const pick = prompt(`${x.name}\n\nType: ${x.dir ? 'open' : 'download'}, rename, or delete`, x.dir ? 'open' : 'download');
    if (!pick) return;
    if (/^(open|download)$/i.test(pick)) return x.dir ? go(full) : download(full, x);
    if (/^rename$/i.test(pick)) { const n = prompt('New name', x.name); if (n && n !== x.name) run(() => provider.rename(full, join(cwd, n)), `Renamed to ${n}`); }
    if (/^delete$/i.test(pick) && confirm(`Delete ${x.name}${x.dir ? ' (must be empty)' : ''}?`)) run(() => provider.remove(full, x.dir), `Deleted ${x.name}`);
  }
  async function download(full, x) {
    try {
      const blob = await provider.download(full, (n) => setStatus(`Downloading ${x.name}… ${Math.round((n / Math.max(1, x.size)) * 100)}%`));
      const url = URL.createObjectURL(blob);
      el('a', { href: url, download: x.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000); // the file only lives in memory
      setStatus(`Downloaded ${x.name}`);
    } catch (e) { setStatus(e.message, true); }
  }
  async function uploadFiles(files) {
    for (const f of files) {
      try { await provider.upload(join(cwd, f.name), f, (n) => setStatus(`Uploading ${f.name}… ${Math.round((n / Math.max(1, f.size)) * 100)}%`)); setStatus(`Uploaded ${f.name}`); }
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
