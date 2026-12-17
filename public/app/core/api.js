// JSON calls to the gateway, with CSRF and sign-out handling.
import { t } from '../../i18n/index.js';
import { signedOut } from './signout.js';
import { state } from './state.js';

export async function api(path, { method = 'GET', body, bg = false } = {}) {
  const res = await fetch('/api/' + path + (bg ? (path.includes('?') ? '&' : '?') + 'bg=1' : ''), {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(state.me ? { 'X-CSRF-Token': state.me.csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('auth/')) { signedOut(); throw new Error(t('err.signedOut')); }
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { data, status: res.status });
  return data;
}
