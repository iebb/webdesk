// Strings for the SSH plugin's viewers (terminal, SFTP files, editor), registered as the "ssh"
// namespace: t('ssh.ed.save'). Pure data (no imports) so tests can load it in Node.
import en from './i18n/en.js';
import zhCN from './i18n/zh-CN.js';
import zhTW from './i18n/zh-TW.js';
import ja from './i18n/ja.js';
import ko from './i18n/ko.js';
import es from './i18n/es.js';

export default { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko, es };
