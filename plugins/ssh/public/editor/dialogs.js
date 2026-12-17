// Toasts, dialogs and the context menu.
import { t as tr } from '/i18n/index.js';
import { el } from './dom.js';

export function addDialogs(ed) {
  Object.assign(ed, { toast, modal, ask, menu });

  function toast(text, bad = false) {
    const t = el('div', { class: 'ed-toast' + (bad ? ' ed-bad' : ''), textContent: text, onclick: () => t.remove() });
    ed.toasts.append(t);
    setTimeout(() => t.remove(), bad ? 8000 : 3000);
  }
  function modal(title, body, buttons, onOpen) {
    return new Promise((resolve) => {
      const d = el('dialog', { class: 'ed-dialog' });
      const done = (v) => { try { d.close(); } catch {} d.remove(); resolve(v); };
      d.append(el('h2', { textContent: title }), ...body,
        el('div', { class: 'ed-dlg-buttons ed-group' }, ...buttons.map(([label, v, cls]) => el('button', { type: 'button', class: 'btn sm ' + (cls || ''), textContent: label, onclick: () => done(v) }))));
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      ed.root.append(d); d.showModal(); onOpen?.(d, done);
    });
  }
  ed.confirmBox = (title, text, okLabel, danger) => modal(title, [el('p', { class: 'ed-dlg-text', textContent: text })], [[tr('ssh.ed.cancel'), false], [okLabel, true, danger ? 'ed-danger' : 'primary']]);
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
  const closeMenu = ed.closeMenu = () => { openMenu?.remove(); openMenu = null; document.removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); };
  function menu(e, items) {
    e.preventDefault(); e.stopPropagation();
    closeMenu();
    const m = el('div', { class: 'ed-menu', role: 'menu' }, ...items.filter(Boolean).map(([label, fn, cls]) => (label === '-' ? el('div', { class: 'ed-menu-sep' })
      : el('button', { type: 'button', class: 'ed-menu-item ' + (cls || ''), role: 'menuitem', textContent: label, onclick: () => { closeMenu(); fn(); } }))));
    ed.root.append(m); openMenu = m;
    const r = ed.root.getBoundingClientRect();
    const a = e.currentTarget?.getBoundingClientRect?.();
    let x = (e.clientX || e.clientY ? e.clientX : a?.left ?? 0) - r.left, y = (e.clientX || e.clientY ? e.clientY : a?.bottom ?? 0) - r.top;
    x = Math.max(4, Math.min(x, r.width - m.offsetWidth - 4)); y = Math.max(4, Math.min(y, r.height - m.offsetHeight - 4));
    m.style.left = x + 'px'; m.style.top = y + 'px';
    m.querySelector('button')?.focus();
    m.addEventListener('keydown', (k) => { if (k.key === 'Escape') closeMenu(); });
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  }
}
