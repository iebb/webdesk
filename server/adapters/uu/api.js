// Port of VallierDev/uu-remote-linux src/login.rs + src/viewer/api.rs + src/auth.rs (GPL-3.0)
// Signed REST calls to the UU cloud: device identity, QR login, device list, room join.
// Errors never echo tokens, tickets, URLs or response bodies.
import { buildHeaders, DEFAULT_BASE_URL, DEFAULT_SIGN_KEY, TOKEN_INVALID, randomUuid, csrfFromToken, redactUrls } from './sign.js';

/** API code for an expired login QR code. */
export const QR_EXPIRED = 1190;

export class UUError extends Error {
  /** kind: 'auth_expired' | 'api' | 'transport' | 'invalid_response' | 'missing_room' | 'invalid_device' | 'unknown_platform' */
  constructor(kind, message, code) { super(message); this.kind = kind; this.code = code; }
}

/** English for server messages observed in connection replies (api.rs english_message). */
const ENGLISH = {
  '被控端正在被远控中，无法发起连接': 'This computer is already being controlled from another device',
  '对方未开启协助': 'The partner has not turned on remote assistance',
};

/** api.rs Error Display, English UI. */
export function userMessage(err) {
  if (!(err instanceof UUError)) return 'Unexpected error';
  switch (err.kind) {
    case 'auth_expired': return 'UU sign-in expired, please sign in again';
    case 'transport': return 'Network connection to the UU cloud failed';
    case 'invalid_response': return 'Invalid UU server response';
    case 'missing_room': return 'The UU server returned no usable room or signaling info';
    case 'invalid_device': return 'Invalid device';
    case 'unknown_platform': return 'Unknown remote keyboard platform; control is disabled';
    case 'api':
      if (err.code === 2002) return 'This computer is already being controlled from another device; disconnect there and try again (error 2002)';
      if (err.code === 900005) return 'This UU account already has another active remote session; free accounts allow only one at a time. Disconnect it or upgrade (900005)';
      if (err.serverMsg && ENGLISH[err.serverMsg]) return `${ENGLISH[err.serverMsg]} (code ${err.code})`;
      if (err.serverMsg) return `${err.serverMsg} (code ${err.code})`;
      return `Connection request failed (error ${err.code})`;
    default: return err.message;
  }
}

export function baseUrl(creds) {
  const raw = (creds && creds.base_url) || process.env.UU_BASE_URL || '';
  if (!raw.trim()) return DEFAULT_BASE_URL;
  let url;
  try { url = new URL(raw.trim()); } catch { throw new UUError('invalid_response', 'UU base URL must be an http(s) URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
    throw new UUError('invalid_response', 'UU base URL must be an http(s) URL with no query, fragment or userinfo');
  }
  return url.href.replace(/\/+$/, '');
}

/** api.rs path_segment: the device id is one opaque path segment. */
export function pathSegment(device) {
  if (!device || device === '.' || device === '..') throw new UUError('invalid_device', 'Invalid device');
  let out = '';
  for (const b of Buffer.from(String(device), 'utf8')) {
    const c = String.fromCharCode(b);
    out += /[A-Za-z0-9\-._~]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** Signed request. `body` undefined = empty body (Moya requestPlain); GET never sends one. */
export async function request(creds, method, path, body, { timeoutMs = 12000, fetchImpl = globalThis.fetch } = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const headers = buildHeaders({ sign_key: DEFAULT_SIGN_KEY, ...creds }, method, path, text);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${baseUrl(creds)}${path}`, {
      method, headers, body: method === 'GET' ? undefined : text, signal: ac.signal, redirect: 'error',
    });
  } catch (e) {
    clearTimeout(timer);
    const kind = e && e.name === 'AbortError' ? 'timeout' : 'connect';
    throw new UUError('transport', `UU ${path.split('/').slice(0, 4).join('/')} ${kind}: ${redactUrls(e && e.cause ? String(e.cause.code || '') : '')}`);
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; } finally { clearTimeout(timer); }
  return { status: res.status, json };
}

// ---- login.rs ------------------------------------------------------------------------------

/** QR API errors must not echo server messages/validation fields. */
export function qrData(stage, status, body) {
  const code = body && typeof body.code === 'number' ? body.code : null;
  if (status === 200 && code === 0) return body.data ?? null;
  throw new UUError('api', `${stage}: http_status=${status} api_code=${code}`, code);
}

/**
 * login.rs qr_poll_action. Returns {action:'wait', status} | {action:'scanned'} | {action:'confirmed'}
 * | {action:'refresh', delayMs} | {action:'failed', reason}.
 */
export function qrPollAction(lastStatus, httpStatus, body) {
  if (body && body.code === QR_EXPIRED) return { action: 'failed', reason: 'QR code expired' };
  let data;
  try { data = qrData('qrcode status', httpStatus, body); } catch { return { action: 'failed', reason: 'QR status check failed' }; }
  const st = data && Number.isInteger(data.status) ? data.status : null;
  switch (st) {
    case 1: return { action: 'wait', status: 1 };
    case 2: return lastStatus !== 2 ? { action: 'scanned' } : { action: 'wait', status: 2 };
    case 0: return { action: 'refresh', delayMs: 350 };
    case 3: return { action: 'refresh', delayMs: 0 };
    case 4: return { action: 'confirmed' };
    default: return { action: 'failed', reason: 'Unexpected QR status response' };
  }
}

/** gen/login's status ticket: `status_query_ticket`, else the older `token`. */
export function qrTicket(gen) {
  const t = gen && (gen.status_query_ticket ?? gen.token);
  return typeof t === 'string' && t ? t : null;
}

/**
 * Stable gateway identity per upstream (login.rs prepare_identity / prepare_device). The reference
 * registers the controlling machine as a UU PC device with /api/v1/device/windows/init before the QR
 * login; the account then lists it as one more (offline) Windows device.
 */
export async function prepareDevice(identity, { name, fetchImpl } = {}) {
  const id = { ...identity };
  if (!id.client_id) id.client_id = randomUuid();
  if (!id.system_id) id.system_id = randomUuid().toUpperCase();
  if (!id.machine_guid) id.machine_guid = randomUuid();
  let created = false;
  if (!id.device_id) {
    const body = {
      name: name || 'WebRemote gateway', client_id: id.client_id, system_id: id.system_id, machine_guid: id.machine_guid,
      os: 'Windows 10 Pro', base_board: 'Unknown', cpu: 'Virtual CPU', video: ['Unknown'], mac: '',
      memory: 8192, screen: '1920x1080',
    };
    const creds = { client_id: id.client_id, system_id: id.system_id, base_url: id.base_url };
    const { status, json } = await request(creds, 'POST', '/api/v1/device/windows/init', body, { fetchImpl });
    const d = qrData('device init', status, json);
    if (!d || typeof d.device_id !== 'string' || !d.device_id) throw new UUError('invalid_response', 'device init returned no device_id');
    id.device_id = d.device_id;
    created = true;
  }
  return { identity: id, created };
}

export async function qrGenerate(creds, opts = {}) {
  const { status, json } = await request(creds, 'POST', '/api/v1/qrcode/gen/login', undefined, { timeoutMs: 60000, ...opts });
  const d = qrData('qrcode gen', status, json);
  const url = d && typeof d.qrcode_jump_url === 'string' ? d.qrcode_jump_url : null;
  const ticket = qrTicket(d);
  if (!url) throw new UUError('invalid_response', 'qrcode gen returned no qrcode_jump_url');
  if (!ticket) throw new UUError('invalid_response', 'qrcode gen returned no status ticket');
  return { url, ticket };
}

export async function qrStatus(creds, ticket, url, loginStatus, opts = {}) {
  return request(creds, 'POST', '/api/v1/qrcode/login/status',
    { token: ticket, qrcode_jump_url: url, login_status: loginStatus }, { timeoutMs: 60000, ...opts });
}

/** Returns { token, csrf, user_id, account_name }. */
export async function qrLogin(creds, ticket, url, opts = {}) {
  const { status, json } = await request(creds, 'POST', '/api/v1/login/by_qrcode',
    { token: ticket, qrcode_jump_url: url }, { timeoutMs: 60000, ...opts });
  const d = qrData('qrcode login', status, json);
  const token = d && typeof d.token === 'string' ? d.token : null;
  const user = d && typeof d.user_id === 'string' ? d.user_id : null;
  if (!token) throw new UUError('invalid_response', 'login returned no token');
  if (!user) throw new UUError('invalid_response', 'login returned no user_id');
  const csrf = csrfFromToken(token);
  if (!csrf) throw new UUError('invalid_response', 'token carries no csrf claim');
  return { token, csrf, user_id: user, account_name: typeof d.nickname === 'string' ? d.nickname : '' };
}

// ---- viewer/api.rs -------------------------------------------------------------------------

export function parseJoin(status, value) {
  if (!value || typeof value !== 'object') throw new UUError('invalid_response', 'Invalid server response');
  if (!Number.isInteger(value.code) || typeof value.msg !== 'string') throw new UUError('invalid_response', 'Invalid server response');
  if (value.code === TOKEN_INVALID) throw new UUError('auth_expired', 'login token invalid or expired', TOKEN_INVALID);
  const code = value.code === 0 && status !== 200 ? status : value.code;
  if (code !== 0) {
    const e = new UUError('api', `join failed (code ${code})`, code);
    e.serverMsg = [...value.msg].filter((c) => c >= ' ').slice(0, 120).join('');
    throw e;
  }
  const d = value.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new UUError('missing_room', 'missing room');
  const str = (k, req) => {
    const v = d[k];
    if (v === undefined && !req) return '';
    if (typeof v !== 'string') throw new UUError('invalid_response', 'Invalid server response');
    return v;
  };
  const int = (k) => {
    const v = d[k];
    if (v === undefined) return 0;
    if (!Number.isInteger(v) || v > 2147483647 || v < -2147483648) throw new UUError('invalid_response', 'Invalid server response');
    return v;
  };
  const list = d.signaling_list === undefined ? [] : d.signaling_list;
  if (!Array.isArray(list) || list.some((s) => typeof s !== 'string')) throw new UUError('invalid_response', 'Invalid server response');
  let platform = null;
  if (d.publisher_platform !== undefined && d.publisher_platform !== null) {
    if (!Number.isInteger(d.publisher_platform) || Math.abs(d.publisher_platform) > 2147483647) throw new UUError('invalid_response', 'Invalid server response');
    platform = d.publisher_platform;
  }
  if (d.international_connect !== undefined && typeof d.international_connect !== 'boolean') throw new UUError('invalid_response', 'Invalid server response');
  return {
    token: str('token'), signaling_list: list, ws_connect_timeout_ms: int('ws_connect_timeout_ms'),
    report_token: str('report_token', true), report_url: str('report_url', true),
    report_server_address: str('report_server_address'), streamer_retry_delta_ms: int('streamer_retry_delta_ms'),
    international_connect: !!d.international_connect, publisher_platform: platform,
  };
}

/** api.rs retry_delay. */
export function retryDelay(err, retries, enabled) {
  if (enabled && err instanceof UUError && err.kind === 'api' && retries < 5 && ![-1, 2002, 2006, 2007, 4042].includes(err.code)) return 3000;
  return null;
}

export async function join(creds, device, { force = false, retry = true, onRetry, fetchImpl, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), signal } = {}) {
  const path = `/api/v1/room/join/by_device/${pathSegment(device)}`;
  for (let retries = 0; ; retries++) {
    let room;
    try {
      const { status, json } = await request(creds, 'POST', path, { force_join: force }, { fetchImpl });
      room = parseJoin(status, json);
      if (!room.token || room.signaling_list.length === 0) throw new UUError('missing_room', 'missing room');
      return room;
    } catch (err) {
      const delay = retryDelay(err, retries, retry);
      if (delay == null || (signal && signal.aborted)) throw err;
      if (onRetry) onRetry(retries + 1, err);
      await sleep(delay);
      if (signal && signal.aborted) throw err;
    }
  }
}

export async function deviceList(creds, opts = {}) {
  const { status, json } = await request(creds, 'GET', '/api/v1/device/list', undefined, opts);
  if (json && json.code === TOKEN_INVALID) throw new UUError('auth_expired', 'login token invalid or expired', TOKEN_INVALID);
  if (status !== 200 || !json || json.code !== 0 || !json.data) throw new UUError('invalid_response', 'Invalid server response');
  return json.data;
}

/** ui.rs device_rows + api.rs device_platform. Excludes this gateway's own device identity. */
export function mapDevices(data, ownDeviceId) {
  const current = (data && data.current_device && data.current_device.device_id) || ownDeviceId || null;
  const out = [];
  for (const [key, shared] of [['my_binded_devices', false], ['others_shared_devices', true]]) {
    const list = data && Array.isArray(data[key]) ? data[key] : [];
    for (const d of list) {
      const id = d && typeof d.device_id === 'string' ? d.device_id : null;
      if (!id || id === current || id === ownDeviceId) continue;
      const alias = typeof d.alias === 'string' && d.alias.trim() ? d.alias : id;
      const platform = Number.isInteger(d.platform) ? d.platform : 0;
      out.push({
        id, name: alias.replace(/[\t\r\n]/g, ' '), online: d.status === 'CONNECTED',
        platform: platformName(platform), meta: { platformCode: platform, shared },
      });
    }
  }
  return out;
}

export function platformName(code) {
  return { 1: 'windows', 4: 'mac', 8: 'linux' }[code] || 'unknown';
}

/** api.rs target_is_mac: 1 (Windows) / 8 (official Linux host) use Windows VK; 4 (Mac) native codes. */
export function keyboardForPlatform(code) {
  if (code === 1 || code === 8) return 'windows';
  if (code === 4) return 'mac';
  return null;
}

export function devicePlatform(data, device) {
  for (const key of ['my_binded_devices', 'others_shared_devices']) {
    const list = data && Array.isArray(data[key]) ? data[key] : [];
    const d = list.find((x) => x && x.device_id === device);
    if (d) return Number.isInteger(d.platform) ? d.platform : null;
  }
  return null;
}
