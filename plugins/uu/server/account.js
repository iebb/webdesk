// The stored UU account: credentials, errors and its devices.
import * as api from './api.js';
import { UUError, userMessage } from './api.js';
import { DEFAULT_SIGN_KEY } from './sign.js';

/** Identity keys kept across logins so the account keeps one gateway device per upstream. */
export const IDENTITY_KEYS = ['client_id', 'system_id', 'machine_guid', 'device_id', 'base_url'];

export function credsFrom(ctx) {
  const s = ctx.secrets || {};
  return {
    user_id: s.user_id || '', device_id: s.device_id || '', client_id: s.client_id || '', system_id: s.system_id || '',
    token: s.token || '', csrf: s.csrf || '', sign_key: s.sign_key || DEFAULT_SIGN_KEY, base_url: s.base_url || undefined,
  };
}

export function requireLogin(ctx) {
  const creds = credsFrom(ctx);
  if (!creds.token || !creds.csrf || !creds.user_id || !creds.device_id) {
    throw new UUError('auth_expired', 'Not signed in to UU; scan the QR code first');
  }
  return creds;
}

/**
 * The reference has no token refresh: an expired token (code 1120) requires a new QR login (main.rs
 * "Like the official client: an expired token needs a new QR login, not retries"). Drop the dead
 * token, keep the device identity, and surface a clear message.
 */
export async function onAuthError(ctx, err) {
  if (err instanceof UUError && err.kind === 'auth_expired' && (ctx.secrets || {}).token) {
    try { await ctx.saveSecrets({ token: '', csrf: '' }); } catch { /* ignore */ }
  }
}

export function friendly(err) {
  if (err instanceof UUError) return userMessage(err) || err.message;
  return err && err.message ? err.message : 'Unexpected error';
}

export async function listDevices(ctx) {
  const creds = requireLogin(ctx);
  try {
    const data = await api.deviceList(creds);
    return api.mapDevices(data, creds.device_id);
  } catch (e) {
    await onAuthError(ctx, e);
    throw new Error(friendly(e));
  }
}
