// Asks for the host's system password. It is returned once and never kept.
/** Returns { answer: Promise<string|null>, cancel() }. */
export function askPassword(root, { tr, name, note: noteText, publicMode }) {
  let cancel = () => {};
  const answer = new Promise((resolve) => {
    const form = document.createElement('form');
    form.autocomplete = 'off';
    form.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:5;display:flex;flex-direction:column;gap:8px;min-width:260px;max-width:90%;padding:16px;border-radius:8px;background:#141a24;color:#e7ebf3;font:13px system-ui,sans-serif;box-shadow:0 8px 32px rgba(0,0,0,.5);';
    const label = document.createElement('label');
    label.textContent = tr('uu.sysPassword', { name });
    const note = document.createElement('div');
    note.style.cssText = 'opacity:.75;font-size:12px;';
    note.textContent = noteText;
    const input = document.createElement('input');
    input.type = 'password'; input.autocomplete = publicMode ? 'off' : 'current-password'; input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.style.cssText = 'padding:6px 8px;border-radius:4px;border:1px solid #2a3444;background:#0b0e14;color:inherit;font:inherit;';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
    const no = document.createElement('button'); no.type = 'button'; no.textContent = tr('uu.cancel');
    const ok = document.createElement('button'); ok.type = 'submit'; ok.textContent = tr('uu.unlock');
    row.append(no, ok);
    label.append(input);
    label.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
    form.append(label, note, row);
    const done = (v) => { input.value = ''; form.remove(); resolve(v); };
    form.addEventListener('submit', (ev) => { ev.preventDefault(); const v = input.value; done(v); });
    no.addEventListener('click', () => done(null));
    form.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') done(null); });
    cancel = () => done(null);
    root.append(form);
    setTimeout(() => input.focus(), 0);
  });
  return { answer, cancel: () => cancel() };
}
