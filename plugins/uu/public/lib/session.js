// What every UU viewer (desktop, terminal, files) shares: the signaling socket to the gateway and the
// WebRTC connection to the device. Messages are documented in plugins/uu/server/index.js.
const CHANNELS = ['CONTROL_DATA_CHANNEL', 'TEXT_DATA_CHANNEL', 'STREAMER_DATA_CHANNEL', 'FILE_DATA_CHANNEL', 'BINARY_DATA_CHANNEL'];
const PING_MS = 25_000; // proxies such as Cloudflare drop quiet sockets
const MAX_RETRIES = 8;

/**
 * The signaling socket. If it drops after media is up, it reattaches with the resume token while the
 * picture keeps going. onLost(): it is gone for good, or was never resumable (gaveUp tells which).
 */
function openSignal(url, { peerAlive, onMessage, onLost }) {
  let ws = null, token = null, retries = 0, stopped = false;
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const ping = setInterval(() => send({ t: 'ping' }), PING_MS);
  function open(u) { ws = new WebSocket(u); ws.onmessage = receive; ws.onclose = dropped; }
  function receive(ev) {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (!m || typeof m !== 'object' || stopped) return;
    if (m.t === 'resume') { if (typeof m.token === 'string') token = m.token; return; }
    if (m.t === 'state' && m.phase === 'resumed') retries = 0;
    onMessage(m);
  }
  function dropped() {
    if (stopped) return;
    if (!token || !peerAlive()) return onLost(false);
    if (retries >= MAX_RETRIES) return onLost(true);
    setTimeout(() => {
      if (stopped || !peerAlive()) return;
      const x = new URL(url, location.href); x.searchParams.set('resume', token); open(x.href);
    }, Math.min(15_000, 1000 * 2 ** retries++));
  }
  open(url);
  return {
    send,
    stop() {
      stopped = true; token = null; clearInterval(ping);
      if (!ws) return;
      ws.onmessage = ws.onclose = null;
      try { send({ t: 'bye' }); ws.close(); } catch { /* ignore */ }
      ws = null;
    },
  };
}

/** The peer connection: data channels, offer/answer, and ICE candidates in both directions. */
function createPeer(cfg, send) {
  const pc = new RTCPeerConnection({ iceServers: cfg.iceServers || [], iceTransportPolicy: cfg.iceTransportPolicy || 'all', bundlePolicy: 'max-bundle' });
  const early = []; // candidates that arrived before the answer
  let channels = [], answered = false, closed = false;
  pc.ondatachannel = (ev) => { ev.channel.onmessage = null; }; // host-opened channels are not used
  pc.onicecandidate = (ev) => {
    const c = ev.candidate;
    if (c && c.candidate) send({ t: 'candidate', candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment || undefined });
  };
  return {
    pc,
    alive: () => !closed && !['failed', 'closed'].includes(pc.connectionState),
    /** Call once, after adding any media, so the SDP sections come in the order hosts expect. */
    openChannels() {
      const labels = Array.isArray(cfg.channels) && cfg.channels.length ? cfg.channels : CHANNELS;
      channels = labels.map((label) => { const dc = pc.createDataChannel(label, { ordered: true }); dc.binaryType = 'arraybuffer'; return dc; });
      return channels;
    },
    async offer() {
      await pc.setLocalDescription(await pc.createOffer());
      send({ t: 'offer', sdp: pc.localDescription.sdp });
    },
    async answer(sdp) {
      if (closed || answered) return;
      await pc.setRemoteDescription({ type: 'answer', sdp });
      answered = true;
      for (const c of early.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    },
    async candidate(m) {
      const c = { candidate: m.candidate, sdpMid: m.sdpMid ?? null, sdpMLineIndex: m.sdpMLineIndex ?? null };
      if (m.usernameFragment) c.usernameFragment = m.usernameFragment;
      if (c.sdpMid == null && c.sdpMLineIndex == null) c.sdpMLineIndex = 0;
      if (!answered) { if (early.length < 256) early.push(c); return; }
      await pc.addIceCandidate(c).catch(() => {});
    },
    close() {
      closed = true; early.length = 0;
      for (const dc of channels) { try { dc.onopen = dc.onmessage = dc.onclose = dc.onbufferedamountlow = null; dc.close(); } catch { /* ignore */ } }
      pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null;
      try { pc.close(); } catch { /* ignore */ }
    },
  };
}

/**
 * Connect to a device. Returns { send, close }.
 *   started()         the viewer is up: problems with signaling no longer end the session
 *   shown()           the user already sees the device (default: started): a "closed" notice is ignored
 *   onPeer(peer, cfg) set up the connection: add media, peer.openChannels(), handlers
 *   onStatus(text), onFail(message)
 */
export function openSession(url, { tr, media = false, started, shown = started, onPeer, onStatus, onFail }) {
  const PHASES = {
    joining: 'uu.joining', signaling: 'uu.signaling',
    negotiating: media ? 'uu.negotiatingMedia' : 'uu.negotiating', answered: media ? 'uu.connectingMedia' : 'uu.connectingShort',
  };
  let peer = null;
  const signal = openSignal(url, { peerAlive: () => !!peer?.alive(), onMessage, onLost: (gaveUp) => { if (gaveUp || !started()) onFail(tr('uu.sessionClosed')); } });
  async function begin(cfg) { peer = createPeer(cfg, signal.send); onPeer(peer, cfg); await peer.offer(); }
  function onMessage(m) {
    switch (m.t) {
      case 'state':
        if (m.phase === 'closed') { if (!shown()) onFail(m.message || tr('uu.sessionClosed')); }
        else if (!started()) onStatus(m.phase === 'retrying' ? m.message || tr('uu.retrying') : PHASES[m.phase] ? tr(PHASES[m.phase]) : '');
        break;
      case 'ice-config': if (!peer) begin(m).catch(() => onFail(tr('uu.rtcFailed'))); break;
      case 'answer': peer?.answer(m.sdp).catch(() => onFail(tr('uu.answerRejected'))); break;
      case 'candidate': if (typeof m.candidate === 'string') peer?.candidate(m).catch(() => {}); break;
      case 'error': onFail(m.message || tr('uu.connFailed')); break;
      default: break;
    }
  }
  return { send: signal.send, close() { peer?.close(); signal.stop(); } };
}
