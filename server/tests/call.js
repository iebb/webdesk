// Calls an API handler without a server: a fake request and a response that records what was sent.
export function call(fn, { method = 'POST', body, headers = {}, ip = '1.2.3.4', path = '/' } = {}) {
  const req = { method, headers: { 'user-agent': 't', ...headers }, socket: { remoteAddress: ip }, async* [Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
  const out = {};
  const res = { headersSent: false, writableEnded: false, writeHead(code, h) { out.code = code; out.headers = h; this.headersSent = true; }, end(b) { out.body = JSON.parse(b); this.writableEnded = true; } };
  return Promise.resolve(fn(req, res, new URL(path, 'http://h'))).then(() => out, (e) => { if (!e.status) throw e; return { code: e.status, body: { error: e.message, ...e.extra } }; });
}
