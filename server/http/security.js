// Security headers, and the Content-Security-Policy with the sources a plugin may add for its own pages.
import * as plugins from '../plugins/host.js';

export const TLS = !!(process.env.WEBREMOTE_TLS_CERT && process.env.WEBREMOTE_TLS_KEY);

const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'", "worker-src 'self' blob:",
  "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');
// A plugin may add sources to CSP directives for its own pages only (plugin.json "csp").
function cspFor(pathname) {
  const m = /^\/plugins\/([a-z0-9-]+)\//.exec(pathname);
  const extra = m && plugins.cspExtra(m[1]);
  if (!extra) return CSP;
  return CSP.split('; ').map((d) => { const [name] = d.split(' '); const add = (extra[name] || []).filter((x) => /^(data:|blob:|'wasm-unsafe-eval'|https:\/\/[\w.-]+(:\d+)?|wss:\/\/[\w.-]+(:\d+)?)$/.test(x)); return add.length ? `${d} ${add.join(' ')}` : d; }).join('; ');
}

export function secHeaders(res, pathname = '') {
  res.setHeader('Content-Security-Policy', cspFor(pathname));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)');
  if (TLS || process.env.WEBREMOTE_HSTS === '1' || /^https:/.test(process.env.WEBREMOTE_PUBLIC_URL || '')) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
