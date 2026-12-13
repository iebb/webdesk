// Tests for the port of VallierDev/uu-remote-linux src/viewer/signal.rs (GPL-3.0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { encodeControl, encodeAttachment, encodeEvent, parseText, normalizeAttachment, fillPlaceholders, controlAck, signalingUrl, Signal } from './signal.js';
import { answerSdp } from './sdp.js';

test('control is a binary event with ack id and one attachment; legacy 0x04 prefix optional', () => {
  assert.equal(encodeControl(11, { a: 1 }), '451-11["control",{"a":1}]');
  assert.deepEqual([...encodeAttachment([1, 2], true)], [4, 1, 2]);
  assert.deepEqual([...encodeAttachment([1, 2], false)], [1, 2]);
  assert.equal(encodeEvent('soac', { x: 1 }), '42["soac",{"x":1}]');
  assert.equal(signalingUrl('wss://h.example/'), 'wss://h.example/socket.io/?transport=websocket&EIO=4');
});

test('Engine.IO / Socket.IO text frames', () => {
  assert.deepEqual(parseText('0{"sid":"x","pingInterval":25000}'), { type: 'open', data: { sid: 'x', pingInterval: 25000 } });
  assert.deepEqual(parseText('40{"sid":"y"}'), { type: 'connect' });
  assert.deepEqual(parseText('2'), { type: 'ping', pong: '3' });
  assert.deepEqual(parseText('2probe'), { type: 'ping', pong: '3probe' });
  assert.deepEqual(parseText('4311[["success",{}]]'.replace('[[', '[').replace(']]', ']')), { type: 'ack', id: 11, value: ['success', {}] });
  assert.deepEqual(parseText('42["soac",{"a":1}]'), { type: 'event', value: ['soac', { a: 1 }] });
  assert.deepEqual(parseText('451-["soac",{"data":{"gzip_sdp":{"_placeholder":true,"num":0}}}]'),
    { type: 'binary', count: 1, ack: null, value: ['soac', { data: { gzip_sdp: { _placeholder: true, num: 0 } } }] });
  assert.deepEqual(parseText('461-12["success",{"_placeholder":true,"num":0}]'), { type: 'binary', count: 1, ack: 12, value: ['success', { _placeholder: true, num: 0 }] });
  assert.deepEqual(parseText('41'), { type: 'closed' });
  assert.deepEqual(parseText('1'), { type: 'closed' });
  assert.throws(() => parseText('459-["x"]'), /Too many/);
  assert.throws(() => parseText('43x[1]'), /id/);
  assert.throws(() => parseText('45-["x"]'), /count/);
});

test('attachments: 0x04 is dropped only before gzip magic; placeholders become base64', () => {
  assert.deepEqual([...normalizeAttachment(Buffer.from([4, 0x1f, 0x8b]))], [0x1f, 0x8b]);
  assert.deepEqual([...normalizeAttachment(Buffer.from([4, 1, 2]))], [4, 1, 2]);
  const v = fillPlaceholders(['soac', { data: { gzip_sdp: { _placeholder: true, num: 0 }, keep: { _placeholder: true, num: 5 } } }], [Buffer.from('hi')]);
  assert.equal(v[1].data.gzip_sdp, Buffer.from('hi').toString('base64'));
  assert.deepEqual(v[1].data.keep, { _placeholder: true, num: 5 });
});

test('control acknowledgement success and structured refusals (signal.rs control_ack)', () => {
  assert.deepEqual(controlAck(['success', { a: 1 }]), { a: 1 });
  assert.throws(() => controlAck(['fail', { code: 900005, msg: 'multi_channel_denied' }]), (e) => e.code === 900005 && /free accounts allow only one/.test(e.message));
  assert.throws(() => controlAck(['fail', { code: 123, msg: 'some_reason' }]), (e) => /code 123/.test(e.message) && /some_reason/.test(e.message));
  assert.throws(() => controlAck(['fail', { code: 7, msg: 'has space/secret' }]), (e) => !/secret/.test(e.message));
  assert.throws(() => controlAck(['fail', {}]), /malformed acknowledgement/);
  assert.throws(() => controlAck({}), /Invalid control/);
});

/** Loopback Socket.IO server speaking just enough EIO4 to exercise the client. */
async function server(handler) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => wss.once('listening', r));
  wss.on('connection', (ws, req) => handler(ws, req));
  return { url: `ws://127.0.0.1:${wss.address().port}`, close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }) };
}

test('handshake with X-NRD-AUTH, control with attachment, binary gzip_sdp answer with legacy prefix', async () => {
  const seen = {};
  const srv = await server((ws, req) => {
    seen.auth = req.headers['x-nrd-auth'];
    seen.url = req.url;
    ws.send('0{"sid":"s","pingInterval":25000,"pingTimeout":20000}');
    let header = null;
    ws.on('message', (data, isBinary) => {
      if (!isBinary && data.toString() === '40') { ws.send('40{"sid":"n"}'); ws.send('2'); return; }
      if (!isBinary && data.toString() === '3') { seen.pong = true; return; }
      if (!isBinary && data.toString().startsWith('451-')) { header = data.toString(); return; }
      if (isBinary && header) {
        seen.header = header; seen.attachment = [...data];
        const id = /^451-(\d+)\[/.exec(header)[1];
        // An event arrives before the ack (pre-control events must not be lost).
        ws.send('42["joined",{"x":1}]');
        ws.send(`43${id}["success",{"client_id":"remote","ice_id":"ice-from-cloud","iceServers":[]}]`);
        const gz = gzipSync(Buffer.from('v=0\r\nsynthetic-answer\r\n'));
        ws.send('451-["soac",{"client_id":"remote","data":{"type":"answer","gzip_sdp":{"_placeholder":true,"num":0}}}]');
        ws.send('2'); // pings interleaved with attachments are answered
        ws.send(Buffer.concat([Buffer.from([4]), gz]));
      }
    });
  });
  try {
    const s = await Signal.connect(['ws://127.0.0.1:1', srv.url], 'room-token', { timeoutMs: 2000, legacyPrefix: true });
    const events = [];
    s.on('event', (e) => events.push(e));
    const ack = await s.control({ app_control_id: 'a', app_data: { _placeholder: true, num: 0 } }, Buffer.from([8, 1]), 2000);
    assert.equal(ack.client_id, 'remote');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(seen.auth, 'room-token');
    assert.equal(seen.url, '/socket.io/?transport=websocket&EIO=4');
    assert.ok(seen.pong);
    assert.equal(seen.header, '451-11["control",{"app_control_id":"a","app_data":{"_placeholder":true,"num":0}}]');
    assert.deepEqual(seen.attachment, [4, 8, 1]);
    assert.deepEqual(events[0], ['joined', { x: 1 }]);
    assert.equal(events[1][0], 'soac');
    assert.equal(answerSdp(events[1][1].data), 'v=0\r\nsynthetic-answer\r\n');
    const closed = new Promise((r) => s.once('close', r));
    s.close('test');
    assert.equal(await closed, 'test');
  } finally { await srv.close(); }
});

test('refusal 900005 surfaces as a clear error; room close ends the signal', async () => {
  const srv = await server((ws) => {
    ws.send('0{"sid":"s"}');
    ws.on('message', (data, isBinary) => {
      if (!isBinary && data.toString() === '40') { ws.send('40'); return; }
      if (isBinary) { ws.send('4311["fail",{"code":900005,"msg":"multi_channel_denied"}]'); setTimeout(() => ws.send('41'), 20); }
    });
  });
  try {
    const s = await Signal.connect([srv.url], 't', { timeoutMs: 2000, legacyPrefix: false });
    const closed = new Promise((r) => s.once('close', r));
    await assert.rejects(s.control({}, Buffer.from([1]), 2000), (e) => e.code === 900005);
    assert.equal(await closed, 'Signaling room closed');
  } finally { await srv.close(); }
});

test('all endpoints failing yields a generic error without URLs or tokens', async () => {
  await assert.rejects(Signal.connect(['ws://127.0.0.1:1'], 'secret-token', { timeoutMs: 500 }),
    (e) => e.message === 'Signaling connection failed (details omitted)');
});
