// On-screen keyboard input for desktop sessions on phones.
import { t } from '../../i18n/index.js';
import { h } from '../core/dom.js';

// iOS only shows its keyboard for a focused text field, so a hidden textarea collects input and
// replays it: as text when the viewer can type text (guacd), else as US-layout key events (UU).
const US_SHIFT = { '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', '$': 'Digit4', '%': 'Digit5', '^': 'Digit6', '&': 'Digit7', '*': 'Digit8', '(': 'Digit9', ')': 'Digit0', '_': 'Minus', '+': 'Equal', '{': 'BracketLeft', '}': 'BracketRight', '|': 'Backslash', ':': 'Semicolon', '"': 'Quote', '~': 'Backquote', '<': 'Comma', '>': 'Period', '?': 'Slash' };
const US_PLAIN = { ' ': 'Space', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', '`': 'Backquote', ',': 'Comma', '.': 'Period', '/': 'Slash', '\n': 'Enter' };
function keyFor(ch) {
  if (/^[a-z]$/.test(ch)) return [`Key${ch.toUpperCase()}`, false];
  if (/^[A-Z]$/.test(ch)) return [`Key${ch}`, true];
  if (/^[0-9]$/.test(ch)) return [`Digit${ch}`, false];
  if (US_PLAIN[ch]) return [US_PLAIN[ch], false];
  if (US_SHIFT[ch]) return [US_SHIFT[ch], true];
  return null;
}
function synth(target, code, key, shift) {
  const fire = (type, c, k) => target.dispatchEvent(new KeyboardEvent(type, { code: c, key: k, shiftKey: shift, bubbles: true, cancelable: true }));
  if (shift) fire('keydown', 'ShiftLeft', 'Shift');
  fire('keydown', code, key); fire('keyup', code, key);
  if (shift) fire('keyup', 'ShiftLeft', 'Shift');
}
export function softKeyboard(getHandle) {
  const ta = h('textarea', { class: 'softkbd', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': t('sess.typeRemote') });
  const type = (text) => {
    const hd = getHandle(); if (!hd) return;
    if (hd.typeText) return hd.typeText(text);
    for (const ch of text) { const k = keyFor(ch); if (k) synth(hd.keyTarget, k[0], ch === '\n' ? 'Enter' : ch, k[1]); }
  };
  const press = (name) => { const hd = getHandle(); if (hd?.pressKey) hd.pressKey(name); else if (hd?.keyTarget) synth(hd.keyTarget, name, name, false); };
  ta.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'deleteContentBackward') { e.preventDefault(); press('Backspace'); }
    else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') { e.preventDefault(); press('Enter'); }
  });
  ta.addEventListener('input', (e) => { if (e.isComposing) return; if (ta.value) { type(ta.value); ta.value = ''; } });
  ta.addEventListener('compositionend', () => { if (ta.value) { type(ta.value); ta.value = ''; } });
  return { el: ta, toggle() { if (document.activeElement === ta) ta.blur(); else ta.focus(); }, dispose() { ta.blur(); ta.remove(); } };
}
