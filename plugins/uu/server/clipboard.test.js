// UU text clipboard (plugins/uu/public/clipboard.js), with vectors from uu-remote-linux clipboard_protocol.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ClipboardSync, chunks, hostSupportsClipboard, MAX_TEXT } from '../public/clipboard.js';
import { decodeWire, echoResponse } from '../public/viewer.js';

const field = (buf, n) => decodeWire(Uint8Array.from(buf)).find((f) => f.number === n);

test('clipboard: viewer -> host -> viewer round trip, success reply keeps the request header', () => {
  const a = new ClipboardSync(decodeWire), b = new ClipboardSync(decodeWire);
  const text = 'UU-test-中文🙂\n';
  const msgs = a.offer(text);
  assert.equal(msgs.length, 1);
  const rpc = decodeWire(field(msgs[0], 21).value);
  const header = rpc.find((f) => f.number === 1).value;
  const got = b.receive(Uint8Array.from(msgs[0]));
  assert.equal(got.text, text);
  assert.equal(got.replies.length, 1);
  const resp = field(got.replies[0], 22).value;
  assert.deepEqual([...resp.slice(-4)], [50, 2, 8, 1], 'TextChangeResponse err = CB_SUCCEEDED');
  assert.deepEqual([...decodeWire(resp)[0].value], [...header]);
  assert.deepEqual(a.offer(text), [], 'unchanged text is not resent');
});

test('clipboard: large text is chunked on character boundaries and reassembled', () => {
  const text = '中文🙂'.repeat(1500);
  const bytes = new TextEncoder().encode(text);
  assert.ok(chunks(bytes).length > 1 && chunks(bytes).every((c) => c.length <= 8192));
  const a = new ClipboardSync(decodeWire), b = new ClipboardSync(decodeWire);
  const msgs = a.offer(text); let out = null, replies = 0;
  for (const m of msgs) { const r = b.receive(Uint8Array.from(m)); replies += r.replies.length; if (r.text != null) out = r.text; }
  assert.equal(out, text); assert.equal(replies, 1);
  assert.deepEqual(a.offer('x'.repeat(MAX_TEXT + 1)), [], 'over 30 KB is not sent');
});

test('clipboard: plain host push (Message 17) and malformed input', () => {
  const b = new ClipboardSync(decodeWire);
  // Message { 1: 5, 17: { 1: 1, 2: "hi" } }
  assert.equal(b.receive(Uint8Array.from([8, 5, 0x8a, 1, 6, 8, 1, 18, 2, 104, 105])).text, 'hi');
  assert.equal(b.receive(Uint8Array.from([8, 5, 0x8a, 1, 5, 18, 1, 255, 8, 1])).text, null, 'invalid UTF-8 ignored');
  assert.equal(b.receive(Uint8Array.from([255, 255])).text, null);
});

test('clipboard: host support is read from the echo FeatureFlag', () => {
  assert.equal(hostSupportsClipboard(Uint8Array.from(echoResponse(9, 1, true)), decodeWire), true);
  assert.equal(hostSupportsClipboard(Uint8Array.from(echoResponse(9, 1, false)), decodeWire), false);
});
