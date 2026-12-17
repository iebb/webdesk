// The clone dialog.
import { t as tr } from '/i18n/index.js';
import { dirname, el, join, repoName } from './dom.js';

export function addClone(ed) {
  Object.assign(ed, { cloneDialog });

  function cloneDialog() {
    const url = el('input', { class: 'ed-input', placeholder: tr('ssh.git.urlPh'), spellcheck: false, autocapitalize: 'off', autocomplete: 'off', inputMode: 'url' });
    let touched = false;
    const dir = el('input', { class: 'ed-input', value: ed.tilde(ed.treeRoot) + '/', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', oninput: () => { touched = true; } });
    url.addEventListener('input', () => { if (!touched) dir.value = join(ed.tilde(ed.treeRoot), repoName(url.value.trim())); });
    const prog = el('pre', { class: 'ed-progress', hidden: true });
    const err = el('div', { class: 'ed-dlg-err' });
    const d = el('dialog', { class: 'ed-dialog' });
    const close = () => { try { d.close(); } catch {} d.remove(); };
    const go = el('button', { type: 'button', class: 'btn sm primary', textContent: tr('ssh.git.clone') });
    go.onclick = async () => {
      const u = url.value.trim(), target = ed.untilde(dir.value.trim()).replace(/\/+$/, '');
      err.textContent = '';
      if (!/^(https:\/\/|ssh:\/\/|git@)/.test(u)) { err.textContent = tr('ssh.git.badUrl'); return; }
      if (!target.startsWith('/') || target === dirname(target) + '/') { err.textContent = tr('ssh.git.badTarget'); return; }
      go.disabled = true; go.textContent = tr('ssh.git.cloning');
      const write = ed.progressWriter(prog); write(tr('ssh.git.cloning') + '\n');
      try {
        const r = await ed.request('git.clone', { url: u, dir: target }, write);
        close(); ed.rootCache.clear(); ed.toast(tr('ssh.git.clonedInto', { dir: ed.tilde(r.dir) }));
        await ed.setRoot(r.dir); ed.showPane('git');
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
    ed.root.append(d); d.showModal(); url.focus();
  }
}
