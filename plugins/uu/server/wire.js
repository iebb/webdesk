// Port of VallierDev/uu-remote-linux src/viewer/wire.rs + src/protocol.rs + src/viewer_main.rs (GPL-3.0)
// Protobuf-wire encoders for the signaling `control` attachment (ConnectOptions) and the
// CONTROL_DATA_CHANNEL messages. plugins/uu/public/viewer.js carries a copy of the channel encoders
// (no shared imports between server and browser); wire.test.js checks both produce identical bytes.
import { randomUuid } from './sign.js';

export const CHANNELS = ['CONTROL_DATA_CHANNEL', 'TEXT_DATA_CHANNEL', 'STREAMER_DATA_CHANNEL', 'FILE_DATA_CHANNEL', 'BINARY_DATA_CHANNEL'];
export const U64_MAX = (1n << 64n) - 1n;

export function varint(n, out) {
  let v = BigInt(n);
  if (v < 0n) throw new RangeError('varint must be unsigned');
  while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; }
  out.push(Number(v));
}
export function int(field, value, out) { varint(BigInt(field) << 3n, out); varint(value, out); }
export function bytes(field, value, out) {
  const b = typeof value === 'string' ? [...Buffer.from(value, 'utf8')] : [...value];
  varint((BigInt(field) << 3n) | 2n, out); varint(b.length, out); for (const x of b) out.push(x);
}
export function envelope(seq, kind, payload) { const out = []; int(1, seq, out); bytes(kind, payload, out); return out; }

/** protocol.rs decode_wire. Returns [{number, type:'varint'|'fixed64'|'bytes'|'fixed32', value}]. */
export function decodeWire(input) {
  const buf = input instanceof Uint8Array ? input : Uint8Array.from(input);
  let off = 0;
  const vi = () => {
    let result = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (off >= buf.length) throw new Error('Truncated');
      const byte = buf[off++];
      if (shift === 63n && byte > 1) throw new Error('VarintOverflow');
      result |= BigInt(byte & 127) << shift;
      if ((byte & 128) === 0) return result;
    }
    throw new Error('VarintOverflow');
  };
  const take = (n) => { if (off + n > buf.length) throw new Error('Truncated'); const v = buf.subarray(off, off + n); off += n; return v; };
  const fields = [];
  while (off < buf.length) {
    const key = vi();
    const number = Number(key >> 3n);
    if (number === 0 || number > 0x1fffffff) throw new Error('InvalidField');
    switch (Number(key & 7n)) {
      case 0: fields.push({ number, type: 'varint', value: vi() }); break;
      case 1: fields.push({ number, type: 'fixed64', value: take(8) }); break;
      case 2: fields.push({ number, type: 'bytes', value: take(Number(vi())) }); break;
      case 5: fields.push({ number, type: 'fixed32', value: take(4) }); break;
      default: throw new Error('UnsupportedWireType');
    }
  }
  return fields;
}

/**
 * Desktop shape for a browser controller: viewer_main.rs DEFAULT_SHAPE (mirrors the official Mac viewer)
 * after video_preferences(h264_only=true), reduced to the 8-bit 4:2:0 H.264 decoder a browser can decode.
 */
export const BROWSER_SHAPE = Object.freeze({
  capture_type: 1, platform: 3, client_version: '4.42.0', width: 1920, height: 1080, fps: 60, chroma: 1,
  decoders: [{ fps: 60, codec: 1, width: 3840, height: 2160, chroma: 1 }],
  display_modes: [[1920, 1080, 60]],
  displays: [{ id: 1, fps: 60, type: 0, hdr: 0 }],
  codecs: [{ video_codec: 1, chroma_sampling: 1, codec_impl: 34, bit_depth: 8, width: 3840, height: 2160 }],
  feature_flag: [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [8, 3], [9, 1]],
});

/**
 * Terminal tool shape: viewer_main.rs tool_command for `terminal` (capture_type 8 = CT_TERMINAL),
 * DEFAULT_SHAPE with feature flags, decoders, display modes, displays and codecs cleared. The peer
 * then carries data channels only (rtc.rs adds media transceivers for capture_type 1 alone).
 */
export const TERMINAL_SHAPE = Object.freeze({
  capture_type: 8, platform: 3, client_version: '4.42.0', width: 1920, height: 1080, fps: 60, chroma: 1,
  decoders: [], display_modes: [], displays: [], codecs: [], feature_flag: [],
});

// Files tool (viewer_main.rs tool_command "files"): the desktop shape with capture_type 5 and no feature
// flags, so the host starts no capture and no clipboard.
export const FILES_SHAPE = Object.freeze({ ...BROWSER_SHAPE, capture_type: 5, feature_flag: [] });

export function validateShape(s) {
  if (![1, 5, 8, 9].includes(s.capture_type) || ![3, 4].includes(s.platform) || !s.width || !s.height || !s.fps || ![1, 3].includes(s.chroma)) {
    throw new Error('Invalid explicit viewer shape');
  }
  if (s.decoders.some((d) => ![1, 2].includes(d.codec) || ![1, 3].includes(d.chroma) || !d.width || !d.height || !d.fps)) {
    throw new Error('Invalid decoder capability');
  }
  if (s.codecs.some((c) => ![1, 2].includes(c.video_codec) || ![1, 3].includes(c.chroma_sampling)) || (s.capture_type === 1 && s.decoders.length === 0)) {
    throw new Error('Sessions require supported decoder and codec capabilities');
  }
}

/** wire.rs Shape::connect_options: the binary `app_data` attachment of the `control` event. */
export function connectOptions(s, device, clipboard = false) {
  validateShape(s);
  const out = [];
  int(1, s.capture_type, out);
  if ([1, 8].includes(s.capture_type)) int(2, U64_MAX, out);
  if ([1, 5].includes(s.capture_type)) {
    const params = []; int(1, 2, params); int(2, 4, params); int(4, 2, params);
    const size = []; int(1, s.width, size); int(2, s.height, size);
    bytes(5, size, params); bytes(6, [], params);
    if (s.capture_type === 1) { int(7, s.chroma, params); int(9, 1, params); int(11, s.fps, params); }
    bytes(3, params, out);
    for (const d of s.decoders) {
      const cap = [];
      for (const [f, v] of [[1, d.fps], [2, d.codec], [3, d.width], [4, d.height]]) int(f, v, cap);
      if (s.capture_type === 1) int(5, d.chroma, cap);
      bytes(4, cap, out);
    }
    for (const mode of s.display_modes) { const v = []; mode.forEach((x, i) => int(i + 1, x, v)); bytes(6, v, out); }
    bytes(7, size, out);
  }
  int(8, s.platform, out); bytes(9, device, out); int(10, 1, out);
  if (s.capture_type === 1) {
    const flags = [];
    for (const [field, version] of s.feature_flag || []) if (field !== 8) int(field, version, flags);
    if (clipboard) int(8, 3, flags);
    bytes(11, flags, out);
  }
  if (s.capture_type !== 5) bytes(12, s.client_version, out);
  return Buffer.from(out);
}

/** wire.rs Shape::control: the JSON header of the `control` event (official SerializeSioMsg keys). */
export function controlHeader(s, id) {
  validateShape(s);
  const streamer = { control_id: id, device_capability: { display_info: s.displays, ice_id: '', video_codec_capability: s.codecs } };
  return { app_control_id: id, app_data: { _placeholder: true, num: 0 }, streamer_data: JSON.stringify(streamer) };
}

export const uuid = randomUuid;

// ---- CONTROL channel messages (mirrored in plugins/uu/public/viewer.js) -----------------------------

export const VIEWER_FEATURES = [[1, 6], [2, 2], [3, 1], [4, 2], [6, 2], [7, 2], [8, 3], [9, 1]];
function sessionFeatures(clipboard) {
  const out = [];
  for (const [f, v] of VIEWER_FEATURES) if (f !== 8) int(f, v, out);
  if (clipboard) int(8, 3, out);
  return out;
}
export function echoRequest(seq, clipboard = false) {
  const action = []; int(1, 0, action); bytes(4, sessionFeatures(clipboard), action); return envelope(seq, 3, action);
}
export function echoResponse(seq, requestSeq, clipboard = false) {
  const action = []; int(1, 1, action); bytes(2, `{"seq":${requestSeq}}`, action); bytes(4, sessionFeatures(clipboard), action);
  return envelope(seq, 3, action);
}
/** RpcRequest case 15 SendVideoTrackReq (sent by the official iPhone viewer right after CONTROL opens). */
export function requestVideoTrack() {
  const header = []; int(1, 2000001, header);
  const rpc = []; bytes(1, header, rpc); bytes(15, [], rpc);
  return envelope(2000001, 21, rpc);
}
export function simpleAction(seq, action, value) {
  const body = []; int(1, action, body); if (value !== undefined) int(5, value, body); return envelope(seq, 3, body);
}
export function echoRequestSeq(data) {
  let fields; try { fields = decodeWire(data); } catch { return null; }
  const seqF = fields.find((f) => f.number === 1 && f.type === 'varint');
  if (!seqF) return null;
  for (const f of fields) {
    if (f.number === 3 && f.type === 'bytes') {
      let inner; try { inner = decodeWire(f.value); } catch { return null; }
      const a = inner.find((x) => x.number === 1 && x.type === 'varint');
      return (a ? a.value : 0n) === 0n ? seqF.value : null;
    }
  }
  return null;
}
export function echoMatches(data, seq) {
  let fields; try { fields = decodeWire(data); } catch { return false; }
  return fields.some((f) => {
    if (f.number !== 3 || f.type !== 'bytes') return false;
    let inner; try { inner = decodeWire(f.value); } catch { return false; }
    const response = inner.some((x) => x.number === 1 && x.type === 'varint' && x.value === 1n);
    return response && inner.some((x) => {
      if (x.number !== 2 || x.type !== 'bytes') return false;
      try { return JSON.parse(Buffer.from(x.value).toString('utf8')).seq === seq; } catch { return false; }
    });
  });
}
