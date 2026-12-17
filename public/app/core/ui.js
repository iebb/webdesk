// Shared widgets: toast, dialog, clickable cards, copy.
import { t } from '../../i18n/index.js';
import { $, h } from './dom.js';

export function toast(msg, bad = false) {
  const el = h('div', { class: bad ? 'bad' : '' }, msg);
  $('#toast').append(el); setTimeout(() => el.remove(), 4200);
}

export function dialog(title, body, { submit, onSubmit, onClose, cancel = t('common.cancel'), wide = false } = {}) {
  const dlg = $('#dlg'), form = $('#dlg-form');
  dlg.style.width = wide ? 'min(640px, 94vw)' : '';
  const err = h('p', { class: 'err' });
  let done = false;
  form.replaceChildren(h('h2', {}, title), ...[].concat(body).filter((x) => x != null && x !== false), err,
    h('div', { class: 'buttons' }, cancel && h('button', { class: 'btn ghost', value: 'cancel', formnovalidate: true }, cancel), onSubmit && h('button', { class: 'btn primary', value: 'ok' }, submit || t('common.save'))));
  form.onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true; err.textContent = '';
    try { await onSubmit(new FormData(form)); done = true; dlg.close(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  };
  // A stale close event (from the dialog this one replaced) can arrive after we reopened: ignore it.
  dlg.onclose = () => { if (dlg.open) return; form.replaceChildren(); if (!done) onClose?.(); };
  dlg.showModal();
  return dlg;
}

// A card that acts like a button: reachable with Tab, opened with Enter or Space. Its inner buttons
// keep their own keys (the event comes from them, not the card).
export const pressable = (fn, label) => ({ role: 'button', tabindex: '0', 'aria-label': label, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fn(); } } });
export function copy(text) { navigator.clipboard?.writeText(text).then(() => toast(t('common.copied')), () => toast(t('common.copyFailed'), true)); }
