// TERM frames on BINARY_DATA_CHANNEL, and the check_env RPC. Port of VallierDev/uu-remote-linux
// src/viewer/tools/terminal.rs + src/terminal.rs (GPL-3.0).
//   frame: "TERM" 0x01 type u8, flags u8 u8, session u32 LE, len u32 LE, payload
import { decodeWire, envelope, pbBytes, pbInt } from '../lib/wire.js';

const STDIN_CHUNK = 16 * 1024;
export const TERM = Object.freeze({
  OPEN: 1, STDIN: 2, RESIZE: 3, CLOSE: 4, STDOUT: 5, EXIT: 6, SIGNAL: 7, ERROR: 8,
  LIST_REQ: 9, LIST_RESP: 10, KILL_REQ: 11, KILL_RESP: 12, OPEN_RESP: 13, UNLOCK_REQ: 14, UNLOCK_RESP: 15, DETACH: 16,
});
const HEADER = 16;
const MAX_PAYLOAD = 1024 * 1024;
const MAX_BUFFER = 2 * 1024 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder();

function toBytes(p) {
  if (p == null) return new Uint8Array(0);
  if (typeof p === 'string') return enc.encode(p);
  if (p instanceof Uint8Array) return p;
  if (p instanceof ArrayBuffer) return new Uint8Array(p);
  if (ArrayBuffer.isView(p)) return new Uint8Array(p.buffer, p.byteOffset, p.byteLength);
  return Uint8Array.from(p);
}

/** terminal.rs encode. */
export function encodeFrame(kind, session, payload) {
  const body = toBytes(payload);
  if (body.length > MAX_PAYLOAD) throw new RangeError('TERM payload limit');
  const out = new Uint8Array(HEADER + body.length);
  out.set([0x54, 0x45, 0x52, 0x4d, 1, kind, 0, 0]);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, session >>> 0, true);
  dv.setUint32(12, body.length, true);
  out.set(body, HEADER);
  return out;
}

export function isTermFrame(data) {
  return data.length >= 4 && data[0] === 0x54 && data[1] === 0x45 && data[2] === 0x52 && data[3] === 0x4d;
}

/** tools/terminal.rs Decoder: stream reassembly; throws on a bad header or limits. */
export class TermDecoder {
  constructor() { this.buffer = new Uint8Array(0); }
  get pending() { return this.buffer.length; }
  push(data) {
    const chunk = toBytes(data);
    if (this.buffer.length + chunk.length > MAX_BUFFER) throw new Error('Terminal buffer limit');
    const buf = new Uint8Array(this.buffer.length + chunk.length);
    buf.set(this.buffer); buf.set(chunk, this.buffer.length);
    const dv = new DataView(buf.buffer);
    const out = [];
    let at = 0;
    while (buf.length - at >= HEADER) {
      if (!(isTermFrame(buf.subarray(at)) && buf[at + 4] === 1 && buf[at + 5] >= 1 && buf[at + 5] <= 16)) throw new Error('Invalid TERM header');
      const len = dv.getUint32(at + 12, true);
      if (len > MAX_PAYLOAD) throw new Error('TERM payload limit');
      if (buf.length - at < HEADER + len) break;
      out.push({ kind: buf[at + 5], session: dv.getUint32(at + 8, true), payload: buf.slice(at + HEADER, at + HEADER + len) });
      at += HEADER + len;
    }
    this.buffer = buf.slice(at);
    return out;
  }
}

const clampDim = (n, d) => { const v = Math.floor(Number(n)); return Number.isFinite(v) && v >= 1 ? Math.min(v, 1000) : d; };
/** OPEN payload: the official Windows host rejects OPEN without "option" (kError 1004); "none" = plain. */
export function openFrame(cols, rows, session = 0) {
  return encodeFrame(TERM.OPEN, session, JSON.stringify({ cols: clampDim(cols, 80), rows: clampDim(rows, 24), option: 'none' }));
}
export function resizeFrame(session, cols, rows) {
  return encodeFrame(TERM.RESIZE, session, JSON.stringify({ cols: clampDim(cols, 80), rows: clampDim(rows, 24) }));
}
export function closeFrame(session) { return encodeFrame(TERM.CLOSE, session, null); }
/** STDIN split into 16 KiB frames (tools/terminal.rs write). */
export function stdinFrames(session, data) {
  const b = toBytes(data); const out = [];
  for (let i = 0; i < b.length; i += STDIN_CHUNK) out.push(encodeFrame(TERM.STDIN, session, b.subarray(i, i + STDIN_CHUNK)));
  return out;
}
/**
 * UNLOCK_REQ (type 14): the host codec's control payload keys include "password" (src/terminal.rs
 * header). The upstream viewer never sends it; this shape is inferred and needs a live check.
 * The JSON is built into bytes only; callers zero the returned buffer after sending.
 */
export function unlockFrame(session, password) {
  const json = enc.encode(JSON.stringify({ password: String(password) }));
  const frame = encodeFrame(TERM.UNLOCK_REQ, session, json);
  json.fill(0);
  return frame;
}

function json(payload) { try { return JSON.parse(dec.decode(payload)); } catch { return null; } }
/** {code, message}; code -1 when the reply is not the expected JSON object. */
export function parseReply(payload) {
  const v = json(payload);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { code: -1, message: '' };
  const code = Number.isInteger(v.code) ? v.code : (typeof v.code === 'string' && /^-?\d+$/.test(v.code) ? Number(v.code) : -1);
  return { code, message: typeof v.message === 'string' ? v.message.slice(0, 120) : '', body: v };
}
/**
 * tools/terminal.rs open_session: code must be 0; a nonzero header session overrides the JSON
 * session_id (this project's host); the official Windows host answers header 0 and no id -> 0.
 */
export function parseOpenResp(frame) {
  const r = parseReply(frame.payload);
  if (r.code !== 0) return { ok: false, code: r.code, message: r.message };
  let id = frame.session || 0;
  if (!id) {
    const s = r.body.session_id;
    const n = typeof s === 'number' ? s : (typeof s === 'string' && /^\d+$/.test(s) ? Number(s) : 0);
    id = Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : 0;
  }
  return { ok: true, session: id };
}
export function parseExit(payload) {
  const v = json(payload);
  return v && Number.isInteger(v.exit_code) ? v.exit_code : -1;
}

const blob = (data, n) => { try { const f = decodeWire(data).find((x) => x.number === n && x.type === 'bytes'); return f ? f.value : null; } catch { return null; } };
const uint = (data, n) => { try { const f = decodeWire(data).find((x) => x.number === n && x.type === 'varint'); return f ? f.value : 0n; } catch { return 0n; } };

/** tools/terminal.rs check_env: RpcRequest{1 header{1 id}, 28 CheckEnvReq{}} in Message{seq id, 21}. */
export function checkEnvRequest(id) {
  const header = []; pbInt(1, id, header);
  const rpc = []; pbBytes(1, header, rpc); pbBytes(28, [], rpc);
  return envelope(id, 21, rpc);
}
/** Message 22 RpcResponse{1 header{1 id}, 24 CheckEnvResp{1 code, 2 message}} -> {id, code, message} | null. */
export function parseCheckEnvResponse(data) {
  const r = blob(data, 22); if (!r) return null;
  const h = blob(r, 1); const body = blob(r, 24);
  if (!h || !body) return null;
  const m = blob(body, 2);
  return { id: uint(h, 1), code: uint(body, 1), message: m ? dec.decode(m).slice(0, 80) : '' };
}

/** xterm onBinary strings carry one byte per char. */
export function binaryString(str) { const b = new Uint8Array(str.length); for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 255; return b; }
