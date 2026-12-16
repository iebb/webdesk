/* global document, window, getSelection */
// Page-side scripts, run in the tab with Runtime.evaluate as `(${fn})(…)`. They must stay
// self-contained (no closures over module scope). `doc`/`win` parameters exist for unit tests.

// A compact outline of the page for agents: interactive elements get numbered refs ([3] button "Save"),
// headings and visible text are kept, everything is capped at maxChars.
export function collectSnapshot(maxChars = 20000, doc = document, win = window) {
  const refs = new Map(); win.__wdRefs = refs;
  const lines = []; let size = 0, truncated = false, n = 0;
  const clip = (s, m = 80) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > m ? s.slice(0, m - 1) + '…' : s; };
  const q = (s) => JSON.stringify(s);
  const push = (depth, s) => {
    if (truncated) return;
    const line = '  '.repeat(Math.min(depth, 6)) + s;
    if (size + line.length + 1 > maxChars) { truncated = true; return; }
    size += line.length + 1; lines.push(line);
  };
  const SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, svg: 1, SVG: 1, CANVAS: 1 };
  const ROLES = { button: 1, link: 1, checkbox: 1, radio: 1, tab: 1, menuitem: 1, menuitemcheckbox: 1, menuitemradio: 1, option: 1, switch: 1, textbox: 1, combobox: 1, searchbox: 1, slider: 1, spinbutton: 1, treeitem: 1 };
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,iframe,img[alt],h1,h2,h3,h4,h5,h6,[role],[onclick],[contenteditable]';
  const attr = (el, a) => (el.getAttribute ? el.getAttribute(a) : null);
  const hidden = (el) => {
    const st = win.getComputedStyle(el);
    if (!st || st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse' || Number(st.opacity) === 0) return true;
    if (attr(el, 'aria-hidden') === 'true') return true;
    if (st.display === 'contents') return false;
    const r = el.getBoundingClientRect();
    return r.width === 0 && r.height === 0 && st.overflow !== 'visible';
  };
  const textOf = (el) => clip(el.innerText ?? el.textContent ?? '');
  const nameOf = (el) => {
    const lb = attr(el, 'aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map((id) => doc.getElementById?.(id)?.textContent || '').join(' '); if (t.trim()) return clip(t); }
    const label = attr(el, 'aria-label') || (el.labels && el.labels[0] && el.labels[0].textContent);
    if (label) return clip(label);
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return clip(attr(el, 'placeholder') || attr(el, 'title') || attr(el, 'name') || '');
    const t = textOf(el);
    if (t) return t;
    const img = el.querySelector && el.querySelector('img[alt]');
    return clip(attr(el, 'title') || (img && attr(img, 'alt')) || '');
  };
  const roleOf = (el) => {
    const r = attr(el, 'role');
    if (r && ROLES[r]) return r;
    const tag = el.tagName;
    if (tag === 'A' && attr(el, 'href') != null) return 'link';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (tag === 'SELECT') return 'combobox';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'INPUT') {
      const t = (attr(el, 'type') || 'text').toLowerCase();
      if (t === 'hidden') return null;
      return { checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', image: 'button', range: 'slider', file: 'file', search: 'searchbox' }[t] || 'textbox';
    }
    if (attr(el, 'contenteditable') === 'true' || attr(el, 'contenteditable') === '') return 'textbox';
    if (attr(el, 'onclick') != null) return 'clickable';
    return null;
  };
  const extras = (el, role) => {
    const out = [];
    if (role === 'link') {
      let href = attr(el, 'href') || '';
      try { const u = new URL(href, doc.baseURI || win.location.href); href = u.origin === win.location.origin ? u.pathname + u.search + u.hash : u.href; } catch {}
      if (href && !/^javascript:/i.test(href)) out.push('→ ' + clip(href, 120));
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const t = (attr(el, 'type') || 'text').toLowerCase();
      if (el.tagName === 'INPUT' && !['text', 'checkbox', 'radio', 'submit', 'button'].includes(t)) out.push('type=' + t);
      if (role === 'checkbox' || role === 'radio') out.push(el.checked ? 'checked' : 'unchecked');
      else if (role !== 'button') out.push('value=' + q(t === 'password' ? (el.value ? '••••' : '') : clip(el.value, 120)));
    }
    if (el.tagName === 'SELECT') { const o = el.options && el.options[el.selectedIndex]; out.push('selected=' + q(clip(o ? o.textContent : '', 60))); }
    if (el.disabled || attr(el, 'aria-disabled') === 'true') out.push('disabled');
    if (attr(el, 'aria-expanded')) out.push('expanded=' + attr(el, 'aria-expanded'));
    return out.length ? ' ' + out.join(' ') : '';
  };
  const walk = (node, depth) => {
    if (truncated) return;
    for (const c of node.childNodes || []) {
      if (truncated) return;
      if (c.nodeType === 3) { const t = clip(c.textContent, 200); if (t) push(depth, t); continue; }
      if (c.nodeType !== 1 || SKIP[c.tagName]) continue;
      if (hidden(c)) continue;
      const tag = c.tagName, role = roleOf(c);
      if (role) {
        const id = ++n; refs.set(id, c);
        push(depth, `[${id}] ${role} ${q(nameOf(c))}${extras(c, role)}`);
        if (role === 'clickable') walk(c, depth + 1);
        continue;
      }
      if (/^H[1-6]$/.test(tag)) { push(depth, `heading${tag[1]} ${q(textOf(c))}`); continue; }
      if (tag === 'IMG') { const alt = clip(attr(c, 'alt')); if (alt) push(depth, `img ${q(alt)}`); continue; }
      if (tag === 'IFRAME') { push(depth, `iframe ${clip(attr(c, 'src') || '', 120)}`); continue; }
      // A subtree with nothing to click: one line of its visible text.
      if (!c.shadowRoot && !(c.querySelector && c.querySelector(INTERACTIVE))) { const t = clip(c.innerText ?? c.textContent, 300); if (t) push(depth, t); continue; }
      const block = tag === 'FORM' || tag === 'NAV' || tag === 'DIALOG' || tag === 'TABLE' || tag === 'UL' || tag === 'OL';
      if (block) push(depth, tag.toLowerCase() + (attr(c, 'aria-label') ? ' ' + q(clip(attr(c, 'aria-label'))) : ''));
      if (c.shadowRoot) walk(c.shadowRoot, depth + (block ? 1 : 0));
      walk(c, depth + (block ? 1 : 0));
    }
  };
  if (doc.body) walk(doc.body, 0);
  const se = doc.scrollingElement || doc.documentElement || {};
  return {
    title: doc.title || '', url: win.location.href, refs: n, truncated,
    viewport: { width: win.innerWidth, height: win.innerHeight, scrollY: Math.round(win.scrollY || 0), scrollHeight: se.scrollHeight || 0 },
    text: lines.join('\n'),
  };
}

// Find an element by snapshot ref or CSS selector, scroll it into view and describe where it is.
export function locate(ref, selector, focus) {
  let el = null;
  if (ref != null) {
    el = window.__wdRefs && window.__wdRefs.get(Number(ref));
    if (!el) return { error: `No element [${ref}]. Take a new browser_snapshot first.` };
    if (!el.isConnected) return { error: `Element [${ref}] is no longer on the page. Take a new browser_snapshot.` };
  } else {
    try { el = document.querySelector(selector); } catch (e) { return { error: 'Invalid selector: ' + e.message }; }
    if (!el) return { error: `No element matches ${selector}` };
  }
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  const desc = (el.tagName.toLowerCase() + ' ' + JSON.stringify(String(el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 60))).trim();
  if (focus) {
    el.focus();
    if (focus === 'clear') {
      if (typeof el.select === 'function' && 'value' in el) el.select();
      else if (el.isContentEditable) { const s = getSelection(); s.removeAllRanges(); const rg = document.createRange(); rg.selectNodeContents(el); s.addRange(rg); }
    }
  }
  return { x, y, width: r.width, height: r.height, desc, covered: !!top && top !== el && !el.contains(top) && !top.contains(el),
    editable: el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) };
}

// Text selected in the page (or the focused field), for the viewer's copy.
export function selectionText() {
  const a = document.activeElement;
  if (a && 'value' in a && typeof a.selectionStart === 'number' && a.selectionEnd > a.selectionStart) return a.value.slice(a.selectionStart, a.selectionEnd);
  return String(getSelection() || '');
}
