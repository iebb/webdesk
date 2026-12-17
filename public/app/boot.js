// Loads the account, preferences and plugin data, then opens the first view. Also run after signing in.
import { setLang } from '../i18n/index.js';
import { api } from './core/api.js';
import { approveSignIn, showEnroll, showInvite, showLogin, showModePrompt } from './views/auth-screens.js';
import { loadUpstreams, refreshLists } from './views/devices.js';
import { applyRoute, holdUrl, parseRoute } from './core/router.js';
import { touch } from './core/signout.js';
import { state } from './core/state.js';
import { applyTheme } from './core/theme.js';
import { toast } from './core/ui.js';

export async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('invite')) return showInvite(hash.get('invite'));
  if (/^[\w-]{10,40}$/.test(hash.get('approve') || '')) sessionStorage.setItem('wd.approve', hash.get('approve'));
  const authErr = hash.get('auth-error');
  if (location.hash === '#security') history.replaceState(null, '', '/settings/account');
  else if (location.hash) history.replaceState(null, '', location.pathname);
  try { state.me = await api('me'); } catch { return showLogin(authErr || ''); }
  try { state.methods = await (await fetch('/api/auth/methods', { cache: 'no-store' })).json(); } catch {}
  if (state.me.enrolling) return showEnroll();
  if (!state.me.modeAsked) return showModePrompt();
  try { state.prefs = await api('prefs'); applyTheme(state.prefs.theme); setLang(state.prefs.lang || 'auto'); } catch {}
  state.kinds = await api('kinds');
  try { state.org = await api('organizer'); } catch {}
  try { state.assistant = await api('assistant'); } catch { state.assistant = null; }
  try { state.pages = await api('pages'); } catch { state.pages = []; }
  try { state.recording = await api('recording'); } catch { state.recording = null; }
  api('thumbs', { bg: true }).then((x) => { state.thumbs = x; refreshLists(); }).catch(() => {});
  touch();
  const route = parseRoute();
  state.view = route.view === 'open' ? 'devices' : route.view; state.folder = route.folder || null; state.setTab = route.tab || state.setTab;
  if (authErr) setTimeout(() => toast(authErr, true), 100);
  if (route.view === 'open') holdUrl(true); // keep the /open address while device lists load
  const loading = loadUpstreams();
  if (route.view === 'open') { await loading.finally(() => holdUrl(false)); applyRoute(true, route); } else { applyRoute(false, route); await loading; }
  const approve = sessionStorage.getItem('wd.approve');
  if (approve) { sessionStorage.removeItem('wd.approve'); approveSignIn(approve); }
}
