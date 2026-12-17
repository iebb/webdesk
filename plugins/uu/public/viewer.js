// Browser viewer for UU Remote desktops. The gateway relays signaling over `wsUrl`; picture, sound and
// input go directly between the browser and the device. All input is JSON sent as BINARY messages on
// CONTROL_DATA_CHANNEL (webrtc-rs `RTCDataChannel::send(&Bytes)`), protobuf control messages likewise.
// Port of VallierDev/uu-remote-linux src/viewer/rtc.rs (GPL-3.0).
import { loadT } from './i18n.js';
import { echoMatches, echoRequest, echoRequestSeq, echoResponse, requestVideoTrack } from './lib/wire.js';
import { openSession } from './lib/session.js';
import { clipboardBridge } from './desktop/clipboard-bridge.js';
import { preferH264 } from './desktop/codecs.js';
import { captureInput } from './desktop/input-events.js';
import { heartbeat, InputState } from './desktop/input-state.js';

const HEARTBEAT_MS = 30; // input.rs: official Mac sends every 30 ms; hosts release held input after 200 ms
const ECHO_TIMEOUT_MS = 30000; // session.rs: "CONTROL echo timed out"

export async function mount(container, { device, wsUrl, onStatus, onClose, publicMode = true } = {}) {
  if (onStatus) onStatus(''); // this viewer draws its own status line
  const tr = await loadT();
  const enc = new TextEncoder();
  const root = document.createElement('div');
  root.tabIndex = 0;
  root.style.cssText = 'position:relative;width:100%;height:100%;background:#000;overflow:hidden;outline:none;user-select:none;touch-action:none;';
  const video = document.createElement('video');
  video.autoplay = true; video.playsInline = true; video.muted = true;
  video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;cursor:default;';
  const audio = document.createElement('audio');
  audio.autoplay = true;
  const status = document.createElement('div');
  status.style.cssText = 'position:absolute;left:8px;bottom:8px;padding:4px 8px;border-radius:4px;background:rgba(0,0,0,.6);color:#eee;font:12px system-ui,sans-serif;pointer-events:none;max-width:80%;';
  root.append(video, audio, status);
  container.append(root);
  const setStatus = (text) => { status.textContent = text; status.style.display = text ? '' : 'none'; };
  setStatus(tr('uu.connecting', { name: device && device.name ? device.name : tr('uu.device') }));

  let peer = null; let channels = []; let control = null; let viaServer = false;
  let input = null; let ready = false; let disposed = false;
  let heartbeatTimer = null; let echoTimer = null;

  const isOpen = (ch) => !!ch && ch.readyState === 'open';
  const sendBin = (arr) => { if (isOpen(control)) control.send(Uint8Array.from(arr)); };
  const sendInput = (obj) => { if (ready && input && isOpen(control)) control.send(enc.encode(JSON.stringify(obj))); };
  const clip = clipboardBridge({
    enabled: !publicMode,
    channel: () => (isOpen(channels[1]) ? channels[1] : isOpen(control) ? control : null),
    hostOs: () => (input ? (input.mac ? 'mac' : 'windows') : null),
  });
  const capture = captureInput({ root, video, audio, clip, getInput: () => input, send: sendInput });

  const fatal = (message) => {
    setStatus(message);
    cleanup();
    if (!disposed && onClose) onClose(message); // the app shows Reconnect
  };

  // ---- connection ----
  const session = openSession(wsUrl, { tr, media: true, started: () => ready, onStatus: setStatus, onFail: fatal, onPeer });

  function onPeer(p, cfg) {
    peer = p;
    viaServer = cfg.path === 'server';
    input = cfg.keyboard ? new InputState(cfg.keyboard === 'mac') : null;
    const { pc } = peer;
    // rtc.rs: one recvonly video section (official Mac viewer may offer more) + one recvonly audio, then data channels.
    const vt = pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    try {
      if (vt.setCodecPreferences && window.RTCRtpReceiver && RTCRtpReceiver.getCapabilities) {
        const caps = RTCRtpReceiver.getCapabilities('video');
        const pref = caps && preferH264(caps.codecs);
        if (pref) vt.setCodecPreferences(pref);
      }
    } catch { /* keep browser defaults */ }
    channels = peer.openChannels();
    control = channels[0];
    control.onopen = () => {
      // rtc.rs on_open: echo request, then the video-track RPC for desktop sessions.
      sendBin(echoRequest(1, clip.enabled));
      sendBin(requestVideoTrack());
      echoTimer = setTimeout(() => { if (!ready) fatal(tr('uu.echoTimeout')); }, ECHO_TIMEOUT_MS);
    };
    control.onclose = () => { ready = false; stopHeartbeat(); };
    control.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) onControl(new Uint8Array(ev.data)); };
    if (clip.enabled && channels[1] && channels[1] !== control) channels[1].onmessage = (ev) => { if (ev.data instanceof ArrayBuffer) clip.receive(new Uint8Array(ev.data)); };
    pc.ontrack = (ev) => {
      const stream = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
      if (ev.track.kind === 'video') { video.srcObject = new MediaStream([ev.track]); video.play().catch(() => {}); }
      else if (ev.track.kind === 'audio') { audio.srcObject = stream; audio.play().catch(() => {}); }
    };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected' && !ready) setStatus(tr('uu.waitingHost'));
      if (s === 'failed') fatal(tr('uu.mediaFailed'));
      if (s === 'disconnected') setStatus(tr('uu.interrupted'));
    };
  }

  function onControl(data) {
    if (!ready && echoMatches(data, 1)) {
      ready = true; clearTimeout(echoTimer);
      clip.hostReady(data);
      setStatus(input ? '' : tr('uu.viewOnly'));
      stopHeartbeat();
      heartbeatTimer = setInterval(() => sendInput(heartbeat()), HEARTBEAT_MS);
    }
    const req = echoRequestSeq(data);
    if (req != null) sendBin(echoResponse(1000000n + req, req, clip.enabled));
    else clip.receive(data);
  }
  function stopHeartbeat() { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }

  // Stall watch. A static screen also sends no frames, so stay quiet: just re-request the video once in a while.
  let lastFrames = -1, stalledFor = 0;
  const stallTimer = setInterval(() => {
    if (!ready || document.hidden || !video.getVideoPlaybackQuality) return;
    const f = video.getVideoPlaybackQuality().totalVideoFrames;
    if (f === lastFrames) { stalledFor += 2; if (stalledFor === 6 || stalledFor % 60 === 0) sendBin(requestVideoTrack()); }
    else stalledFor = 0;
    lastFrames = f;
    if (video.paused && video.srcObject) video.play().catch(() => {});
  }, 2000);

  function cleanup() {
    stopHeartbeat(); clearTimeout(echoTimer); clearInterval(stallTimer);
    if (ready) capture.releaseAll();
    capture.dispose();
    ready = false;
    session.close();
    peer = null; channels = []; control = null;
    for (const el of [video, audio]) { const s = el.srcObject; if (s) for (const t of s.getTracks()) t.stop(); el.srcObject = null; }
  }

  return {
    ctrlAltDel() { if (!ready || !input) return; for (const m of input.ctrlAltDel()) sendInput(m); root.focus({ preventScroll: true }); },
    focus() { root.focus(); },
    keyTarget: root, // the app's soft-keyboard bridge dispatches synthetic key events here
    // Same idea as UU's network panel: latency, frame rate, bitrate, P2P vs relay.
    async stats() {
      if (!peer) return null;
      const r = await peer.pc.getStats();
      let pair = null, vid = null;
      r.forEach((x) => {
        if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') pair = x;
        if (x.type === 'inbound-rtp' && x.kind === 'video') vid = x;
      });
      const local = pair && r.get(pair.localCandidateId), remote = pair && r.get(pair.remoteCandidateId);
      const relayed = [local, remote].some((c) => c?.candidateType === 'relay');
      return {
        rttMs: pair?.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
        fps: vid?.framesPerSecond ?? null, bytes: vid?.bytesReceived ?? 0,
        width: video.videoWidth, height: video.videoHeight,
        route: local ? (viaServer ? tr('uu.routeServer') : relayed ? tr('uu.routeUu') : tr('uu.routeDirect')) : null,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanup();
      root.remove();
    },
  };
}
