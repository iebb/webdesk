// Shared prompt cards for plugins whose gateway side asks the user something mid-connection:
//   {t:'hostkey', fingerprint, host?}                -> replies {t:'trust', accept}
//   {t:'prompt', name, instructions, prompts:[...]}   -> replies {t:'answers', answers}
// handlePrompt(container, ws, msg, { onWait }) returns true when it handled msg.
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('sdk', strings);

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };

export function card(container, title, body, actions) {
  const c = el('div', { className: 'termcard' }, el('b', { textContent: title }), ...body);
  const row = el('div', { className: 'termcard-actions' });
  for (const [label, primary, fn] of actions) row.append(el('button', { type: 'button', className: 'btn sm' + (primary ? ' primary' : ''), textContent: label, onclick: () => { c.remove(); fn(); } }));
  c.append(row);
  container.append(c);
  return c;
}

export function handlePrompt(container, ws, m, { onWait = () => {} } = {}) {
  const reply = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  if (m.t === 'hostkey') {
    card(container, t('sdk.prompt.trustTitle'), [
      m.host && el('p', { className: 'mono', textContent: m.host }),
      el('p', { textContent: t('sdk.prompt.trustText') }),
      el('p', { className: 'mono fp', textContent: m.fingerprint }),
    ], [[t('sdk.prompt.cancel'), false, () => reply({ t: 'trust', accept: false })], [t('sdk.prompt.trust'), true, () => { reply({ t: 'trust', accept: true }); onWait(t('sdk.prompt.connecting')); }]]);
    return true;
  }
  if (m.t === 'prompt') {
    const inputs = m.prompts.map((q) => {
      const i = el('input', { type: q.echo ? 'text' : 'password', autocomplete: 'off', spellcheck: false });
      return [el('label', { className: 'field' }, q.prompt.replace(/:\s*$/, ''), i), i];
    });
    const submit = () => { reply({ t: 'answers', answers: inputs.map(([, i]) => i.value) }); for (const [, i] of inputs) i.value = ''; onWait(t('sdk.prompt.signingIn')); };
    const c = card(container, m.name || t('sdk.prompt.signIn'), [m.instructions && el('p', { className: 'muted small', textContent: m.instructions }), ...inputs.map(([l]) => l)], [[t('sdk.prompt.cancel'), false, () => ws.close()], [t('sdk.prompt.continue'), true, submit]]);
    for (const [, i] of inputs) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); c.remove(); submit(); } });
    inputs[0]?.[1].focus();
    return true;
  }
  return false;
}
