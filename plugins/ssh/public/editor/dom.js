// Small DOM and path helpers for the editor. Text is always set as text, never HTML.

export function el(tag, props = {}, ...kids) {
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
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ed-i'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name] || ''); s.append(p);
  return s;
}
export const ibtn = (name, title, fn, cls = '') => el('button', { type: 'button', class: 'ed-ib ' + cls, title, 'aria-label': title, onclick: fn }, icon(name));
export const btn = (label, fn, cls = '', ic) => el('button', { type: 'button', class: 'btn sm ' + cls, onclick: fn }, ic && icon(ic), el('span', { textContent: label }));

export const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;
export const dirname = (x) => (x === '/' ? '/' : x.replace(/\/[^/]*\/?$/, '') || '/');
export const basename = (x) => x.replace(/\/+$/, '').split('/').pop() || '/';
export const repoName = (u) => (/([^/:]+?)(\.git)?\/?$/.exec(u) || [])[1] || '';
export const REF = /^[A-Za-z0-9._/-]+$/;
export const ltr = (x) => `\u200E${x}\u200E`; // keeps ~ and / in place inside the direction:rtl ellipsis boxes
