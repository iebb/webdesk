// Strings for the shared /sdk/ modules, registered as the "sdk" namespace: t('sdk.files.upload').
// Pure data (no imports) so tests can load it in Node.
import en from './i18n/en.js';
import zhCN from './i18n/zh-CN.js';
import zhTW from './i18n/zh-TW.js';
import ja from './i18n/ja.js';
import ko from './i18n/ko.js';
import es from './i18n/es.js';

export default { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko, es };
