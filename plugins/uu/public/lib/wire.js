// Protobuf messages on the UU data channels: encoding, decoding and the echo handshake.
// Port of VallierDev/uu-remote-linux src/viewer/wire.rs (GPL-3.0). plugins/uu/server/wire.js has its own
// copy; tests check that both encode the same.

export function varint(n, out) {
  let v = BigInt(n);
  while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; }
  out.push(Number(v));
}
export function pbInt(field, value, out) { varint(BigInt(field) << 3n, out); varint(value, out); }
export function pbBytes(field, value, out) {
  const b = typeof value === 'string' ? Array.from(new TextEncoder().encode(value)) : Array.from(value);
  varint((BigInt(field) << 3n) | 2n, out); varint(b.length, out); for (const x of b) out.push(x);
}
export function envelope(seq, kind, payload) { const out = []; pbInt(1, seq, out); pbBytes(kind, payload, out); return out; }
const VIEWER_FEATURES = [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [8, 3], [9, 1]];
function sessionFeatures(clipboard) {
  const out = [];
  for (const [f, v] of VIEWER_FEATURES) if (f !== 8) pbInt(f, v, out);
  if (clipboard) pbInt(8, 3, out);
  return out;
}
/** wire.rs echo_request_with_clipboard: SimpleAction{action 0, FeatureFlag} in Message{seq, 3}. */
export function echoRequest(seq, clipboard = false) {
  const action = []; pbInt(1, 0, action); pbBytes(4, sessionFeatures(clipboard), action); return envelope(seq, 3, action);
}
/** wire.rs echo_response_with_clipboard: action 1, args {"seq": request}. */
export function echoResponse(seq, requestSeq, clipboard = false) {
  const action = []; pbInt(1, 1, action); pbBytes(2, `{"seq":${requestSeq}}`, action); pbBytes(4, sessionFeatures(clipboard), action);
  return envelope(seq, 3, action);
}
/** wire.rs request_video_track: RpcRequest case 15 (without it a second session gets no SPS/PPS/IDR). */
export function requestVideoTrack() {
  const header = []; pbInt(1, 2000001, header);
  const rpc = []; pbBytes(1, header, rpc); pbBytes(15, [], rpc);
  return envelope(2000001, 21, rpc);
}
export function decodeWire(buf) {
  let off = 0;
  const vi = () => {
    let r = 0n;
    for (let s = 0n; s < 70n; s += 7n) {
      if (off >= buf.length) throw new Error('Truncated');
      const b = buf[off++];
      if (s === 63n && b > 1) throw new Error('VarintOverflow');
      r |= BigInt(b & 127) << s;
      if ((b & 128) === 0) return r;
    }
    throw new Error('VarintOverflow');
  };
  const take = (n) => { if (off + n > buf.length) throw new Error('Truncated'); const v = buf.subarray(off, off + n); off += n; return v; };
  const fields = [];
  while (off < buf.length) {
    const key = vi(); const number = Number(key >> 3n);
    if (number === 0 || number > 0x1fffffff) throw new Error('InvalidField');
    const wt = Number(key & 7n);
    if (wt === 0) fields.push({ number, type: 'varint', value: vi() });
    else if (wt === 1) fields.push({ number, type: 'fixed64', value: take(8) });
    else if (wt === 2) fields.push({ number, type: 'bytes', value: take(Number(vi())) });
    else if (wt === 5) fields.push({ number, type: 'fixed32', value: take(4) });
    else throw new Error('UnsupportedWireType');
  }
  return fields;
}
/** wire.rs echo_request_seq: host echo request (SimpleAction action 0 / omitted). */
export function echoRequestSeq(data) {
  let fields; try { fields = decodeWire(data); } catch { return null; }
  const seq = fields.find((f) => f.number === 1 && f.type === 'varint');
  if (!seq) return null;
  for (const f of fields) {
    if (f.number === 3 && f.type === 'bytes') {
      let inner; try { inner = decodeWire(f.value); } catch { return null; }
      const a = inner.find((x) => x.number === 1 && x.type === 'varint');
      return (a ? a.value : 0n) === 0n ? seq.value : null;
    }
  }
  return null;
}
/** wire.rs echo_matches: host echo response for our request `seq`. */
export function echoMatches(data, seq) {
  let fields; try { fields = decodeWire(data); } catch { return false; }
  return fields.some((f) => {
    if (f.number !== 3 || f.type !== 'bytes') return false;
    let inner; try { inner = decodeWire(f.value); } catch { return false; }
    return inner.some((x) => x.number === 1 && x.type === 'varint' && x.value === 1n) && inner.some((x) => {
      if (x.number !== 2 || x.type !== 'bytes') return false;
      try { return JSON.parse(new TextDecoder().decode(x.value)).seq === seq; } catch { return false; }
    });
  });
}
