// Reading requests and writing JSON replies.
export const json = (res, code, body, extra = {}) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
};
// Behind a proxy, the client is the hop the proxy appended (the rightmost entry); entries to the left are
// whatever the client sent and must not be trusted (they would let anyone dodge the login throttle).
export const clientIp = (req) => (process.env.WEBREMOTE_TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;

export async function readJson(req, limit = 256 << 10) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Body too large'), { status: 413 }); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

/** An error whose message is safe to show; handlers throw it to answer with that status. */
export const httpError = (status, message, extra) => Object.assign(new Error(message), { status, extra });
