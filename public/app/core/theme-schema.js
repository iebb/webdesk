// Theme data: what a theme and the user's look settings may contain, the checks for anything stored or
// imported, and the color math. Pure (no DOM): the server checks saved preferences with it too.
//
// A theme:  { id, name, base: 'dark'|'light', colors: { bg, panel, line, ink, muted, accent, ...optional },
//             ansi?: [16 colors], font, round (0..2), backdrop, glass, glow,
//             style: window style (css/styles.css), css?: the theme's own CSS }
// The look: { mode: 'fixed'|'system', theme, light, dark, accent, font, round, scale, backdrop, glass, glow, motion, style, termColors }
//           Empty / null fields mean "use the theme's own value".
// Every value is either a #rrggbb color, a number in range, or one of a fixed list. The one free-text field is
// a theme's own CSS: cleanCss() keeps it from loading anything from outside (and the page's CSP blocks that too).

export const REQUIRED = ['bg', 'panel', 'line', 'ink', 'muted', 'accent'];
export const OPTIONAL = ['bg2', 'panel2', 'line2', 'ink2', 'accent2', 'accentInk', 'danger', 'warn'];
export const COLOR_KEYS = [...REQUIRED, ...OPTIONAL];
export const FONTS = ['sans', 'system', 'rounded', 'serif', 'mono', 'classic', 'chicago', 'grande', 'segoe'];
export const BACKDROPS = ['none', 'glow', 'aurora', 'grid', 'dots', 'sunset', 'neon', 'stars', 'crt', 'bliss', 'pinstripe', 'harmony'];
export const STYLES = ['modern', 'win98', 'winxp', 'platinum', 'aqua', 'aero'];
export const MAX_CSS = 16 << 10;
export const MOTIONS = ['auto', 'full', 'reduced'];
export const MAX_THEMES = 24;
export const SCALE_MIN = 0.85;
export const SCALE_MAX = 1.3;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const CUSTOM_ID = /^my-[a-z0-9]{4,20}$/;

const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v * 100) / 100)) : null);
const flag = (v) => (typeof v === 'boolean' ? v : null);
const pick = (v, list, d) => (list.includes(v) ? v : d);

/**
 * A theme's own CSS, made safe to put in a <style> element: no way out of it (</style>), no @import, and no
 * url() except data: URLs, so it can't load anything or send anything anywhere. Backslash escapes are removed
 * because they could spell those words in a way the checks would miss.
 */
export function cleanCss(css) {
  return String(css ?? '').slice(0, MAX_CSS).replace(/\\/g, '').replace(/<\s*\/?\s*style/gi, '')
    .split(/@import/i).map((x, i) => (i ? x.replace(/^[^;]*;?/, '') : x)).join(' ') // the space keeps "@im" + "port" apart
    .replace(/url\((?!\s*['"]?\s*data:)[^)]*(\)|$)/gi, 'none')
    .replace(/(['"])\s*(?:(?:https?|wss?|ftp|file):|(?:[a-z][a-z0-9+.-]*:)?\/\/)(?:(?!\1)[^])*\1/gi, '""') // addresses in strings, as in image-set()
    .replace(/(expression|-moz-binding|behavior)\s*[:(]/gi, '').trim();
}

/** A clean theme, or null when it lacks a required color. */
export function cleanTheme(t, id = t?.id) {
  if (!t || typeof t !== 'object' || !t.colors || typeof t.colors !== 'object') return null;
  const colors = {};
  for (const k of COLOR_KEYS) { const c = hex(t.colors[k]); if (c) colors[k] = c; }
  if (REQUIRED.some((k) => !colors[k])) return null;
  const ansi = Array.isArray(t.ansi) && t.ansi.length === 16 && t.ansi.every(hex) ? t.ansi.map(hex) : null;
  return {
    id: typeof id === 'string' && ID.test(id) ? id : 'my-theme',
    name: String(t.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || 'Theme',
    base: t.base === 'light' ? 'light' : 'dark',
    colors, ...(ansi ? { ansi } : {}),
    font: pick(t.font, FONTS, 'sans'), round: num(t.round, 0, 2) ?? 1, backdrop: pick(t.backdrop, BACKDROPS, 'none'),
    glass: !!t.glass, glow: !!t.glow, style: pick(t.style, STYLES, 'modern'),
    ...(t.css && cleanCss(t.css) ? { css: cleanCss(t.css) } : {}),
  };
}

/** The user's own themes: valid ones only, unique ids starting with "my-", at most MAX_THEMES. */
export function cleanThemes(list) {
  const out = [], seen = new Set();
  for (const t of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_THEMES) break;
    if (typeof t?.id !== 'string' || !CUSTOM_ID.test(t.id) || seen.has(t.id)) continue;
    const c = cleanTheme(t);
    if (c) { seen.add(c.id); out.push(c); }
  }
  return out;
}

export function cleanLook(l) {
  const x = l && typeof l === 'object' ? l : {};
  const id = (v, d) => (typeof v === 'string' && ID.test(v) ? v : d);
  return {
    mode: x.mode === 'system' ? 'system' : 'fixed',
    theme: id(x.theme, 'dark'), light: id(x.light, 'light'), dark: id(x.dark, 'dark'),
    accent: hex(x.accent) || '', font: FONTS.includes(x.font) ? x.font : '', round: num(x.round, 0, 2),
    scale: num(x.scale, SCALE_MIN, SCALE_MAX) ?? 1, backdrop: BACKDROPS.includes(x.backdrop) ? x.backdrop : '',
    glass: flag(x.glass), glow: flag(x.glow), motion: pick(x.motion, MOTIONS, 'auto'), style: STYLES.includes(x.style) ? x.style : '', termColors: x.termColors !== false,
  };
}

// ---------------- color math ----------------
export const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const toHex = (c) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
export const alpha = (h, a) => `rgba(${rgb(h).join(',')},${a})`;
export function luminance(h) {
  const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
/** The color itself if text in it can be read on every one of the backgrounds, else the nearest darker or lighter one that can. */
export function legible(color, ...bgs) {
  const to = readableOn(bgs[0]); let c = color;
  for (let i = 1; i <= 20 && bgs.some((bg) => contrast(c, bg) < 4.5); i++) c = mix(color, to, i / 20);
  return c;
}
export const readableOn = (bg) => (contrast(bg, '#ffffff') >= contrast(bg, '#0b0d12') ? '#ffffff' : '#0b0d12');

export function toHsl(h) {
  const [r, g, b] = rgb(h).map((v) => v / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s, l];
}
export function fromHsl(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  return toHex([0, 8, 4].map((n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
}
export const rotate = (h, deg) => { const [x, s, l] = toHsl(h); return fromHsl(x + deg, s, l); };

/** Every color a theme uses: the ones it names, and the rest worked out from them. */
export function derive(t) {
  const c = { ...t.colors }, dark = t.base !== 'light';
  c.bg2 ??= mix(c.bg, c.panel, 0.45);
  c.panel2 ??= mix(c.panel, c.ink, dark ? 0.06 : 0.03);
  c.line2 ??= mix(c.line, c.ink, 0.14);
  c.ink2 ??= mix(c.ink, c.muted, 0.45);
  c.accent2 ??= rotate(c.accent, 40);
  c.accentInk ??= readableOn(c.accent);
  c.danger ??= dark ? '#f05d5d' : '#c62f2f';
  c.warn ??= dark ? '#f0b14a' : '#946012';
  return c;
}

/** Contrast problems worth showing: [{ what, ratio, min }]. */
export function contrastIssues(c) {
  return [['textOnBg', c.ink, c.bg, 4.5], ['textOnCards', c.ink, c.panel, 4.5], ['mutedOnCards', c.muted, c.panel, 3], ['textOnAccent', c.accentInk, c.accent, 4.5]]
    .map(([what, a, b, min]) => ({ what, ratio: Math.round(contrast(a, b) * 10) / 10, min })).filter((x) => x.ratio < x.min);
}

/** A full palette from one color: surfaces tinted with its hue. */
export function fromAccent(accent, base) {
  const [h, s] = toHsl(accent), t = Math.min(s, 0.4);
  const p = base === 'light'
    ? { bg: fromHsl(h, t * 0.6, 0.965), panel: fromHsl(h, t * 0.5, 0.995), line: fromHsl(h, t * 0.45, 0.88), ink: fromHsl(h, 0.3, 0.11), muted: fromHsl(h, 0.12, 0.4) }
    : { bg: fromHsl(h, t * 0.6, 0.065), panel: fromHsl(h, t * 0.55, 0.105), line: fromHsl(h, t * 0.5, 0.2), ink: fromHsl(h, 0.25, 0.93), muted: fromHsl(h, 0.12, 0.64) };
  return { ...p, accent, accent2: rotate(accent, 50) };
}
