// Strings for the UU Remote viewer and terminal, registered as the "uu" namespace: t('uu.connecting').
//
// viewer.js and terminal.js are also imported by Node unit tests (../server/*.test.js), where the
// absolute URL /i18n/index.js does not exist. So they don't import it statically; they call
// loadT(), which imports it lazily in the browser and falls back to English everywhere else.
import en from './i18n/en.js';
import zhCN from './i18n/zh-CN.js';
import zhTW from './i18n/zh-TW.js';
import ja from './i18n/ja.js';
import ko from './i18n/ko.js';
import es from './i18n/es.js';

const strings = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko, es };
export default strings;

const english = (key, vars) => {
  let s = strings.en[key.replace(/^uu\./, '')] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
};

let loading = null;
/** Resolves to the app's t() with the "uu" namespace registered, or an English-only t() outside the browser app. */
export function loadT() {
  loading ??= import('/i18n/index.js').then((m) => { m.register('uu', strings); return m.t; }, () => english);
  return loading;
}
