// Tests for the port of VallierDev/uu-remote-linux src/viewer/rtc.rs (GPL-3.0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import * as sdp from './sdp.js';

const OFFER = [
  'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0 1 2', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS',
  'm=video 9 UDP/TLS/RTP/SAVPF 102', 'c=IN IP4 0.0.0.0', 'a=mid:0', 'a=extmap:1 urn:ietf:params:rtp-hdrext:toffset',
  'a=extmap:2 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time', 'a=recvonly', 'a=rtpmap:102 H264/90000',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'c=IN IP4 0.0.0.0', 'a=mid:1', 'a=extmap:3 urn:ietf:params:rtp-hdrext:ssrc-audio-level', 'a=recvonly', 'a=rtpmap:111 opus/48000/2',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:2', 'a=sctp-port:5000', '',
].join('\r\n');

test('max-message-size is added after sctp-port only when missing (rtc.rs vectors)', () => {
  assert.equal(sdp.withMaxMessageSize('m=application 9\r\na=sctp-port:5000\r\na=mid:0\r\n'),
    'm=application 9\r\na=sctp-port:5000\r\na=max-message-size:262144\r\na=mid:0\r\n');
  assert.equal(sdp.withMaxMessageSize('a=max-message-size:1\r\n'), 'a=max-message-size:1\r\n');
});

test('offer munging: session-level quic before BUNDLE, UU extmaps in video only, idempotent', () => {
  const out = sdp.mungeOffer(OFFER);
  assert.ok(out.includes('t=0 0\r\na=x-uuremote-quic\r\na=group:BUNDLE 0 1 2'));
  assert.ok(out.includes('a=sctp-port:5000\r\na=max-message-size:262144\r\n'));
  const video = out.slice(out.indexOf('m=video'), out.indexOf('m=audio'));
  const audio = out.slice(out.indexOf('m=audio'));
  assert.ok(video.includes(`a=extmap:2 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time\r\na=extmap:4 ${sdp.UU_EXTENSIONS[0]}\r\na=extmap:5 ${sdp.UU_EXTENSIONS[1]}\r\n`));
  assert.ok(!audio.includes('video-capture-index'));
  assert.equal(sdp.mungeOffer(out), out);
  assert.ok(out.endsWith('\r\n'));
  assert.equal(sdp.firstMid(OFFER), '0');
  // Extensions are stripped from the answer handed back to the browser.
  const answer = `v=0\r\nm=video 9 X 102\r\na=extmap:4 ${sdp.UU_EXTENSIONS[0]}\r\na=extmap:1 urn:ietf:params:rtp-hdrext:toffset\r\n`;
  assert.equal(sdp.stripUuExtensions(answer), 'v=0\r\nm=video 9 X 102\r\na=extmap:1 urn:ietf:params:rtp-hdrext:toffset\r\n');
});

test('no free one-byte ids without extmap-allow-mixed: extensions skipped', () => {
  const full = ['v=0', 'a=group:BUNDLE 0', 'm=video 9 X 1', ...Array.from({ length: 14 }, (_, i) => `a=extmap:${i + 1} urn:x:${i}`), ''].join('\r\n');
  assert.equal(sdp.withUuExtensions(full), full);
});

test('compressed answers are supported and bounded (rtc.rs)', () => {
  const enc = gzipSync(Buffer.from('synthetic-sdp')).toString('base64');
  assert.equal(sdp.answerSdp({ gzip_sdp: enc }), 'synthetic-sdp');
  assert.equal(sdp.answerSdp({ sdp: 'plain' }), 'plain');
  assert.throws(() => sdp.answerSdp({ gzip_sdp: 'invalid!' }));
  assert.throws(() => sdp.answerSdp({ sdp: 'x'.repeat(1024 * 1024 + 1) }));
  const bomb = gzipSync(Buffer.alloc(2 * 1024 * 1024, 65)).toString('base64');
  assert.throws(() => sdp.answerSdp({ gzip_sdp: bomb }));
});

test('ICE configuration follows force_relay and never invents STUN', () => {
  const turn = { urls: ['turns:t.example:443?transport=tcp'], username: 'u', credential: 'c' };
  assert.deepEqual(sdp.iceConfig({ iceServers: [] }), { iceServers: [], iceTransportPolicy: 'all' });
  assert.deepEqual(sdp.iceConfig({ iceServers: [turn], force_relay: true }), { iceServers: [turn], iceTransportPolicy: 'relay' });
  assert.equal(sdp.iceConfig({ iceServers: [turn] }, { preferRelay: true }).iceTransportPolicy, 'relay');
  assert.equal(sdp.iceConfig({ iceServers: [{ urls: 'stun:s.example' }] }, { preferRelay: true }).iceTransportPolicy, 'all');
  assert.throws(() => sdp.iceConfig({ iceServers: [{ urls: 'stun:s' }], force_relay: true }), /without TURN/);
  assert.throws(() => sdp.iceConfig({ iceServers: [{ urls: 'http://x' }] }), /scheme/);
  assert.throws(() => sdp.iceConfig({ iceServers: [{ urls: [] }] }), /scheme/);
  assert.throws(() => sdp.iceConfig({ iceServers: [{ urls: 'turn:x', username: 5 }] }), /authentication/);
  assert.throws(() => sdp.iceConfig({ iceServers: [], force_relay: 'yes' }), /relay policy/);
  assert.throws(() => sdp.iceConfig({}), /missing iceServers/);
});

test('route matching, candidate forms and SOAC envelopes', () => {
  const route = { app: 'app', ice: 'ice', remote: 'peer' };
  assert.ok(sdp.matchesRoute({ data: { type: 'answer' } }, route));
  assert.ok(sdp.matchesRoute({ client_id: 'peer', data: { ice_id: 'ice', app_control_id: 'app' } }, route));
  assert.ok(!sdp.matchesRoute({ client_id: 'other', data: {} }, route));
  assert.ok(!sdp.matchesRoute({ data: { ice_id: 'x' } }, route));
  assert.ok(!sdp.matchesRoute({ app_control_id: 'x' }, route));
  assert.deepEqual(sdp.remoteCandidate({ candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdp_mid: '0', sdp_mline_index: 0 }),
    { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 });
  assert.deepEqual(sdp.remoteCandidate({ candidate: { candidate: 'c', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u' } }),
    { candidate: 'c', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'u' });
  assert.throws(() => sdp.remoteCandidate({}), /Invalid candidate/);
  assert.deepEqual(sdp.offerEnvelope(route, 'S'), { client_id: 'peer', data: { type: 'offer', sdp: 'S', ice_id: 'ice', app_control_id: 'app', ice_network_type: 3 } });
  assert.deepEqual(sdp.candidateEnvelope(route, { candidate: 'c', sdpMid: '1', sdpMLineIndex: 1 }, '0'),
    { client_id: 'peer', data: { type: 'candidate', candidate: { candidate: 'c', sdpMid: '0', sdpMLineIndex: 0 }, ice_id: 'ice', app_control_id: 'app' } });
});
