// Short-lived server-side state for multi-step sign-in flows. take() is single-use.
import crypto from 'node:crypto';

const pending = new Map();
export function put(data, ttl = 5 * 60_000) { const id = crypto.randomBytes(18).toString('base64url'); pending.set(id, { ...data, expires: Date.now() + ttl }); return id; }
export function take(id) { const v = pending.get(String(id)); pending.delete(String(id)); return v && v.expires > Date.now() ? v : null; }
setInterval(() => { for (const [k, v] of pending) if (v.expires < Date.now()) pending.delete(k); }, 60_000).unref();
/** Put a flow back under the same id, for another try. */
export function restore(id, flow) { pending.set(String(id), flow); }
