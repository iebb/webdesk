// Port of VallierDev/uu-remote-linux src/viewer/session.rs + src/viewer_main.rs + src/login.rs (GPL-3.0)
//
// UU Remote (网易UU远程) adapter. One upstream = one UU account, signed in by QR code.
// Signaling runs here (the browser cannot set X-NRD-AUTH, and account tokens never leave the
// gateway); media flows browser <-> UU host directly over the browser's RTCPeerConnection.
//
// Browser <-> gateway messages on /ws/session/<upstreamId>/<deviceId> (JSON text frames)
// -----------------------------------------------------------------------------------------
// gateway -> browser
//   {t:'state', phase, message?}   phase: 'joining' | 'retrying' | 'signaling' | 'negotiating'
//                                  | 'answered' | 'closed'  (progress only; never ids/tokens)
//   {t:'ice-config', iceServers, iceTransportPolicy, keyboard, platform, channels, h264Only}
//       iceServers/iceTransportPolicy: RTCConfiguration from the control ack (TURN credentials
//       are session-scoped and must reach the browser for relayed media).
//       keyboard: 'windows' | 'mac' | null (null = unknown platform -> view only).
//       channels: data-channel labels to create, in order (rtc.rs CHANNELS).
//   {t:'answer', sdp}              host answer (gzip_sdp already decoded, UU-only extmaps removed)
//   {t:'candidate', candidate, sdpMid, sdpMLineIndex, usernameFragment?}   host ICE candidate
//   {t:'error', message, code?}    fatal; the gateway closes the socket afterwards
// browser -> gateway
//   {t:'offer', sdp}               local offer; munged (a=x-uuremote-quic, max-message-size,
//                                  UU header extensions) and sent as a `soac` offer
//   {t:'candidate', candidate, sdpMid, sdpMLineIndex, usernameFragment?}   (null candidate ignored)
//   {t:'bye'}                      browser is closing
//
// Query: ?force=1 sends force_join=true (take over the host from another controller);
//        ?relay=1 prefers the cloud's TURN relay when one is listed (UU_VIEWER_FORCE_RELAY).
//        ?path=server sends all media through this gateway's own TURN relay (server/relay.js) and nothing else;
//        otherwise the browser connects directly, with the cloud's relay as the fallback.
//        ?framing=raw sends the control attachment without the legacy 0x04 prefix.
//        ?mode=terminal opens the UU terminal tool instead of the desktop (see below).
//        ?mode=files opens the file tool: same as terminal mode but with wire.js FILES_SHAPE (capture_type 5);
//        the file protocol (plugins/uu/public/ftp.js) runs browser <-> host on CONTROL/FILE channels.
//
// Terminal mode (?mode=terminal; port of viewer_main.rs tool_command "terminal", GPL-3.0)
// -----------------------------------------------------------------------------------------
// Same signaling and message set as the desktop, with these differences:
//   * the `control` event carries the terminal tool shape (wire.js TERMINAL_SHAPE: capture_type 8,
//     no decoders/displays/codecs/feature flags), so the host starts no capture;
//   * ice-config gains `mode:'terminal'`; `keyboard` is null and `h264Only` false. The browser
//     creates the same data channels and NO media transceivers; the offer is munged without the
//     UU video header extensions;
//   * the TERM protocol (OPEN/STDIN/RESIZE/CLOSE/STDOUT/EXIT/ERROR/OPEN_RESP and UNLOCK_REQ/RESP,
//     framing in plugins/uu/public/terminal.js) runs browser <-> host on BINARY_DATA_CHANNEL, and
//     the check_env RPC on CONTROL_DATA_CHANNEL. None of it passes through this gateway.
//   * Host system password: if the host refuses OPEN, the browser asks the user and sends
//     UNLOCK_REQ {"password"} on BINARY_DATA_CHANNEL (DTLS, end to end with the host). The gateway
//     never receives, stores or logs it; there is deliberately no WebSocket message carrying it.
import { randomBytes } from 'node:crypto';
import * as api from './api.js';
import { UUError, userMessage } from './api.js';
import { Signal } from './signal.js';
import { BROWSER_SHAPE, TERMINAL_SHAPE, FILES_SHAPE, CHANNELS, connectOptions, controlHeader, uuid } from './wire.js';
import * as sdp from './sdp.js';
import * as relay from '../../../server/relay.js';
import { redact, tokenLifetime, DEFAULT_SIGN_KEY } from './sign.js';

const CONTROL_TIMEOUT_MS = 12000;
const OFFER_TIMEOUT_MS = 30000;
const LOGIN_IDLE_MS = 3 * 60 * 1000;
const LOGIN_MAX_MS = 10 * 60 * 1000;
const MAX_BROWSER_MESSAGE = 512 * 1024;

/** Identity keys kept across logins so the account keeps one gateway device per upstream. */
const IDENTITY_KEYS = ['client_id', 'system_id', 'machine_guid', 'device_id', 'base_url'];

function credsFrom(ctx) {
  const s = ctx.secrets || {};
  return {
    user_id: s.user_id || '', device_id: s.device_id || '', client_id: s.client_id || '', system_id: s.system_id || '',
    token: s.token || '', csrf: s.csrf || '', sign_key: s.sign_key || DEFAULT_SIGN_KEY, base_url: s.base_url || undefined,
  };
}

function requireLogin(ctx) {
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
async function onAuthError(ctx, err) {
  if (err instanceof UUError && err.kind === 'auth_expired' && (ctx.secrets || {}).token) {
    try { await ctx.saveSecrets({ token: '', csrf: '' }); } catch { /* ignore */ }
  }
}

function friendly(err) {
  if (err instanceof UUError) return userMessage(err) || err.message;
  return err && err.message ? err.message : 'Unexpected error';
}

// ---- QR login ------------------------------------------------------------------------------
// Login tickets stay on the gateway: `state` only carries an opaque id.
const logins = new Map();

function startLoginLoop(entry, log) {
  const run = async () => {
    let loginStatus = 1;
    while (!entry.stopped) {
      if (Date.now() - entry.lastPoll > LOGIN_IDLE_MS || Date.now() - entry.started > LOGIN_MAX_MS) {
        entry.result = { status: 'expired', message: 'QR login abandoned; start again' }; return;
      }
      let res;
      try {
        res = await api.qrStatus(entry.creds, entry.ticket, entry.url, loginStatus, { signal: entry.abort.signal });
      } catch (e) {
        if (entry.stopped) return;
        log(`UU QR status query failed: ${e.message}; last_status=${loginStatus}`);
        entry.result = { status: 'error', message: 'QR status check failed (the QR code may still be valid); start again' };
        return;
      }
      const action = api.qrPollAction(loginStatus, res.status, res.json);
      switch (action.action) {
        case 'wait': loginStatus = action.status; entry.status = loginStatus === 2 ? 'scanned' : 'pending'; break;
        case 'scanned': loginStatus = 2; entry.status = 'scanned'; break;
        case 'refresh':
          // The official client regenerates the QR here; the gateway UI shows a fixed QR, so ask for a new one.
          entry.result = { status: 'expired', message: 'QR code expired; generate a new one' }; return;
        case 'failed':
          log(`UU QR status stopped: http_status=${res.status} api_code=${res.json && res.json.code} last_status=${loginStatus}`);
          entry.result = { status: action.reason === 'QR code expired' ? 'expired' : 'error', message: action.reason }; return;
        case 'confirmed': {
          try {
            const r = await api.qrLogin(entry.creds, entry.ticket, entry.url);
            const secrets = { ...entry.identity, token: r.token, csrf: r.csrf, user_id: r.user_id, account_name: r.account_name };
            entry.result = { status: 'done', secrets, message: r.account_name ? `Signed in as ${r.account_name}` : 'Signed in' };
            log(`UU QR login complete: user=${redact(r.user_id)} token_lifetime_s=${tokenLifetime(r.token)}`);
          } catch (e) {
            log(`UU QR login exchange failed: ${e.message}`);
            entry.result = { status: 'error', message: 'Sign-in failed' };
          }
          return;
        }
        default: return;
      }
    }
  };
  run().catch(() => { entry.result = { status: 'error', message: 'Sign-in failed' }; });
}

const login = {
  async start(ctx) {
    const s = ctx.secrets || {};
    const identity = {};
    for (const k of IDENTITY_KEYS) if (s[k]) identity[k] = s[k];
    let prepared;
    try {
      prepared = await api.prepareDevice(identity, { name: `WebRemote ${ctx.upstream && ctx.upstream.name ? ctx.upstream.name : ''}`.trim() });
    } catch (e) {
      ctx.log(`UU device init failed: ${e.message}`);
      throw new Error(`UU device registration failed: ${friendly(e)}`);
    }
    // Keep the device even if the QR step is abandoned (login.rs prepare_device).
    if (prepared.created) { try { await ctx.saveSecrets(prepared.identity); } catch { /* upstream may not be persisted yet */ } }
    const creds = { ...prepared.identity, token: '', csrf: '', user_id: '' };
    let gen;
    try { gen = await api.qrGenerate(creds); } catch (e) {
      ctx.log(`UU QR generation failed: ${e.message}`);
      throw new Error('QR code failed to load; try again');
    }
    const id = randomBytes(16).toString('hex');
    const entry = {
      id, upstreamId: ctx.upstream && ctx.upstream.id, identity: prepared.identity, creds, url: gen.url, ticket: gen.ticket,
      status: 'pending', result: null, started: Date.now(), lastPoll: Date.now(), stopped: false, abort: new AbortController(),
    };
    // One login at a time per upstream (login.rs single_instance).
    for (const [k, other] of logins) if (other.upstreamId === entry.upstreamId) { other.stopped = true; other.abort.abort(); logins.delete(k); }
    logins.set(id, entry);
    startLoginLoop(entry, (...a) => ctx.log(...a));
    return { qr: gen.url, state: { id }, hint: 'Scan with the 网易UU远程 (UU Remote) phone app and confirm on the phone' };
  },

  async poll(ctx, state) {
    const entry = state && logins.get(state.id);
    if (!entry || entry.upstreamId !== (ctx.upstream && ctx.upstream.id)) return { status: 'expired', message: 'QR login session not found; start again' };
    entry.lastPoll = Date.now();
    if (entry.result) {
      logins.delete(entry.id); entry.stopped = true;
      return entry.result;
    }
    return { status: entry.status, message: entry.status === 'scanned' ? 'Scanned; confirm the sign-in on your phone' : 'Waiting for scan…' };
  },

  /** Local sign-out like the reference UI: drop token/csrf, keep the device identity. No cloud logout call exists there. */
  async logout(ctx) {
    for (const [k, e] of logins) if (e.upstreamId === (ctx.upstream && ctx.upstream.id)) { e.stopped = true; e.abort.abort(); logins.delete(k); }
    await ctx.saveSecrets({ token: '', csrf: '', user_id: '', account_name: '' });
  },
};

// ---- devices -------------------------------------------------------------------------------

async function listDevices(ctx) {
  const creds = requireLogin(ctx);
  try {
    const data = await api.deviceList(creds);
    return api.mapDevices(data, creds.device_id);
  } catch (e) {
    await onAuthError(ctx, e);
    throw new Error(friendly(e));
  }
}

// ---- session -------------------------------------------------------------------------------

/** The gateway passes URLSearchParams; tests pass plain objects. */
function param(query, key) {
  if (!query) return undefined;
  if (typeof query.get === 'function') { const v = query.get(key); return v == null ? undefined : v; }
  return query[key];
}

// Sessions whose browser socket dropped after media was up. The picture flows browser <-> host
// directly, so a short signaling outage (Cloudflare, Wi-Fi switch, laptop sleep) must not end the
// UU session: the viewer reattaches with its resume token within RESUME_GRACE_MS.
const RESUME_GRACE_MS = Number(process.env.WEBDESK_UU_RESUME_GRACE_MS || 5 * 60_000);
const parked = new Map(); // token -> { owner, upstream, deviceId, resume(ws), end(reason) }

async function wsSession(ctx, ws, { deviceId, query = {} }) {
  const mode = ['terminal', 'files'].includes(param(query, 'mode')) ? param(query, 'mode') : 'desktop';
  const terminal = mode !== 'desktop'; // a tool peer: data channels only, no keyboard, no media
  const log = (...a) => ctx.log(`[uu${terminal ? '-' + mode : ''} ${redact(deviceId)}]`, ...a);
  // Like SFTP: no file transfer from a shared computer (nothing should be left on, or taken from, it).
  if (mode === 'files' && ctx.session?.publicMode !== false) { try { ws.send(JSON.stringify({ t: 'error', message: 'File transfer is off on a shared computer.' })); ws.close(1000); } catch {} return; }
  const owner = ctx.session?.user, upstreamId = ctx.upstream?.id;
  const resumeWith = param(query, 'resume');
  if (resumeWith) {
    const p = parked.get(resumeWith);
    if (p && p.owner === owner && p.upstream === upstreamId && p.deviceId === deviceId) { parked.delete(resumeWith); p.resume(ws); return; }
    try { ws.send(JSON.stringify({ t: 'error', message: 'The session ended while disconnected. Reconnect to start a new one.', code: 'resume_expired' })); ws.close(1000, 'closed'); } catch { /* ignore */ }
    return;
  }
  // A fresh connection to the same device replaces one waiting for its browser (free plans allow one session).
  for (const [k, p] of parked) if (p.owner === owner && p.upstream === upstreamId && p.deviceId === deviceId) { parked.delete(k); p.end('replaced by a new connection'); }

  let signal = null; let closed = false; let offerTimer = null;
  let sock = ws; let answered = false; let resumeToken = null; let parkTimer = null;
  const send = (msg) => { if (!closed && sock && sock.readyState === 1) sock.send(JSON.stringify(msg)); };
  const close = (reason) => {
    if (closed) return;
    send({ t: 'state', phase: 'closed', message: reason });
    closed = true;
    clearTimeout(offerTimer);
    clearTimeout(parkTimer); if (resumeToken) parked.delete(resumeToken);
    if (signal) signal.close('session closed');
    try { sock?.close(1000, 'closed'); } catch { /* ignore */ }
    log(`session closed: ${reason}`);
  };
  const fail = (err) => {
    const message = friendly(err);
    send({ t: 'error', message, code: err && err.code });
    close(message);
  };
  const abort = new AbortController();
  // Browser messages that arrive before the route exists are queued.
  const early = [];
  let onBrowser = (m) => { if (early.length < 64) early.push(m); };
  const park = () => {
    sock = null;
    log(`browser socket dropped; keeping the session ${Math.round(RESUME_GRACE_MS / 1000)} s for it to come back`);
    parkTimer = setTimeout(() => close('browser did not come back'), RESUME_GRACE_MS);
    parked.set(resumeToken, {
      owner, upstream: upstreamId, deviceId,
      resume: (w) => { clearTimeout(parkTimer); attach(w); send({ t: 'state', phase: 'resumed' }); log('browser reattached'); },
      end: (reason) => close(reason),
    });
  };
  const attach = (w) => {
    sock = w;
    const gone = () => {
      if (sock !== w || closed) return;
      if (answered && resumeToken) return park();
      abort.abort(); closed = true; clearTimeout(offerTimer); if (signal) signal.close('browser closed'); log('session closed: browser closed');
    };
    w.on('close', gone);
    w.on('error', gone);
    w.on('message', (data, isBinary) => {
      if (closed || sock !== w || isBinary || data.length > MAX_BROWSER_MESSAGE) return;
      let m; try { m = JSON.parse(data.toString('utf8')); } catch { return; }
      if (!m || typeof m !== 'object' || m.t === 'ping') return; // ping: browser-side keep-alive
      if (m.t === 'bye') { close('browser closed'); return; }
      try { onBrowser(m); } catch (e) { fail(e); }
    });
  };
  attach(ws);

  try {
    const creds = requireLogin(ctx);
    send({ t: 'state', phase: 'joining' });
    let room;
    try {
      room = await api.join(creds, deviceId, {
        force: param(query, 'force') === '1' || param(query, 'force') === 'true', retry: true, signal: abort.signal,
        onRetry: (n, e) => { log(`join retry ${n}: code=${e.code}`); send({ t: 'state', phase: 'retrying', message: `Retrying (${n}/5)…` }); },
      });
    } catch (e) { await onAuthError(ctx, e); throw e; }
    if (closed) return;

    // api.rs target_is_mac: room metadata first, device list as fallback.
    let platform = room.publisher_platform;
    if (platform == null) {
      try { platform = api.devicePlatform(await api.deviceList(creds), deviceId); } catch (e) { await onAuthError(ctx, e); log(`device platform lookup failed: ${e.message}`); }
    }
    // The terminal sends no keyboard events (TERM STDIN carries bytes).
    const keyboard = terminal ? null : api.keyboardForPlatform(platform);

    send({ t: 'state', phase: 'signaling' });
    const timeoutMs = room.ws_connect_timeout_ms > 0 ? room.ws_connect_timeout_ms : CONTROL_TIMEOUT_MS;
    // tool_command: legacy_prefix:true, like the desktop UI path.
    signal = await Signal.connect(room.signaling_list, room.token, { timeoutMs, legacyPrefix: param(query, 'framing') !== 'raw', log });
    if (closed) { signal.close('session closed'); return; }
    signal.on('close', (reason) => { if (!closed) fail(new UUError('transport', reason)); });

    const app = uuid();
    const route = { app, ice: randomBytes(16).toString('hex'), remote: null, offered: false };
    const pendingEvents = [];
    const handleEvent = (event) => {
      if (!Array.isArray(event)) return;
      const name = event[0]; const body = event[1];
      if (!route.remote) { if (pendingEvents.length < 64) pendingEvents.push(event); return; }
      if (name === 'soac' && body && typeof body === 'object') {
        if (!sdp.matchesRoute(body, route)) return;
        const inner = body.data || body;
        if (inner.type === 'answer') {
          if (answered) return;
          answered = true;
          const answer = sdp.stripUuExtensions(sdp.answerSdp(inner));
          log(`answer received (${answer.length} bytes)`);
          send({ t: 'state', phase: 'answered' });
          send({ t: 'answer', sdp: answer });
          resumeToken = randomBytes(18).toString('base64url');
          send({ t: 'resume', token: resumeToken });
        } else if (inner.type === 'candidate') {
          send({ t: 'candidate', ...sdp.remoteCandidate(inner) });
        }
      } else if (name === 'released' || name === 'left' || name === 'leave') {
        if (sdp.matchesRoute(body || {}, route)) fail(new UUError('transport', 'Remote session released'));
      }
    };
    signal.on('event', (ev) => { try { handleEvent(ev); } catch (e) { fail(e); } });

    const shape = mode === 'files' ? FILES_SHAPE : terminal ? TERMINAL_SHAPE : BROWSER_SHAPE;
    const result = await signal.control(controlHeader(shape, app), connectOptions(shape, creds.device_id, false), CONTROL_TIMEOUT_MS);
    if (closed) return;
    if (result.app_control_id !== undefined && result.app_control_id !== app) throw new UUError('api', 'Control acknowledgement belongs to another session', -1);
    // Observed live (session.rs): the cloud assigns the session ice_id in this ack.
    if (typeof result.ice_id === 'string' && result.ice_id && result.ice_id.length <= 128) route.ice = result.ice_id;
    if (typeof result.client_id !== 'string' || !result.client_id) throw new UUError('api', 'Control acknowledgement missing peer route', -1);
    route.remote = result.client_id;
    const viaServer = param(query, 'path') === 'server';
    const own = viaServer ? relay.iceServers(owner) : null;
    if (viaServer && !own) throw new UUError('no_relay', 'This webdesk server has no relay set up (see deploy/relay). Use Direct instead.');
    const ice = own ? { iceServers: own, iceTransportPolicy: 'relay' } : sdp.iceConfig(result, { preferRelay: param(query, 'relay') === '1' || process.env.UU_VIEWER_FORCE_RELAY === '1' });
    log(`control ok: path=${viaServer ? 'server' : 'direct'} ice_servers=${ice.iceServers.length} policy=${ice.iceTransportPolicy} ${terminal ? 'tool=' + mode : `keyboard=${keyboard || 'unknown'}`}`);

    let mid = null;
    onBrowser = (m) => {
      if (m.t === 'offer' && typeof m.sdp === 'string') {
        if (route.offered) return;
        route.offered = true; clearTimeout(offerTimer);
        mid = sdp.firstMid(m.sdp);
        const munged = sdp.mungeOffer(m.sdp, { extensions: !terminal });
        signal.soac(sdp.offerEnvelope(route, munged));
        log(`offer sent (${munged.length} bytes)`);
        send({ t: 'state', phase: 'negotiating' });
      } else if (m.t === 'candidate') {
        if (!route.offered || typeof m.candidate !== 'string' || !m.candidate) return; // end-of-candidates: ignored like rtc.rs
        signal.soac(sdp.candidateEnvelope(route, m, mid));
      }
    };
    const cfg = {
      t: 'ice-config', iceServers: ice.iceServers, iceTransportPolicy: ice.iceTransportPolicy,
      keyboard, platform: api.platformName(platform), channels: CHANNELS, h264Only: !terminal,
    };
    if (terminal) cfg.mode = mode;
    if (viaServer) cfg.path = 'server';
    send(cfg);
    offerTimer = setTimeout(() => { if (!route.offered) fail(new UUError('transport', 'Browser did not send an offer in time')); }, OFFER_TIMEOUT_MS);
    for (const m of early.splice(0)) onBrowser(m);
    for (const ev of pendingEvents.splice(0)) handleEvent(ev);
  } catch (e) {
    log(`session failed: ${e && e.message ? e.message : e}`);
    fail(e);
  }
}

export const adapter = {
  kind: 'uu',
  icon: "M4 5v6a3.5 3.5 0 0 0 7 0V5M13 5v6a3.5 3.5 0 0 0 7 0V5M5 19.5h14",
  category: 'desktop', monogram: 'UU', shortLabel: 'UU Remote', order: 10,
  label: 'UU Remote account (网易UU远程)',
  description: 'Sign in with the UU app on your phone and reach every device on the account.',
  actions: { desktop: 'viewer.js', terminal: 'terminal.js', files: { viewer: 'files.js', label: 'Files', icon: 'folder' } },
  fields: [{ key: 'name', label: 'Name', type: 'text', required: true, default: 'UU account' }],
  login,
  listDevices,
  async viewerConfig() { return { protocol: 'uu-webrtc-1' }; },
  wsSession,
  paths: () => (relay.configured() ? { default: 'direct' } : null),
};

// Exported for tests.
export const _internal = { logins, credsFrom };

export default function setup(webdesk) { webdesk.protocol(adapter); }
