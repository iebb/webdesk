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
//
// Rich format negotiation (src/clipboard_rich.rs), which the official Mac host requires:
//   RpcRequest  { 1: header, 9: Clip { 1: FormatList { 1: Format{1: id, 2: name} ... }
//                                    | 2: DataAsk { 1: format id, 2: key, 3: format name }
//                                    | 3: Block   { 1: key, 2: index, 3: bytes } } }
//   RpcResponse { 1: header, 5: Clip { 1: {} (list ack) | 2: Confirm { 1: status (1 ok, 2 none), 2: key, 3: blocks }
//                                    | 3: BlockAck { 1: key, 2: index, 3: 1 } } }
//   Formats: Windows CF_UNICODETEXT (id 13, UTF-16LE, CRLF, NUL-terminated, offered without a name)
//            Mac "public.utf8-plain-text" (id 0, UTF-8).
// Our offers list both formats, so Windows and Mac hosts each pick theirs.

export const MAX_TEXT = 30 * 1024;
const CHUNK = 8192;
const UNICODE_TEXT = 13n, MAC_TEXT = 'public.utf8-plain-text';
const BLOCK_BYTES = 0x20000, MAX_BYTES = MAX_TEXT * 2 + 2;
const utf8 = (x) => Array.from(new TextEncoder().encode(x));

function varint(n, out) { let v = BigInt(n); while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; } out.push(Number(v)); }
function pbInt(field, value, out) { varint(BigInt(field) << 3n, out); varint(value, out); }
function pbBytes(field, bytes, out) { varint((BigInt(field) << 3n) | 2n, out); varint(bytes.length, out); for (const x of bytes) out.push(x); }
const envelope = (seq, kind, payload) => { const out = []; pbInt(1, seq, out); pbBytes(kind, payload, out); return out; };

function change(bytes, more) { const out = []; pbInt(1, 1, out); pbBytes(2, bytes, out); if (more) pbInt(3, 1, out); return out; }

// Windows CF_UNICODETEXT: UTF-16LE, CRLF line endings, one NUL terminator.
export function encodeWindows(text) {
  const t = String(text).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  const out = new Uint8Array((t.length + 1) * 2);
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); out[i * 2] = c & 255; out[i * 2 + 1] = c >> 8; }
  return out;
}
export function decodeWindows(data) {
  if (data.length > MAX_BYTES || data.length % 2) throw new Error('invalid Unicode clipboard length');
  const u = []; for (let i = 0; i < data.length; i += 2) u.push(data[i] | (data[i + 1] << 8));
  if (u[u.length - 1] === 0) u.pop();
  if (u.includes(0)) throw new Error('embedded NUL in clipboard text');
  for (let i = 0; i < u.length; i++) { // String.fromCharCode accepts lone surrogates; reject them like String::from_utf16
    const hi = u[i] >= 0xd800 && u[i] <= 0xdbff, lo = u[i] >= 0xdc00 && u[i] <= 0xdfff;
    if (lo) throw new Error('invalid Unicode clipboard text');
    if (hi) { if (!(u[i + 1] >= 0xdc00 && u[i + 1] <= 0xdfff)) throw new Error('invalid Unicode clipboard text'); i++; }
  }
  let text = ''; for (let i = 0; i < u.length; i += 4096) text += String.fromCharCode(...u.slice(i, i + 4096));
  text = text.replace(/\r\n/g, '\n');
  if (new TextEncoder().encode(text).length > MAX_TEXT) throw new Error('clipboard text exceeds limit');
  return text;
}
function decodeMac(data) {
  if (data[data.length - 1] === 0) data = data.subarray(0, data.length - 1);
  if (data.length > MAX_TEXT) throw new Error('clipboard text exceeds limit');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  if (text.includes('\0')) throw new Error('embedded NUL in clipboard text');
  return text;
}
const FORMATS = {
  windows: { id: UNICODE_TEXT, name: 'CF_UNICODETEXT', offerName: null, encode: encodeWindows, decode: decodeWindows },
  mac: { id: 0n, name: MAC_TEXT, offerName: MAC_TEXT, encode: (t) => new TextEncoder().encode(t), decode: decodeMac },
};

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
  constructor(decodeWire) { this.decode = decodeWire; this.seq = 100n; this.pending = null; this.last = null; this.local = null; this.rich = null; }
  next() { this.seq += 1n; return this.seq; }

  // ---- small protobuf readers (first occurrence of a field; missing varint = 0) ----
  num(data, n) { const f = this.decode(data).find((x) => x.number === n); if (!f) return 0n; if (f.type !== 'varint') throw new Error('invalid clipboard integer'); return f.value; }
  bytes(data, n) { const f = this.decode(data).find((x) => x.number === n); if (!f) return null; if (f.type !== 'bytes') throw new Error('invalid clipboard bytes'); return f.value; }
  str(data, n) { return new TextDecoder('utf-8', { fatal: true }).decode(this.bytes(data, n) || new Uint8Array(0)); }
  formatOf(f) {
    if (this.num(f, 1) === UNICODE_TEXT) return FORMATS.windows;
    const named = (n) => { try { return this.str(f, n) === MAC_TEXT; } catch { return false; } };
    return named(2) || named(3) ? FORMATS.mac : null;
  }
  richRequest(kind, body) { const h = []; pbInt(1, this.next(), h); const clip = []; pbBytes(kind, body, clip); const rpc = []; pbBytes(1, h, rpc); pbBytes(9, clip, rpc); return envelope(this.next(), 21, rpc); }
  richResponse(header, kind, body) { const clip = []; pbBytes(kind, body, clip); const rpc = []; pbBytes(1, header, rpc); pbBytes(5, clip, rpc); return envelope(this.next(), 22, rpc); }

  /** Rich offer: our clipboard is available as CF_UNICODETEXT (Windows) and UTF-8 (Mac). */
  richOffer(text) {
    if (encodeWindows(text).length > MAX_BYTES) return null;
    this.local = text;
    const list = [];
    for (const f of [FORMATS.windows, FORMATS.mac]) { const one = []; pbInt(1, f.id, one); if (f.offerName) pbBytes(2, utf8(f.offerName), one); pbBytes(1, one, list); }
    return this.richRequest(1, list);
  }

  // RpcRequest field 9 from the host. Returns { replies, text }.
  richIn(rpc, clip) {
    const out = { replies: [], text: null };
    const header = this.bytes(rpc, 1);
    if (!header || header.length > 32) throw new Error('missing clipboard request header');
    this.num(header, 1);
    const list = this.bytes(clip, 1), ask = list ? null : this.bytes(clip, 2), block = list || ask ? null : this.bytes(clip, 3);
    if (list) { // the host's clipboard changed: acknowledge, then ask for text in a format we read
      out.replies.push(this.richResponse(header, 1, []));
      const offered = this.decode(list).filter((x) => x.number === 1 && x.type === 'bytes').map((x) => this.formatOf(x.value)).filter(Boolean);
      const chosen = offered.includes(FORMATS.windows) ? FORMATS.windows : offered[0] || null;
      this.rich = null;
      if (chosen) {
        const id = this.next();
        const epoch = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
        const key = `${epoch}-0000-4000-8000-${(id & 0xffffffffffffn).toString(16).padStart(12, '0')}`;
        const body = []; pbInt(1, chosen.id, body); pbBytes(2, utf8(key), body); pbBytes(3, utf8(chosen.name), body);
        this.rich = { key, format: chosen, count: null, blocks: new Map() };
        out.replies.push(this.richRequest(2, body));
      }
    } else if (ask) { // the host wants our clipboard (after our offer)
      const key = this.str(ask, 2);
      if (!key || key.length > 256) throw new Error('invalid clipboard block key');
      const fmt = this.num(ask, 1) === UNICODE_TEXT ? FORMATS.windows : (() => { try { return this.str(ask, 3) === MAC_TEXT; } catch { return false; } })() ? FORMATS.mac : null;
      const data = fmt && this.local != null ? fmt.encode(this.local) : null;
      const count = data ? Math.max(1, Math.ceil(data.length / BLOCK_BYTES)) : 0;
      const confirm = []; pbInt(1, data ? 1 : 2, confirm); pbBytes(2, utf8(key), confirm); if (data) pbInt(3, count, confirm);
      out.replies.push(this.richResponse(header, 2, confirm));
      for (let i = 0; i < count; i++) {
        const b = []; pbBytes(1, utf8(key), b); pbInt(2, i, b); pbBytes(3, data.subarray(i * BLOCK_BYTES, (i + 1) * BLOCK_BYTES), b);
        out.replies.push(this.richRequest(3, b));
      }
    } else if (block) { // a block of the host's clipboard data we asked for
      const key = this.str(block, 1), index = Number(this.num(block, 2)), data = this.bytes(block, 3) || new Uint8Array(0);
      if (index > MAX_BYTES / BLOCK_BYTES + 1 || data.length > MAX_BYTES) throw new Error('clipboard block exceeds limit');
      const p = this.rich;
      if (!p) throw new Error('unsolicited clipboard block');
      if (key !== p.key) throw new Error('unexpected clipboard block key');
      const have = p.blocks.get(index);
      if (have) { if (have.length !== data.length || have.some((v, i) => v !== data[i])) throw new Error('conflicting clipboard block'); }
      else {
        let total = data.length; for (const v of p.blocks.values()) total += v.length;
        if (total > MAX_BYTES) throw new Error('clipboard transfer exceeds limit');
        p.blocks.set(index, Uint8Array.from(data));
      }
      const ack = []; pbBytes(1, utf8(key), ack); pbInt(2, index, ack); pbInt(3, 1, ack);
      out.replies.push(this.richResponse(header, 3, ack));
      out.text = this.richComplete();
    }
    return out;
  }

  // RpcResponse field 5 from the host: the Confirm for our DataAsk says how many blocks follow.
  richOut(resp) {
    const clip = this.bytes(resp, 5); if (!clip) return null;
    const confirm = this.bytes(clip, 2); if (!confirm || !this.rich) return null;
    if (this.str(confirm, 2) !== this.rich.key) return null;
    if (this.num(confirm, 1) !== 1n) { this.rich = null; return null; }
    const count = Number(this.num(confirm, 3));
    if (!count || count > MAX_BYTES / BLOCK_BYTES + 2) { this.rich = null; throw new Error('invalid clipboard block count'); }
    this.rich.count = count;
    return this.richComplete();
  }
  // All blocks there (numbered from 0 or from 1)? Then the text.
  richComplete() {
    const p = this.rich; if (!p || p.count == null) return null;
    const all = (from) => { for (let i = from; i < from + p.count; i++) if (!p.blocks.has(i)) return false; return true; };
    const first = all(0) ? 0 : all(1) ? 1 : -1; if (first < 0) return null;
    const parts = []; let size = 0; for (let i = first; i < first + p.count; i++) { parts.push(p.blocks.get(i)); size += p.blocks.get(i).length; }
    const data = new Uint8Array(size); let o = 0; for (const x of parts) { data.set(x, o); o += x.length; }
    this.rich = null;
    return p.format.decode(data);
  }

  /**
   * Messages (byte arrays) that put `text` on the host's clipboard; [] when unchanged or too large.
   * target 'mac': rich offer only; 'windows': plain text only; anything else: both (viewer/clipboard.rs).
   */
  offer(text, target = null) {
    const bytes = new TextEncoder().encode(String(text));
    if (bytes.length > MAX_TEXT || text === this.last || String(text).includes('\0')) return [];
    this.last = text;
    const rich = target === 'windows' ? null : this.richOffer(String(text));
    const parts = target === 'mac' ? [] : chunks(bytes);
    return [...(rich ? [rich] : []), ...parts.map((part, i) => {
      const header = []; pbInt(1, this.next(), header);
      const rpc = []; pbBytes(1, header, rpc); pbBytes(10, change(part, i + 1 < parts.length), rpc);
      return envelope(this.next(), 21, rpc);
    })];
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
        else if (f.number === 22) { const t = this.richOut(f.value); if (t != null) out.text = t; }
        else if (f.number === 21) {
          const clip = this.bytes(f.value, 9);
          if (clip) { const r = this.richIn(f.value, clip); out.replies.push(...r.replies); if (r.text != null) out.text = r.text; continue; }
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
      } catch { if (f.number === 17 || f.number === 21) this.pending = null; }
    }
    if (out.text != null) { if (out.text.includes('\0')) out.text = null; else this.last = out.text; }
    return out;
  }
}
