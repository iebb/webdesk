// The public address of this gateway.

const TRUST_PROXY = process.env.WEBREMOTE_TRUST_PROXY === '1';

// The public origin: WEBREMOTE_PUBLIC_URL, else derived from the request.
export function originOf(req) {
  if (process.env.WEBREMOTE_PUBLIC_URL) return new URL(process.env.WEBREMOTE_PUBLIC_URL).origin;
  const proto = (TRUST_PROXY && req.headers['x-forwarded-proto']) || (req.socket.encrypted ? 'https' : 'http');
  const host = (TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host;
  return `${proto}://${host}`;
}
export const rpIdOf = (req) => new URL(originOf(req)).hostname;
