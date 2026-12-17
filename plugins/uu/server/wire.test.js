// Tests for the port of VallierDev/uu-remote-linux src/viewer/wire.rs + input.rs (GPL-3.0)
// Also checks that plugins/uu/public/lib/wire.js (browser copy) encodes identically.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as wire from './wire.js';
import * as viewer from '../public/lib/wire.js';

// tests/fixtures/viewer/shape.json
const SHAPE = { capture_type: 1, platform: 3, client_version: '4.42.0', width: 1280, height: 720, fps: 30, chroma: 1, decoders: [{ fps: 30, codec: 1, width: 1280, height: 720, chroma: 1 }], display_modes: [[1280, 720, 30]], displays: [{ id: 1, fps: 30, type: 0, hdr: 0 }], codecs: [] };
const blob = (fields, n) => fields.find((f) => f.number === n && f.type === 'bytes').value;
const uint = (fields, n) => { const f = fields.find((x) => x.number === n && x.type === 'varint'); return f ? Number(f.value) : 0; };

test('varint/u64::MAX and envelope encoding', () => {
  const out = []; wire.varint(wire.U64_MAX, out);
  assert.deepEqual(out, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]);
  assert.deepEqual(wire.envelope(1, 3, [8, 0]), [8, 1, 26, 2, 8, 0]);
  const f = wire.decodeWire(Uint8Array.from([...out.map(() => 0).slice(0, 0), 0x10, ...out]));
  assert.equal(f[0].number, 2); assert.equal(f[0].value, wire.U64_MAX);
  assert.throws(() => wire.decodeWire([0x08]), /Truncated/);
  assert.throws(() => wire.decodeWire([0x0b]), /UnsupportedWireType/);
});

test('connect options use observed field presence per capture type (wire.rs)', () => {
  // Rust shape.json has no feature_flag: shape.feature_flag defaults to [].
  const s = { ...SHAPE, decoders: [1, 2, 3, 4].map(() => SHAPE.decoders[0]), display_modes: [[1280, 720, 30], [1280, 720, 60]] };
  const expected = { 1: [1, 2, 3, 4, 4, 4, 4, 6, 6, 7, 8, 9, 10, 11, 12], 5: [1, 3, 4, 4, 4, 4, 6, 6, 7, 8, 9, 10], 8: [1, 2, 8, 9, 10, 12], 9: [1, 8, 9, 10, 12] };
  for (const capture of [1, 5, 8, 9]) {
    const f = wire.decodeWire(wire.connectOptions({ ...s, capture_type: capture }, 'synthetic-device', false));
    assert.deepEqual(f.map((x) => x.number), expected[capture], `capture ${capture}`);
    for (const cap of f.filter((x) => x.number === 4)) assert.equal(wire.decodeWire(cap.value).length, capture === 1 ? 5 : 4);
    if ([1, 8].includes(capture)) assert.ok(f.some((x) => x.number === 2 && x.value === wire.U64_MAX));
  }
});

test('browser shape: H.264 4:2:0 only, no clipboard flag, device id and version present', () => {
  const f = wire.decodeWire(wire.connectOptions(wire.BROWSER_SHAPE, 'dev-1', false));
  const caps = f.filter((x) => x.number === 4).map((x) => wire.decodeWire(x.value));
  assert.deepEqual(caps.map((c) => [uint(c, 2), uint(c, 5)]), [[1, 1]]);
  const params = wire.decodeWire(blob(f, 3));
  assert.deepEqual([uint(params, 1), uint(params, 2), uint(params, 4), uint(params, 7), uint(params, 9), uint(params, 11)], [2, 4, 2, 1, 1, 60]);
  const flags = wire.decodeWire(blob(f, 11));
  assert.deepEqual(flags.map((x) => [x.number, Number(x.value)]), [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [9, 1]]);
  assert.equal(Buffer.from(blob(f, 9)).toString(), 'dev-1');
  assert.equal(Buffer.from(blob(f, 12)).toString(), '4.42.0');
  assert.equal(uint(f, 8), 3); assert.equal(uint(f, 10), 1);
  const withClip = wire.decodeWire(blob(wire.decodeWire(wire.connectOptions(wire.BROWSER_SHAPE, 'd', true)), 11));
  assert.deepEqual(withClip.at(-1).number, 8);
});

test('control header keeps only the three official keys; streamer control_id equals app id', () => {
  const id = wire.uuid();
  const v = wire.controlHeader(SHAPE, id);
  assert.deepEqual(Object.keys(v), ['app_control_id', 'app_data', 'streamer_data']);
  assert.deepEqual(v.app_data, { _placeholder: true, num: 0 });
  const streamer = JSON.parse(v.streamer_data);
  assert.equal(streamer.control_id, v.app_control_id);
  assert.equal(streamer.device_capability.ice_id, '');
  assert.equal(id.length, 36); assert.equal(id[14], '4'); assert.notEqual(id, wire.uuid());
  assert.throws(() => wire.connectOptions({ ...SHAPE, platform: 1 }, 'd'), /Invalid explicit viewer shape/);
});

test('echo correlation is separate from the socket ack (wire.rs)', () => {
  const action = []; wire.int(1, 1, action); wire.bytes(2, '{"seq":7}', action);
  const reply = wire.envelope(99, 3, action);
  assert.ok(wire.echoMatches(reply, 7)); assert.ok(!wire.echoMatches(reply, 99));
  assert.ok(!wire.echoMatches(wire.echoRequest(7), 7)); assert.ok(!wire.echoMatches([255], 7));
  assert.equal(wire.echoRequestSeq(wire.echoRequest(42)), 42n);
  assert.equal(wire.echoRequestSeq(wire.envelope(5, 3, [])), 5n, 'proto3 omits action 0');
  assert.equal(wire.echoRequestSeq(reply), null);
  const resp = wire.decodeWire(wire.echoResponse(1000042, 42));
  assert.equal(uint(resp, 1), 1000042);
  assert.ok(wire.echoMatches(wire.echoResponse(3, 42), 42));
});

test('video track request is an empty RPC 15 (wire.rs)', () => {
  const f = wire.decodeWire(wire.requestVideoTrack());
  assert.equal(uint(f, 1), 2000001);
  const rpc = wire.decodeWire(blob(f, 21));
  assert.equal(uint(wire.decodeWire(blob(rpc, 1)), 1), 2000001);
  assert.ok(rpc.some((x) => x.number === 15 && x.type === 'bytes' && x.value.length === 0));
});

test('browser module encodes CONTROL messages byte-identically', () => {
  assert.deepEqual(viewer.echoRequest(1, false), wire.echoRequest(1, false));
  assert.deepEqual(viewer.echoRequest(1, true), wire.echoRequest(1, true));
  assert.deepEqual(viewer.echoResponse(1000000n + 5n, 5n), wire.echoResponse(1000005, 5));
  assert.deepEqual(viewer.requestVideoTrack(), wire.requestVideoTrack());
  const reply = wire.echoResponse(9, 1);
  assert.ok(viewer.echoMatches(Uint8Array.from(reply), 1));
  assert.equal(viewer.echoRequestSeq(Uint8Array.from(wire.echoRequest(77))), 77n);
});
