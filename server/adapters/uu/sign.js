// Port of VallierDev/uu-remote-linux src/auth.rs + src/config.rs (GPL-3.0)
// NetEase NRD request signing (x-param-sign HMAC-SHA256) and default request headers.
import { createHmac, randomBytes } from 'node:crypto';

/** Request-signing key built into the official UU PC client (x-param-plat=1); the same for every user. */
export const DEFAULT_SIGN_KEY = 'alWiSzXZTLu3WfFnw13uBru3';
export const DEFAULT_BASE_URL = 'https://api.nrd.nie.163.com';
/** Official public Windows release the reference reports (config.rs DEFAULT_CLIENT_VERSION). */
export const DEFAULT_CLIENT_VERSION = '4.50.0.6652';
export const DEFAULT_VERSION_CODE = '6652';
/** API code for an invalid or expired login token ("Token无效或已过期", HTTP 422). */
export const TOKEN_INVALID = 1120;

/**
 * auth.rs sign_request: lowercase x-param-* headers (except x-param-sign) sorted by key,
 * joined as k=v with '&', then METHOD + path + params + body, HMAC-SHA256 hex.
 */
export function signRequest(signKey, method, path, headers, body) {
  const filtered = new Map();
  for (const [k, v] of Object.entries(headers)) {
    const kl = k.toLowerCase();
    if (kl.startsWith('x-param-') && kl !== 'x-param-sign') filtered.set(kl, String(v));
  }
  // BTreeMap order = byte order of the (ASCII) keys.
  const params = [...filtered.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => `${k}=${filtered.get(k)}`).join('&');
  const stringToSign = `${String(method).toUpperCase()}${path}${params}${body || ''}`;
  return createHmac('sha256', Buffer.from(signKey, 'utf8')).update(stringToSign, 'utf8').digest('hex');
}

export function userAgent(version) {
  const short = String(version).split('.').slice(0, 3).join('.');
  return `UURemote/${short} (Windows NT 10.0; Win64; x64)`;
}

/**
 * auth.rs build_headers. `creds` = { user_id, device_id, client_id, system_id, token, csrf, sign_key,
 * client_version?, version_code? }. Absent identifiers are neither sent nor signed (pre-login).
 */
export function buildHeaders(creds, method, path, body, nowSeconds = Math.floor(Date.now() / 1000)) {
  const vn = creds.client_version || DEFAULT_CLIENT_VERSION;
  const vc = creds.version_code || DEFAULT_VERSION_CODE;
  const params = {
    'x-param-plat': '1',
    'x-param-vn': vn,
    'x-param-vc': vc,
    'x-param-pkgn': 'com.netease.gameviewer',
    'x-param-chn': 'gwqd',
    'x-param-lang': 'zh-CN',
    'x-param-cnt': 'CN',
  };
  for (const [key, value] of [['x-param-client-id', creds.client_id], ['x-param-device-id', creds.device_id],
    ['x-param-system-id', creds.system_id], ['x-param-user-id', creds.user_id]]) {
    if (value) params[key] = String(value);
  }
  params['x-param-ts'] = String(nowSeconds);
  const sign = signRequest(creds.sign_key || DEFAULT_SIGN_KEY, method, path, params, body);
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': userAgent(vn),
  };
  if (creds.token) {
    headers.Authorization = `Bearer ${creds.token}`;
    headers.Cookie = `nrd_access_token=${creds.token}; nrd_csrf_access_token=${creds.csrf || ''}`;
    if (creds.csrf) headers['X-CSRF-TOKEN'] = creds.csrf;
  }
  Object.assign(headers, params);
  headers['X-Param-SIGN'] = sign;
  return headers;
}

/** login.rs csrf_from_token: csrf claim inside the JWT access token payload. */
export function csrfFromToken(token) {
  const claims = jwtClaims(token);
  return claims && typeof claims.csrf === 'string' ? claims.csrf : null;
}

/** auth.rs room_token_lifetime: remaining seconds only, never the claims. */
export function tokenLifetime(token, now = Math.floor(Date.now() / 1000)) {
  const claims = jwtClaims(token);
  if (!claims || typeof claims.exp !== 'number') return null;
  const remaining = claims.exp - now;
  return Math.abs(remaining) <= 7 * 24 * 3600 ? remaining : null;
}

function jwtClaims(token) {
  if (typeof token !== 'string') return null;
  const payload = token.split('.')[1];
  if (!payload || payload.length > 16384) return null;
  try {
    return JSON.parse(Buffer.from(payload.replace(/=+$/, ''), 'base64url').toString('utf8'));
  } catch { return null; }
}

/** login.rs random_uuid (v4). */
export function randomUuid() {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Short, non-reversible label for logs (never log ids/tokens in full). */
export function redact(value) {
  if (value == null) return '-';
  const s = String(value);
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}…(${s.length})`;
}

/** auth.rs redact_urls: strip userinfo and query/fragment from URLs inside a message. */
export function redactUrls(text) {
  return String(text).replace(/([a-z][a-z0-9+.-]*:\/\/)([^\s)"']*)/gi, (_, scheme, rest) => {
    const host = rest.includes('@') ? rest.slice(rest.lastIndexOf('@') + 1) : rest;
    return scheme + host.split(/[?#]/)[0];
  });
}
