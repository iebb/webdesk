// Port of VallierDev/uu-remote-linux src/viewer/tools/terminal.rs + src/terminal.rs tests (GPL-3.0)
// TERM framing, check_env RPC and the terminal-mode session, for plugins/uu/public/terminal.js and
// the gateway's ?mode=terminal signaling path. Loopback only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { adapter } from './index.js';
import * as wire from './wire.js';
import * as frames from '../public/terminal/frames.js';
import { mount } from '../public/terminal.js';
import * as wireT from '../public/lib/wire.js';

const T = { ...wireT, ...frames, mount };

const { TERM } = T;
const text = (b) => Buffer.from(b).toString('utf8');
const decodeOne = (b) => { const f = new T.TermDecoder().push(b); assert.equal(f.length, 1); return f[0]; };

test('TERM encode matches the host layout (terminal.rs encode_decode_roundtrip)', () => {
  const f = T.encodeFrame(TERM.OPEN_RESP, 7, '{}');
  assert.deepEqual([...f], [0x54, 0x45, 0x52, 0x4d, 1, 13, 0, 0, 7, 0, 0, 0, 2, 0, 0, 0, 0x7b, 0x7d]);
  const big = T.encodeFrame(TERM.STDOUT, 0x01020304, new Uint8Array(300));
  assert.deepEqual([...big.subarray(8, 16)], [4, 3, 2, 1, 0x2c, 1, 0, 0]);
  assert.deepEqual(decodeOne(f), { kind: 13, session: 7, payload: Uint8Array.from([0x7b, 0x7d]) });
  assert.throws(() => T.encodeFrame(TERM.STDIN, 1, new Uint8Array(1024 * 1024 + 1)), /limit/);
});

test('decoder reassembles split frames and splits batched ones (tools/terminal.rs Decoder)', () => {
  const a = T.encodeFrame(TERM.STDOUT, 3, 'hello');
  const b = T.encodeFrame(TERM.EXIT, 3, '{"exit_code":2}');
  const all = new Uint8Array([...a, ...b]);
  const d = new T.TermDecoder();
  assert.deepEqual(d.push(all.subarray(0, 5)), []);
  assert.deepEqual(d.push(all.subarray(5, 20)), []);
  const got = d.push(all.subarray(20));
  assert.deepEqual(got.map((f) => [f.kind, f.session, text(f.payload)]), [[5, 3, 'hello'], [6, 3, '{"exit_code":2}']]);
  assert.equal(d.pending, 0);
  assert.equal(T.parseExit(got[1].payload), 2);
  assert.equal(T.parseExit(new Uint8Array([0x7b])), -1);
});

test('decoder rejects bad magic, version, type and oversize payloads before buffering them', () => {
  const ok = T.encodeFrame(TERM.STDOUT, 1, 'x');
  for (const [i, v] of [[0, 0x58], [4, 2], [5, 0], [5, 17]]) {
    const bad = Uint8Array.from(ok); bad[i] = v;
    assert.throws(() => new T.TermDecoder().push(bad), /Invalid TERM header/);
  }
  const huge = Uint8Array.from(ok.subarray(0, 16)); new DataView(huge.buffer).setUint32(12, 1024 * 1024 + 1, true);
  assert.throws(() => new T.TermDecoder().push(huge), /payload limit/);
  const d = new T.TermDecoder();
  const partial = Uint8Array.from(ok.subarray(0, 16)); new DataView(partial.buffer).setUint32(12, 1024 * 1024, true);
  d.push(partial);
  d.push(new Uint8Array(1024 * 1024 - 1));
  assert.throws(() => d.push(new Uint8Array(1024 * 1024)), /buffer limit/);
});

test('OPEN/RESIZE/CLOSE/STDIN payloads (tools/terminal.rs open_session, resize, write)', () => {
  const open = decodeOne(T.openFrame(120, 40));
  assert.equal(open.kind, TERM.OPEN); assert.equal(open.session, 0);
  assert.deepEqual(JSON.parse(text(open.payload)), { cols: 120, rows: 40, option: 'none' });
  assert.deepEqual(JSON.parse(text(decodeOne(T.openFrame(0, undefined)).payload)), { cols: 80, rows: 24, option: 'none' });
  const rs = decodeOne(T.resizeFrame(9, 100.7, 5000));
  assert.deepEqual([rs.kind, rs.session, JSON.parse(text(rs.payload))], [TERM.RESIZE, 9, { cols: 100, rows: 1000 }]);
  const cl = decodeOne(T.closeFrame(9));
  assert.deepEqual([cl.kind, cl.session, cl.payload.length], [TERM.CLOSE, 9, 0]);
  const frames = T.stdinFrames(4, new Uint8Array(16 * 1024 * 2 + 5).fill(97));
  assert.deepEqual(frames.map((f) => decodeOne(f).payload.length), [16384, 16384, 5]);
  assert.equal(text(decodeOne(T.stdinFrames(4, 'é\u0003')[0]).payload), 'é\u0003');
  assert.deepEqual([...T.binaryString('\u0000ÿ\u001b')], [0, 255, 27]);
});

test('OPEN_RESP: nonzero header wins, else JSON session_id, else 0 (official Windows host)', () => {
  const resp = (session, body) => decodeOne(T.encodeFrame(TERM.OPEN_RESP, session, JSON.stringify(body)));
  assert.deepEqual(T.parseOpenResp(resp(41, { code: 0, message: 'ok', session_id: 5 })), { ok: true, session: 41 });
  assert.deepEqual(T.parseOpenResp(resp(0, { code: 0, session_id: '12' })), { ok: true, session: 12 });
  assert.deepEqual(T.parseOpenResp(resp(0, { code: 0, message: 'ok' })), { ok: true, session: 0 });
  assert.deepEqual(T.parseOpenResp(resp(0, { code: 1004, message: "terminal open: missing 'option' field" })),
    { ok: false, code: 1004, message: "terminal open: missing 'option' field" });
  assert.equal(T.parseOpenResp(decodeOne(T.encodeFrame(TERM.OPEN_RESP, 0, 'nope'))).ok, false);
});

test('UNLOCK_REQ carries {"password"} only in the frame', () => {
  const f = decodeOne(T.unlockFrame(0, 'pä"ss'));
  assert.deepEqual([f.kind, f.session], [TERM.UNLOCK_REQ, 0]);
  assert.deepEqual(JSON.parse(text(f.payload)), { password: 'pä"ss' });
  assert.deepEqual(T.parseReply(T.encodeFrame(TERM.UNLOCK_RESP, 0, '{"code":0,"message":"ok"}').subarray(16)).code, 0);
});

test('check_env RPC request and host response (terminal.rs rpc_response)', () => {
  const req = T.checkEnvRequest(10);
  const msg = wire.decodeWire(Uint8Array.from(req));
  assert.equal(msg[0].number, 1); assert.equal(msg[0].value, 10n);
  assert.equal(msg[1].number, 21);
  const rpc = wire.decodeWire(msg[1].value);
  assert.deepEqual(rpc.map((f) => f.number), [1, 28]);
  assert.equal(wire.decodeWire(rpc[0].value)[0].value, 10n);
  assert.equal(rpc[1].value.length, 0);
  // Host: RpcResponse{1 header, 24 CheckEnvResp{2 "ok"}} in Message{.., 22}
  const header = []; wire.int(1, 10, header);
  const body = []; wire.bytes(2, 'ok', body);
  const response = []; wire.bytes(1, header, response); wire.bytes(24, body, response);
  const env = wire.envelope(99, 22, response);
  assert.deepEqual(T.parseCheckEnvResponse(Uint8Array.from(env)), { id: 10n, code: 0n, message: 'ok' });
  const bad = []; wire.int(1, 3, bad); wire.bytes(2, 'no pty', bad);
  const r2 = []; wire.bytes(1, header, r2); wire.bytes(24, bad, r2);
  assert.equal(T.parseCheckEnvResponse(Uint8Array.from(wire.envelope(1, 22, r2))).code, 3n);
  assert.equal(T.parseCheckEnvResponse(Uint8Array.from(T.echoRequest(1))), null);
});

test('echo encoders match the server wire.js (clipboard off)', () => {
  assert.deepEqual(T.echoRequest(1), wire.echoRequest(1, false));
  assert.deepEqual(T.echoResponse(1000005n, 5n), wire.echoResponse(1000005n, 5n, false));
  assert.ok(T.echoMatches(Uint8Array.from(wire.echoResponse(7, 1)), 1));
  assert.equal(T.echoRequestSeq(Uint8Array.from(wire.echoRequest(4))), 4n);
});

test('TERMINAL_SHAPE control attachment (viewer_main.rs tool_command terminal)', () => {
  const opts = wire.decodeWire(wire.connectOptions(wire.TERMINAL_SHAPE, 'gw-dev'));
  assert.deepEqual(opts.map((f) => f.number), [1, 2, 8, 9, 10, 12]);
  assert.equal(opts[0].value, 8n); assert.equal(opts[1].value, wire.U64_MAX); assert.equal(opts[2].value, 3n);
  assert.equal(text(opts[3].value), 'gw-dev'); assert.equal(text(opts[5].value), '4.42.0');
  const header = wire.controlHeader(wire.TERMINAL_SHAPE, 'app-1');
  assert.deepEqual(JSON.parse(header.streamer_data).device_capability, { display_info: [], ice_id: '', video_codec_capability: [] });
});

// ---- gateway session in terminal mode -----------------------------------------------------

const TOKEN = `h.${Buffer.from('{"csrf":"csrf-1"}').toString('base64url')}.s`;
function fakeBrowser() {
  const ws = new EventEmitter();
  ws.readyState = 1; ws.sent = [];
  ws.send = (t) => ws.sent.push(JSON.parse(t));
  ws.close = () => { if (ws.readyState === 1) { ws.readyState = 3; ws.emit('close'); } };
  ws.push = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
  ws.waitFor = (pred, ms = 3000) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => { const m = ws.sent.find(pred); if (m) return resolve(m); if (Date.now() - t0 > ms) return reject(new Error('timeout')); setTimeout(tick, 10); };
    tick();
  });
  return ws;
}

test('wsSession ?mode=terminal: capture_type 8 control, data-only offer, mode in ice-config', async () => {
  const seen = { soac: [] };
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => wss.once('listening', r));
  wss.on('connection', (ws) => {
    ws.send('0{"sid":"s"}');
    let header = null;
    ws.on('message', (data, isBinary) => {
      const t = isBinary ? null : data.toString();
      if (t === '40') { ws.send('40'); return; }
      if (t && t.startsWith('451-')) { header = t; return; }
      if (isBinary && header) {
        seen.header = JSON.parse(header.slice(header.indexOf('[')))[1];
        seen.attachment = Buffer.from(data);
        const id = /^451-(\d+)/.exec(header)[1];
        ws.send(`43${id}${JSON.stringify(['success', { app_control_id: seen.header.app_control_id, client_id: 'host-peer', ice_id: 'ice', iceServers: [{ urls: 'stun:s.example' }] }])}`);
        header = null; return;
      }
      if (t && t.startsWith('42')) {
        const [, body] = JSON.parse(t.slice(2)); seen.soac.push(body);
        if (body.data.type === 'offer') ws.send(`42${JSON.stringify(['soac', { client_id: 'host-peer', data: { type: 'answer', sdp: 'v=0\r\nm=application 9 X webrtc-datachannel\r\n' } }])}`);
      }
    });
  });
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ code: 0, msg: '', data: { token: 'room-tok', signaling_list: [`ws://127.0.0.1:${wss.address().port}`], report_token: '', report_url: '', publisher_platform: 4 } }) });
  const ctx = { upstream: { id: 'up', name: 'n' }, secrets: { token: TOKEN, csrf: 'csrf-1', user_id: 'u', device_id: 'gw-dev' }, logs: [], log(...a) { this.logs.push(a.join(' ')); }, async saveSecrets() {} };
  const browser = fakeBrowser();
  try {
    const session = adapter.wsSession(ctx, browser, { deviceId: 'dev-1', query: new URLSearchParams('mode=terminal') });
    const cfg = await browser.waitFor((m) => m.t === 'ice-config');
    assert.equal(cfg.mode, 'terminal'); assert.equal(cfg.keyboard, null); assert.equal(cfg.h264Only, false);
    assert.equal(cfg.platform, 'mac');
    assert.equal(cfg.channels[4], 'BINARY_DATA_CHANNEL');
    assert.equal(wire.decodeWire(seen.attachment.subarray(1))[0].value, 8n);
    assert.deepEqual(JSON.parse(seen.header.streamer_data).device_capability.display_info, []);
    browser.push({ t: 'offer', sdp: 'v=0\r\na=group:BUNDLE 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:0\r\na=sctp-port:5000\r\n' });
    await browser.waitFor((m) => m.t === 'answer');
    const offer = seen.soac[0].data.sdp;
    assert.ok(offer.includes('a=x-uuremote-quic') && offer.includes('a=max-message-size:262144'));
    assert.ok(!offer.includes('video-capture-index'));
    const dump = JSON.stringify(browser.sent) + ctx.logs.join('\n');
    for (const secret of [TOKEN, 'room-tok', 'gw-dev', 'dev-1']) assert.ok(!dump.includes(secret), secret);
    assert.ok(ctx.logs.some((l) => l.includes('tool=terminal')));
    browser.close();
    await session;
  } finally { globalThis.fetch = orig; await new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }); }
});

// ---- browser mount() against fake WebSocket / RTCPeerConnection / DOM ---------------------

function el() {
  const e = { children: [], style: {}, listeners: {}, value: '', isConnected: true, parent: null };
  e.append = (...c) => { for (const x of c) { x.parent = e; e.children.push(x); } };
  e.remove = () => { if (e.parent) e.parent.children = e.parent.children.filter((x) => x !== e); e.parent = null; };
  e.addEventListener = (n, f) => { e.listeners[n] = f; };
  e.setAttribute = () => {}; e.focus = () => {};
  return e;
}
function find(root, pred) { for (const c of root.children) { if (pred(c)) return c; const r = find(c, pred); if (r) return r; } return null; }

function installFakes() {
  const g = globalThis; const saved = { document: g.document, WebSocket: g.WebSocket, RTCPeerConnection: g.RTCPeerConnection };
  const env = { ws: null, pc: null };
  g.document = { createElement: (tag) => Object.assign(el(), { tag }) };
  g.WebSocket = class { constructor(url) { this.url = url; this.readyState = 1; this.sent = []; env.ws = this; } send(t) { this.sent.push(JSON.parse(t)); } close() { this.readyState = 3; } };
  g.RTCPeerConnection = class {
    constructor(cfg) { this.cfg = cfg; this.dcs = []; this.transceivers = 0; env.pc = this; }
    addTransceiver() { this.transceivers++; }
    createDataChannel(label) { const dc = { label, readyState: 'connecting', bufferedAmount: 0, sent: [], send(b) { this.sent.push(Uint8Array.from(b)); }, close() { this.readyState = 'closed'; } }; this.dcs.push(dc); return dc; }
    async createOffer() { return { type: 'offer', sdp: 'v=0\r\n' }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription(d) { this.remote = d; }
    async addIceCandidate() {}
    close() { this.closed = true; }
  };
  return { env, restore: () => Object.assign(g, saved) };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(pred, ms = 2000) { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > ms) throw new Error('until timeout'); await tick(5); } }
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

function fakeTerm() {
  const t = { written: [], status: [], disposed: false, cols: 100, rows: 30, opts: null };
  return {
    t,
    create: async (container, opts) => { t.opts = opts; return {
      write: (d) => t.written.push(typeof d === 'string' ? d : text(d)), focus() {}, fit() {}, get cols() { return t.cols; }, get rows() { return t.rows; },
      setStatus: (s) => t.status.push(s), dispose: () => { t.disposed = true; },
    }; },
  };
}

async function connectToOpen(env, statuses) {
  await until(() => env.ws);
  assert.ok(env.ws.url.endsWith('/ws/session/up/dev?mode=terminal'));
  env.ws.onmessage({ data: JSON.stringify({ t: 'ice-config', iceServers: [], iceTransportPolicy: 'all', channels: wire.CHANNELS, mode: 'terminal' }) });
  await until(() => env.ws.sent.some((m) => m.t === 'offer'));
  assert.equal(env.pc.transceivers, 0, 'terminal peers carry no media');
  env.ws.onmessage({ data: JSON.stringify({ t: 'answer', sdp: 'v=0\r\n' }) });
  const [control, , , , binary] = env.pc.dcs;
  control.readyState = 'open'; control.onopen();
  assert.deepEqual([...control.sent[0]], wire.echoRequest(1, false));
  binary.readyState = 'open'; binary.onopen();
  // host echo request is answered; our echo answered by the host
  control.onmessage({ data: ab(Uint8Array.from(wire.echoRequest(3))) });
  assert.deepEqual([...control.sent[1]], wire.echoResponse(1000003n, 3n, false));
  control.onmessage({ data: ab(Uint8Array.from(wire.echoResponse(9, 1))) });
  // check_env on CONTROL; answer it on BINARY (official Mac host behavior)
  await until(() => control.sent.length === 3);
  const id = wire.decodeWire(control.sent[2])[0].value;
  const header = []; wire.int(1, id, header); const response = []; wire.bytes(1, header, response); wire.bytes(24, [], response);
  binary.onmessage({ data: ab(Uint8Array.from(wire.envelope(1, 22, response))) });
  await until(() => binary.sent.length >= 1);
  const open = decodeOne(binary.sent[0]);
  assert.equal(open.kind, TERM.OPEN);
  assert.deepEqual(JSON.parse(text(open.payload)), { cols: 100, rows: 30, option: 'none' });
  assert.ok(statuses.some((s) => /Opening a shell/.test(s)));
  return { control, binary };
}

test('mount: echo -> check_env -> OPEN -> live I/O, resize, exit -> onClose', async () => {
  const { env, restore } = installFakes();
  const statuses = []; const closes = []; const ft = fakeTerm();
  try {
    const container = el();
    const handle = await (async () => {
      const p = T.mount(container, { device: { name: 'Mac' }, wsUrl: 'wss://gw/ws/session/up/dev', publicMode: true, onStatus: (s) => statuses.push(s), onClose: (r) => closes.push(r), createTerminal: ft.create });
      const { binary } = await connectToOpen(env, statuses);
      binary.onmessage({ data: ab(T.encodeFrame(TERM.OPEN_RESP, 42, '{"code":0,"message":"ok"}')) });
      await until(() => statuses.at(-1) === '');
      // initial resize after going live
      assert.deepEqual([decodeOne(binary.sent[1]).kind, decodeOne(binary.sent[1]).session], [TERM.RESIZE, 42]);
      binary.onmessage({ data: ab(T.encodeFrame(TERM.STDOUT, 42, 'hi$ ')) });
      binary.onmessage({ data: ab(T.encodeFrame(TERM.STDOUT, 7, 'other session')) });
      assert.deepEqual(ft.t.written, ['hi$ ']);
      ft.t.opts.onData('ls\r');
      const stdin = decodeOne(binary.sent.at(-1));
      assert.deepEqual([stdin.kind, stdin.session, text(stdin.payload)], [TERM.STDIN, 42, 'ls\r']);
      ft.t.opts.onBinary('ÿ');
      assert.deepEqual([...decodeOne(binary.sent.at(-1)).payload], [255]);
      ft.t.opts.onResize(90, 20);
      await tick(120);
      assert.deepEqual(JSON.parse(text(decodeOne(binary.sent.at(-1)).payload)), { cols: 90, rows: 20 });
      // the gateway WebSocket closing after the shell is live is not fatal
      env.ws.onclose && env.ws.onclose();
      assert.deepEqual(closes, []);
      binary.onmessage({ data: ab(T.encodeFrame(TERM.EXIT, 42, '{"exit_code":3}')) });
      assert.deepEqual(closes, ['Shell exited with code 3']);
      // cli.rs terminal: t.close(id) runs after terminal_loop ends, EXIT included.
      assert.equal(decodeOne(binary.sent.at(-1)).kind, TERM.CLOSE);
      return p;
    })();
    handle.dispose();
    assert.ok(ft.t.disposed); assert.equal(container.children.length, 0);
    assert.ok(env.pc.closed);
  } finally { restore(); }
});

test('mount: OPEN rejected -> password prompt -> UNLOCK_REQ on BINARY only -> OPEN retried; dispose sends CLOSE', async () => {
  const { env, restore } = installFakes();
  const statuses = []; const closes = []; const ft = fakeTerm();
  try {
    const container = el();
    const p = T.mount(container, { device: { name: 'Mac' }, wsUrl: 'wss://gw/ws/session/up/dev', onStatus: (s) => statuses.push(s), onClose: (r) => closes.push(r), createTerminal: ft.create });
    const { binary } = await connectToOpen(env, statuses);
    binary.onmessage({ data: ab(T.encodeFrame(TERM.OPEN_RESP, 0, '{"code":401,"message":"auth required"}')) });
    await until(() => find(container, (c) => c.tag === 'form'));
    const form = find(container, (c) => c.tag === 'form');
    const input = find(form, (c) => c.tag === 'input');
    assert.equal(input.type, 'password');
    input.value = 'hunter2';
    form.listeners.submit({ preventDefault() {} });
    assert.equal(input.value, '', 'field cleared');
    assert.equal(find(container, (c) => c.tag === 'form'), null);
    await until(() => binary.sent.length === 2);
    // The frame buffer is wiped after the data channel copied it, so inspect what was sent.
    const sent = decodeOne(binary.sent[1]);
    assert.deepEqual([sent.kind, JSON.parse(text(sent.payload))], [TERM.UNLOCK_REQ, { password: 'hunter2' }]);
    assert.ok(!JSON.stringify(env.ws.sent).includes('hunter2'), 'password never on the gateway socket');
    binary.onmessage({ data: ab(T.encodeFrame(TERM.UNLOCK_RESP, 0, '{"code":0,"message":"ok"}')) });
    await until(() => binary.sent.length === 3);
    assert.equal(decodeOne(binary.sent[2]).kind, TERM.OPEN);
    binary.onmessage({ data: ab(T.encodeFrame(TERM.OPEN_RESP, 5, '{"code":0}')) });
    const handle = await p;
    await until(() => statuses.at(-1) === '');
    handle.dispose();
    const last = decodeOne(binary.sent.at(-1));
    assert.deepEqual([last.kind, last.session], [TERM.CLOSE, 5]);
    assert.deepEqual(closes, [], 'dispose does not report onClose');
    assert.ok(env.ws.sent.some((m) => m.t === 'bye'));
  } finally { restore(); }
});

test('mount: cancelled password and gateway errors end the session via onClose', async () => {
  const { env, restore } = installFakes();
  const closes = []; const ft = fakeTerm();
  try {
    const container = el();
    const p = T.mount(container, { device: { name: 'Mac' }, wsUrl: 'wss://gw/ws/session/up/dev', onStatus() {}, onClose: (r) => closes.push(r), createTerminal: ft.create });
    const { binary } = await connectToOpen(env, ['Opening a shell']);
    binary.onmessage({ data: ab(T.encodeFrame(TERM.ERROR, 0, '{"code":1,"message":"locked"}')) });
    await until(() => find(container, (c) => c.tag === 'form'));
    find(container, (c) => c.tag === 'button' && c.textContent === 'Cancel').listeners.click();
    await until(() => closes.length === 1);
    assert.match(closes[0], /locked/);
    (await p).dispose();
  } finally { restore(); }

  const f2 = installFakes(); const closes2 = [];
  try {
    const p = T.mount(el(), { device: { name: 'PC' }, wsUrl: 'wss://gw/ws/session/up/dev', onStatus() {}, onClose: (r) => closes2.push(r), createTerminal: fakeTerm().create });
    await until(() => f2.env.ws);
    f2.env.ws.onmessage({ data: JSON.stringify({ t: 'error', message: 'This UU account already has another active remote session' }) });
    assert.deepEqual(closes2, ['This UU account already has another active remote session']);
    (await p).dispose();
  } finally { f2.restore(); }
});
