// The UI's static files, and the browser files of plugins.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as plugins from '../plugins/host.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.wasm', '.txt']);
// Static files: an ETag from size+mtime so browsers revalidate (304, no body) instead of downloading
// again; brotli/gzip for text, cached in memory per file version. Hashed font files never change.
const packed = new Map(); // file -> { tag, br, gz }
function pack(file, st) {
  const tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  let e = packed.get(file);
  if (!e || e.tag !== tag) {
    e = { tag };
    if (COMPRESSIBLE.has(path.extname(file)) && st.size > 1024 && st.size < (8 << 20)) {
      const buf = fs.readFileSync(file);
      e.br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
      e.gz = zlib.gzipSync(buf, { level: 9 });
    }
    if (packed.size > 2000) packed.clear();
    packed.set(file, e);
  }
  return e;
}
export function serveStatic(req, res, url) {
  let p; try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad address'); }
  if (p === '/') p = '/index.html';
  let file;
  const pm = /^\/plugins\/([a-z0-9-]+)\/(.+)$/.exec(p);
  if (pm) file = plugins.staticFile(pm[1], pm[2]);
  else { file = path.resolve(PUBLIC, '.' + p); if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = null; }
  // App pages (/resources, /settings/keys, /open/…) are all the single-page app.
  if (!file && (/^\/(resources|connections|settings|admin|open)(\/|$)/.test(p) || plugins.pageByPath(p.split('/')[1] || ''))) file = path.join(PUBLIC, 'index.html');
  if (!file) { res.writeHead(404); return res.end('Not found'); }
  const st = fs.statSync(file), e = pack(file, st);
  const immutable = /-[0-9a-f]{8,}\.woff2$/.test(file);
  const head = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: e.tag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === e.tag) { res.writeHead(304, head); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  if (e.br && /\bbr\b/.test(ae)) { res.writeHead(200, { ...head, 'Content-Encoding': 'br', 'Content-Length': e.br.length }); return res.end(req.method === 'HEAD' ? undefined : e.br); }
  if (e.gz && /\bgzip\b/.test(ae)) { res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': e.gz.length }); return res.end(req.method === 'HEAD' ? undefined : e.gz); }
  res.writeHead(200, { ...head, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  pipeline(fs.createReadStream(file), res, () => {}); // it also ends well when the file or the browser goes away
}
