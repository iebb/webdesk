// Tiny i18n: flat string tables per language, {name} interpolation, English fallback.
// Plugins and /sdk/ modules bring their own tables with register(namespace, { en, 'zh-CN', ... }).
import en from './en.js';
import zhCN from './zh-CN.js';
import zhTW from './zh-TW.js';
import ja from './ja.js';
import ko from './ko.js';
import es from './es.js';

export const DICTS = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko, es };
export const LANGS = [['auto', 'Automatic'], ['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['ja', '日本語'], ['ko', '한국어'], ['es', 'Español']];

let current = 'en';

// Map a browser language tag onto one we ship.
function match(tag) {
  const l = String(tag || '').toLowerCase().replace(/_/g, '-');
  if (l === 'zh' || l.startsWith('zh-')) {
    if (/-hans\b/.test(l)) return 'zh-CN';
    return /-(hant|tw|hk|mo)\b/.test(l) ? 'zh-TW' : 'zh-CN';
  }
  for (const code of ['ja', 'ko', 'es', 'en']) if (l === code || l.startsWith(code + '-')) return code;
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

// namespace -> { [lang]: { key: string } }. t('ns.key') looks in PLUGINS[ns][lang], then PLUGINS[ns].en.
export const PLUGINS = {};

export function register(namespace, dicts) {
  if (!/^[a-z][a-z0-9-]*$/.test(namespace)) throw new Error(`i18n: bad namespace "${namespace}"`);
  if (!dicts?.en) throw new Error(`i18n: namespace "${namespace}" needs an "en" table`);
  if (Object.keys(en).some((k) => k.startsWith(namespace + '.'))) throw new Error(`i18n: namespace "${namespace}" is used by the app`);
  PLUGINS[namespace] = dicts; // re-registering (several viewers of one plugin) just replaces the table
  return namespace;
}

function lookup(key) {
  const dot = key.indexOf('.');
  const ns = dot > 0 ? PLUGINS[key.slice(0, dot)] : null;
  if (ns) { const k = key.slice(dot + 1); return ns[current]?.[k] ?? ns.en[k]; }
  return DICTS[current]?.[key] ?? en[key];
}

export function t(key, vars) {
  let s = lookup(key) ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}
