// The gateway's own TURN relay (coturn, see deploy/relay). Optional: set WEBDESK_TURN_URLS and
// WEBDESK_TURN_SECRET. Browsers get short-lived credentials (TURN REST scheme: the user name is an
// expiry time plus an opaque user tag, the password its HMAC), never the shared secret.
import crypto from 'node:crypto';

const TTL_S = 24 * 3600; // refreshes during a long session are checked against it too
const urls = () => String(process.env.WEBDESK_TURN_URLS || '').split(',').map((u) => u.trim()).filter((u) => /^turns?:[A-Za-z0-9.\-[\]:]+(\?transport=(udp|tcp))?$/.test(u));
const secret = () => process.env.WEBDESK_TURN_SECRET || '';
export const configured = () => urls().length > 0 && secret().length >= 16;

/** RTCIceServer[] for this user, or null when no relay is set up. */
export function iceServers(user, now = Date.now()) {
  if (!configured()) return null;
  const tag = crypto.createHmac('sha256', secret()).update('user:' + user).digest('hex').slice(0, 12);
  const username = `${Math.floor(now / 1000) + TTL_S}:${tag}`;
  return [{ urls: urls(), username, credential: crypto.createHmac('sha1', secret()).update(username).digest('base64') }];
}
