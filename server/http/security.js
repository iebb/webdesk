// Security headers, and the Content-Security-Policy with the sources a plugin may add for its own pages.
import * as plugins from '../plugins/host.js';
import * as previews from '../previews/address.js';

export const TLS = !!(process.env.WEBREMOTE_TLS_CERT && process.env.WEBREMOTE_TLS_KEY);

const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'", "worker-src 'self' blob:",
  "frame-src 'self'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');
// A plugin may add sources to CSP directives for its own pages only (plugin.json "csp").
function cspFor(pathname) {
  const csp = previews.current() ? CSP.replace("frame-src 'self'", `frame-src 'self' ${previews.text()}`) : CSP; // apps shown inside webdesk
  const m = /^\/plugins\/([a-z0-9-]+)\//.exec(pathname);
  const extra = m && plugins.cspExtra(m[1]);
  if (!extra) return csp;
  return csp.split('; ').map((d) => { const [name] = d.split(' '); const add = (extra[name] || []).filter((x) => /^(data:|blob:|'wasm-unsafe-eval'|https:\/\/[\w.-]+(:\d+)?|wss:\/\/[\w.-]+(:\d+)?)$/.test(x)); return add.length ? `${d} ${add.join(' ')}` : d; }).join('; ');
}

export function secHeaders(res, pathname = '') {
  res.setHeader('Content-Security-Policy', cspFor(pathname));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Origin-Agent-Cluster', '?1'); // a process of its own, apart from previews on a sibling address
  const apps = previews.current() ? ` "${previews.text()}"` : ''; // a viewer still has to hand these to its frame
  res.setHeader('Permissions-Policy', `camera=(), geolocation=(), payment=(), usb=(), microphone=(self), clipboard-read=(self), clipboard-write=(self${apps}), fullscreen=(self${apps})`);
  if (TLS || process.env.WEBREMOTE_HSTS === '1' || /^https:/.test(process.env.WEBREMOTE_PUBLIC_URL || '')) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
