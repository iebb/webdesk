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
import * as relay from '#server/services/relay.js';
import { credsFrom, listDevices } from './account.js';
import { login, logins } from './login.js';
import { wsSession } from './session.js';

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
