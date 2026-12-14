// Tiny i18n: flat string tables per language, {name} interpolation, English fallback.
import en from './en.js';
import zhCN from './zh-CN.js';
import zhTW from './zh-TW.js';
import ja from './ja.js';
import ko from './ko.js';

export const DICTS = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko };
export const LANGS = [['auto', 'Automatic'], ['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['ja', '日本語'], ['ko', '한국어']];

let current = 'en';

// Map a browser language tag onto one we ship.
function match(tag) {
  const l = String(tag || '').toLowerCase();
  if (l.startsWith('zh')) return /-(tw|hk|mo|hant)\b/.test(l) ? 'zh-TW' : 'zh-CN';
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('ko')) return 'ko';
  if (l.startsWith('en')) return 'en';
  return null;
}

export function resolve(code) {
  if (code && code !== 'auto' && DICTS[code]) return code;
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  for (const tag of nav.languages?.length ? nav.languages : [nav.language]) { const m = match(tag); if (m) return m; }
  return 'en';
}

export function setLang(code) {
  current = resolve(code);
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  return current;
}

export const lang = () => current;

export function t(key, vars) {
  let s = DICTS[current]?.[key] ?? en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}
