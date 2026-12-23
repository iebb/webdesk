// The theme editor: every color, the font, corners, background and effects of one of your own themes.
// The page behind it shows the result while you edit; Cancel puts back what was there.
import { t } from '../../i18n/index.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { state } from '../core/state.js';
import {
  BACKDROPS, cleanTheme, COLOR_KEYS, contrastIssues, derive, FONTS, fromAccent, fromHsl, MAX_CSS, MAX_THEMES, OPTIONAL, STYLES,
} from '../core/theme-schema.js';
import { applyLook, activeTheme, lookOf, resolve, restoreLook, themeName } from '../core/theme.js';
import { copy, dialog, toast } from '../core/ui.js';
import { flushLook, savePrefs } from './appearance.js';

const GROUPS = [['surfaces', ['bg', 'bg2', 'panel', 'panel2', 'line', 'line2']], ['text', ['ink', 'ink2', 'muted']], ['accents', ['accent', 'accent2', 'accentInk']], ['status', ['danger', 'warn']]];
export const newId = () => 'my-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

/** Save a theme into the user's list (and, when `select`, make it the one in use). */
async function store(theme, { select = false } = {}) {
  await flushLook(); // a fine-tuning change may still be waiting
  const mine = state.prefs?.themes || [];
  const exists = mine.some((x) => x.id === theme.id);
  if (!exists && mine.length >= MAX_THEMES) throw new Error(t('look.limit', { n: MAX_THEMES }));
  const themes = exists ? mine.map((x) => (x.id === theme.id ? theme : x)) : [...mine, theme];
  const look = lookOf();
  if (select) { if (look.mode === 'system') look[theme.base === 'light' ? 'light' : 'dark'] = theme.id; else look.theme = theme.id; }
  await savePrefs({ themes, ...(select ? { look } : {}) });
}

/** A copy of `source` (or of the theme in use) in the editor, saved as a new theme. */
export function duplicateTheme(source, done) {
  const from = source || activeTheme();
  const { builtin, ...rest } = structuredClone(from);
  editTheme({ ...rest, id: newId(), name: t('look.copyName', { name: themeName(from) }).slice(0, 40) }, { isNew: true, onSaved: done });
}

export function editTheme(source, { isNew = false, onSaved } = {}) {
  const draft = cleanTheme(structuredClone(source), source.id);
  const keepLook = { ...lookOf(), accent: '', font: '', round: null, backdrop: '', glass: null, glow: null, style: '' }; // show the theme's own values
  const warns = h('div', { class: 'warns', role: 'status' });
  const rows = {};
  const update = () => {
    const c = derive(draft);
    for (const k of COLOR_KEYS) {
      const r = rows[k]; if (!r) continue;
      const own = k in draft.colors;
      r.color.value = c[k]; if (document.activeElement !== r.text) r.text.value = c[k];
      if (r.auto) { r.auto.checked = !own; r.el.classList.toggle('derived', !own); }
    }
    warns.replaceChildren(...contrastIssues(c).map((x) => h('p', {}, '⚠ ' + t('look.lowContrast', { what: t('look.cc.' + x.what), ratio: x.ratio, min: x.min }))));
    applyLook(state.prefs, { theme: draft, look: keepLook });
  };
  const setColor = (k, v) => { draft.colors[k] = v; update(); };

  const colorRow = (k) => {
    const color = h('input', { type: 'color', 'aria-label': t('look.c.' + k), oninput: (e) => setColor(k, e.target.value) });
    const text = h('input', { type: 'text', maxlength: 7, spellcheck: 'false', 'aria-label': t('look.c.' + k),
      onchange: (e) => { const v = e.target.value.trim().toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v)) setColor(k, v); else update(); } });
    const auto = OPTIONAL.includes(k) && h('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) delete draft.colors[k]; else draft.colors[k] = derive(draft)[k]; update(); } });
    const el = h('div', { class: 'tc' }, h('span', {}, t('look.c.' + k), ' ', auto && h('label', { class: 'auto' }, auto, t('look.auto'))), h('div', { class: 'colorrow' }, color, text));
    rows[k] = { el, color, text, auto };
    return el;
  };
  const sel = (label, value, options, onchange) => h('label', { class: 'field' }, label,
    h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l))));
  const check = (label, key) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft[key], onchange: (e) => { draft[key] = e.target.checked; update(); } }), label);

  const name = h('input', { name: 'name', value: draft.name, maxlength: 40, required: true, autocomplete: 'off' });
  const baseSeg = h('div', { class: 'seg', role: 'group', 'aria-label': t('look.base') }, ['dark', 'light'].map((b) =>
    h('button', { type: 'button', class: draft.base === b ? 'on' : '', 'data-base': b, onclick: (e) => { draft.base = b; for (const x of baseSeg.children) x.classList.toggle('on', x === e.currentTarget); update(); } }, t('look.base.' + b))));
  const regenerate = (accent) => {
    const keep = { danger: draft.colors.danger, warn: draft.colors.warn };
    draft.colors = Object.fromEntries(Object.entries({ ...fromAccent(accent, draft.base), ...keep }).filter(([, v]) => v));
    redraw();
  };
  const surprise = () => {
    draft.base = Math.random() < 0.65 ? 'dark' : 'light';
    draft.font = pickOne(['sans', 'sans', 'rounded', 'serif', 'system', 'mono']);
    draft.round = pickOne([0, 0.4, 1, 1, 1.5, 2]);
    draft.backdrop = pickOne(['none', 'glow', 'aurora', 'dots', 'grid', 'sunset', 'stars', 'neon']);
    draft.glass = Math.random() < 0.35; draft.glow = draft.base === 'dark' && Math.random() < 0.35;
    delete draft.ansi;
    regenerate(fromHsl(Math.random() * 360, 0.6 + Math.random() * 0.3, draft.base === 'light' ? 0.45 : 0.62));
  };

  const ansiBox = h('div');
  const drawAnsi = () => {
    const on = Array.isArray(draft.ansi);
    const pal = on ? draft.ansi : resolve(draft, keepLook).vars['--term-ansi'].split(',');
    ansiBox.replaceChildren(
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => { if (e.target.checked) draft.ansi = [...pal]; else delete draft.ansi; drawAnsi(); update(); } }), t('look.ansiOwn')),
      h('div', { class: 'ansi' }, pal.map((col, i) => h('input', { type: 'color', value: col, disabled: !on, 'aria-label': t('look.ansiN', { n: i }),
        oninput: (e) => { draft.ansi[i] = e.target.value; update(); } }))));
  };

  // The theme's own CSS: anything the settings above can't do. Previewed as you type.
  let cssTimer = null;
  const cssBox = h('textarea', { rows: 10, maxlength: MAX_CSS, spellcheck: 'false', class: 'mono', 'aria-label': t('look.css'),
    placeholder: ':root[data-style="win98"] .card { … }\n.topbar h1 { letter-spacing: .2em; }',
    oninput: (e) => { draft.css = e.target.value; clearTimeout(cssTimer); cssTimer = setTimeout(update, 250); } }, draft.css || '');
  const form = h('div', { class: 'tedit' });
  function redraw() {
    for (const x of baseSeg.children) x.classList.toggle('on', x.dataset.base === draft.base);
    form.replaceChildren(
      h('div', { class: 'two' }, h('label', { class: 'field' }, t('look.name'), name), h('div', { class: 'field' }, t('look.base'), baseSeg)),
      h('div', { class: 'acts', style: 'margin:2px 0 6px' },
        h('button', { type: 'button', class: 'btn sm', onclick: () => regenerate(draft.colors.accent) }, icon('palette'), t('look.generate')),
        h('button', { type: 'button', class: 'btn sm', onclick: surprise }, icon('agent'), t('look.surprise'))),
      ...GROUPS.flatMap(([g, keys]) => [h('div', { class: 'tgroup' }, t('look.g.' + g)), h('div', { class: 'tcolors' }, keys.map(colorRow))]),
      warns,
      h('div', { class: 'tgroup' }, t('look.style')),
      sel(t('look.chrome'), draft.style, STYLES.map((s) => [s, t('look.chrome.' + s)]), (v) => { draft.style = v; update(); }),
      h('div', { class: 'two' },
        sel(t('look.font'), draft.font, FONTS.map((f) => [f, t('look.font.' + f)]), (v) => { draft.font = v; update(); }),
        sel(t('look.backdrop'), draft.backdrop, BACKDROPS.map((b) => [b, t('look.bd.' + b)]), (v) => { draft.backdrop = v; update(); })),
      h('label', { class: 'field' }, t('look.round'), h('input', { type: 'range', min: 0, max: 2, step: 0.1, value: draft.round, oninput: (e) => { draft.round = Number(e.target.value); update(); } })),
      h('div', { class: 'acts', style: 'gap:16px' }, check(t('look.glass'), 'glass'), check(t('look.glow'), 'glow')),
      h('details', {}, h('summary', {}, t('look.terminal')), h('p', { class: 'muted small' }, t('look.terminalHint')), ansiBox),
      h('details', { open: !!draft.css }, h('summary', {}, t('look.css')), h('p', { class: 'muted small' }, t('look.cssHint')), cssBox));
    drawAnsi(); update();
  }
  redraw();

  const dlg = dialog(isNew ? t('look.new') : t('look.editTitle', { name: draft.name }), [form,
    h('div', { class: 'acts', style: 'margin-top:12px' }, h('button', { type: 'button', class: 'btn sm ghost', onclick: () => exportTheme({ ...draft, name: name.value }) }, icon('share'), t('look.export')))], {
    wide: true, submit: t('common.save'),
    onSubmit: async () => {
      const clean = cleanTheme({ ...draft, name: name.value }, draft.id);
      if (!clean) throw new Error(t('look.importBad'));
      await store(clean, { select: isNew });
      toast(t('look.saved', { name: clean.name }));
      onSaved?.();
    },
    onClose: () => restoreLook(),
  });
  dlg.classList.add('live');
  dlg.addEventListener('close', () => dlg.classList.remove('live'), { once: true });
}

/** Copy a theme as JSON, and download it as a file. */
export function exportTheme(theme) {
  const { id, builtin, ...rest } = theme;
  const text = JSON.stringify({ webdesk: 'theme', version: 1, theme: rest }, null, 2);
  copy(text);
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: `${(rest.name || 'theme').replace(/[^\w-]+/g, '-').toLowerCase()}.webdesk-theme.json` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function importThemeDialog(done) {
  const box = h('textarea', { name: 'json', rows: 8, spellcheck: 'false', placeholder: '{ "webdesk": "theme", … }' });
  const file = h('input', { type: 'file', hidden: true, accept: '.json,application/json', onchange: async () => { const f = file.files[0]; if (f && f.size < 64 << 10) box.value = await f.text(); file.value = ''; } });
  dialog(t('look.importTitle'), [h('p', { class: 'muted small' }, t('look.importHint')), box, file,
    h('div', { class: 'acts', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, icon('folder'), t('look.chooseFile')))], {
    submit: t('look.import'),
    onSubmit: async () => {
      let x; try { x = JSON.parse(box.value); } catch { throw new Error(t('look.importBad')); }
      const theme = cleanTheme(x?.webdesk === 'theme' ? x.theme : x, newId());
      if (!theme) throw new Error(t('look.importBad'));
      if (theme.css && !confirm(t('look.cssImportWarn'))) return;
      await store(theme);
      toast(t('look.imported', { name: theme.name }));
      done?.();
    },
  });
}
