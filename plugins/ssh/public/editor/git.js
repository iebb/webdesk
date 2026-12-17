// Git state of the current repository, and the actions on it.
import { t as tr } from '/i18n/index.js';
import { basename, dirname, el, join } from './dom.js';

export function addGit(ed) {
  Object.assign(ed, { progressWriter, updateRepo, scheduleGit, refreshGit, gitOp, commit, discard });

  const commitBox = ed.commitBox = el('textarea', { class: 'ed-input ed-commit-msg', rows: 3, placeholder: tr('ssh.git.commitPh'), spellcheck: true,
    onkeydown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); commit(); } } });
  const progressBox = ed.progressBox = el('pre', { class: 'ed-progress', hidden: true });
  function progressWriter(box) {
    let buf = '';
    box.hidden = false; box.classList.remove('ed-bad');
    return (text) => {
      buf = (buf + text).slice(-8000);
      const lines = buf.split('\n').map((l) => l.split('\r').filter(Boolean).pop() || '').filter(Boolean);
      box.textContent = lines.slice(-6).join('\n');
      box.scrollTop = box.scrollHeight;
    };
  }
  async function repoFor(p) {
    if (ed.rootCache.has(p)) return ed.rootCache.get(p);
    const r = await ed.request('git.root', { path: p }).then((x) => x.root, () => null);
    ed.rootCache.set(p, r); return r;
  }
  async function updateRepo(force) {
    const p = ed.active?.kind === 'file' ? dirname(ed.active.path) : ed.active?.repo || ed.treeRoot;
    const r = await repoFor(p);
    if (r !== ed.repo || force) { ed.repo = r; if (!force) { ed.git = null; ed.branches = null; ed.log = []; } await refreshGit(); }
  }
  function scheduleGit() { clearTimeout(ed.gitTimer); ed.gitTimer = setTimeout(() => { if (ed.repo) refreshGit(); else updateRepo(); }, 500); }
  async function refreshGit() {
    const r0 = ed.repo;
    if (!r0) { ed.git = null; ed.gitMarks = new Map(); ed.renderGit(); ed.renderTree(); ed.updateStatus(); return; }
    try {
      const [s, b, l] = await Promise.all([ed.request('git.status', { repo: r0 }), ed.request('git.branches', { repo: r0 }), ed.request('git.log', { repo: r0, n: 30 })]);
      if (r0 !== ed.repo) return;
      ed.git = s; ed.branches = b; ed.log = l.commits;
    } catch (e) { if (r0 !== ed.repo) return; ed.git = { error: e.message }; }
    computeMarks(); ed.renderGit(); ed.renderTree(); ed.updateStatus();
  }
  const letterClass = ed.letterClass = (l) => ({ M: 'mod', A: 'add', D: 'del', R: 'ren', C: 'ren', U: 'new', '!': 'conflict', T: 'mod' }[l] || 'mod');
  function computeMarks() {
    ed.gitMarks = new Map();
    if (!ed.git?.files) return;
    for (const f of ed.git.files) {
      const letter = f.kind === 'unmerged' ? '!' : f.kind === 'untracked' ? 'U' : f.y !== '.' ? f.y : f.x;
      const abs = join(ed.repo, f.path.replace(/\/$/, ''));
      ed.gitMarks.set(abs, { letter, cls: letterClass(letter) });
      for (let d = dirname(abs); d.length > ed.repo.length && d !== '/'; d = dirname(d)) if (!ed.gitMarks.has(d)) ed.gitMarks.set(d, { letter: '•', cls: 'dir' });
    }
  }
  const splitFiles = ed.splitFiles = () => {
    const files = ed.git?.files || [];
    return {
      staged: files.filter((f) => f.kind !== 'untracked' && f.kind !== 'unmerged' && f.x !== '.'),
      changes: files.filter((f) => f.kind === 'untracked' || f.kind === 'unmerged' || f.y !== '.'),
    };
  };
  async function gitOp(op, args = {}, { long, reload, ok } = {}) {
    if (!ed.repo) return null;
    if (long) { ed.gitBusy = true; ed.renderGit(); }
    const r0 = ed.repo;
    try {
      const r = await ed.request(op, { repo: r0, ...args }, long ? progressWriter(progressBox) : undefined);
      if (long) setTimeout(() => { if (!ed.gitBusy) progressBox.hidden = true; }, 2500);
      if (ok) ed.toast(ok);
      return r;
    } catch (e) {
      if (long) { progressBox.hidden = false; progressBox.classList.add('ed-bad'); progressBox.textContent = e.message; }
      ed.toast(e.message.split('\n')[0], true);
      return null;
    } finally {
      if (long) ed.gitBusy = false;
      await refreshGit();
      if (reload) ed.reloadCleanTabs();
    }
  }
  async function commit() {
    const message = commitBox.value;
    if (!message.trim()) { ed.toast(tr('ssh.git.writeMsg'), true); commitBox.focus(); return; }
    const { staged, changes } = splitFiles();
    if (!staged.length) {
      if (!changes.length) return ed.toast(tr('ssh.git.nothingToCommit'));
      if (!(await ed.confirmBox(tr('ssh.git.nothingStaged'), tr('ssh.git.stageAllQ'), tr('ssh.git.stageAllCommit')))) return;
      if (!(await gitOp('git.stage', { paths: ['.'] }))) return;
    }
    const unsaved = ed.tabs.filter((t) => ed.isDirty(t) && ed.repo && t.path.startsWith(ed.repo + '/'));
    const r = await gitOp('git.commit', { message });
    if (r) { commitBox.value = ''; const hash = r.hash.slice(0, 7); ed.toast(unsaved.length ? tr('ssh.git.committedUnsaved', { hash, n: unsaved.length }) : tr('ssh.git.committed', { hash })); }
  }
  async function discard(list) {
    const untracked = list.filter((f) => f.kind === 'untracked').map((f) => f.path);
    const paths = list.filter((f) => f.kind !== 'untracked' && f.kind !== 'unmerged' && f.y !== '.').map((f) => f.path);
    if (!untracked.length && !paths.length) return;
    const what = list.length === 1 ? basename(list[0].path) : tr('ssh.git.nFiles', { n: list.length });
    const text = [
      paths.length && tr('ssh.git.lost', { what: paths.length === 1 && !untracked.length ? what : tr('ssh.git.nFilesMaybe', { n: paths.length }) }),
      untracked.length && tr('ssh.git.untrackedDeleted', { n: untracked.length }),
      tr('ssh.git.cantUndo'),
    ].filter(Boolean).join(' ');
    if (!(await ed.confirmBox(tr('ssh.git.discardTitle', { what }), text, tr('ssh.git.discard'), true))) return;
    await gitOp('git.discard', { paths, untracked }, { reload: true });
    ed.refreshTree();
  }
}
