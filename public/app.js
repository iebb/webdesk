// webdesk UI entry point. No framework and no build step: plain ES modules in app/ (see docs/ARCHITECTURE.md).
import { setLang } from './i18n/index.js';
import { start } from './app/boot.js';
import { applyCachedLook } from './app/core/theme.js';

setLang('auto'); // before sign-in there are no prefs
applyCachedLook(); // your theme from last time, on your own device
start();
