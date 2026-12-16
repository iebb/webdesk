// End-to-end tests for the UU adapter (port of VallierDev/uu-remote-linux src/viewer/session.rs, GPL-3.0).
// Loopback only: a mocked fetch for the cloud REST API and a local Socket.IO server for signaling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { gzipSync } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { adapter } from './index.js';
import { decodeWire } from './wire.js';

const payload = Buffer.from('{"csrf":"csrf-1"}').toString('base64url');
const TOKEN = `h.${payload}.s`;

function fakeBrowser() {
  const ws = new EventEmitter();
  ws.readyState = 1; ws.sent = [];
  ws.send = (t) => ws.sent.push(JSON.parse(t));
  ws.close = () => { if (ws.readyState === 1) { ws.readyState = 3; ws.emit('close'); } };
  ws.push = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
  ws.waitFor = (pred, ms = 3000) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => { const m = ws.sent.find(pred); if (m) return resolve(m); if (Date.now() - t0 > ms) return reject(new Error(`timeout; got ${JSON.stringify(ws.sent.map((x) => x.t + ':' + (x.phase || '')))}`)); setTimeout(tick, 10); };
    tick();
  });
  return ws;
}

function ctxWith(secrets) {
  const saved = [];
  return {
    upstream: { id: 'up1', kind: 'uu', name: 'Home', config: {} }, secrets: { ...secrets }, saved, logs: [],
    async saveSecrets(o) { saved.push(o); Object.assign(this.secrets, o); },
    async saveConfig() {}, log(...a) { this.logs.push(a.join(' ')); },
  };
}

function stubFetch(routes) {
  const orig = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname; calls.push({ path, ...init });
    const r = routes[path]; if (!r) throw new Error(`unexpected ${path}`);
    const [status, body] = typeof r === 'function' ? r(init) : r;
    return { status, json: async () => body };
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

test('wsSession: join -> signaling control -> ice-config -> offer -> gzip answer + candidates', async () => {
  const seen = {};
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => wss.once('listening', r));
  wss.on('connection', (ws, req) => {
    seen.auth = req.headers['x-nrd-auth'];
    ws.send('0{"sid":"s"}');
    let header = null;
    ws.on('message', (data, isBinary) => {
      const t = isBinary ? null : data.toString();
      if (t === '40') { ws.send('40'); return; }
      if (t && t.startsWith('451-')) { header = t; return; }
      if (isBinary && header) {
        seen.header = JSON.parse(header.slice(header.indexOf('[')));
        seen.attachment = Buffer.from(data);
        const id = /^451-(\d+)/.exec(header)[1];
        seen.app = seen.header[1].app_control_id;
        ws.send(`43${id}${JSON.stringify(['success', { app_control_id: seen.app, client_id: 'host-peer', ice_id: 'cloud-ice', iceServers: [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }], force_relay: false }])}`);
        header = null; return;
      }
      if (t && t.startsWith('42')) {
        const [name, body] = JSON.parse(t.slice(2));
        (seen.soac ||= []).push(body);
        if (name === 'soac' && body.data.type === 'offer') {
          // Unrelated route first: must be ignored.
          ws.send(`42${JSON.stringify(['soac', { client_id: 'someone-else', data: { type: 'answer', sdp: 'wrong' } }])}`);
          const gz = gzipSync(Buffer.from('v=0\r\nm=video 9 X 102\r\na=extmap:4 http://www.webrtc.org/experiments/rtp-hdrext/video-capture-index\r\na=mid:0\r\n'));
          ws.send(`451-${JSON.stringify(['soac', { client_id: 'host-peer', data: { type: 'answer', ice_id: 'cloud-ice', gzip_sdp: { _placeholder: true, num: 0 } } }])}`);
          ws.send(Buffer.concat([Buffer.from([4]), gz]));
          ws.send(`42${JSON.stringify(['soac', { client_id: 'host-peer', data: { type: 'candidate', candidate: 'candidate:1 1 udp 1 10.0.0.2 5000 typ host', sdp_mid: '0', sdp_mline_index: 0 } }])}`);
        }
      }
    });
  });
  const sigUrl = `ws://127.0.0.1:${wss.address().port}`;
  const f = stubFetch({
    '/api/v1/room/join/by_device/dev-1': [200, { code: 0, msg: '', data: { token: 'room-tok', signaling_list: [sigUrl], report_token: '', report_url: '', publisher_platform: 1 } }],
  });
  const ctx = ctxWith({ token: TOKEN, csrf: 'csrf-1', user_id: 'u1', device_id: 'gw-dev', client_id: 'cid', system_id: 'SID' });
  const browser = fakeBrowser();
  try {
    const session = adapter.wsSession(ctx, browser, { deviceId: 'dev-1', query: {} });
    const cfg = await browser.waitFor((m) => m.t === 'ice-config');
    assert.deepEqual(cfg.iceServers, [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }]);
    assert.equal(cfg.iceTransportPolicy, 'all'); assert.equal(cfg.keyboard, 'windows');
    assert.equal(cfg.channels[0], 'CONTROL_DATA_CHANNEL');
    assert.equal(seen.auth, 'room-tok');
    assert.equal(f.calls[0].body, '{"force_join":false}');
    // control attachment: legacy 0x04 prefix + ConnectOptions carrying the gateway device id.
    assert.equal(seen.attachment[0], 4);
    const opts = decodeWire(seen.attachment.subarray(1));
    assert.equal(Buffer.from(opts.find((x) => x.number === 9).value).toString(), 'gw-dev');
    browser.push({ t: 'offer', sdp: 'v=0\r\nt=0 0\r\na=group:BUNDLE 0 1\r\nm=video 9 X 102\r\na=mid:0\r\nm=application 9 Y webrtc-datachannel\r\na=mid:1\r\na=sctp-port:5000\r\n' });
    browser.push({ t: 'candidate', candidate: 'candidate:9 1 udp 1 192.168.1.2 6000 typ host', sdpMid: '1', sdpMLineIndex: 1 });
    browser.push({ t: 'candidate', candidate: '' });
    const answer = await browser.waitFor((m) => m.t === 'answer');
    assert.equal(answer.sdp, 'v=0\r\nm=video 9 X 102\r\na=mid:0\r\n');
    const cand = await browser.waitFor((m) => m.t === 'candidate');
    assert.deepEqual(cand, { t: 'candidate', candidate: 'candidate:1 1 udp 1 10.0.0.2 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 });
    await new Promise((r) => setTimeout(r, 50));
    const [offer, candidate] = seen.soac;
    assert.equal(offer.client_id, 'host-peer');
    assert.equal(offer.data.ice_id, 'cloud-ice'); assert.equal(offer.data.app_control_id, seen.app); assert.equal(offer.data.ice_network_type, 3);
    assert.ok(offer.data.sdp.includes('a=x-uuremote-quic\r\na=group:BUNDLE'));
    assert.ok(offer.data.sdp.includes('a=max-message-size:262144'));
    assert.ok(offer.data.sdp.includes('video-frame-is-new-frame'));
    assert.deepEqual(candidate.data.candidate, { candidate: 'candidate:9 1 udp 1 192.168.1.2 6000 typ host', sdpMid: '0', sdpMLineIndex: 0 });
    assert.equal(seen.soac.length, 2, 'empty end-of-candidates is not forwarded');
    assert.equal(browser.sent.filter((m) => m.t === 'answer').length, 1, 'foreign-route answer ignored');
    // Nothing secret reaches the browser or the log.
    const dump = JSON.stringify(browser.sent) + ctx.logs.join('\n');
    for (const secret of [TOKEN, 'room-tok', 'csrf-1', 'gw-dev', 'dev-1']) assert.ok(!dump.includes(secret), secret);
    browser.close();
    await session;
    // Via server: only the gateway's relay is offered, and nothing else may be used.
    process.env.WEBDESK_TURN_SECRET = 'test-secret-0123456789'; process.env.WEBDESK_TURN_URLS = 'turn:192.0.2.1:3478?transport=udp';
    try {
      const b2 = fakeBrowser();
      const s2 = adapter.wsSession(ctx, b2, { deviceId: 'dev-1', query: { path: 'server' } });
      const c2 = await b2.waitFor((m) => m.t === 'ice-config');
      assert.deepEqual(c2.iceServers.map((x) => x.urls), [['turn:192.0.2.1:3478?transport=udp']]);
      assert.equal(c2.iceTransportPolicy, 'relay'); assert.equal(c2.path, 'server');
      assert.deepEqual(adapter.paths(), { default: 'direct' });
      b2.close(); await s2;
    } finally { delete process.env.WEBDESK_TURN_SECRET; delete process.env.WEBDESK_TURN_URLS; }
    assert.equal(adapter.paths(), null, 'no choice without a relay');
    const b3 = fakeBrowser();
    const s3 = adapter.wsSession(ctx, b3, { deviceId: 'dev-1', query: { path: 'server' } });
    assert.match((await b3.waitFor((m) => m.t === 'error')).message, /no relay set up/);
    b3.close(); await s3;
  } finally { f.restore(); await new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }); }
});

test('wsSession maps 900005 and expired logins to clear errors', async () => {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => wss.once('listening', r));
  wss.on('connection', (ws) => {
    ws.send('0{"sid":"s"}');
    ws.on('message', (d, isBinary) => {
      if (!isBinary && d.toString() === '40') ws.send('40');
      else if (isBinary) ws.send('4311["fail",{"code":900005,"msg":"multi_channel_denied"}]');
    });
  });
  const sigUrl = `ws://127.0.0.1:${wss.address().port}`;
  let f = stubFetch({ '/api/v1/room/join/by_device/dev-1': [200, { code: 0, msg: '', data: { token: 'r', signaling_list: [sigUrl], report_token: '', report_url: '', publisher_platform: 4 } }] });
  const secrets = { token: TOKEN, csrf: 'csrf-1', user_id: 'u1', device_id: 'gw' };
  try {
    const browser = fakeBrowser();
    await adapter.wsSession(ctxWith(secrets), browser, { deviceId: 'dev-1', query: {} });
    const err = await browser.waitFor((m) => m.t === 'error');
    assert.match(err.message, /free accounts allow only one at a time/); assert.equal(err.code, 900005);
  } finally { f.restore(); await new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }); }

  f = stubFetch({ '/api/v1/room/join/by_device/dev-1': [422, { code: 1120, msg: '' }] });
  try {
    const ctx = ctxWith(secrets); const browser = fakeBrowser();
    await adapter.wsSession(ctx, browser, { deviceId: 'dev-1', query: {} });
    const err = await browser.waitFor((m) => m.t === 'error');
    assert.match(err.message, /sign in again/);
    assert.deepEqual(ctx.saved.at(-1), { token: '', csrf: '' }, 'dead token dropped, identity kept');
  } finally { f.restore(); }

  const browser = fakeBrowser();
  await adapter.wsSession(ctxWith({}), browser, { deviceId: 'dev-1', query: {} });
  assert.match((await browser.waitFor((m) => m.t === 'error')).message, /sign in again/);
});

test('listDevices requires a login and excludes the gateway device', async () => {
  await assert.rejects(adapter.listDevices(ctxWith({})), /Not signed in/);
  const f = stubFetch({ '/api/v1/device/list': [200, { code: 0, data: { current_device: { device_id: 'gw' }, my_binded_devices: [{ device_id: 'gw', alias: 'me' }, { device_id: 'pc', alias: 'PC', platform: 1, status: 'CONNECTED' }] } }] });
  try {
    const list = await adapter.listDevices(ctxWith({ token: TOKEN, csrf: 'c', user_id: 'u', device_id: 'gw' }));
    assert.deepEqual(list.map((d) => [d.id, d.name, d.online, d.platform]), [['pc', 'PC', true, 'windows']]);
    assert.equal(f.calls[0].method, 'GET');
  } finally { f.restore(); }
});

test('QR login: device init once, QR text returned, scanned -> done with secrets; ticket never in state', async () => {
  let statusCalls = 0;
  const f = stubFetch({
    '/api/v1/device/windows/init': [200, { code: 0, data: { device_id: 'gw-new' } }],
    '/api/v1/qrcode/gen/login': [200, { code: 0, data: { qrcode_jump_url: 'https://qr.example/x', status_query_ticket: 'ticket-1', token: 'old' } }],
    '/api/v1/qrcode/login/status': (init) => { statusCalls++; const b = JSON.parse(init.body); assert.equal(b.token, 'ticket-1'); return [200, { code: 0, data: { status: statusCalls === 1 ? 2 : 4 } }]; },
    '/api/v1/login/by_qrcode': [200, { code: 0, data: { token: TOKEN, user_id: 'u9', nickname: 'Nick' } }],
  });
  try {
    const ctx = ctxWith({});
    const { qr, state, hint } = await adapter.login.start(ctx);
    assert.equal(qr, 'https://qr.example/x'); assert.ok(hint);
    assert.ok(!JSON.stringify(state).includes('ticket'));
    assert.equal(ctx.saved[0].device_id, 'gw-new');
    let r;
    for (let i = 0; i < 100; i++) { r = await adapter.login.poll(ctx, state); if (r.status === 'done') break; await new Promise((x) => setTimeout(x, 10)); }
    assert.equal(r.status, 'done', JSON.stringify(r) + ctx.logs.join('|'));
    assert.equal(r.secrets.token, TOKEN); assert.equal(r.secrets.csrf, 'csrf-1'); assert.equal(r.secrets.user_id, 'u9'); assert.equal(r.secrets.device_id, 'gw-new');
    assert.ok(!r.config);
    assert.equal((await adapter.login.poll(ctx, state)).status, 'expired', 'state is single-use');
    const gen = f.calls.find((c) => c.path === '/api/v1/qrcode/gen/login');
    assert.equal(gen.body, ''); assert.equal(gen.headers['x-param-device-id'], 'gw-new');
    await adapter.login.logout(ctx);
    assert.equal(ctx.secrets.token, ''); assert.equal(ctx.secrets.device_id, 'gw-new');
  } finally { f.restore(); }
});

test('QR expiry (code 1190) reports expired', async () => {
  const f = stubFetch({
    '/api/v1/qrcode/gen/login': [200, { code: 0, data: { qrcode_jump_url: 'https://qr', status_query_ticket: 't' } }],
    '/api/v1/qrcode/login/status': [400, { code: 1190 }],
  });
  try {
    const ctx = ctxWith({ client_id: 'c', system_id: 'S', machine_guid: 'm', device_id: 'gw' });
    const { state } = await adapter.login.start(ctx);
    let r;
    for (let i = 0; i < 100; i++) { r = await adapter.login.poll(ctx, state); if (r.status !== 'pending') break; await new Promise((x) => setTimeout(x, 10)); }
    assert.equal(r.status, 'expired');
    assert.ok(!f.calls.some((c) => c.path === '/api/v1/device/windows/init'), 'existing identity reused');
  } finally { f.restore(); }
});

test('wsSession: a dropped browser socket parks the session; the resume token reattaches it', async () => {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => wss.once('listening', r));
  let sigClosed = 0;
  wss.on('connection', (ws) => {
    ws.send('0{"sid":"s"}'); let header = null;
    ws.on('close', () => { sigClosed++; });
    ws.on('message', (data, isBinary) => {
      const t = isBinary ? null : data.toString();
      if (t === '40') { ws.send('40'); return; }
      if (t && t.startsWith('451-')) { header = t; return; }
      if (isBinary && header) {
        const id = /^451-(\d+)/.exec(header)[1]; const app = JSON.parse(header.slice(header.indexOf('[')))[1].app_control_id;
        ws.send(`43${id}${JSON.stringify(['success', { app_control_id: app, client_id: 'host-peer', ice_id: 'ice', iceServers: [] }])}`); header = null; return;
      }
      if (t && t.startsWith('42')) {
        const [name, body] = JSON.parse(t.slice(2));
        if (name === 'soac' && body.data.type === 'offer') ws.send(`42${JSON.stringify(['soac', { client_id: 'host-peer', data: { type: 'answer', ice_id: 'ice', sdp: 'v=0\r\na=mid:0\r\n' } }])}`);
      }
    });
  });
  const f = stubFetch({ '/api/v1/room/join/by_device/dev-1': [200, { code: 0, msg: '', data: { token: 'room-tok', signaling_list: [`ws://127.0.0.1:${wss.address().port}`], report_token: '', report_url: '', publisher_platform: 2 } }] });
  const mk = (user) => Object.assign(ctxWith({ token: TOKEN, csrf: 'csrf-1', user_id: 'u1', device_id: 'gw-dev', client_id: 'cid', system_id: 'SID' }), { session: { user } });
  try {
    const ctx = mk('alice');
    const b1 = fakeBrowser();
    await adapter.wsSession(ctx, b1, { deviceId: 'dev-1', query: {} }).catch(() => {});
    await b1.waitFor((m) => m.t === 'ice-config');
    b1.push({ t: 'ping' });
    b1.push({ t: 'offer', sdp: 'v=0\r\nm=video 9 X 102\r\na=mid:0\r\n' });
    const { token } = await b1.waitFor((m) => m.t === 'resume');
    b1.close(); // the socket drops without a goodbye
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(sigClosed, 0, 'UU signaling stays open while parked');
    assert.ok(ctx.logs.some((l) => l.includes('keeping the session')));

    // someone else's session cannot take it
    const thief = fakeBrowser();
    await adapter.wsSession(mk('mallory'), thief, { deviceId: 'dev-1', query: new URLSearchParams({ resume: token }) });
    assert.equal(thief.sent[0].code, 'resume_expired');

    const b2 = fakeBrowser();
    await adapter.wsSession(ctx, b2, { deviceId: 'dev-1', query: new URLSearchParams({ resume: token }) });
    assert.equal((await b2.waitFor((m) => m.t === 'state' && m.phase === 'resumed')).phase, 'resumed');
    // the token is single-use
    const b3 = fakeBrowser();
    await adapter.wsSession(ctx, b3, { deviceId: 'dev-1', query: new URLSearchParams({ resume: token }) });
    assert.equal(b3.sent[0].code, 'resume_expired');

    b2.push({ t: 'bye' }); // a clean goodbye ends it
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(sigClosed, 1, 'bye closes the UU signaling');
  } finally { f.restore(); await new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }); }
});
