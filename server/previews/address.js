// Where previews live: a wildcard address such as https://*.preview.example.com. Every previewed app gets a
// name of its own under it, so the browser keeps apps apart from webdesk and from each other.
// Set on the Admin page, or with WEBDESK_PREVIEW_URL. It needs WEBREMOTE_PUBLIC_URL, to tell the two apart.
import crypto from 'node:crypto';
import { Settings, subKey } from '../core/store.js';
import { httpError } from '../http/io.js';

const ID = /^p[a-z2-7]{25}$/;
const PUBLIC = (() => { try { return new URL(process.env.WEBREMOTE_PUBLIC_URL).hostname; } catch { return ''; } })();
export const fromEnv = !!process.env.WEBDESK_PREVIEW_URL;
export const hasPublicUrl = !!PUBLIC;

/** '' -> null; a wildcard address -> { proto, base, port }; anything else throws. */
export function parse(text) {
  const v = String(text ?? '').trim();
  if (!v) return null;
  const m = /^(https?):\/\/\*\.([a-z0-9-]+(?:\.[a-z0-9-]+)*)(:\d{1,5})?\/?$/i.exec(v);
  if (!m) throw httpError(400, 'Use a wildcard address, such as https://*.preview.example.com');
  const a = { proto: m[1].toLowerCase() + ':', base: m[2].toLowerCase(), port: m[3] || '' };
  if (a.proto === 'http:' && !/(^|\.)localhost$/.test(a.base)) throw httpError(400, 'Previews need https.');
  return a;
}
let seen, now = null;
/** The address in use, or null while previews are off. */
export function current() {
  const v = process.env.WEBDESK_PREVIEW_URL || Settings.get().previewUrl || '';
  if (v !== seen) { seen = v; try { now = PUBLIC ? parse(v) : null; } catch (e) { now = null; console.warn('[previews]', e.message); } }
  return now;
}
export const text = (a = current()) => (a ? `${a.proto}//*.${a.base}${a.port}` : '');
export const originOf = (id) => { const a = current(); return a && `${a.proto}//${id}.${a.base}${a.port}`; };

const hostname = (h) => String(h || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
/**
 * Is this request for an address under the wildcard? null if not; else the preview's id, or '' for a name that
 * can't be one. A proxy's X-Forwarded-Host counts too, and one match is enough: webdesk itself must never
 * answer there, whatever headers a previewed page adds.
 */
export function idOf(req) {
  const a = current(); if (!a) return null;
  for (const h of [req.headers.host, ...String(req.headers['x-forwarded-host'] || '').split(',').reverse()].map(hostname)) {
    if (h === PUBLIC || !h.endsWith('.' + a.base)) continue;
    const id = h.slice(0, -a.base.length - 1);
    return ID.test(id) ? id : '';
  }
  return null;
}

const base32 = (buf) => { let bits = 0, n = 0, out = ''; for (const b of buf) { n = (n << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += 'abcdefghijklmnopqrstuvwxyz234567'[(n >> bits) & 31]; } n &= 31; } return out; };
/** An id nobody can guess. The same parts always give the same one, so an app keeps its address, and you stay signed in to it. */
export const stableId = (...parts) => 'p' + base32(crypto.createHmac('sha256', subKey('preview-id')).update(JSON.stringify(parts)).digest()).slice(0, 25);
export const randomId = () => 'p' + base32(crypto.randomBytes(20)).slice(0, 25);
