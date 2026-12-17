// One remote session: joins the UU room and relays signaling between the browser and the device.
import { randomBytes } from 'node:crypto';
import * as relay from '#server/services/relay.js';
import { friendly, onAuthError, requireLogin } from './account.js';
import * as api from './api.js';
import { UUError } from './api.js';
import * as sdp from './sdp.js';
import { redact } from './sign.js';
import { Signal } from './signal.js';
import { BROWSER_SHAPE, CHANNELS, FILES_SHAPE, TERMINAL_SHAPE, connectOptions, controlHeader, uuid } from './wire.js';

const CONTROL_TIMEOUT_MS = 12000;
const OFFER_TIMEOUT_MS = 30000;
const MAX_BROWSER_MESSAGE = 512 * 1024;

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

export async function wsSession(ctx, ws, { deviceId, query = {} }) {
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
