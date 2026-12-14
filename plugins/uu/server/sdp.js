// Port of VallierDev/uu-remote-linux src/viewer/rtc.rs (GPL-3.0)
// ICE configuration from the control ack, offer munging, answer decoding, SOAC envelopes and
// route matching. The browser owns the RTCPeerConnection; the gateway only edits the SDP copy
// sent to the host (as rtc.rs does: "only the sent copy is changed").
import { gunzipSync } from 'node:zlib';

/** UU RTP metadata the official Mac viewer offers (rtc.rs registers both for video). */
export const UU_EXTENSIONS = [
  'http://www.webrtc.org/experiments/rtp-hdrext/video-capture-index',
  'http://www.webrtc.org/experiments/rtp-hdrext/video-frame-is-new-frame',
];
const MAX_SDP = 1024 * 1024;

/** rtc.rs configuration(): browser RTCConfiguration subset. Never invents public STUN. */
export function iceConfig(result, { preferRelay = false } = {}) {
  const list = result && result.iceServers;
  if (!Array.isArray(list)) throw new Error('Control acknowledgement missing iceServers');
  const iceServers = [];
  for (const server of list) {
    let urls;
    if (typeof server.urls === 'string') urls = [server.urls];
    else if (Array.isArray(server.urls) && server.urls.every((u) => typeof u === 'string')) urls = server.urls.slice();
    else throw new Error('Invalid ICE URLs');
    if (urls.length === 0 || urls.some((u) => !['stun:', 'stuns:', 'turn:', 'turns:'].some((p) => u.startsWith(p)))) throw new Error('Invalid ICE URL scheme');
    const str = (k) => {
      if (server[k] === undefined) return '';
      if (typeof server[k] !== 'string') throw new Error('Invalid ICE authentication');
      return server[k];
    };
    const entry = { urls };
    const username = str('username'); const credential = str('credential');
    if (username) entry.username = username;
    if (credential) entry.credential = credential;
    iceServers.push(entry);
  }
  let relay = false;
  if (result.force_relay !== undefined) {
    if (typeof result.force_relay !== 'boolean') throw new Error('Invalid relay policy');
    relay = result.force_relay;
  }
  const hasTurn = iceServers.some((s) => s.urls.some((u) => u.startsWith('turn:') || u.startsWith('turns:')));
  if (relay && !hasTurn) throw new Error('Relay-only session without TURN');
  const forceRelay = relay || (preferRelay && hasTurn);
  return { iceServers, iceTransportPolicy: forceRelay ? 'relay' : 'all' };
}

function eolOf(sdp) { return sdp.includes('\r\n') ? '\r\n' : '\n'; }

/** rtc.rs: bare session-level a=x-uuremote-quic before a=group:BUNDLE (official Mac viewer offer). */
export function withQuic(sdp) {
  if (sdp.includes('a=x-uuremote-quic')) return sdp;
  const i = sdp.indexOf('a=group:BUNDLE');
  if (i < 0) return sdp;
  return `${sdp.slice(0, i)}a=x-uuremote-quic${eolOf(sdp)}${sdp.slice(i)}`;
}

/** rtc.rs with_max_message_size: a=max-message-size:262144 after a=sctp-port when missing. */
export function withMaxMessageSize(sdp) {
  if (sdp.includes('a=max-message-size:')) return sdp;
  const eol = eolOf(sdp);
  let out = '';
  for (const line of sdp.split(/(?<=\n)/)) {
    out += line;
    if (line.trimEnd().startsWith('a=sctp-port:')) out += `a=max-message-size:262144${eol}`;
  }
  return out;
}

/**
 * Advertise the UU video header extensions in every video m-section of the sent copy. Browsers cannot
 * negotiate unknown extensions themselves; the IDs chosen are unused anywhere in the SDP (BUNDLE
 * requires one URI per ID). The answer's lines for them are stripped before it reaches the browser.
 */
export function withUuExtensions(sdp) {
  const eol = eolOf(sdp);
  const lines = sdp.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  const used = new Set();
  for (const l of lines) { const m = /^a=extmap:(\d+)(?:\/\w+)?\s+(\S+)/.exec(l); if (m) used.add(Number(m[1])); }
  if (lines.some((l) => UU_EXTENSIONS.some((u) => l.startsWith('a=extmap:') && l.includes(u)))) return sdp;
  const mixed = lines.some((l) => l.startsWith('a=extmap-allow-mixed'));
  const ids = [];
  for (let id = 1; ids.length < UU_EXTENSIONS.length && id <= (mixed ? 255 : 14); id++) if (!used.has(id)) ids.push(id);
  if (ids.length < UU_EXTENSIONS.length) return sdp;
  // Insert after the last a=extmap of each video section (or at the section end when it has none).
  const out = [];
  let section = [];
  const flushSection = () => {
    if (section.length && section[0].startsWith('m=video')) {
      let at = -1;
      section.forEach((l, i) => { if (l.startsWith('a=extmap:')) at = i; });
      const add = UU_EXTENSIONS.map((u, i) => `a=extmap:${ids[i]} ${u}`);
      if (at < 0) section.push(...add); else section.splice(at + 1, 0, ...add);
    }
    out.push(...section);
    section = [];
  };
  for (const l of lines) {
    if (l.startsWith('m=')) flushSection();
    section.push(l);
  }
  flushSection();
  return out.join(eol) + eol;
}

export function stripUuExtensions(sdp) {
  const eol = eolOf(sdp);
  return sdp.split(/(?<=\n)/).filter((l) => !(l.startsWith('a=extmap:') && UU_EXTENSIONS.some((u) => l.includes(u)))).join('')
    .replace(/\r?\n/g, eol);
}

/** Offer as sent to the host. */
export function mungeOffer(sdp, { extensions = true } = {}) {
  let out = withQuic(sdp);
  out = withMaxMessageSize(out);
  if (extensions) out = withUuExtensions(out);
  return out;
}

export function firstMid(sdp) {
  const m = /^a=mid:(\S+)/m.exec(sdp);
  return m ? m[1] : null;
}

/** rtc.rs answer_sdp: plain `sdp` or base64 gzip `gzip_sdp`, both bounded to 1 MiB. */
export function answerSdp(body) {
  if (typeof body.sdp === 'string' && body.sdp.length <= MAX_SDP) return body.sdp;
  if (typeof body.gzip_sdp === 'string') {
    if (body.gzip_sdp.length > 2 * MAX_SDP) throw new Error('Compressed answer too large');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body.gzip_sdp)) throw new Error('Invalid compressed answer');
    let out;
    try { out = gunzipSync(Buffer.from(body.gzip_sdp, 'base64'), { maxOutputLength: MAX_SDP + 1 }); } catch { throw new Error('Invalid compressed answer'); }
    if (out.length <= MAX_SDP) return out.toString('utf8');
  }
  throw new Error('Answer missing or too large');
}

/** rtc.rs Peer::receive candidate forms: a bare string with sdp_mid/sdp_mline_index, or RTCIceCandidateInit JSON. */
export function remoteCandidate(body) {
  const v = body.candidate;
  if (typeof v === 'string') {
    const idx = Number.isInteger(body.sdp_mline_index) && body.sdp_mline_index >= 0 && body.sdp_mline_index <= 65535 ? body.sdp_mline_index : null;
    return { candidate: v, sdpMid: typeof body.sdp_mid === 'string' ? body.sdp_mid : null, sdpMLineIndex: idx };
  }
  if (v && typeof v === 'object' && typeof v.candidate === 'string') {
    return {
      candidate: v.candidate,
      sdpMid: typeof v.sdpMid === 'string' ? v.sdpMid : null,
      sdpMLineIndex: Number.isInteger(v.sdpMLineIndex) ? v.sdpMLineIndex : null,
      usernameFragment: typeof v.usernameFragment === 'string' ? v.usernameFragment : undefined,
    };
  }
  throw new Error('Invalid candidate');
}

/** rtc.rs Peer::matches_route: absent keys match; present keys must equal this session's route. */
export function matchesRoute(event, route) {
  const body = (event && event.data) || event || {};
  if (body.ice_id !== undefined && body.ice_id !== route.ice) return false;
  if (body.app_control_id !== undefined && body.app_control_id !== route.app) return false;
  if (event && event.client_id !== undefined && event.client_id !== route.remote) return false;
  return true;
}

export function offerEnvelope(route, sdp) {
  return { client_id: route.remote, data: { type: 'offer', sdp, ice_id: route.ice, app_control_id: route.app, ice_network_type: 3 } };
}

/** Candidate callbacks are bound to the first bundled m-line, as rtc.rs does. */
export function candidateEnvelope(route, c, mid) {
  const candidate = { candidate: c.candidate, sdpMid: mid ?? c.sdpMid ?? null, sdpMLineIndex: mid != null ? 0 : (c.sdpMLineIndex ?? null) };
  if (c.usernameFragment) candidate.usernameFragment = c.usernameFragment;
  return { client_id: route.remote, data: { type: 'candidate', candidate, ice_id: route.ice, app_control_id: route.app } };
}
