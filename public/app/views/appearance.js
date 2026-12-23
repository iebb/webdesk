// Settings → Appearance: pick a theme (or one for light and one for dark), fine-tune it, manage your own
// themes, and choose the language. Everything is saved to the account.
import { LANGS, setLang, t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { state } from '../core/state.js';
import { BACKDROPS, cleanLook, FONTS, MOTIONS, SCALE_MAX, SCALE_MIN, STYLES } from '../core/theme-schema.js';
import { applyLook, lookOf, resolve, themeList, themeName } from '../core/theme.js';
import { toast } from '../core/ui.js';
import { duplicateTheme, editTheme, exportTheme, importThemeDialog } from './theme-editor.js';

/** Save part of the preferences, then show the result. */
export async function savePrefs(patch) {
  state.prefs = await api('prefs', { method: 'PUT', body: patch });
  applyLook(state.prefs);
}

// Changes to the look are saved one at a time, each merged into the newest saved look. A slider's delayed
// save therefore can't bring back a theme you have since replaced.
let waiting = {}, saveTimer = null, saving = Promise.resolve();
export const previewLook = () => applyLook(state.prefs, { look: { ...lookOf(), ...waiting } });
/** Save what is waiting now. Resolves once every earlier change is saved too. */
export function flushLook() {
  clearTimeout(saveTimer);
  const run = saving.then(async () => {
    if (!Object.keys(waiting).length) return;
    const patch = waiting; waiting = {};
    await savePrefs({ look: { ...lookOf(), ...patch } });
    if (Object.keys(waiting).length) previewLook(); // changed again meanwhile
  });
  saving = run.catch(() => {});
  return run;
}
/** Change part of the look; with a delay, wait that long for more changes first. */
export function saveLook(patch, delay = 0) {
  Object.assign(waiting, patch);
  if (!delay) return flushLook();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flushLook().catch((e) => toast(e.message, true)), delay);
  return Promise.resolve();
}

/** A small picture of the app drawn in a theme's colors. */
export function themePreview(theme) {
  const { vars, colors: c } = resolve(theme, cleanLook({}));
  const style = [['bg', c.bg], ['bg2', c.bg2], ['panel', c.panel], ['line', c.line], ['ink', c.ink], ['muted', c.muted], ['accent', c.accent], ['accent2', c.accent2],
    ['round', vars['--round']], ['font', vars['--font-ui']], ['backdrop', vars['--backdrop']],
    ['glow', theme.glow ? `0 0 10px ${c.accent}` : 'none']].map(([k, v]) => `--p-${k}:${v}`).join(';');
  return h('div', { class: 'tprev', style, 'data-style': theme.style || 'modern', 'aria-hidden': 'true' },
    h('div', { class: 'ps' }, h('i'), h('i'), h('i'), h('i')),
    h('div', { class: 'pm' }, h('span', { class: 'pt' }, 'Aa'), h('div', { class: 'pc' }, h('i'), h('i')), h('div', { class: 'pb' })));
}

export function appearanceTab(body, rerender) {
  const look = lookOf();
  const setLook = async (patch) => {
    try { await saveLook(patch); } catch (e) { toast(e.message, true); }
    rerender();
  };

  // ---- which theme ----
  const mode = h('div', { class: 'seg', role: 'group', 'aria-label': t('look.mode') },
    [['fixed', t('look.modeFixed')], ['system', t('look.modeSystem')]].map(([m, label]) =>
      h('button', { type: 'button', class: look.mode === m ? 'on' : '', 'aria-pressed': String(look.mode === m), onclick: () => setLook({ mode: m }) }, label)));
  const all = themeList();
  const pick = (name, value, base) => h('label', { class: 'field' }, t(name),
    h('select', { onchange: (e) => setLook({ [base]: e.target.value }) }, all.map((x) => h('option', { value: x.id, selected: x.id === value }, themeName(x)))));
  const mine = state.prefs?.themes || [];
  const choose = (x) => setLook(look.mode === 'system' ? { [x.base === 'light' ? 'light' : 'dark']: x.id } : { theme: x.id });
  const tcard = (x) => {
    const on = look.mode === 'system' ? [look.light, look.dark].includes(x.id) : look.theme === x.id;
    const act = (ic, title, fn) => h('button', { type: 'button', title, 'aria-label': title, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(ic));
    return h('div', { class: 'tcard' + (on ? ' on' : ''), role: 'button', tabindex: '0', 'aria-pressed': String(on), 'aria-label': themeName(x),
      onclick: () => choose(x), onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(x); } } },
    themePreview(x),
    h('div', { class: 'tmeta' }, h('b', {}, themeName(x)),
      look.mode === 'system' && x.id === look.light && h('span', { class: 'chip' }, t('look.forLight')),
      look.mode === 'system' && x.id === look.dark && h('span', { class: 'chip' }, t('look.forDark'))),
    h('div', { class: 'tacts' },
      !x.builtin && act('pencil', t('look.edit'), () => editTheme(x, { onSaved: rerender })),
      act('copy', t('look.duplicate'), () => duplicateTheme(x, rerender)),
      !x.builtin && act('share', t('look.export'), () => exportTheme(x)),
      !x.builtin && act('trash', t('common.remove'), async () => {
        if (!confirm(t('look.deleteConfirm', { name: x.name }))) return;
        try { await savePrefs({ themes: mine.filter((y) => y.id !== x.id) }); } catch (e) { toast(e.message, true); }
        rerender();
      })));
  };
  const themesCard = h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('div', { class: 'grow' }, h('h3', {}, t('look.themes')), h('p', { class: 'desc' }, t('look.themesDesc'))),
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn sm primary', onclick: () => duplicateTheme(null, rerender) }, icon('plus'), t('look.new')),
        h('button', { type: 'button', class: 'btn sm', onclick: () => importThemeDialog(rerender) }, icon('folder'), t('look.import')))),
    h('div', { class: 'lookhead' }, mode),
    look.mode === 'system' && h('div', { class: 'syspair' }, pick('look.forLight', look.light, 'light'), pick('look.forDark', look.dark, 'dark')),
    mine.length > 0 && [h('div', { class: 'tgroup' }, t('look.mine')), h('div', { class: 'tgallery' }, mine.map(tcard))],
    h('div', { class: 'tgroup' }, t('look.builtIn')), h('div', { class: 'tgallery' }, all.filter((x) => x.builtin).map(tcard)));

  // ---- fine-tuning: live while you move a control, saved shortly after ----
  const tune = { ...look };
  const change = (patch, now = false) => {
    Object.assign(tune, patch);
    saveLook(patch, now ? 1 : 400);
    previewLook();
  };
  const select = (label, value, options, onchange) => h('label', { class: 'field' }, label,
    h('select', { onchange: (e) => onchange(e.target.value) }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l))));
  const tri = (v) => (v == null ? '' : v ? 'on' : 'off');
  const fromTri = (v) => (v === '' ? null : v === 'on');
  const def = t('look.themeDefault');
  const accentText = h('input', { type: 'text', value: tune.accent, placeholder: def, maxlength: 7, spellcheck: 'false', 'aria-label': t('look.accent'),
    onchange: (e) => { const v = e.target.value.trim().toLowerCase(); if (!v || /^#[0-9a-f]{6}$/.test(v)) { accentColor.value = v || '#22c993'; change({ accent: v }, true); } else e.target.value = tune.accent; } });
  const accentColor = h('input', { type: 'color', value: tune.accent || resolve(themeList().find((x) => x.id === look.theme) || themeList()[0], cleanLook({})).colors.accent, 'aria-label': t('look.accent'),
    oninput: (e) => { accentText.value = e.target.value; change({ accent: e.target.value }); } });
  const range = (label, key, min, max, step, fmt, fallback) => {
    const out = h('span', { class: 'rangeval' }, tune[key] == null ? def : fmt(tune[key]));
    return h('label', { class: 'field' }, h('span', {}, label, out),
      h('input', { type: 'range', min, max, step, value: tune[key] ?? fallback, oninput: (e) => { const v = Number(e.target.value); out.textContent = fmt(v); change({ [key]: v }); } }));
  };
  const tuneCard = h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('div', { class: 'grow' }, h('h3', {}, t('look.tweaks')), h('p', { class: 'desc' }, t('look.tweaksDesc'))),
      h('button', { type: 'button', class: 'btn sm', onclick: () => setLook({ accent: '', font: '', round: null, scale: 1, backdrop: '', glass: null, glow: null, motion: 'auto', style: '', termColors: true }) }, icon('refresh'), t('look.reset'))),
    h('div', { class: 'tune' },
      select(t('look.chrome'), tune.style, [['', def], ...STYLES.map((s) => [s, t('look.chrome.' + s)])], (v) => change({ style: v }, true)),
      h('div', { class: 'field' }, t('look.accent'), h('div', { class: 'colorrow' }, accentColor, accentText,
        h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { accentText.value = ''; change({ accent: '' }, true); } }, def))),
      select(t('look.font'), tune.font, [['', def], ...FONTS.map((f) => [f, t('look.font.' + f)])], (v) => change({ font: v }, true)),
      range(t('look.round'), 'round', 0, 2, 0.1, (v) => (v === 0 ? t('look.roundSharp') : `${Math.round(v * 100)}%`), 1),
      range(t('look.scale'), 'scale', SCALE_MIN, SCALE_MAX, 0.05, (v) => `${Math.round(v * 100)}%`, 1),
      select(t('look.backdrop'), tune.backdrop, [['', def], ...BACKDROPS.map((b) => [b, t('look.bd.' + b)])], (v) => change({ backdrop: v }, true)),
      select(t('look.glass'), tri(tune.glass), [['', def], ['on', t('common.on')], ['off', t('common.off')]], (v) => change({ glass: fromTri(v) }, true)),
      select(t('look.glow'), tri(tune.glow), [['', def], ['on', t('common.on')], ['off', t('common.off')]], (v) => change({ glow: fromTri(v) }, true)),
      select(t('look.motion'), tune.motion, MOTIONS.map((m) => [m, t('look.motion.' + m)]), (v) => change({ motion: v }, true)),
      select(t('look.termColors'), tri(tune.termColors), [['on', t('common.on')], ['off', t('common.off')]], (v) => change({ termColors: v === 'on' }, true))));

  const langCard = h('div', { class: 'card' }, h('h3', {}, t('sec.language')),
    h('label', { class: 'field', style: 'margin:8px 0 0;max-width:260px' },
      h('select', { name: 'lang', 'aria-label': t('sec.language'), onchange: async (e) => { const v = e.target.value; setLang(v); try { await savePrefs({ lang: v }); } catch {} rerender(true); } },
        LANGS.map(([code, name]) => h('option', { value: code, selected: (state.prefs?.lang || 'auto') === code }, code === 'auto' ? t('lang.auto') : name)))));

  body.replaceChildren(themesCard, tuneCard, langCard);
}
