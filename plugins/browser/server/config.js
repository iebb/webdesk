// Paths, limits and the settings shared by the browser plugin's modules.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllowlist } from './policy.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RUNNER = process.env.WEBDESK_BROWSER_RUNNER || path.join(HERE, '..', 'browser-run.sh');
export const ROOT = process.env.WEBDESK_WS_ROOT || process.env.WEBREMOTE_DATA_DIR || path.join(HERE, '..', '..', '..', 'data');
export const NO_SANDBOX = process.env.WEBDESK_BROWSER_NO_SANDBOX === '1';
export const IDLE_MS = Number(process.env.WEBDESK_BROWSER_IDLE_MS) || 15 * 60_000;
const SELF_PORT = process.env.WEBREMOTE_PORT || '8443';
export const SELF_ORIGINS = new Set();
try { if (process.env.WEBREMOTE_PUBLIC_URL) SELF_ORIGINS.add(new URL(process.env.WEBREMOTE_PUBLIC_URL).origin); } catch {}
export const PNG_MAX = 1 << 20;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export let settings = () => ({ adminsOnlyLocal: false, maxLocal: 4 });

export function useSettings(fn) { settings = fn; }

export const browsers = new Map(); // upstream id -> Browser

export function opts(cfg) {
  return {
    allowPrivate: !!cfg.allowPrivate, allowlist: parseAllowlist(cfg.allowlist),
    self: { origins: [...SELF_ORIGINS], port: SELF_PORT },
  };
}
