// The git panel: changes, branches, history, and diff tabs.
import { t as tr } from '/i18n/index.js';
import { basename, btn, dirname, el, ibtn, icon, join, ltr, REF } from './dom.js';

export function addGitPanel(ed) {
  Object.assign(ed, { renderGit });

  async function openDiff(f, staged) {
    if (f.path.endsWith('/')) return ed.toast(tr('ssh.git.untrackedFolder'));
    const untracked = f.kind === 'untracked';
    let r;
    try { r = await ed.request('git.diff', { repo: ed.repo, path: f.path, staged, untracked }); } catch (e) { return ed.toast(e.message, true); }
    const text = (r.diff || tr('ssh.git.noTextual') + '\n') + (r.truncated ? '\n' + tr('ssh.git.truncated') + '\n' : '');
    const key = `d:${staged ? 's' : 'w'}:${ed.repo}/${f.path}`;
    let t = ed.tabs.find((x) => x.key === key);
    if (t) { t.doc.setValue(text); t.gen = t.doc.changeGeneration(); }
    else {
      t = ed.makeTab({ key, path: join(ed.repo, f.path), name: tr(staged ? 'ssh.git.tabStaged' : untracked ? 'ssh.git.tabNew' : 'ssh.git.tabDiff', { name: basename(f.path) }), text, mode: 'diff', label: 'Diff', readOnly: true, kind: 'diff' });
      t.repo = ed.repo; ed.tabs.push(t);
    }
    t.doc.eachLine((line) => { // tint whole lines, like a review tool
      const s = line.text, cls = s.startsWith('+++') || s.startsWith('---') ? 'ed-diff-file' : s[0] === '+' ? 'ed-diff-add' : s[0] === '-' ? 'ed-diff-del' : s[0] === '@' ? 'ed-diff-hunk' : null;
      if (cls) t.doc.addLineClass(line, 'background', cls);
    });
    ed.activate(t);
    if (ed.phone.matches) ed.drawer(false);
  }
  function changeRow(f, staged) {
    const letter = staged ? f.x : f.kind === 'untracked' ? 'U' : f.kind === 'unmerged' ? '!' : f.y;
    const clean = f.path.replace(/\/$/, '');
    const dir = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : '';
    const deleted = letter === 'D';
    const paths = f.orig ? [f.path, f.orig] : [f.path];
    return el('div', { class: 'ed-change ed-g-' + ed.letterClass(letter), title: f.orig ? `${f.orig} → ${f.path}` : f.path, tabIndex: 0,
      onclick: (e) => { if (!e.target.closest('button')) openDiff(f, staged); }, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openDiff(f, staged); } },
    el('span', { class: 'ed-cname', textContent: basename(clean) + (f.path.endsWith('/') ? '/' : '') }),
    el('span', { class: 'ed-cdir', textContent: dir ? ltr(dir) : '' }),
    el('span', { class: 'ed-cacts' },
      !deleted && !f.path.endsWith('/') ? ibtn('open', tr('ssh.git.openFile'), () => ed.openFile(join(ed.repo, clean))) : null,
      staged ? ibtn('minus', tr('ssh.git.unstage'), () => ed.gitOp('git.unstage', { paths }))
        : [f.kind !== 'unmerged' ? ibtn('undo', tr('ssh.git.discardChanges'), () => ed.discard([f])) : null, ibtn('plus', tr('ssh.git.stage'), () => ed.gitOp('git.stage', { paths: [f.path] }))]),
    el('span', { class: 'ed-mark', textContent: letter }));
  }
  function section(title, list, staged, actions) {
    if (!list.length) return null;
    return el('div', { class: 'ed-gsec' },
      el('div', { class: 'ed-gsec-h' }, el('span', { textContent: title }), el('span', { class: 'ed-count', textContent: String(list.length) }), el('span', { class: 'ed-cacts' }, ...actions)),
      ...list.map((f) => changeRow(f, staged)));
  }
  const when = (iso) => {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    return s < 60 ? tr('ssh.git.now') : s < 3600 ? tr('ssh.git.minutes', { n: Math.floor(s / 60) }) : s < 86400 ? tr('ssh.git.hours', { n: Math.floor(s / 3600) }) : s < 86400 * 30 ? tr('ssh.git.days', { n: Math.floor(s / 86400) }) : new Date(iso).toLocaleDateString();
  };
  function branchPicker() {
    const cur = ed.git.branch;
    const sel = el('select', { class: 'ed-select', title: tr('ssh.git.switchBranch'), 'aria-label': tr('ssh.git.branch'), disabled: ed.gitBusy });
    if (!cur) sel.append(el('option', { value: '', textContent: ed.git.oid ? tr('ssh.git.detachedAt', { oid: ed.git.oid.slice(0, 7) }) : tr('ssh.git.noBranch'), selected: true, disabled: true }));
    const local = ed.branches?.local || [];
    const localNames = new Set(local.map((b) => b.name));
    const lg = el('optgroup', { label: tr('ssh.git.branches') }, ...local.map((b) => el('option', { value: 'l:' + b.name, textContent: b.name, selected: b.name === cur })));
    if (cur && !localNames.has(cur)) lg.append(el('option', { value: 'l:' + cur, textContent: cur, selected: true })); // unborn branch
    sel.append(lg);
    const remote = (ed.branches?.remote || []).filter((b) => !localNames.has(b.name.slice(b.name.indexOf('/') + 1)));
    if (remote.length) sel.append(el('optgroup', { label: tr('ssh.git.remote') }, ...remote.map((b) => el('option', { value: 'r:' + b.name, textContent: b.name }))));
    sel.append(el('option', { value: 'new', textContent: tr('ssh.git.newBranchDots') }));
    sel.addEventListener('change', async () => {
      const v = sel.value; sel.value = cur ? 'l:' + cur : '';
      if (v === 'new') {
        const name = await ed.ask(tr('ssh.git.newBranch'), tr('ssh.git.from', { ref: cur || 'HEAD' }), '', false);
        if (!name) return;
        if (!REF.test(name) || name.startsWith('-') || name.includes('..')) return ed.toast(tr('ssh.git.badBranch'), true);
        await ed.gitOp('git.checkout', { branch: name, create: true }, { ok: tr('ssh.git.created', { name }) });
      } else if (v.startsWith('r:')) await ed.gitOp('git.checkout', { branch: v.slice(2), remote: true }, { reload: true, ok: tr('ssh.git.switched', { name: v.slice(2).replace(/^[^/]+\//, '') }) });
      else if (v.startsWith('l:') && v.slice(2) !== cur) {
        if (ed.dirtyCount()) ed.toast(tr('ssh.git.unsavedStay'));
        await ed.gitOp('git.checkout', { branch: v.slice(2) }, { reload: true, ok: tr('ssh.git.switched', { name: v.slice(2) }) });
      }
    });
    return sel;
  }
  function renderGit() {
    const { staged, changes } = ed.splitFiles();
    const n = (ed.git?.files || []).length;
    ed.gitBadge.hidden = !n; ed.gitBadge.textContent = n > 99 ? '99+' : String(n);
    const cloneBtn = btn(tr('ssh.git.cloneDots'), () => ed.cloneDialog(), '', 'clone');
    if (!ed.repo) {
      ed.gitPane.replaceChildren(el('div', { class: 'ed-gempty' },
        el('b', { textContent: tr('ssh.git.noRepo') }),
        el('p', { textContent: tr('ssh.git.noRepoHelp') }), cloneBtn));
      return;
    }
    if (!ed.git) { ed.gitPane.replaceChildren(el('div', { class: 'ed-gempty' }, el('p', { textContent: tr('ssh.ed.loading') }))); return; }
    const head = el('div', { class: 'ed-ghead' },
      el('div', { class: 'ed-repo', title: ed.repo }, icon('git'), el('b', { textContent: basename(ed.repo) }), el('span', { textContent: ed.tilde(dirname(ed.repo)) })),
      el('span', { class: 'ed-group' }, ibtn('refresh', tr('ssh.ed.refresh'), () => ed.refreshGit()), ibtn('clone', tr('ssh.git.cloneRepoDots'), () => ed.cloneDialog())));
    if (ed.git.error) {
      ed.gitPane.replaceChildren(head, el('pre', { class: 'ed-progress ed-bad', textContent: ed.git.error }), el('div', { class: 'ed-gpad' }, btn(tr('ssh.git.retry'), () => ed.refreshGit())));
      return;
    }
    const sync = (label, op, ic, ok) => btn(label, () => ed.gitOp(op, {}, { long: true, reload: op === 'git.pull', ok }), '', ic);
    const syncRow = el('div', { class: 'ed-gbranch' }, branchPicker(),
      ed.git.upstream ? el('span', { class: 'ed-ab', title: tr('ssh.git.tracking', { upstream: ed.git.upstream }) }, `↑${ed.git.ahead} ↓${ed.git.behind}`) : el('span', { class: 'ed-ab ed-muted', title: tr('ssh.git.noUpstream') }, tr('ssh.git.local')));
    const syncBtns = el('div', { class: 'ed-group ed-sync' }, sync(tr('ssh.git.fetch'), 'git.fetch', 'fetch', tr('ssh.git.fetched')), sync(tr('ssh.git.pull'), 'git.pull', 'pull', tr('ssh.git.pulled')), sync(tr('ssh.git.push'), 'git.push', 'push', tr('ssh.git.pushed')));
    for (const b of syncBtns.children) b.disabled = ed.gitBusy;
    const commitBtn = el('button', { type: 'button', class: 'btn sm primary ed-commit-btn', onclick: () => ed.commit(), disabled: ed.gitBusy || (!staged.length && !changes.length) },
      el('span', { textContent: staged.length ? tr('ssh.git.commitStaged', { n: staged.length }) : changes.length ? tr('ssh.git.commitAll') : tr('ssh.git.commit') }));
    const allChangePaths = changes.filter((f) => f.kind !== 'unmerged').map((f) => f.path);
    const body = el('div', { class: 'ed-gscroll' },
      el('div', { class: 'ed-gpad' }, syncRow, syncBtns, ed.progressBox, el('div', { class: 'ed-commit' }, ed.commitBox, commitBtn)),
      section(tr('ssh.git.staged'), staged, true, [ibtn('minus', tr('ssh.git.unstageAll'), () => ed.gitOp('git.unstage', { paths: ['.'] }))]),
      section(tr('ssh.git.changes'), changes, false, [ibtn('undo', tr('ssh.git.discardAll'), () => ed.discard(changes)), allChangePaths.length ? ibtn('plus', tr('ssh.git.stageAll'), () => ed.gitOp('git.stage', { paths: ['.'] })) : null]),
      !n ? el('div', { class: 'ed-gnote', textContent: tr('ssh.git.noChanges') }) : null,
      el('div', { class: 'ed-gsec' }, el('div', { class: 'ed-gsec-h' }, el('span', { textContent: tr('ssh.git.recent') })),
        ...(ed.log.length ? ed.log.map((c) => el('div', { class: 'ed-logrow', title: `${c.hash}\n${c.author} <${c.email}>\n${new Date(c.date).toLocaleString()}\n\n${c.subject}` },
          el('span', { class: 'ed-hash', textContent: c.hash.slice(0, 7) }), el('span', { class: 'ed-subj', textContent: c.subject }), el('span', { class: 'ed-when', textContent: when(c.date) })))
          : [el('div', { class: 'ed-gnote', textContent: tr('ssh.git.noCommits') })])));
    const scroll = ed.gitPane.querySelector('.ed-gscroll')?.scrollTop || 0;
    const focused = document.activeElement === ed.commitBox;
    ed.gitPane.replaceChildren(head, body);
    body.scrollTop = scroll;
    if (focused) ed.commitBox.focus();
  }
}
