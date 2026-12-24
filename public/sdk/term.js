// Shared terminal for every text session (web SSH, UU terminal, ...): xterm.js plus a key bar
// for phones (Esc, Tab, Ctrl, Alt, arrows, symbols iOS keyboards hide), sized to the visual
// viewport so the on-screen keyboard never covers the prompt.
//   createTerminal(container, { onData, onResize, onBinary?, publicMode, title })
//     -> { write, restore, focus, fit, cols, rows, dispose, setStatus, tools }   tools: hand them on in the viewer's handle
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
import { snippetPanel } from './snippets.js';
import { attachHighlights } from './term-highlight.js';
register('sdk', strings);

let loading;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(t('sdk.term.loadFailed', { src })));
    document.head.append(s);
  });
}
function loadXterm() {
  if (!loading) {
    if (!document.querySelector('link[data-xterm]')) {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/xterm/xterm.css'; l.dataset.xterm = '1'; document.head.append(l);
    }
    loading = loadScript('/vendor/xterm/xterm.js').then(() => Promise.all(['addon-fit', 'addon-web-links', 'addon-unicode11'].map((n) => loadScript(`/vendor/xterm/${n}.js`))));
  }
  return loading;
}

const coarse = () => matchMedia('(pointer: coarse)').matches;
const KEYS = [
  ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl', 'ctrl'], ['Alt', 'alt'],
  ['←', '\x1b[D'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['→', '\x1b[C'],
  ['|', '|'], ['~', '~'], ['/', '/'], ['-', '-'], ['Home', '\x1b[H'], ['End', '\x1b[F'], ['PgUp', '\x1b[5~'], ['PgDn', '\x1b[6~'],
];

// Terminal colors follow the active webdesk theme (CSS variables).
function themeColors() {
  const v = (n, d) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;
  const bg = v('--bg', '#0b0d12'), ink = v('--ink', '#e6e9ef');
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
  const ansi = v('--term-ansi', '').split(',').filter((x) => /^#[0-9a-f]{6}$/i.test(x));
  const pal = ansi.length === 16 ? Object.fromEntries(ansi.map((c, i) => [i < 8 ? names[i] : 'bright' + names[i - 8][0].toUpperCase() + names[i - 8].slice(1), c])) : {};
  return { background: bg, foreground: ink, cursor: v('--accent', '#22c993'), cursorAccent: bg, selectionBackground: v('--line2', '#2b4a6f'), ...pal };
}

export async function createTerminal(container, { onData, onResize, onBinary, publicMode = true, title = '' } = {}) {
  await loadXterm();
  await document.fonts?.load('14px "Google Sans Code"').catch(() => {}); // xterm measures glyphs once
  const { Terminal } = window.Terminal ? window : {};
  const wrap = document.createElement('div');
  wrap.className = 'termwrap';
  const host = document.createElement('div');
  host.className = 'termhost';
  const status = document.createElement('div');
  status.className = 'termstatus';
  status.hidden = true;
  wrap.append(host, status);
  container.append(wrap);

  const small = innerWidth < 520;
  const term = new Terminal({
    cursorBlink: true, allowProposedApi: true, scrollback: 5000, macOptionIsMeta: true,
    fontFamily: '"Google Sans Code", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Noto Sans Mono CJK SC", monospace',
    fontSize: small ? 12 : 14, lineHeight: 1.15,
    theme: themeColors(),
    rightClickSelectsWord: true,
  });
  const fitAddon = new window.FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.loadAddon(new window.WebLinksAddon.WebLinksAddon((e, uri) => { if (/^https?:/i.test(uri)) window.open(uri, '_blank', 'noopener,noreferrer'); }));
  term.loadAddon(new window.Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.open(host);
  const colors = attachHighlights(term);
  const onLook = () => { term.options.theme = themeColors(); colors.restart(); };
  addEventListener('webdesk:look', onLook);
  if (title) term.options.windowTitle = title;

  // Clipboard: copy on selection only on a trusted device; paste via Ctrl/Cmd+V always goes through the browser prompt.
  if (!publicMode) term.onSelectionChange(() => { const t = term.getSelection(); if (t) navigator.clipboard?.writeText(t).catch(() => {}); });

  // Sticky Ctrl/Alt from the key bar apply to the next typed character.
  let ctrl = false, alt = false;
  const send = (d) => onData?.(d);
  const snippets = snippetPanel(wrap, { term, send, publicMode });
  const bar = document.createElement('div');
  bar.className = 'keybar';
  const btns = {};
  for (const [label, seq] of KEYS) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.tabIndex = -1;
    b.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the soft keyboard open
    b.addEventListener('click', () => {
      if (seq === 'ctrl') { ctrl = !ctrl; b.classList.toggle('on', ctrl); return; }
      if (seq === 'alt') { alt = !alt; b.classList.toggle('on', alt); return; }
      send(seq); term.focus();
    });
    btns[seq] = b; bar.append(b);
  }
  wrap.append(bar);
  term.onData((d) => {
    if ((ctrl || alt) && d.length === 1) {
      let out = d;
      if (ctrl) { const c = d.toUpperCase().charCodeAt(0); if (c >= 64 && c <= 95) out = String.fromCharCode(c - 64); else if (d === ' ') out = '\0'; }
      if (alt) out = '\x1b' + out;
      ctrl = alt = false; btns.ctrl.classList.remove('on'); btns.alt.classList.remove('on');
      return send(out);
    }
    send(d);
  });
  if (onBinary) term.onBinary(onBinary);
  term.onResize(({ cols, rows }) => onResize?.(cols, rows));

  // Fit to the area actually visible above the on-screen keyboard (iOS shrinks visualViewport, not the layout).
  const fit = () => {
    if (!wrap.isConnected || !wrap.clientWidth) return;
    const vv = window.visualViewport;
    if (vv && coarse()) {
      const top = wrap.getBoundingClientRect().top;
      wrap.style.height = Math.max(120, vv.height + vv.offsetTop - top) + 'px';
    } else wrap.style.height = '';
    try { fitAddon.fit(); } catch {}
  };
  const ro = new ResizeObserver(() => requestAnimationFrame(fit));
  ro.observe(container);
  visualViewport?.addEventListener('resize', fit);
  visualViewport?.addEventListener('scroll', fit);
  requestAnimationFrame(() => { fit(); onResize?.(term.cols, term.rows); });

  return {
    write: (d) => term.write(typeof d === 'string' ? d : new Uint8Array(d)),
    /** Clear everything, then show a saved screen. (One from the serialize addon: raw output could ask the terminal things again.) */
    restore(d) { term.reset(); term.write(d); },
    focus: () => term.focus(),
    fit,
    get cols() { return term.cols; },
    get rows() { return term.rows; },
    tools: [{ id: 'snippets', icon: 'code', label: t('sdk.snip.title'), run: () => snippets.toggle() }],
    setStatus(text) { status.textContent = text || ''; status.hidden = !text; },
    dispose() {
      ro.disconnect();
      visualViewport?.removeEventListener('resize', fit);
      visualViewport?.removeEventListener('scroll', fit);
      removeEventListener('webdesk:look', onLook);
      colors.dispose();
      try { term.clear(); term.dispose(); } catch {}
      wrap.remove();
    },
  };
}
