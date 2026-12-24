// Reading requests and writing JSON replies.
export const json = (res, code, body, extra = {}) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};
// Behind a proxy, the client is the hop the proxy appended (the rightmost entry); entries to the left are
// whatever the client sent and must not be trusted (they would let anyone dodge the login throttle).
export const clientIp = (req) => (process.env.WEBREMOTE_TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;

/** The address a request asks for, or null when it isn't one. ("//x" is a path here; URL alone would take x for a host.) */
export function urlOf(req) { try { return new URL(req.url.startsWith('/') ? 'http://x' + req.url : req.url); } catch { return null; } }

export async function readJson(req, limit = 256 << 10) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw httpError(413, 'Body too large'); chunks.push(c); }
  if (!size) return {};
  let v = null; try { v = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* refused below */ }
  if (v === null || typeof v !== 'object') throw httpError(400, 'Invalid JSON');
  return v;
}

/** An error whose message is safe to show; handlers throw it to answer with that status. */
export const httpError = (status, message, extra) => Object.assign(new Error(message), { status, extra });
