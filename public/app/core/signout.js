// Signing out, and signing out when idle.
import { setLang, t } from '../../i18n/index.js';
import { api } from './api.js';
import { showLogin } from '../views/auth-screens.js';
import { $ } from './dom.js';
import { state } from './state.js';
import { applyTheme } from './theme.js';

export function signedOut(msg) { applyTheme('system'); setLang('auto'); msg ??= t('auth.signedOut'); for (const s of [...state.sessions.values()]) s.close(); state.me = null; state.devices.clear(); showLogin(msg); }
export async function logout(all = false) {
  if (all && !confirm(t('auth.endAllConfirm'))) return;
  for (const s of [...state.sessions.values()]) s.close();
  try { await api(all ? 'logout-all' : 'logout', { method: 'POST' }); } catch {}
  state.me = null; location.replace('/');
}
let lastActivity = Date.now();
export function touch() { lastActivity = Date.now(); }
for (const ev of ['pointerdown', 'keydown', 'wheel']) addEventListener(ev, touch, { capture: true, passive: true });
setInterval(() => {
  if (!state.me || state.me.enrolling) return;
  const left = state.me.idleMs - (Date.now() - lastActivity);
  const idle = $('#idle');
  if (idle && state.me.publicMode && !state.sessions.size && left < 5 * 60_000) idle.textContent = t('idle.countdown', { n: Math.max(0, Math.ceil(left / 60000)) });
  if ((left <= 0 && !state.sessions.size) || Date.now() > state.me.expiresAt) logout(false);
}, 5000);
addEventListener('pagehide', () => { for (const s of [...state.sessions.values()]) s.close(); });
