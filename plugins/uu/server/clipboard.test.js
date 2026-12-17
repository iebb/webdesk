// UU text clipboard (plugins/uu/public/clipboard.js), with vectors from uu-remote-linux clipboard_protocol.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ClipboardSync, chunks, hostSupportsClipboard, MAX_TEXT, encodeWindows, decodeWindows } from '../public/desktop/clipboard.js';
import { decodeWire, echoResponse } from '../public/lib/wire.js';

const field = (buf, n) => decodeWire(Uint8Array.from(buf)).find((f) => f.number === n);

test('clipboard: viewer -> host -> viewer round trip, success reply keeps the request header', () => {
  const a = new ClipboardSync(decodeWire), b = new ClipboardSync(decodeWire);
  const text = 'UU-test-中文🙂\n';
  const msgs = a.offer(text, 'windows');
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
  const msgs = a.offer(text, 'windows'); let out = null, replies = 0;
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

// ---- rich format (clipboard_rich.rs) ----
const enc = (s) => Array.from(new TextEncoder().encode(s));
function vi(n, o) { let v = BigInt(n); while (v >= 128n) { o.push(Number(v & 127n) | 128); v >>= 7n; } o.push(Number(v)); }
const I = (f, v, o) => { vi(BigInt(f) << 3n, o); vi(v, o); };
const B = (f, b, o) => { vi((BigInt(f) << 3n) | 2n, o); vi(b.length, o); o.push(...b); };
const env = (seq, kind, p) => { const o = []; I(1, seq, o); B(kind, p, o); return Uint8Array.from(o); };
const req = (id, kind, body) => { const h = []; I(1, id, h); const c = []; B(kind, body, c); const r = []; B(1, h, r); B(9, c, r); return env(id, 21, r); };
const resp = (id, kind, body) => { const h = []; I(1, id, h); const c = []; B(kind, body, c); const r = []; B(1, h, r); B(5, c, r); return env(id, 22, r); };
const get = (buf, ...path) => { let x = Uint8Array.from(buf); for (const n of path) x = decodeWire(x).find((f) => f.number === n).value; return x; };
const MAC = 'public.utf8-plain-text';

test('rich: Windows text is UTF-16LE with CRLF and a NUL (byte-exact vector)', () => {
  assert.deepEqual([...encodeWindows('A中🙂\nB\r\n')], [0x41, 0, 0x2d, 0x4e, 0x3d, 0xd8, 0x42, 0xde, 13, 0, 10, 0, 0x42, 0, 13, 0, 10, 0, 0, 0]);
  assert.equal(decodeWindows(encodeWindows('A中🙂\nB')), 'A中🙂\nB');
  assert.throws(() => decodeWindows(Uint8Array.from([0, 0xd8, 0, 0])));
  assert.throws(() => decodeWindows(Uint8Array.from([1])));
});

test('rich: our offer lists CF_UNICODETEXT (no name) and the Mac UTF-8 type; a Mac ask gets UTF-8', () => {
  const v = new ClipboardSync(decodeWire);
  const msgs = v.offer('hi', 'mac');
  assert.equal(msgs.length, 1, 'Mac target: rich offer only');
  const list = decodeWire(get(msgs[0], 21, 9, 1)).map((f) => f.value);
  assert.deepEqual([...list[0]], [8, 13], 'Windows format: field 1 only');
  assert.equal(new TextDecoder().decode(decodeWire(list[1]).find((f) => f.number === 2).value), MAC);
  assert.equal(new ClipboardSync(decodeWire).offer('hi').length, 2, 'unknown target: rich + plain');
  const ask = []; I(1, 0, ask); B(2, enc('k'), ask); B(3, enc(MAC), ask);
  const out = v.receive(req(10, 2, ask));
  assert.equal(out.replies.length, 2);
  const confirm = get(out.replies[0], 22, 5, 2);
  assert.equal(decodeWire(confirm).find((f) => f.number === 1).value, 1n);
  assert.equal(new TextDecoder().decode(get(out.replies[1], 21, 9, 3, 3)), 'hi');
});

test('rich: Mac host clipboard -> ask -> confirm -> block -> text', () => {
  const v = new ClipboardSync(decodeWire);
  const fmt = []; I(1, 0, fmt); B(2, enc(MAC), fmt); const list = []; B(1, fmt, list);
  const asked = v.receive(req(7, 1, list));
  assert.equal(asked.replies.length, 2, 'list ack + data ask');
  const ask = get(asked.replies[1], 21, 9, 2);
  const key = new TextDecoder().decode(decodeWire(ask).find((f) => f.number === 2).value);
  assert.match(key, /^[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}$/);
  const askId = decodeWire(get(asked.replies[1], 21, 1)).find((f) => f.number === 1).value;
  const c = []; I(1, 1, c); B(2, enc(key), c); I(3, 1, c);
  assert.equal(v.receive(resp(askId, 2, c)).text, null, 'waits for the block');
  const b = []; B(1, enc(key), b); I(2, 0, b); B(3, enc('中文 text\n'), b);
  const done = v.receive(req(8, 3, b));
  assert.equal(done.text, '中文 text\n');
  assert.equal(done.replies.length, 1, 'block ack');
});

test('rich: blocks before the confirmation, 1-based block numbers, and rejected input', () => {
  const v = new ClipboardSync(decodeWire);
  const fmt = []; I(1, 13, fmt); const list = []; B(1, fmt, list);
  const ask = get(v.receive(req(1, 1, list)).replies[1], 21, 9, 2);
  const key = new TextDecoder().decode(decodeWire(ask).find((f) => f.number === 2).value);
  const b = []; B(1, enc(key), b); I(2, 1, b); B(3, Array.from(encodeWindows('中文🙂')), b);
  assert.equal(v.receive(req(2, 3, b)).text, null);
  const c = []; I(1, 1, c); B(2, enc(key), c); I(3, 1, c);
  assert.equal(v.receive(resp(3, 2, c)).text, '中文🙂');
  const w = new ClipboardSync(decodeWire);
  const stray = []; B(1, enc('unknown'), stray); B(3, [0, 0], stray);
  assert.equal(w.receive(req(1, 3, stray)).text, null, 'unsolicited block ignored');
  const other = []; I(1, 15, other); const l2 = []; B(1, other, l2);
  assert.equal(w.receive(req(1, 1, l2)).replies.length, 1, 'no text format offered: ack only');
});
