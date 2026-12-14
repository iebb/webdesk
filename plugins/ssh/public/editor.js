// Code editor with git for SSH hosts. Vanilla DOM + vendored CodeMirror 5 (classic scripts).
// Talks the JSON protocol documented at the top of ../editor.js over /ws/session/...?mode=editor.
import { keepAlive } from '/sdk/keepalive.js';
import { handlePrompt } from '/sdk/prompts.js';
// `t` is used for tabs throughout this file, so the translator is imported as `tr`.
import { t as tr, register } from '/i18n/index.js';
import strings from './i18n.js';
register('ssh', strings);

const BASE = new URL('./', import.meta.url).href;
const V = BASE + 'vendor/codemirror/';
const SCRIPTS = [
  'lib/codemirror.js', 'addon/mode/simple.js', 'addon/search/searchcursor.js', 'addon/dialog/dialog.js', 'addon/search/search.js',
  'addon/edit/matchbrackets.js', 'addon/edit/closebrackets.js', 'addon/selection/active-line.js',
  'mode/xml/xml.js', 'mode/javascript/javascript.js', 'mode/css/css.js', 'mode/htmlmixed/htmlmixed.js', 'mode/markdown/markdown.js',
  'mode/python/python.js', 'mode/go/go.js', 'mode/rust/rust.js', 'mode/shell/shell.js', 'mode/yaml/yaml.js', 'mode/sql/sql.js',
  'mode/dockerfile/dockerfile.js', 'mode/toml/toml.js', 'mode/clike/clike.js', 'mode/diff/diff.js',
].map((f) => V + f);
const STYLES = [V + 'lib/codemirror.css', V + 'addon/dialog/dialog.css', BASE + 'editor.css'];

// ---------------- small DOM helpers ----------------
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const ICONS = {
  menu: 'M4 6h16M4 12h16M4 18h16', refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7', up: 'M12 19V5M6 11l6-6 6 6',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3', x: 'M6 6l12 12M18 6 6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  more: 'M6 12h.01M12 12h.01M18 12h.01', file: 'M13 3H6v18h12V8zM13 3v5h5', folder: 'M3 6.5h6l2 2h10V19H3z',
  newfile: 'M13 3H6v18h12V8zM13 3v5h5M12 11v6M9 14h6', newdir: 'M3 6.5h6l2 2h10V19H3zM12 11v6M9 14h6',
  branch: 'M7 4v11M7 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 9c0 5-10 3-10 6',
  pull: 'M12 4v12M6 11l6 6 6-6M5 20h14', push: 'M12 20V8M6 13l6-6 6 6M5 4h14', fetch: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  open: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', quick: 'M4 6h16M4 12h10M4 18h6', files: 'M13 3H6v18h12V8zM13 3v5h5', git: 'M7 4v11M7 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM17 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 9c0 5-10 3-10 6',
  clone: 'M8 8h12v12H8zM4 16V4h12',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ed-i'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name] || ''); s.append(p);
  return s;
}
const ibtn = (name, title, fn, cls = '') => el('button', { type: 'button', class: 'ed-ib ' + cls, title, 'aria-label': title, onclick: fn }, icon(name));
const btn = (label, fn, cls = '', ic) => el('button', { type: 'button', class: 'btn sm ' + cls, onclick: fn }, ic && icon(ic), el('span', { textContent: label }));

const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;
const dirname = (x) => (x === '/' ? '/' : x.replace(/\/[^/]*\/?$/, '') || '/');
const basename = (x) => x.replace(/\/+$/, '').split('/').pop() || '/';
const repoName = (u) => (/([^/:]+?)(\.git)?\/?$/.exec(u) || [])[1] || '';
const REF = /^[A-Za-z0-9._/-]+$/;
const ltr = (x) => `\u200E${x}\u200E`; // keeps ~ and / in place inside the direction:rtl ellipsis boxes

// ---------------- languages ----------------
const LANGS = [
  [/\.(m?js|cjs|jsx)$/i, 'javascript', 'JavaScript'],
  [/\.(ts|tsx|mts|cts)$/i, { name: 'javascript', typescript: true }, 'TypeScript'],
  [/\.(json|jsonc|json5|webmanifest|map)$|^\.(babelrc|eslintrc|prettierrc)$/i, { name: 'javascript', json: true }, 'JSON'],
  [/\.(py|pyw|pyi)$|^(SConstruct|SConscript)$/i, 'python', 'Python'],
  [/\.go$/i, 'go', 'Go'], [/\.rs$/i, 'rust', 'Rust'],
  [/\.(sh|bash|zsh|ksh|bats)$|^\.?(bashrc|zshrc|profile|bash_profile|bash_aliases|zprofile|envrc)$|^PKGBUILD$/i, 'shell', 'Shell'],
  [/\.(ya?ml)$|^\.clang-format$/i, 'yaml', 'YAML'], [/\.(md|markdown|mdx)$/i, 'markdown', 'Markdown'],
  [/\.css$/i, 'css', 'CSS'], [/\.scss$/i, 'text/x-scss', 'SCSS'], [/\.less$/i, 'text/x-less', 'Less'],
  [/\.(html?|vue|svelte)$/i, 'htmlmixed', 'HTML'], [/\.(xml|svg|xsd|xsl|xslt|plist|csproj|props)$/i, 'xml', 'XML'],
  [/\.sql$/i, 'text/x-sql', 'SQL'], [/^(Dockerfile|Containerfile)(\..+)?$|\.dockerfile$/i, 'dockerfile', 'Dockerfile'],
  [/\.toml$|^Cargo\.lock$|^Pipfile$/i, 'toml', 'TOML'],
  [/\.(c|h)$/i, 'text/x-csrc', 'C'], [/\.(cc|cpp|cxx|hpp|hh|hxx|ino)$/i, 'text/x-c++src', 'C++'], [/\.java$/i, 'text/x-java', 'Java'],
  [/\.cs$/i, 'text/x-csharp', 'C#'], [/\.(kt|kts)$/i, 'text/x-kotlin', 'Kotlin'], [/\.scala$/i, 'text/x-scala', 'Scala'],
  [/\.(m|mm)$/i, 'text/x-objectivec', 'Objective-C'], [/\.(diff|patch)$/i, 'diff', 'Diff'],
];
const langFor = (name) => { for (const [re, mode, label] of LANGS) if (re.test(name)) return { mode, label }; return { mode: null, label: tr('ssh.ed.plainText') }; };

function detectIndent(text) {
  let tabs = 0, two = 0, four = 0, n = 0;
  for (const line of text.split('\n', 1000)) {
    if (line[0] === '\t') { tabs++; continue; }
    const m = /^( +)\S/.exec(line); if (!m) continue;
    n = m[1].length; if (n % 4 === 0) four++; else if (n % 2 === 0) two++;
  }
  if (tabs > two + four) return { tabs: true, unit: 4 };
  return { tabs: false, unit: two ? 2 : four ? 4 : 2 };
}

// ---------------- assets (classic scripts, loaded once per page) ----------------
let assets = null;
function loadAssets() {
  const have = new Set([...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href));
  for (const href of STYLES) if (!have.has(href)) document.head.append(el('link', { rel: 'stylesheet', href }));
  if (window.CodeMirror?.modes?.diff) return Promise.resolve(window.CodeMirror);
  if (!assets) {
    assets = new Promise((resolve, reject) => {
      let left = SCRIPTS.length;
      for (const src of SCRIPTS) {
        const s = document.createElement('script');
        s.src = src; s.async = false; // execute in order
        s.onload = () => { if (--left === 0) resolve(window.CodeMirror); };
        s.onerror = () => { assets = null; reject(new Error(tr('ssh.ed.loadFailed'))); };
        document.head.append(s);
      }
    });
  }
  return assets;
}

// ---------------- viewer ----------------
export async function mount(container, { wsUrl, viewerConfig = {}, device = {}, publicMode, onStatus = () => {}, onClose = () => {} }) {
  publicMode = !!(publicMode ?? viewerConfig.publicMode);
  // Remember the tree root and recent files per connection, but never on a shared computer.
  const storeKey = 'webdesk.editor:' + (() => { try { return new URL(wsUrl).pathname; } catch { return String(wsUrl); } })();
  const store = {
    get() { if (publicMode) return {}; try { return JSON.parse(localStorage.getItem(storeKey)) || {}; } catch { return {}; } },
    set(patch) { if (publicMode) return; try { localStorage.setItem(storeKey, JSON.stringify({ ...store.get(), ...patch })); } catch {} },
  };

  onStatus(tr('ssh.ed.connecting'));
  const cmReady = loadAssets();
  cmReady.catch(() => {});
  const ws = new WebSocket(wsUrl + '?mode=editor');
  keepAlive(ws);
  let disposed = false, nextId = 1, ui = null;
  const pending = new Map();
  const request = (op, args = {}, onProgress) => new Promise((resolve, reject) => {
    if (ws.readyState !== 1) return reject(new Error(tr('ssh.disconnectedErr')));
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    ws.send(JSON.stringify({ id, op, ...args }));
  });
  ws.onmessage = async (e) => {
    if (typeof e.data !== 'string') return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (handlePrompt(container, ws, m, { onWait: onStatus })) { onStatus(''); return; }
    if (m.t === 'ready') {
      try { const CM = await cmReady; if (disposed) return; ui = buildUI(CM, m.home || '/'); onStatus(''); }
      catch (err) { onClose(err.message); }
      return;
    }
    if (m.t === 'error') { onClose(m.message); return; }
    const p = pending.get(m.id); if (!p) return;
    if (m.progress != null) { p.onProgress?.(m.progress); return; }
    pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error), { conflict: !!m.conflict, mtime: m.mtime }));
    else p.resolve(m);
  };
  ws.onclose = () => {
    for (const p of pending.values()) p.reject(new Error(tr('ssh.disconnectedErr')));
    pending.clear();
    if (!disposed) onClose(ui?.dirtyCount() ? tr('ssh.ed.disconnectedUnsaved') : tr('ssh.disconnected'));
  };
  const onBeforeUnload = (e) => { if (ui?.dirtyCount()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);

  return {
    focus: () => ui?.focus(),
    hasUnsavedChanges: () => !!ui?.dirtyCount(),
    dispose() {
      disposed = true;
      window.removeEventListener('beforeunload', onBeforeUnload);
      try { ws.close(); } catch {}
      ui?.dispose();
      container.querySelectorAll('.termcard').forEach((x) => x.remove());
    },
  };

  function buildUI(CodeMirror, home) {
    const saved = store.get();
    let treeRoot = typeof saved.root === 'string' && saved.root.startsWith('/') ? saved.root : home;
    let recent = Array.isArray(saved.recent) ? saved.recent.filter((x) => typeof x === 'string').slice(0, 30) : [];
    const tabs = []; let active = null;
    const dirs = new Map(); // path -> entries[] | Error
    let expanded = new Set([treeRoot]);
    let repo = null, git = null, branches = null, log = [], gitBusy = false, gitTimer = null, sidePane = 'files';
    let gitMarks = new Map();
    const rootCache = new Map();
    const tilde = (x) => (home !== '/' && (x === home || x.startsWith(home + '/')) ? '~' + x.slice(home.length) : x);
    const coarse = matchMedia('(pointer: coarse)').matches;
    const phone = matchMedia('(max-width: 560px)');

    // ---------- skeleton ----------
    const pathInput = el('input', { class: 'ed-input ed-path', value: tilde(treeRoot), spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': tr('ssh.ed.folder'),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); setRoot(untilde(pathInput.value.trim())); } } });
    const tree = el('div', { class: 'ed-tree', role: 'tree' });
    const filesPane = el('div', { class: 'ed-pane' },
      el('div', { class: 'ed-pathbar' },
        el('div', { class: 'ed-group ed-grow' }, ibtn('up', tr('ssh.ed.parent'), () => setRoot(dirname(treeRoot))), pathInput),
        el('div', { class: 'ed-group' }, ibtn('newfile', tr('ssh.ed.newFile'), () => newEntry(treeRoot, false)), ibtn('newdir', tr('ssh.ed.newFolder'), () => newEntry(treeRoot, true)), ibtn('refresh', tr('ssh.ed.refresh'), () => refreshTree()))),
      tree);
    const gitPane = el('div', { class: 'ed-pane ed-git', hidden: true });
    const gitBadge = el('span', { class: 'ed-badge', hidden: true });
    const sideBtn = (name, label, ic) => el('button', { type: 'button', class: 'ed-stab', role: 'tab', 'data-pane': name, onclick: () => showPane(name) }, icon(ic), el('span', { textContent: label }), name === 'git' ? gitBadge : null);
    const side = el('aside', { class: 'ed-side' },
      el('div', { class: 'ed-stabs', role: 'tablist' }, sideBtn('files', tr('ssh.ed.files'), 'files'), sideBtn('git', tr('ssh.ed.git'), 'git'), ibtn('x', tr('ssh.ed.closePanel'), () => drawer(false), 'ed-drawer-x')),
      filesPane, gitPane);
    const scrim = el('div', { class: 'ed-scrim', onclick: () => drawer(false) });
    const tabstrip = el('div', { class: 'ed-tabstrip', role: 'tablist' });
    const tabbar = el('div', { class: 'ed-tabs' },
      ibtn('menu', tr('ssh.ed.filesAndGit'), () => drawer(true), 'ed-drawer-btn'),
      tabstrip,
      el('div', { class: 'ed-group ed-tabacts' },
        ibtn('quick', tr('ssh.ed.quickOpenKey'), () => quickOpen()),
        ibtn('search', tr('ssh.ed.findKey'), () => { if (active) { cm.focus(); cm.execCommand('find'); } }),
        ibtn('save', tr('ssh.ed.saveKey'), () => save())));
    const host = el('div', { class: 'ed-host' });
    const welcome = el('div', { class: 'ed-welcome' },
      el('div', { class: 'ed-welcome-card' },
        el('b', { textContent: tr('ssh.ed.noFile') }),
        el('p', { textContent: tr('ssh.ed.pickFile') }),
        el('div', { class: 'ed-keys' },
          el('span', {}, el('kbd', { textContent: 'Ctrl' }), '+', el('kbd', { textContent: 'P' }), ' ' + tr('ssh.ed.quickOpen')),
          el('span', {}, el('kbd', { textContent: 'Ctrl' }), '+', el('kbd', { textContent: 'S' }), ' ' + tr('ssh.ed.save')),
          el('span', {}, el('kbd', { textContent: 'Ctrl' }), '+', el('kbd', { textContent: 'F' }), ' ' + tr('ssh.ed.find'))),
        el('div', { class: 'ed-group' }, btn(tr('ssh.ed.browse'), () => { showPane('files'); drawer(true); }, 'ed-phone-only'), btn(tr('ssh.ed.quickOpen'), () => quickOpen()))));
    const st = {
      path: el('span', { class: 'ed-st-path' }),
      branch: el('button', { type: 'button', class: 'ed-st-branch', hidden: true, onclick: () => { showPane('git'); drawer(true); } }),
      pos: el('span', { class: 'ed-st-pos' }), lang: el('span', { class: 'ed-st-lang' }), save: el('span', { class: 'ed-st-save' }),
    };
    const status = el('div', { class: 'ed-status' }, st.path, st.branch, st.pos, st.lang, st.save);
    const main = el('div', { class: 'ed-main' }, tabbar, el('div', { class: 'ed-body' }, host, welcome), status);
    const toasts = el('div', { class: 'ed-toasts', 'aria-live': 'polite' });
    const root = el('div', { class: 'ed-root' }, side, scrim, main, toasts);
    container.append(root);

    const blank = CodeMirror.Doc('');
    const cm = CodeMirror(host, {
      value: blank, theme: 'webdesk', lineNumbers: true, matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true,
      indentUnit: 2, tabSize: 4, readOnly: 'nocursor', inputStyle: coarse ? 'contenteditable' : 'textarea', spellcheck: false, autocorrect: false, autocapitalize: false,
      extraKeys: {
        'Ctrl-S': () => save(), 'Cmd-S': () => save(), 'Ctrl-P': () => quickOpen(), 'Cmd-P': () => quickOpen(),
        Tab: (c) => (c.somethingSelected() ? c.indentSelection('add') : c.replaceSelection(c.getOption('indentWithTabs') ? '\t' : ' '.repeat(c.getOption('indentUnit')), 'end')),
        'Shift-Tab': 'indentLess', Esc: () => {},
      },
    });
    cm.on('cursorActivity', () => updateStatus());
    const ro = new ResizeObserver(() => cm.refresh()); ro.observe(host);
    // Ctrl/Cmd+S and +P anywhere in the editor (tree, git panel), not only inside CodeMirror.
    root.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); save(); } else if (k === 'p') { e.preventDefault(); quickOpen(); }
    });

    const untilde = (x) => (x === '~' ? home : x.startsWith('~/') ? join(home, x.slice(2)) : x);

    // ---------- toasts, dialogs, menus ----------
    function toast(text, bad = false) {
      const t = el('div', { class: 'ed-toast' + (bad ? ' ed-bad' : ''), textContent: text, onclick: () => t.remove() });
      toasts.append(t);
      setTimeout(() => t.remove(), bad ? 8000 : 3000);
    }
    function modal(title, body, buttons, onOpen) {
      return new Promise((resolve) => {
        const d = el('dialog', { class: 'ed-dialog' });
        const done = (v) => { try { d.close(); } catch {} d.remove(); resolve(v); };
        d.append(el('h2', { textContent: title }), ...body,
          el('div', { class: 'ed-dlg-buttons ed-group' }, ...buttons.map(([label, v, cls]) => el('button', { type: 'button', class: 'btn sm ' + (cls || ''), textContent: label, onclick: () => done(v) }))));
        d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
        root.append(d); d.showModal(); onOpen?.(d, done);
      });
    }
    const confirmBox = (title, text, okLabel, danger) => modal(title, [el('p', { class: 'ed-dlg-text', textContent: text })], [[tr('ssh.ed.cancel'), false], [okLabel, true, danger ? 'ed-danger' : 'primary']]);
    function ask(title, label, value = '', selectStem = true) {
      const input = el('input', { class: 'ed-input', value, spellcheck: false, autocapitalize: 'off', autocomplete: 'off' });
      return modal(title, [el('label', { class: 'ed-field' }, el('span', { textContent: label }), input)], [[tr('ssh.ed.cancel'), null], [tr('ssh.ed.ok'), 'ok', 'primary']], (d, done) => {
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done('ok'); } });
        input.focus();
        const dot = value.lastIndexOf('.');
        input.setSelectionRange(0, selectStem && dot > 0 ? dot : value.length);
      }).then((v) => (v === 'ok' && input.value.trim() ? input.value.trim() : null));
    }
    let openMenu = null;
    const closeMenu = () => { openMenu?.remove(); openMenu = null; document.removeEventListener('pointerdown', outside, true); };
    const outside = (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); };
    function menu(e, items) {
      e.preventDefault(); e.stopPropagation();
      closeMenu();
      const m = el('div', { class: 'ed-menu', role: 'menu' }, ...items.filter(Boolean).map(([label, fn, cls]) => (label === '-' ? el('div', { class: 'ed-menu-sep' })
        : el('button', { type: 'button', class: 'ed-menu-item ' + (cls || ''), role: 'menuitem', textContent: label, onclick: () => { closeMenu(); fn(); } }))));
      root.append(m); openMenu = m;
      const r = root.getBoundingClientRect();
      const a = e.currentTarget?.getBoundingClientRect?.();
      let x = (e.clientX || e.clientY ? e.clientX : a?.left ?? 0) - r.left, y = (e.clientX || e.clientY ? e.clientY : a?.bottom ?? 0) - r.top;
      x = Math.max(4, Math.min(x, r.width - m.offsetWidth - 4)); y = Math.max(4, Math.min(y, r.height - m.offsetHeight - 4));
      m.style.left = x + 'px'; m.style.top = y + 'px';
      m.querySelector('button')?.focus();
      m.addEventListener('keydown', (k) => { if (k.key === 'Escape') closeMenu(); });
      setTimeout(() => document.addEventListener('pointerdown', outside, true));
    }
    function drawer(open) { root.classList.toggle('ed-drawer-open', !!open); }

    // ---------- tabs ----------
    const isDirty = (t) => !t.readOnly && !t.doc.isClean(t.gen);
    const dirtyCount = () => tabs.filter(isDirty).length;
    function makeTab({ key, path, name, text, mode, label, readOnly = false, mtime = null, kind = 'file' }) {
      const doc = CodeMirror.Doc(text, mode, 0, /\r\n/.test(text) ? '\r\n' : null);
      const t = { key, path, name, doc, mode, label, readOnly, mtime, kind, gen: doc.changeGeneration(), ind: kind === 'file' ? detectIndent(text) : null, wasDirty: false, saving: false, conflict: false };
      doc.on('change', () => { const d = isDirty(t); if (d !== t.wasDirty) { t.wasDirty = d; renderTabs(); } updateStatus(); });
      return t;
    }
    function activate(t) {
      active = t || null;
      welcome.hidden = !!active;
      if (active) {
        cm.swapDoc(active.doc);
        cm.setOption('readOnly', active.readOnly);
        cm.setOption('indentWithTabs', !!active.ind?.tabs);
        cm.setOption('indentUnit', active.ind?.unit || 2);
        if (active.kind === 'file') addRecent(active.path);
      } else { cm.swapDoc(blank); cm.setOption('readOnly', 'nocursor'); }
      renderTabs(); updateStatus(); markCurrentRow();
      requestAnimationFrame(() => { cm.refresh(); if (active && !coarse) cm.focus(); });
      updateRepo();
    }
    function renderTabs() {
      const counts = {}; for (const t of tabs) counts[t.name] = (counts[t.name] || 0) + 1;
      tabstrip.replaceChildren(...tabs.map((t) => {
        const tab = el('div', { class: 'ed-tab' + (t === active ? ' ed-active' : '') + (isDirty(t) ? ' ed-dirty' : '') + (t.kind === 'diff' ? ' ed-difftab' : ''), role: 'tab', title: tilde(t.path),
          'aria-selected': String(t === active), onclick: () => activate(t), onauxclick: (e) => { if (e.button === 1) closeTab(t); } },
        el('span', { class: 'ed-tab-name', textContent: t.name }),
        counts[t.name] > 1 ? el('span', { class: 'ed-tab-dir', textContent: basename(dirname(t.path)) }) : null,
        el('button', { type: 'button', class: 'ed-tab-x', title: tr('ssh.ed.close'), 'aria-label': tr('ssh.ed.closeName', { name: t.name }), onclick: (e) => { e.stopPropagation(); closeTab(t); } }));
        return tab;
      }));
      tabstrip.querySelector('.ed-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    async function closeTab(t) {
      if (isDirty(t)) {
        const v = await modal(tr('ssh.ed.unsavedTitle'), [el('p', { class: 'ed-dlg-text', textContent: tr('ssh.ed.saveBefore', { name: t.name }) })],
          [[tr('ssh.ed.cancel'), null], [tr('ssh.ed.dontSave'), 'discard', 'ed-danger'], [tr('ssh.ed.save'), 'save', 'primary']]);
        if (!v) return;
        if (v === 'save' && !(await save(t))) return;
      }
      const i = tabs.indexOf(t); if (i < 0) return;
      tabs.splice(i, 1);
      if (active === t) activate(tabs[i] || tabs[i - 1] || null); else renderTabs();
    }
    function addRecent(p) { recent = [p, ...recent.filter((x) => x !== p)].slice(0, 30); store.set({ recent }); }

    async function openFile(p) {
      const find = () => tabs.find((t) => t.kind === 'file' && t.path === p);
      let t = find();
      if (!t) {
        let r;
        try { r = await request('read', { path: p }); } catch (e) { toast(`${basename(p)}: ${e.message}`, true); return null; }
        t = find();
        if (!t) {
          const { mode, label } = langFor(basename(p));
          t = makeTab({ key: 'f:' + p, path: p, name: basename(p), text: r.content, mode, label, mtime: r.mtime });
          tabs.push(t);
        }
      }
      activate(t);
      if (phone.matches) drawer(false);
      return t;
    }
    async function reloadTab(t, quiet) {
      try {
        const r = await request('read', { path: t.path });
        const cur = t.doc.getCursor(), scroll = t === active ? cm.getScrollInfo() : null;
        t.doc.setValue(r.content); t.doc.setCursor(cur);
        if (scroll) cm.scrollTo(scroll.left, scroll.top);
        t.mtime = r.mtime; t.gen = t.doc.changeGeneration(); t.conflict = false; t.wasDirty = false;
        renderTabs(); updateStatus();
        if (!quiet) toast(tr('ssh.ed.reloaded', { name: t.name }));
      } catch (e) { toast(`${t.name}: ${e.message}`, true); }
    }
    async function save(t = active, force = false) {
      if (!t || t.readOnly || t.saving) return false;
      const gen = t.doc.changeGeneration(), content = t.doc.getValue();
      t.saving = true; updateStatus();
      try {
        const r = await request('write', { path: t.path, content, ...(force || t.mtime == null ? {} : { expectMtime: t.mtime }) });
        t.saving = false; t.mtime = r.mtime; t.gen = gen; t.conflict = false; t.wasDirty = isDirty(t);
        renderTabs(); updateStatus(); scheduleGit();
        return true;
      } catch (e) {
        t.saving = false; updateStatus();
        if (e.conflict) { t.conflict = true; updateStatus(); return resolveConflict(t, e); }
        toast(tr('ssh.ed.saveFailed', { msg: e.message }), true);
        return false;
      }
    }
    async function resolveConflict(t, e) {
      const v = await modal(tr('ssh.ed.conflictTitle'), [
        el('p', { class: 'ed-dlg-text', textContent: tr(e.mtime == null ? 'ssh.ed.conflictDeleted' : 'ssh.ed.conflictChanged', { path: tilde(t.path) }) }),
        el('p', { class: 'ed-dlg-text ed-muted', textContent: tr('ssh.ed.conflictHelp') }),
      ], [[tr('ssh.ed.keepEditing'), null], [tr('ssh.ed.reload'), 'reload', e.mtime == null ? null : 'ed-danger'], [tr('ssh.ed.overwrite'), 'overwrite', 'primary']]);
      if (v === 'overwrite') return save(t, true);
      if (v === 'reload' && e.mtime != null) await reloadTab(t);
      cm.focus();
      return false;
    }
    // After git changes the worktree, reload tabs that have no unsaved edits.
    async function reloadCleanTabs() {
      for (const t of tabs.filter((x) => x.kind === 'file' && !isDirty(x))) {
        try { const s = await request('stat', { path: t.path }); if (s.mtime !== t.mtime) await reloadTab(t, true); } catch {}
      }
    }

    // ---------- status bar ----------
    function updateStatus() {
      if (!active) { st.path.textContent = ltr(tilde(treeRoot)); st.pos.textContent = ''; st.lang.textContent = ''; st.save.textContent = ''; st.save.className = 'ed-st-save'; }
      else {
        st.path.textContent = ltr(tilde(active.path)); st.path.title = active.path;
        const c = cm.getCursor(); st.pos.textContent = tr('ssh.ed.pos', { line: c.line + 1, col: c.ch + 1 });
        st.lang.textContent = active.label + (active.ind ? ` · ${active.ind.tabs ? tr('ssh.ed.tabs') : tr('ssh.ed.spaces', { n: active.ind.unit })}` : '');
        const [txt, cls] = active.readOnly ? [tr('ssh.ed.readOnly'), ''] : active.saving ? [tr('ssh.ed.saving'), 'ed-busy'] : active.conflict ? [tr('ssh.ed.conflict'), 'ed-bad'] : isDirty(active) ? [tr('ssh.ed.unsaved'), 'ed-warn'] : [tr('ssh.ed.saved'), 'ed-ok'];
        st.save.textContent = txt; st.save.className = 'ed-st-save ' + cls;
      }
      if (git && !git.error && repo) {
        st.branch.hidden = false;
        st.branch.replaceChildren(...[icon('branch'), el('span', { textContent: git.branch || (git.oid ? git.oid.slice(0, 7) : tr('ssh.ed.detached')) }),
          git.ahead ? el('span', { class: 'ed-ab', textContent: `↑${git.ahead}` }) : null, git.behind ? el('span', { class: 'ed-ab', textContent: `↓${git.behind}` }) : null].filter(Boolean));
      } else st.branch.hidden = true;
    }

    // ---------- file tree ----------
    async function loadDir(p, force) {
      if (!force && dirs.has(p) && !(dirs.get(p) instanceof Error)) return dirs.get(p);
      try {
        const r = await request('list', { path: p });
        const list = r.entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        dirs.set(p, list); return list;
      } catch (e) { dirs.set(p, e); throw e; }
    }
    function renderTree() {
      const frag = document.createDocumentFragment();
      const note = (text, depth, bad) => el('div', { class: 'ed-row ed-note' + (bad ? ' ed-bad' : ''), style: `padding-left:${22 + depth * 14}px`, textContent: text });
      const walk = (dir, depth) => {
        const list = dirs.get(dir);
        if (!list) return frag.append(note(tr('ssh.ed.loading'), depth));
        if (list instanceof Error) return frag.append(note(list.message, depth, true));
        if (!list.length) return frag.append(note(tr('ssh.ed.empty'), depth));
        for (const x of list) {
          const full = join(dir, x.name);
          frag.append(treeRow(x, full, depth));
          if (x.dir && expanded.has(full)) walk(full, depth + 1);
        }
      };
      walk(treeRoot, 0);
      tree.replaceChildren(frag);
      markCurrentRow();
    }
    function treeRow(x, full, depth) {
      const mark = gitMarks.get(full);
      const open = () => (x.dir ? toggleDir(full) : openFile(full));
      const row = el('div', {
        class: 'ed-row' + (x.dir ? ' ed-dir' : '') + (x.dir && expanded.has(full) ? ' ed-open' : '') + (x.name.startsWith('.') ? ' ed-dot' : '') + (mark ? ' ed-g-' + mark.cls : ''),
        role: 'treeitem', tabIndex: 0, title: tilde(full), style: `padding-left:${4 + depth * 14}px`,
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
      for (const r of tree.querySelectorAll('.ed-current')) r.classList.remove('ed-current');
      if (active?.kind === 'file') for (const r of tree.querySelectorAll('.ed-row')) if (r.dataset.path === active.path) r.classList.add('ed-current');
    }
    async function toggleDir(p) {
      if (expanded.has(p)) { expanded.delete(p); renderTree(); return; }
      expanded.add(p);
      if (!dirs.has(p) || dirs.get(p) instanceof Error) { dirs.delete(p); renderTree(); await loadDir(p).catch(() => {}); }
      renderTree();
    }
    async function refreshTree() {
      const want = [...dirs.keys()].filter((d) => d === treeRoot || expanded.has(d));
      dirs.clear();
      await Promise.all(want.map((d) => loadDir(d).catch(() => {})));
      renderTree();
      rootCache.clear(); updateRepo(true);
    }
    async function setRoot(p) {
      if (!p || !p.startsWith('/')) { toast(tr('ssh.ed.absPath'), true); pathInput.value = tilde(treeRoot); return; }
      p = p.length > 1 ? p.replace(/\/+$/, '') : p;
      try { await loadDir(p, true); } catch (e) { toast(`${p}: ${e.message}`, true); pathInput.value = tilde(treeRoot); return; }
      treeRoot = p; expanded = new Set([p]); pathInput.value = tilde(p);
      store.set({ root: p });
      renderTree(); updateStatus(); updateRepo();
    }
    async function newEntry(dir, isDir) {
      const name = await ask(tr(isDir ? 'ssh.ed.newFolder' : 'ssh.ed.newFile'), tr('ssh.ed.inDir', { dir: tilde(dir) }), '', false);
      if (!name) return;
      if (name.includes('\0') || name === '.' || name === '..') return toast(tr('ssh.ed.badName'), true);
      const p = join(dir, name);
      try { await request(isDir ? 'mkdir' : 'create', { path: p }); } catch (e) { return toast(`${name}: ${e.message}`, true); }
      expanded.add(dir); await loadDir(dir, true).catch(() => {}); renderTree(); scheduleGit();
      if (!isDir) openFile(p);
    }
    async function renameEntry(x, full) {
      const name = await ask(tr('ssh.ed.rename'), tilde(full), x.name);
      if (!name || name === x.name) return;
      const to = join(dirname(full), name);
      try { await request('rename', { from: full, to }); } catch (e) { return toast(tr('ssh.ed.renameFailed', { msg: e.message }), true); }
      const moved = (p) => (p === full ? to : p.startsWith(full + '/') ? to + p.slice(full.length) : null);
      for (const t of tabs) { const n = t.kind === 'file' && moved(t.path); if (n) { t.path = n; t.key = 'f:' + n; t.name = basename(n); } }
      expanded = new Set([...expanded].map((p) => moved(p) || p));
      for (const k of [...dirs.keys()]) if (moved(k)) dirs.delete(k);
      await loadDir(dirname(full), true).catch(() => {}); renderTree(); renderTabs(); updateStatus(); scheduleGit();
    }
    async function deleteEntry(x, full) {
      if (!(await confirmBox(tr('ssh.ed.deleteTitle', { name: x.name }), tr(x.dir ? 'ssh.ed.deleteDir' : 'ssh.ed.deleteFile', { path: tilde(full) }), tr('ssh.ed.delete'), true))) return;
      try { await request('remove', { path: full, recursive: x.dir }); } catch (e) { return toast(tr('ssh.ed.deleteFailed', { msg: e.message }), true); }
      for (const t of [...tabs]) if (t.kind === 'file' && (t.path === full || t.path.startsWith(full + '/')) && !isDirty(t)) { tabs.splice(tabs.indexOf(t), 1); if (active === t) activate(tabs[tabs.length - 1] || null); }
      renderTabs();
      await loadDir(dirname(full), true).catch(() => {}); renderTree(); scheduleGit();
    }
    function rowMenu(e, x, full) {
      menu(e, [
        x.dir && [tr('ssh.ed.openAsRoot'), () => setRoot(full)],
        x.dir && [tr('ssh.ed.newFileDots'), () => newEntry(full, false)],
        x.dir && [tr('ssh.ed.newFolderDots'), () => newEntry(full, true)],
        !x.dir && [tr('ssh.ed.open'), () => openFile(full)],
        ['-'],
        [tr('ssh.ed.renameDots'), () => renameEntry(x, full)],
        [tr('ssh.ed.deleteDots'), () => deleteEntry(x, full), 'ed-danger'],
        !publicMode && ['-'],
        !publicMode && navigator.clipboard && [tr('ssh.ed.copyPath'), () => navigator.clipboard.writeText(full).then(() => toast(tr('ssh.ed.pathCopied')), () => toast(tr('ssh.ed.copyFailed'), true))],
      ]);
    }

    // ---------- git ----------
    const commitBox = el('textarea', { class: 'ed-input ed-commit-msg', rows: 3, placeholder: tr('ssh.git.commitPh'), spellcheck: true,
      onkeydown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); commit(); } } });
    const progressBox = el('pre', { class: 'ed-progress', hidden: true });
    function progressWriter(box) {
      let buf = '';
      box.hidden = false; box.classList.remove('ed-bad');
      return (text) => {
        buf = (buf + text).slice(-8000);
        const lines = buf.split('\n').map((l) => l.split('\r').filter(Boolean).pop() || '').filter(Boolean);
        box.textContent = lines.slice(-6).join('\n');
        box.scrollTop = box.scrollHeight;
      };
    }
    async function repoFor(p) {
      if (rootCache.has(p)) return rootCache.get(p);
      const r = await request('git.root', { path: p }).then((x) => x.root, () => null);
      rootCache.set(p, r); return r;
    }
    async function updateRepo(force) {
      const p = active?.kind === 'file' ? dirname(active.path) : active?.repo || treeRoot;
      const r = await repoFor(p);
      if (r !== repo || force) { repo = r; if (!force) { git = null; branches = null; log = []; } await refreshGit(); }
    }
    function scheduleGit() { clearTimeout(gitTimer); gitTimer = setTimeout(() => { if (repo) refreshGit(); else updateRepo(); }, 500); }
    async function refreshGit() {
      const r0 = repo;
      if (!r0) { git = null; gitMarks = new Map(); renderGit(); renderTree(); updateStatus(); return; }
      try {
        const [s, b, l] = await Promise.all([request('git.status', { repo: r0 }), request('git.branches', { repo: r0 }), request('git.log', { repo: r0, n: 30 })]);
        if (r0 !== repo) return;
        git = s; branches = b; log = l.commits;
      } catch (e) { if (r0 !== repo) return; git = { error: e.message }; }
      computeMarks(); renderGit(); renderTree(); updateStatus();
    }
    const letterClass = (l) => ({ M: 'mod', A: 'add', D: 'del', R: 'ren', C: 'ren', U: 'new', '!': 'conflict', T: 'mod' }[l] || 'mod');
    function computeMarks() {
      gitMarks = new Map();
      if (!git?.files) return;
      for (const f of git.files) {
        const letter = f.kind === 'unmerged' ? '!' : f.kind === 'untracked' ? 'U' : f.y !== '.' ? f.y : f.x;
        const abs = join(repo, f.path.replace(/\/$/, ''));
        gitMarks.set(abs, { letter, cls: letterClass(letter) });
        for (let d = dirname(abs); d.length > repo.length && d !== '/'; d = dirname(d)) if (!gitMarks.has(d)) gitMarks.set(d, { letter: '•', cls: 'dir' });
      }
    }
    const splitFiles = () => {
      const files = git?.files || [];
      return {
        staged: files.filter((f) => f.kind !== 'untracked' && f.kind !== 'unmerged' && f.x !== '.'),
        changes: files.filter((f) => f.kind === 'untracked' || f.kind === 'unmerged' || f.y !== '.'),
      };
    };
    async function gitOp(op, args = {}, { long, reload, ok } = {}) {
      if (!repo) return null;
      if (long) { gitBusy = true; renderGit(); }
      const r0 = repo;
      try {
        const r = await request(op, { repo: r0, ...args }, long ? progressWriter(progressBox) : undefined);
        if (long) setTimeout(() => { if (!gitBusy) progressBox.hidden = true; }, 2500);
        if (ok) toast(ok);
        return r;
      } catch (e) {
        if (long) { progressBox.hidden = false; progressBox.classList.add('ed-bad'); progressBox.textContent = e.message; }
        toast(e.message.split('\n')[0], true);
        return null;
      } finally {
        if (long) gitBusy = false;
        await refreshGit();
        if (reload) reloadCleanTabs();
      }
    }
    async function commit() {
      const message = commitBox.value;
      if (!message.trim()) { toast(tr('ssh.git.writeMsg'), true); commitBox.focus(); return; }
      const { staged, changes } = splitFiles();
      if (!staged.length) {
        if (!changes.length) return toast(tr('ssh.git.nothingToCommit'));
        if (!(await confirmBox(tr('ssh.git.nothingStaged'), tr('ssh.git.stageAllQ'), tr('ssh.git.stageAllCommit')))) return;
        if (!(await gitOp('git.stage', { paths: ['.'] }))) return;
      }
      const unsaved = tabs.filter((t) => isDirty(t) && repo && t.path.startsWith(repo + '/'));
      const r = await gitOp('git.commit', { message });
      if (r) { commitBox.value = ''; const hash = r.hash.slice(0, 7); toast(unsaved.length ? tr('ssh.git.committedUnsaved', { hash, n: unsaved.length }) : tr('ssh.git.committed', { hash })); }
    }
    async function discard(list) {
      const untracked = list.filter((f) => f.kind === 'untracked').map((f) => f.path);
      const paths = list.filter((f) => f.kind !== 'untracked' && f.kind !== 'unmerged' && f.y !== '.').map((f) => f.path);
      if (!untracked.length && !paths.length) return;
      const what = list.length === 1 ? basename(list[0].path) : tr('ssh.git.nFiles', { n: list.length });
      const text = [
        paths.length && tr('ssh.git.lost', { what: paths.length === 1 && !untracked.length ? what : tr('ssh.git.nFilesMaybe', { n: paths.length }) }),
        untracked.length && tr('ssh.git.untrackedDeleted', { n: untracked.length }),
        tr('ssh.git.cantUndo'),
      ].filter(Boolean).join(' ');
      if (!(await confirmBox(tr('ssh.git.discardTitle', { what }), text, tr('ssh.git.discard'), true))) return;
      await gitOp('git.discard', { paths, untracked }, { reload: true });
      refreshTree();
    }
    async function openDiff(f, staged) {
      if (f.path.endsWith('/')) return toast(tr('ssh.git.untrackedFolder'));
      const untracked = f.kind === 'untracked';
      let r;
      try { r = await request('git.diff', { repo, path: f.path, staged, untracked }); } catch (e) { return toast(e.message, true); }
      const text = (r.diff || tr('ssh.git.noTextual') + '\n') + (r.truncated ? '\n' + tr('ssh.git.truncated') + '\n' : '');
      const key = `d:${staged ? 's' : 'w'}:${repo}/${f.path}`;
      let t = tabs.find((x) => x.key === key);
      if (t) { t.doc.setValue(text); t.gen = t.doc.changeGeneration(); }
      else {
        t = makeTab({ key, path: join(repo, f.path), name: tr(staged ? 'ssh.git.tabStaged' : untracked ? 'ssh.git.tabNew' : 'ssh.git.tabDiff', { name: basename(f.path) }), text, mode: 'diff', label: 'Diff', readOnly: true, kind: 'diff' });
        t.repo = repo; tabs.push(t);
      }
      t.doc.eachLine((line) => { // tint whole lines, like a review tool
        const s = line.text, cls = s.startsWith('+++') || s.startsWith('---') ? 'ed-diff-file' : s[0] === '+' ? 'ed-diff-add' : s[0] === '-' ? 'ed-diff-del' : s[0] === '@' ? 'ed-diff-hunk' : null;
        if (cls) t.doc.addLineClass(line, 'background', cls);
      });
      activate(t);
      if (phone.matches) drawer(false);
    }
    function changeRow(f, staged) {
      const letter = staged ? f.x : f.kind === 'untracked' ? 'U' : f.kind === 'unmerged' ? '!' : f.y;
      const clean = f.path.replace(/\/$/, '');
      const dir = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '';
      const deleted = letter === 'D';
      const paths = f.orig ? [f.path, f.orig] : [f.path];
      return el('div', { class: 'ed-change ed-g-' + letterClass(letter), title: f.orig ? `${f.orig} → ${f.path}` : f.path, tabIndex: 0,
        onclick: (e) => { if (!e.target.closest('button')) openDiff(f, staged); }, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openDiff(f, staged); } },
      el('span', { class: 'ed-cname', textContent: basename(clean) + (f.path.endsWith('/') ? '/' : '') }),
      el('span', { class: 'ed-cdir', textContent: dir ? ltr(dir) : '' }),
      el('span', { class: 'ed-cacts' },
        !deleted && !f.path.endsWith('/') ? ibtn('open', tr('ssh.git.openFile'), () => openFile(join(repo, clean))) : null,
        staged ? ibtn('minus', tr('ssh.git.unstage'), () => gitOp('git.unstage', { paths }))
          : [f.kind !== 'unmerged' ? ibtn('undo', tr('ssh.git.discardChanges'), () => discard([f])) : null, ibtn('plus', tr('ssh.git.stage'), () => gitOp('git.stage', { paths: [f.path] }))]),
      el('span', { class: 'ed-mark', textContent: letter }));
    }
    function section(title, list, staged, actions) {
      if (!list.length) return null;
      return el('div', { class: 'ed-gsec' },
        el('div', { class: 'ed-gsec-h' }, el('span', { textContent: title }), el('span', { class: 'ed-count', textContent: String(list.length) }), el('span', { class: 'ed-cacts' }, ...actions)),
        ...list.map((f) => changeRow(f, staged)));
    }
    const when = (iso) => {
      const s = (Date.now() - new Date(iso).getTime()) / 1000;
      return s < 60 ? tr('ssh.git.now') : s < 3600 ? tr('ssh.git.minutes', { n: Math.floor(s / 60) }) : s < 86400 ? tr('ssh.git.hours', { n: Math.floor(s / 3600) }) : s < 86400 * 30 ? tr('ssh.git.days', { n: Math.floor(s / 86400) }) : new Date(iso).toLocaleDateString();
    };
    function branchPicker() {
      const cur = git.branch;
      const sel = el('select', { class: 'ed-select', title: tr('ssh.git.switchBranch'), 'aria-label': tr('ssh.git.branch'), disabled: gitBusy });
      if (!cur) sel.append(el('option', { value: '', textContent: git.oid ? tr('ssh.git.detachedAt', { oid: git.oid.slice(0, 7) }) : tr('ssh.git.noBranch'), selected: true, disabled: true }));
      const local = branches?.local || [];
      const localNames = new Set(local.map((b) => b.name));
      const lg = el('optgroup', { label: tr('ssh.git.branches') }, ...local.map((b) => el('option', { value: 'l:' + b.name, textContent: b.name, selected: b.name === cur })));
      if (cur && !localNames.has(cur)) lg.append(el('option', { value: 'l:' + cur, textContent: cur, selected: true })); // unborn branch
      sel.append(lg);
      const remote = (branches?.remote || []).filter((b) => !localNames.has(b.name.slice(b.name.indexOf('/') + 1)));
      if (remote.length) sel.append(el('optgroup', { label: tr('ssh.git.remote') }, ...remote.map((b) => el('option', { value: 'r:' + b.name, textContent: b.name }))));
      sel.append(el('option', { value: 'new', textContent: tr('ssh.git.newBranchDots') }));
      sel.addEventListener('change', async () => {
        const v = sel.value; sel.value = cur ? 'l:' + cur : '';
        if (v === 'new') {
          const name = await ask(tr('ssh.git.newBranch'), tr('ssh.git.from', { ref: cur || 'HEAD' }), '', false);
          if (!name) return;
          if (!REF.test(name) || name.startsWith('-') || name.includes('..')) return toast(tr('ssh.git.badBranch'), true);
          await gitOp('git.checkout', { branch: name, create: true }, { ok: tr('ssh.git.created', { name }) });
        } else if (v.startsWith('r:')) await gitOp('git.checkout', { branch: v.slice(2), remote: true }, { reload: true, ok: tr('ssh.git.switched', { name: v.slice(2).replace(/^[^/]+\//, '') }) });
        else if (v.startsWith('l:') && v.slice(2) !== cur) {
          if (dirtyCount()) toast(tr('ssh.git.unsavedStay'));
          await gitOp('git.checkout', { branch: v.slice(2) }, { reload: true, ok: tr('ssh.git.switched', { name: v.slice(2) }) });
        }
      });
      return sel;
    }
    function renderGit() {
      const { staged, changes } = splitFiles();
      const n = (git?.files || []).length;
      gitBadge.hidden = !n; gitBadge.textContent = n > 99 ? '99+' : String(n);
      const cloneBtn = btn(tr('ssh.git.cloneDots'), () => cloneDialog(), '', 'clone');
      if (!repo) {
        gitPane.replaceChildren(el('div', { class: 'ed-gempty' },
          el('b', { textContent: tr('ssh.git.noRepo') }),
          el('p', { textContent: tr('ssh.git.noRepoHelp') }), cloneBtn));
        return;
      }
      if (!git) { gitPane.replaceChildren(el('div', { class: 'ed-gempty' }, el('p', { textContent: tr('ssh.ed.loading') }))); return; }
      const head = el('div', { class: 'ed-ghead' },
        el('div', { class: 'ed-repo', title: repo }, icon('git'), el('b', { textContent: basename(repo) }), el('span', { textContent: tilde(dirname(repo)) })),
        el('span', { class: 'ed-group' }, ibtn('refresh', tr('ssh.ed.refresh'), () => refreshGit()), ibtn('clone', tr('ssh.git.cloneRepoDots'), () => cloneDialog())));
      if (git.error) {
        gitPane.replaceChildren(head, el('pre', { class: 'ed-progress ed-bad', textContent: git.error }), el('div', { class: 'ed-gpad' }, btn(tr('ssh.git.retry'), () => refreshGit())));
        return;
      }
      const sync = (label, op, ic, ok) => btn(label, () => gitOp(op, {}, { long: true, reload: op === 'git.pull', ok }), '', ic);
      const syncRow = el('div', { class: 'ed-gbranch' }, branchPicker(),
        git.upstream ? el('span', { class: 'ed-ab', title: tr('ssh.git.tracking', { upstream: git.upstream }) }, `↑${git.ahead} ↓${git.behind}`) : el('span', { class: 'ed-ab ed-muted', title: tr('ssh.git.noUpstream') }, tr('ssh.git.local')));
      const syncBtns = el('div', { class: 'ed-group ed-sync' }, sync(tr('ssh.git.fetch'), 'git.fetch', 'fetch', tr('ssh.git.fetched')), sync(tr('ssh.git.pull'), 'git.pull', 'pull', tr('ssh.git.pulled')), sync(tr('ssh.git.push'), 'git.push', 'push', tr('ssh.git.pushed')));
      for (const b of syncBtns.children) b.disabled = gitBusy;
      const commitBtn = el('button', { type: 'button', class: 'btn sm primary ed-commit-btn', onclick: () => commit(), disabled: gitBusy || (!staged.length && !changes.length) },
        el('span', { textContent: staged.length ? tr('ssh.git.commitStaged', { n: staged.length }) : changes.length ? tr('ssh.git.commitAll') : tr('ssh.git.commit') }));
      const allChangePaths = changes.filter((f) => f.kind !== 'unmerged').map((f) => f.path);
      const body = el('div', { class: 'ed-gscroll' },
        el('div', { class: 'ed-gpad' }, syncRow, syncBtns, progressBox, el('div', { class: 'ed-commit' }, commitBox, commitBtn)),
        section(tr('ssh.git.staged'), staged, true, [ibtn('minus', tr('ssh.git.unstageAll'), () => gitOp('git.unstage', { paths: ['.'] }))]),
        section(tr('ssh.git.changes'), changes, false, [ibtn('undo', tr('ssh.git.discardAll'), () => discard(changes)), allChangePaths.length ? ibtn('plus', tr('ssh.git.stageAll'), () => gitOp('git.stage', { paths: ['.'] })) : null]),
        !n ? el('div', { class: 'ed-gnote', textContent: tr('ssh.git.noChanges') }) : null,
        el('div', { class: 'ed-gsec' }, el('div', { class: 'ed-gsec-h' }, el('span', { textContent: tr('ssh.git.recent') })),
          ...(log.length ? log.map((c) => el('div', { class: 'ed-logrow', title: `${c.hash}\n${c.author} <${c.email}>\n${new Date(c.date).toLocaleString()}\n\n${c.subject}` },
            el('span', { class: 'ed-hash', textContent: c.hash.slice(0, 7) }), el('span', { class: 'ed-subj', textContent: c.subject }), el('span', { class: 'ed-when', textContent: when(c.date) })))
            : [el('div', { class: 'ed-gnote', textContent: tr('ssh.git.noCommits') })])));
      const scroll = gitPane.querySelector('.ed-gscroll')?.scrollTop || 0;
      const focused = document.activeElement === commitBox;
      gitPane.replaceChildren(head, body);
      body.scrollTop = scroll;
      if (focused) commitBox.focus();
    }
    function cloneDialog() {
      const url = el('input', { class: 'ed-input', placeholder: tr('ssh.git.urlPh'), spellcheck: false, autocapitalize: 'off', autocomplete: 'off', inputMode: 'url' });
      let touched = false;
      const dir = el('input', { class: 'ed-input', value: tilde(treeRoot) + '/', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', oninput: () => { touched = true; } });
      url.addEventListener('input', () => { if (!touched) dir.value = join(tilde(treeRoot), repoName(url.value.trim())); });
      const prog = el('pre', { class: 'ed-progress', hidden: true });
      const err = el('div', { class: 'ed-dlg-err' });
      const d = el('dialog', { class: 'ed-dialog' });
      const close = () => { try { d.close(); } catch {} d.remove(); };
      const go = el('button', { type: 'button', class: 'btn sm primary', textContent: tr('ssh.git.clone') });
      go.onclick = async () => {
        const u = url.value.trim(), target = untilde(dir.value.trim()).replace(/\/+$/, '');
        err.textContent = '';
        if (!/^(https:\/\/|ssh:\/\/|git@)/.test(u)) { err.textContent = tr('ssh.git.badUrl'); return; }
        if (!target.startsWith('/') || target === dirname(target) + '/') { err.textContent = tr('ssh.git.badTarget'); return; }
        go.disabled = true; go.textContent = tr('ssh.git.cloning');
        const write = progressWriter(prog); write(tr('ssh.git.cloning') + '\n');
        try {
          const r = await request('git.clone', { url: u, dir: target }, write);
          close(); rootCache.clear(); toast(tr('ssh.git.clonedInto', { dir: tilde(r.dir) }));
          await setRoot(r.dir); showPane('git');
        } catch (e) { prog.classList.add('ed-bad'); prog.textContent = e.message; go.disabled = false; go.textContent = tr('ssh.git.clone'); }
      };
      d.append(el('h2', { textContent: tr('ssh.git.cloneTitle') }),
        el('p', { class: 'ed-dlg-text ed-muted', textContent: tr('ssh.git.cloneHelp') }),
        el('label', { class: 'ed-field' }, el('span', { textContent: tr('ssh.git.repoUrl') }), url),
        el('label', { class: 'ed-field' }, el('span', { textContent: tr('ssh.git.intoFolder') }), dir),
        prog, err,
        el('div', { class: 'ed-dlg-buttons ed-group' }, el('button', { type: 'button', class: 'btn sm', textContent: tr('ssh.ed.close'), onclick: close }), go));
      d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
      url.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
      root.append(d); d.showModal(); url.focus();
    }
    function showPane(name) {
      sidePane = name;
      filesPane.hidden = name !== 'files'; gitPane.hidden = name !== 'git';
      for (const b of side.querySelectorAll('.ed-stab')) { b.classList.toggle('ed-active', b.dataset.pane === name); b.setAttribute('aria-selected', String(b.dataset.pane === name)); }
      if (name === 'git') { renderGit(); updateRepo(true); }
    }

    // ---------- quick open ----------
    let qo = null;
    function quickOpen() {
      if (qo) { qo.input.focus(); return; }
      const input = el('input', { class: 'ed-input', placeholder: tr('ssh.qo.placeholder'), spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': tr('ssh.ed.quickOpen') });
      const list = el('div', { class: 'ed-qo-list', role: 'listbox' });
      const box = el('div', { class: 'ed-qo', role: 'dialog', 'aria-label': tr('ssh.ed.quickOpen') }, input, list);
      const back = el('div', { class: 'ed-qo-back', onclick: () => close() });
      let items = [], sel = 0;
      const close = () => { back.remove(); box.remove(); qo = null; if (active) cm.focus(); };
      const score = (p, q) => {
        if (!q) return 0;
        const lp = p.toLowerCase(), lb = basename(p).toLowerCase();
        if (lb.startsWith(q)) return 0; if (lb.includes(q)) return 1; if (lp.includes(q)) return 2;
        let i = 0; for (const ch of lp) if (ch === q[i]) i++;
        return i === q.length ? 3 : -1;
      };
      const render = () => {
        const raw = input.value.trim(), q = raw.toLowerCase();
        const open = tabs.filter((t) => t.kind === 'file').map((t) => t.path);
        const cands = [...new Set([...recent, ...open])].filter((p) => p !== active?.path || !q);
        items = cands.map((p) => [p, score(p, q)]).filter(([, s]) => s >= 0).sort((a, b) => a[1] - b[1]).map(([p]) => p).slice(0, 50);
        const typed = untilde(raw);
        if (typed.startsWith('/') && !items.includes(typed)) items.unshift(typed);
        sel = Math.min(sel, Math.max(0, items.length - 1));
        list.replaceChildren(...(items.length ? items.map((p, i) => el('div', { class: 'ed-qo-item' + (i === sel ? ' ed-active' : ''), role: 'option', onclick: () => pick(p) },
          el('b', { textContent: basename(p) }), el('span', { textContent: tilde(dirname(p)) }), open.includes(p) ? el('i', { textContent: tr('ssh.qo.open') }) : null))
          : [el('div', { class: 'ed-qo-empty', textContent: tr(recent.length ? 'ssh.qo.noMatch' : 'ssh.qo.noRecent') })]));
        list.querySelector('.ed-active')?.scrollIntoView({ block: 'nearest' });
      };
      const pick = (p) => { close(); openFile(p); };
      input.addEventListener('input', () => { sel = 0; render(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); render(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) pick(items[sel]); }
        else if (e.key === 'Escape') { e.preventDefault(); close(); }
      });
      root.append(back, box); qo = { input };
      render(); input.focus();
    }

    // ---------- start ----------
    showPane('files');
    activate(null);
    (async () => {
      try { await loadDir(treeRoot); }
      catch { if (treeRoot !== home) { treeRoot = home; expanded = new Set([home]); pathInput.value = tilde(home); await loadDir(home).catch(() => {}); } }
      renderTree(); updateStatus();
    })();
    if (phone.matches) drawer(true);

    return {
      dirtyCount,
      focus: () => { if (active) cm.focus(); },
      dispose() { clearTimeout(gitTimer); ro.disconnect(); closeMenu(); root.remove(); },
    };
  }
}
