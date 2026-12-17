// The frame: sidebar, tab bar, CodeMirror host, welcome card and status bar.
import { t as tr } from '/i18n/index.js';
import { btn, dirname, el, ibtn, icon } from './dom.js';

export function addLayout(ed) {
  Object.assign(ed, { drawer, showPane });

  const pathInput = ed.pathInput = el('input', { class: 'ed-input ed-path', value: ed.tilde(ed.treeRoot), spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': tr('ssh.ed.folder'),
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); ed.setRoot(ed.untilde(pathInput.value.trim())); } } });
  const tree = ed.tree = el('div', { class: 'ed-tree', role: 'tree' });
  const filesPane = el('div', { class: 'ed-pane' },
    el('div', { class: 'ed-pathbar' },
      el('div', { class: 'ed-group ed-grow' }, ibtn('up', tr('ssh.ed.parent'), () => ed.setRoot(dirname(ed.treeRoot))), pathInput),
      el('div', { class: 'ed-group' }, ibtn('newfile', tr('ssh.ed.newFile'), () => ed.newEntry(ed.treeRoot, false)), ibtn('newdir', tr('ssh.ed.newFolder'), () => ed.newEntry(ed.treeRoot, true)), ibtn('refresh', tr('ssh.ed.refresh'), () => ed.refreshTree()))),
    tree);
  const gitPane = ed.gitPane = el('div', { class: 'ed-pane ed-git', hidden: true });
  const gitBadge = ed.gitBadge = el('span', { class: 'ed-badge', hidden: true });
  const sideBtn = (name, label, ic) => el('button', { type: 'button', class: 'ed-stab', role: 'tab', 'data-pane': name, onclick: () => showPane(name) }, icon(ic), el('span', { textContent: label }), name === 'git' ? gitBadge : null);
  const side = el('aside', { class: 'ed-side' },
    el('div', { class: 'ed-stabs', role: 'tablist' }, sideBtn('files', tr('ssh.ed.files'), 'files'), sideBtn('git', tr('ssh.ed.git'), 'git'), ibtn('x', tr('ssh.ed.closePanel'), () => drawer(false), 'ed-drawer-x')),
    filesPane, gitPane);
  const scrim = el('div', { class: 'ed-scrim', onclick: () => drawer(false) });
  const tabstrip = ed.tabstrip = el('div', { class: 'ed-tabstrip', role: 'tablist' });
  const tabbar = el('div', { class: 'ed-tabs' },
    ibtn('menu', tr('ssh.ed.filesAndGit'), () => drawer(true), 'ed-drawer-btn'),
    tabstrip,
    el('div', { class: 'ed-group ed-tabacts' },
      ibtn('quick', tr('ssh.ed.quickOpenKey'), () => ed.quickOpen()),
      ibtn('search', tr('ssh.ed.findKey'), () => { if (ed.active) { cm.focus(); cm.execCommand('find'); } }),
      ibtn('save', tr('ssh.ed.saveKey'), () => ed.save())));
  const host = el('div', { class: 'ed-host' });
  const welcome = ed.welcome = el('div', { class: 'ed-welcome' },
    el('div', { class: 'ed-welcome-card' },
      el('b', { textContent: tr('ssh.ed.noFile') }),
      el('p', { textContent: tr('ssh.ed.pickFile') }),
      el('div', { class: 'ed-keys' },
        el('span', {}, el('kbd', { textContent: 'Ctrl' }), '+', el('kbd', { textContent: 'P' }), ' ' + tr('ssh.ed.quickOpen')),
        el('span', {}, el('kbd', { textContent: 'Ctrl' }), '+', el('kbd', { textContent: 'S' }), ' ' + tr('ssh.ed.save')),
        el('span', {}, el('kbd', { textContent: 'Ctrl' }), '+', el('kbd', { textContent: 'F' }), ' ' + tr('ssh.ed.find'))),
      el('div', { class: 'ed-group' }, btn(tr('ssh.ed.browse'), () => { showPane('files'); drawer(true); }, 'ed-phone-only'), btn(tr('ssh.ed.quickOpen'), () => ed.quickOpen()))));
  const st = ed.st = {
    path: el('span', { class: 'ed-st-path' }),
    branch: el('button', { type: 'button', class: 'ed-st-branch', hidden: true, onclick: () => { showPane('git'); drawer(true); } }),
    pos: el('span', { class: 'ed-st-pos' }), lang: el('span', { class: 'ed-st-lang' }), save: el('span', { class: 'ed-st-save' }),
  };
  const status = el('div', { class: 'ed-status' }, st.path, st.branch, st.pos, st.lang, st.save);
  const main = el('div', { class: 'ed-main' }, tabbar, el('div', { class: 'ed-body' }, host, welcome), status);
  const toasts = ed.toasts = el('div', { class: 'ed-toasts', 'aria-live': 'polite' });
  const root = ed.root = el('div', { class: 'ed-root' }, side, scrim, main, toasts);
  ed.container.append(root);

  const blank = ed.blank = ed.CodeMirror.Doc('');
  const cm = ed.cm = ed.CodeMirror(host, {
    value: blank, theme: 'webdesk', lineNumbers: true, matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true,
    indentUnit: 2, tabSize: 4, readOnly: 'nocursor', inputStyle: ed.coarse ? 'contenteditable' : 'textarea', spellcheck: false, autocorrect: false, autocapitalize: false,
    extraKeys: {
      'Ctrl-S': () => ed.save(), 'Cmd-S': () => ed.save(), 'Ctrl-P': () => ed.quickOpen(), 'Cmd-P': () => ed.quickOpen(),
      Tab: (c) => (c.somethingSelected() ? c.indentSelection('add') : c.replaceSelection(c.getOption('indentWithTabs') ? '\t' : ' '.repeat(c.getOption('indentUnit')), 'end')),
      'Shift-Tab': 'indentLess', Esc: () => {},
    },
  });
  cm.on('cursorActivity', () => ed.updateStatus());
  const ro = ed.ro = new ResizeObserver(() => cm.refresh()); ro.observe(host);
  // Ctrl/Cmd+S and +P anywhere in the editor (tree, git panel), not only inside CodeMirror.
  root.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); ed.save(); } else if (k === 'p') { e.preventDefault(); ed.quickOpen(); }
  });

  function drawer(open) { root.classList.toggle('ed-drawer-open', !!open); }

  function showPane(name) {
    filesPane.hidden = name !== 'files'; gitPane.hidden = name !== 'git';
    for (const b of side.querySelectorAll('.ed-stab')) { b.classList.toggle('ed-active', b.dataset.pane === name); b.setAttribute('aria-selected', String(b.dataset.pane === name)); }
    if (name === 'git') { ed.renderGit(); ed.updateRepo(true); }
  }
}
