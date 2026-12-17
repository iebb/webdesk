// Quick open (Ctrl/Cmd+P): recent and open files, or a typed path.
import { t as tr } from '/i18n/index.js';
import { basename, dirname, el } from './dom.js';

export function addQuickOpen(ed) {
  Object.assign(ed, { quickOpen });

  let qo = null;
  function quickOpen() {
    if (qo) { qo.input.focus(); return; }
    const input = el('input', { class: 'ed-input', placeholder: tr('ssh.qo.placeholder'), spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': tr('ssh.ed.quickOpen') });
    const list = el('div', { class: 'ed-qo-list', role: 'listbox' });
    const box = el('div', { class: 'ed-qo', role: 'dialog', 'aria-label': tr('ssh.ed.quickOpen') }, input, list);
    const back = el('div', { class: 'ed-qo-back', onclick: () => close() });
    let items = [], sel = 0;
    const close = () => { back.remove(); box.remove(); qo = null; if (ed.active) ed.cm.focus(); };
    const score = (p, q) => {
      if (!q) return 0;
      const lp = p.toLowerCase(), lb = basename(p).toLowerCase();
      if (lb.startsWith(q)) return 0; if (lb.includes(q)) return 1; if (lp.includes(q)) return 2;
      let i = 0; for (const ch of lp) if (ch === q[i]) i++;
      return i === q.length ? 3 : -1;
    };
    const render = () => {
      const raw = input.value.trim(), q = raw.toLowerCase();
      const open = ed.tabs.filter((t) => t.kind === 'file').map((t) => t.path);
      const cands = [...new Set([...ed.recent, ...open])].filter((p) => p !== ed.active?.path || !q);
      items = cands.map((p) => [p, score(p, q)]).filter(([, s]) => s >= 0).sort((a, b) => a[1] - b[1]).map(([p]) => p).slice(0, 50);
      const typed = ed.untilde(raw);
      if (typed.startsWith('/') && !items.includes(typed)) items.unshift(typed);
      sel = Math.min(sel, Math.max(0, items.length - 1));
      list.replaceChildren(...(items.length ? items.map((p, i) => el('div', { class: 'ed-qo-item' + (i === sel ? ' ed-active' : ''), role: 'option', onclick: () => pick(p) },
        el('b', { textContent: basename(p) }), el('span', { textContent: ed.tilde(dirname(p)) }), open.includes(p) ? el('i', { textContent: tr('ssh.qo.open') }) : null))
        : [el('div', { class: 'ed-qo-empty', textContent: tr(ed.recent.length ? 'ssh.qo.noMatch' : 'ssh.qo.noRecent') })]));
      list.querySelector('.ed-active')?.scrollIntoView({ block: 'nearest' });
    };
    const pick = (p) => { close(); ed.openFile(p); };
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) pick(items[sel]); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    ed.root.append(back, box); qo = { input };
    render(); input.focus();
  }
}
