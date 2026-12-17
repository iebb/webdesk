// The editor's screen. Its parts live in the files next to this one; each adds its functions and elements
// to the shared `ed` object, so a part calls another as ed.openFile(path) and all state is in one place.
import { addClone } from './clone.js';
import { addDialogs } from './dialogs.js';
import { join } from './dom.js';
import { addGitPanel } from './git-panel.js';
import { addGit } from './git.js';
import { addLayout } from './layout.js';
import { addQuickOpen } from './quick-open.js';
import { addStatus } from './status.js';
import { addTabs } from './tabs.js';
import { addTree } from './tree.js';

/** request(op, args, onProgress?) talks to the host; store remembers the last folder and recent files. */
export function buildUI({ CodeMirror, container, home, publicMode, request, store }) {
  const saved = store.get();
  const treeRoot = typeof saved.root === 'string' && saved.root.startsWith('/') ? saved.root : home;
  const ed = {
    CodeMirror, container, home, publicMode, request, store,
    coarse: matchMedia('(pointer: coarse)').matches,
    phone: matchMedia('(max-width: 560px)'),
    tilde: (x) => (home !== '/' && (x === home || x.startsWith(home + '/')) ? '~' + x.slice(home.length) : x),
    untilde: (x) => (x === '~' ? home : x.startsWith('~/') ? join(home, x.slice(2)) : x),
    // open files
    tabs: [], active: null,
    recent: Array.isArray(saved.recent) ? saved.recent.filter((x) => typeof x === 'string').slice(0, 30) : [],
    // file tree
    treeRoot, expanded: new Set([treeRoot]),
    dirs: new Map(), // path -> entries[] | Error
    // git
    repo: null, git: null, branches: null, log: [], gitBusy: false, gitTimer: null,
    gitMarks: new Map(), // path -> { letter, cls }
    rootCache: new Map(), // folder -> repository root | null
  };
  for (const add of [addLayout, addDialogs, addTabs, addStatus, addTree, addGit, addGitPanel, addClone, addQuickOpen]) add(ed);

  ed.showPane('files');
  ed.activate(null);
  (async () => {
    try { await ed.loadDir(ed.treeRoot); }
    catch { if (ed.treeRoot !== ed.home) { ed.treeRoot = ed.home; ed.expanded = new Set([ed.home]); ed.pathInput.value = ed.tilde(ed.home); await ed.loadDir(ed.home).catch(() => {}); } }
    ed.renderTree(); ed.updateStatus();
  })();
  if (ed.phone.matches) ed.drawer(true);

  return {
    dirtyCount: ed.dirtyCount,
    focus: () => { if (ed.active) ed.cm.focus(); },
    dispose() { clearTimeout(ed.gitTimer); ed.ro.disconnect(); ed.closeMenu(); ed.root.remove(); },
  };
}
