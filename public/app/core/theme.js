// Applies the look: the chosen theme (built in or the user's own), adjusted by the user's fine-tuning.
// Everything becomes CSS variables and data-* attributes on <html>; css/themes.css draws the effects.
import { t } from '../../i18n/index.js';
import { alpha, cleanCss, cleanLook, derive, legible, luminance, mix, readableOn } from './theme-schema.js';
import { PRESETS } from './theme-presets.js';
import { state } from './state.js';

const CJK = '"PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Noto Sans CJK SC"';
export const FONT_STACK = {
  sans: `"Google Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", ${CJK}, sans-serif`,
  system: `system-ui, -apple-system, "Segoe UI", Roboto, ${CJK}, sans-serif`,
  rounded: `ui-rounded, "SF Pro Rounded", "Google Sans", "Hiragino Maru Gothic ProN", ${CJK}, sans-serif`,
  serif: `ui-serif, "New York", "Iowan Old Style", Charter, Georgia, "Songti SC", "Hiragino Mincho ProN", serif`,
  mono: `"Google Sans Code", ui-monospace, "SF Mono", Menlo, Consolas, ${CJK}, monospace`,
  classic: `Tahoma, "MS Sans Serif", "Segoe UI", Verdana, Geneva, ${CJK}, sans-serif`,
  segoe: `"Segoe UI", "Segoe UI Variable", Tahoma, "Helvetica Neue", Arial, ${CJK}, sans-serif`,
  grande: `"Lucida Grande", "Helvetica Neue", Helvetica, Arial, ${CJK}, sans-serif`,
  chicago: `Charcoal, Chicago, Geneva, "Lucida Grande", Tahoma, ${CJK}, sans-serif`,
};
const ANSI = {
  dark: ['#1b1f2a', '#f05d5d', '#3fcf8e', '#e7b34a', '#5aa2ff', '#c39bff', '#3fd0d4', '#c9d1e0', '#5b6478', '#ff7b7b', '#6ee7a8', '#ffd27a', '#86bbff', '#d7b8ff', '#7be8ea', '#ffffff'],
  light: ['#1f2430', '#c62f2f', '#12855a', '#a86b00', '#1f62d0', '#8a3fd1', '#0c7a80', '#6b7384', '#5b6478', '#e04848', '#18a06d', '#c98a00', '#3b7ff0', '#a35ee8', '#1497a0', '#9aa3b2'],
};
const LIGHT = matchMedia('(prefers-color-scheme: light)');

export const themeList = (prefs = state.prefs) => [...PRESETS, ...(prefs?.themes || [])];
export const themeName = (th) => (th.builtin ? t('theme.' + th.id) : th.name);
/** The saved look; older accounts only stored a theme name. */
export function lookOf(prefs = state.prefs) {
  if (prefs?.look) return cleanLook(prefs.look);
  const old = prefs?.theme;
  return cleanLook(!old || old === 'system' ? { mode: 'system' } : { mode: 'fixed', theme: old });
}
export function activeTheme(prefs = state.prefs, look = lookOf(prefs)) {
  const id = look.mode === 'system' ? (LIGHT.matches ? look.light : look.dark) : look.theme;
  const list = themeList(prefs);
  return list.find((x) => x.id === id) || list.find((x) => x.id === (LIGHT.matches && look.mode === 'system' ? 'light' : 'dark'));
}

/** A CSS background image for one of the background styles, in this theme's colors. */
export function backdropCss(kind, c) {
  const a = c.accent, b = c.accent2;
  switch (kind) {
    case 'glow': return `radial-gradient(1100px 650px at 0% 0%, ${alpha(a, 0.16)}, transparent 60%), radial-gradient(900px 600px at 100% 100%, ${alpha(b, 0.13)}, transparent 60%)`;
    case 'aurora': return `radial-gradient(60% 45% at 18% 8%, ${alpha(a, 0.3)}, transparent 70%), radial-gradient(48% 42% at 82% 0%, ${alpha(b, 0.26)}, transparent 70%), radial-gradient(70% 55% at 60% 105%, ${alpha(mix(a, b, 0.5), 0.18)}, transparent 70%)`;
    case 'grid': return `linear-gradient(${alpha(c.line, 0.6)} 1px, transparent 1px) 0 0 / 32px 32px, linear-gradient(90deg, ${alpha(c.line, 0.6)} 1px, transparent 1px) 0 0 / 32px 32px`;
    case 'dots': return `radial-gradient(${alpha(c.muted, 0.28)} 1px, transparent 1.6px) 0 0 / 22px 22px`;
    case 'sunset': return `linear-gradient(180deg, transparent 0%, ${alpha(b, 0.1)} 55%, ${alpha(a, 0.24)} 100%)`;
    case 'neon': return `radial-gradient(circle at 50% 125%, ${alpha(a, 0.5)}, transparent 48%), linear-gradient(${alpha(b, 0.1)} 1px, transparent 1px) 0 0 / 44px 44px, linear-gradient(90deg, ${alpha(b, 0.1)} 1px, transparent 1px) 0 0 / 44px 44px`;
    case 'stars': return [[20, 30, c.ink, 0.7, 1], [130, 70, c.ink, 0.45, 1], [210, 170, a, 0.75, 1.5], [70, 210, c.ink, 0.5, 1], [180, 20, b, 0.6, 1.2]]
      .map(([x, y, col, o, r]) => `radial-gradient(${r}px ${r}px at ${x}px ${y}px, ${alpha(col, o)}, transparent) 0 0 / 240px 240px`).join(', ')
      + `, radial-gradient(900px 600px at 100% 0%, ${alpha(b, 0.1)}, transparent 60%)`;
    case 'bliss': return 'radial-gradient(130% 55% at 28% 100%, #78b843 0 46%, #4f8f2a 47% 60%, transparent 61%), radial-gradient(80% 40% at 90% 100%, #6aa83a 0 50%, transparent 51%), radial-gradient(40% 12% at 30% 22%, rgba(255,255,255,.65), transparent 70%), linear-gradient(180deg, #2f6fd6 0%, #7fb2ee 55%, #bcd9f6 75%)';
    case 'harmony': return 'radial-gradient(70% 45% at 52% 58%, rgba(140, 215, 255, .75), transparent 70%), radial-gradient(120% 60% at 50% 120%, transparent 58%, rgba(170, 230, 255, .35) 60%, transparent 63%), radial-gradient(110% 55% at 40% 115%, transparent 60%, rgba(120, 200, 255, .3) 62%, transparent 66%), linear-gradient(165deg, #0a2f63 0%, #1663bb 48%, #0b3470 100%)';
    case 'pinstripe': return `repeating-linear-gradient(180deg, ${alpha('#ffffff', 0.55)} 0 2px, transparent 2px 4px)`;
    case 'crt': return 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,.45) 100%)';
    default: return 'none';
  }
}

/** Variables and attributes for a theme with the user's fine-tuning applied. */
export function resolve(theme, look) {
  const c = derive(theme);
  if (look.accent) { c.accent = look.accent; c.accentInk = readableOn(look.accent); }
  const light = theme.base === 'light';
  const font = look.font || theme.font, round = look.round ?? theme.round, backdrop = look.backdrop || theme.backdrop;
  const glass = look.glass ?? theme.glass, glow = look.glow ?? theme.glow, style = look.style || theme.style || 'modern';
  const solid = luminance(c.panel) > 0.35, text = (color) => legible(color, c.panel, c.panel2);
  const vars = {
    '--bg': c.bg, '--bg2': c.bg2, '--panel': c.panel, '--panel2': c.panel2, '--line': c.line, '--line2': c.line2,
    '--ink': c.ink, '--ink2': c.ink2, '--muted': c.muted, '--accent': c.accent, '--accent2': c.accent2, '--accent-ink': c.accentInk,
    '--accent-text': text(c.accent), '--danger': text(c.danger), '--warn': text(c.warn), // these are read as text, so they must stand out
    '--shadow': light ? '0 10px 30px rgba(20,30,60,.12)' : '0 10px 30px rgba(0,0,0,.35)',
    '--font-ui': FONT_STACK[font] || FONT_STACK.sans, '--round': String(round), '--ui-scale': String(look.scale),
    '--backdrop': backdropCss(backdrop, c), '--term-ansi': (theme.ansi || ANSI[light ? 'light' : 'dark']).join(','),
    // for window styles (css/styles.css): bevels, input fields, title bars, text drawn on the desktop
    '--hi': mix(c.panel, '#ffffff', 0.85), '--hi2': mix(c.panel, '#ffffff', 0.45), '--lo': mix(c.panel, '#000000', 0.4), '--lo2': mix(c.panel, '#000000', 0.9),
    '--field': solid ? mix(c.panel, '#ffffff', 0.92) : mix(c.panel, '#000000', 0.35), '--on-bg': readableOn(c.bg),
    '--title1': c.accent, '--title2': c.accent2, '--title-ink': c.accentInk,
  };
  const attrs = {
    'data-theme': theme.id, 'data-scheme': light ? 'light' : 'dark', 'data-glass': glass ? '' : null, 'data-glow': glow ? '' : null,
    'data-fx': backdrop === 'crt' ? 'crt' : null, 'data-motion': look.motion === 'auto' ? null : look.motion,
    'data-scaled': look.scale !== 1 ? '' : null, 'data-font': font, 'data-style': style, 'data-termhl': look.termColors ? null : 'off',
  };
  return { vars, attrs, colors: c, css: theme.css || '' };
}

const ATTRS = ['data-theme', 'data-scheme', 'data-glass', 'data-glow', 'data-fx', 'data-motion', 'data-scaled', 'data-font', 'data-style', 'data-termhl'];
let painted = [];
function paint({ vars, attrs, css = '' }) {
  let tag = document.getElementById('theme-css');
  if (!tag) { tag = document.createElement('style'); tag.id = 'theme-css'; document.head.append(tag); }
  tag.textContent = cleanCss(css); // text, never HTML
  const el = document.documentElement;
  for (const k of painted) el.style.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  painted = Object.keys(vars);
  for (const a of ATTRS) { const v = attrs[a]; if (v == null) el.removeAttribute(a); else el.setAttribute(a, v); }
  el.style.colorScheme = attrs['data-scheme'];
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', vars['--bg']);
  dispatchEvent(new CustomEvent('webdesk:look')); // terminals pick up the new colors
}

const CACHE = 'webdesk.look';
let saved = null; // the prefs of the look that is really chosen (not a preview)

/**
 * Show the look from `prefs`. With `theme` and/or `look`, show that instead without saving it as the
 * chosen look (live preview while editing); restoreLook() goes back.
 */
export function applyLook(prefs = state.prefs, { theme, look } = {}) {
  const l = look ? cleanLook(look) : lookOf(prefs);
  const r = resolve(theme || activeTheme(prefs, l), l);
  paint(r);
  if (!theme && !look) {
    saved = prefs;
    // On your own device, remember it so the next visit starts in your theme instead of flashing the default.
    try { if (state.me && !state.me.publicMode) localStorage.setItem(CACHE, JSON.stringify(r)); } catch {}
  }
  return r;
}
export const restoreLook = () => applyLook(saved);
export function forgetLook() { try { localStorage.removeItem(CACHE); } catch {} applyLook(null); }
/** Before sign-in: the look remembered on this device, if any. */
export function applyCachedLook() {
  let r = null; try { r = JSON.parse(localStorage.getItem(CACHE)); } catch {}
  if (r?.vars && r?.attrs) paint(r); else applyLook(null);
}
LIGHT.addEventListener('change', () => { if (lookOf(saved).mode === 'system') applyLook(saved); });
