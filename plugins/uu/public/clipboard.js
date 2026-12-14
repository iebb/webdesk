// UU Remote text clipboard. Port of VallierDev/uu-remote-linux src/clipboard_protocol.rs and the plain-text
// path of src/viewer/clipboard.rs (GPL-3.0).
//
// Wire format (protobuf, sent as binary on TEXT_DATA_CHANNEL):
//   Message { 1: seq, 17: ClipboardChange }                       host -> viewer, plain push
//   Message { 1: seq, 21: RpcRequest { 1: {1: id}, 10: ClipboardChange } }   either direction
//   Message { 1: seq, 22: RpcResponse { 1: header, 6: {1: 1 (CB_SUCCEEDED)} } }
//   ClipboardChange { 1: format (1 = plain text), 2: utf-8 text, 3: more (chunked) }
// Text is limited to 30 KB and sent in chunks of at most 8 KB (on UTF-8 character boundaries).
// The host advertises support with FeatureFlag 8 >= 3 in its echo response.
// (Mac hosts also speak a "rich" format list that is not ported; plain text works with Windows hosts.)

export const MAX_TEXT = 30 * 1024;
const CHUNK = 8192;

function varint(n, out) { let v = BigInt(n); while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; } out.push(Number(v)); }
function pbInt(field, value, out) { varint(BigInt(field) << 3n, out); varint(value, out); }
function pbBytes(field, bytes, out) { varint((BigInt(field) << 3n) | 2n, out); varint(bytes.length, out); for (const x of bytes) out.push(x); }
const envelope = (seq, kind, payload) => { const out = []; pbInt(1, seq, out); pbBytes(kind, payload, out); return out; };

function change(bytes, more) { const out = []; pbInt(1, 1, out); pbBytes(2, bytes, out); if (more) pbInt(3, 1, out); return out; }

/** Split UTF-8 bytes into chunks of at most 8 KB without cutting a character. */
export function chunks(bytes) {
  if (bytes.length > MAX_TEXT) throw new Error('clipboard text exceeds limit');
  if (!bytes.length) return [bytes];
  const out = [];
  for (let i = 0; i < bytes.length;) {
    let end = Math.min(bytes.length, i + CHUNK);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--; // continuation byte: step back
    out.push(bytes.subarray(i, end)); i = end;
  }
  return out;
}

/** Host echo response: does it advertise the text clipboard (FeatureFlag 8 >= 3)? */
export function hostSupportsClipboard(data, decodeWire) {
  try {
    return decodeWire(data).some((f) => f.number === 3 && f.type === 'bytes' && decodeWire(f.value).some((a) => a.number === 4 && a.type === 'bytes'
      && decodeWire(a.value).some((x) => x.number === 8 && x.type === 'varint' && x.value >= 3n)));
  } catch { return false; }
}

/** One side of a clipboard sync. `decodeWire` is the viewer's protobuf reader. */
export class ClipboardSync {
  constructor(decodeWire) { this.decode = decodeWire; this.seq = 100n; this.pending = null; this.last = null; }
  next() { this.seq += 1n; return this.seq; }

  /** Messages (byte arrays) that put `text` on the host's clipboard; [] when unchanged or too large. */
  offer(text) {
    const bytes = new TextEncoder().encode(String(text));
    if (bytes.length > MAX_TEXT || text === this.last || String(text).includes('\0')) return [];
    this.last = text;
    const parts = chunks(bytes);
    return parts.map((part, i) => {
      const header = []; pbInt(1, this.next(), header);
      const rpc = []; pbBytes(1, header, rpc); pbBytes(10, change(part, i + 1 < parts.length), rpc);
      return envelope(this.next(), 21, rpc);
    });
  }

  // ClipboardChange -> text once complete (null while more chunks are due). Throws on malformed input.
  accept(payload) {
    if (payload.length > MAX_TEXT + 256) throw new Error('clipboard message exceeds limit');
    let id = 0n, bytes = new Uint8Array(0), more = false; const seen = new Set();
    for (const f of this.decode(payload)) {
      if (f.number < 1 || f.number > 3) continue;
      if (seen.has(f.number)) throw new Error('duplicate clipboard field');
      seen.add(f.number);
      if (f.number === 1 && f.type === 'varint') id = f.value;
      else if (f.number === 2 && f.type === 'bytes') bytes = f.value;
      else if (f.number === 3 && f.type === 'varint' && f.value <= 1n) more = f.value === 1n;
      else throw new Error('invalid clipboard field type');
    }
    const now = Date.now();
    const prev = this.pending && this.pending.id === id && now - this.pending.at < 5000 ? this.pending : { id, parts: [], size: 0, at: now };
    this.pending = null;
    if (prev.size + bytes.length > MAX_TEXT) throw new Error('clipboard text exceeds limit');
    prev.parts.push(bytes); prev.size += bytes.length;
    if (more) { this.pending = prev; return null; }
    const all = new Uint8Array(prev.size); let o = 0; for (const p of prev.parts) { all.set(p, o); o += p.length; }
    return new TextDecoder('utf-8', { fatal: true }).decode(all);
  }

  /**
   * Handle a message from the host. Returns { text, replies }: `text` is new remote clipboard text
   * (or null), `replies` are messages to send back (RPC success responses).
   */
  receive(data) {
    const out = { text: null, replies: [] };
    if (data.length > MAX_TEXT * 2 + 1024) return out;
    let fields; try { fields = this.decode(data); } catch { return out; }
    for (const f of fields) {
      if (f.type !== 'bytes') continue;
      try {
        if (f.number === 17) { const t = this.accept(f.value); if (t != null) out.text = t; }
        else if (f.number === 21) {
          const rpc = this.decode(f.value);
          const data = rpc.find((x) => x.number === 10 && x.type === 'bytes'); if (!data) continue;
          const header = rpc.find((x) => x.number === 1 && x.type === 'bytes');
          if (!header || header.value.length > 32) continue;
          const fmt = this.decode(data.value).filter((x) => x.number === 1);
          if (fmt.length !== 1 || fmt[0].value !== 1n) continue; // plain text only
          const t = this.accept(data.value);
          if (t == null) continue; // more chunks to come; the host gets one answer for the whole text
          out.text = t;
          const resp = []; pbBytes(1, header.value, resp); pbBytes(6, [8, 1], resp);
          out.replies.push(envelope(this.next(), 22, resp));
        }
      } catch { this.pending = null; }
    }
    if (out.text != null) { if (out.text.includes('\0')) out.text = null; else this.last = out.text; }
    return out;
  }
}
