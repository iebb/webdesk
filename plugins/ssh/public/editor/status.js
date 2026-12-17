// The status bar.
import { t as tr } from '/i18n/index.js';
import { el, icon, ltr } from './dom.js';

export function addStatus(ed) {
  Object.assign(ed, { updateStatus });

  function updateStatus() {
    if (!ed.active) { ed.st.path.textContent = ltr(ed.tilde(ed.treeRoot)); ed.st.pos.textContent = ''; ed.st.lang.textContent = ''; ed.st.save.textContent = ''; ed.st.save.className = 'ed-st-save'; }
    else {
      ed.st.path.textContent = ltr(ed.tilde(ed.active.path)); ed.st.path.title = ed.active.path;
      const c = ed.cm.getCursor(); ed.st.pos.textContent = tr('ssh.ed.pos', { line: c.line + 1, col: c.ch + 1 });
      ed.st.lang.textContent = ed.active.label + (ed.active.ind ? ` · ${ed.active.ind.tabs ? tr('ssh.ed.tabs') : tr('ssh.ed.spaces', { n: ed.active.ind.unit })}` : '');
      const [txt, cls] = ed.active.readOnly ? [tr('ssh.ed.readOnly'), ''] : ed.active.saving ? [tr('ssh.ed.saving'), 'ed-busy'] : ed.active.conflict ? [tr('ssh.ed.conflict'), 'ed-bad'] : ed.isDirty(ed.active) ? [tr('ssh.ed.unsaved'), 'ed-warn'] : [tr('ssh.ed.saved'), 'ed-ok'];
      ed.st.save.textContent = txt; ed.st.save.className = 'ed-st-save ' + cls;
    }
    if (ed.git && !ed.git.error && ed.repo) {
      ed.st.branch.hidden = false;
      ed.st.branch.replaceChildren(...[icon('branch'), el('span', { textContent: ed.git.branch || (ed.git.oid ? ed.git.oid.slice(0, 7) : tr('ssh.ed.detached')) }),
        ed.git.ahead ? el('span', { class: 'ed-ab', textContent: `↑${ed.git.ahead}` }) : null, ed.git.behind ? el('span', { class: 'ed-ab', textContent: `↓${ed.git.behind}` }) : null].filter(Boolean));
    } else ed.st.branch.hidden = true;
  }
}
