// Signing in a UU account by QR code.
import { randomBytes } from 'node:crypto';
import { IDENTITY_KEYS, friendly } from './account.js';
import * as api from './api.js';
import { redact, tokenLifetime } from './sign.js';

const LOGIN_IDLE_MS = 3 * 60 * 1000;
const LOGIN_MAX_MS = 10 * 60 * 1000;

// Login tickets stay on the gateway: `state` only carries an opaque id.
export const logins = new Map();

function startLoginLoop(entry, log) {
  const run = async () => {
    let loginStatus = 1;
    while (!entry.stopped) {
      if (Date.now() - entry.lastPoll > LOGIN_IDLE_MS || Date.now() - entry.started > LOGIN_MAX_MS) {
        entry.result = { status: 'expired', message: 'QR login abandoned; start again' }; return;
      }
      let res;
      try {
        res = await api.qrStatus(entry.creds, entry.ticket, entry.url, loginStatus, { signal: entry.abort.signal });
      } catch (e) {
        if (entry.stopped) return;
        log(`UU QR status query failed: ${e.message}; last_status=${loginStatus}`);
        entry.result = { status: 'error', message: 'QR status check failed (the QR code may still be valid); start again' };
        return;
      }
      const action = api.qrPollAction(loginStatus, res.status, res.json);
      switch (action.action) {
        case 'wait': loginStatus = action.status; entry.status = loginStatus === 2 ? 'scanned' : 'pending'; break;
        case 'scanned': loginStatus = 2; entry.status = 'scanned'; break;
        case 'refresh':
          // The official client regenerates the QR here; the gateway UI shows a fixed QR, so ask for a new one.
          entry.result = { status: 'expired', message: 'QR code expired; generate a new one' }; return;
        case 'failed':
          log(`UU QR status stopped: http_status=${res.status} api_code=${res.json && res.json.code} last_status=${loginStatus}`);
          entry.result = { status: action.reason === 'QR code expired' ? 'expired' : 'error', message: action.reason }; return;
        case 'confirmed': {
          try {
            const r = await api.qrLogin(entry.creds, entry.ticket, entry.url);
            const secrets = { ...entry.identity, token: r.token, csrf: r.csrf, user_id: r.user_id, account_name: r.account_name };
            entry.result = { status: 'done', secrets, message: r.account_name ? `Signed in as ${r.account_name}` : 'Signed in' };
            log(`UU QR login complete: user=${redact(r.user_id)} token_lifetime_s=${tokenLifetime(r.token)}`);
          } catch (e) {
            log(`UU QR login exchange failed: ${e.message}`);
            entry.result = { status: 'error', message: 'Sign-in failed' };
          }
          return;
        }
        default: return;
      }
    }
  };
  run().catch(() => { entry.result = { status: 'error', message: 'Sign-in failed' }; });
}

export const login = {
  async start(ctx) {
    const s = ctx.secrets || {};
    const identity = {};
    for (const k of IDENTITY_KEYS) if (s[k]) identity[k] = s[k];
    let prepared;
    try {
      prepared = await api.prepareDevice(identity, { name: `WebRemote ${ctx.upstream && ctx.upstream.name ? ctx.upstream.name : ''}`.trim() });
    } catch (e) {
      ctx.log(`UU device init failed: ${e.message}`);
      throw new Error(`UU device registration failed: ${friendly(e)}`);
    }
    // Keep the device even if the QR step is abandoned (login.rs prepare_device).
    if (prepared.created) { try { await ctx.saveSecrets(prepared.identity); } catch { /* upstream may not be persisted yet */ } }
    const creds = { ...prepared.identity, token: '', csrf: '', user_id: '' };
    let gen;
    try { gen = await api.qrGenerate(creds); } catch (e) {
      ctx.log(`UU QR generation failed: ${e.message}`);
      throw new Error('QR code failed to load; try again');
    }
    const id = randomBytes(16).toString('hex');
    const entry = {
      id, upstreamId: ctx.upstream && ctx.upstream.id, identity: prepared.identity, creds, url: gen.url, ticket: gen.ticket,
      status: 'pending', result: null, started: Date.now(), lastPoll: Date.now(), stopped: false, abort: new AbortController(),
    };
    // One login at a time per upstream (login.rs single_instance).
    for (const [k, other] of logins) if (other.upstreamId === entry.upstreamId) { other.stopped = true; other.abort.abort(); logins.delete(k); }
    logins.set(id, entry);
    startLoginLoop(entry, (...a) => ctx.log(...a));
    return { qr: gen.url, state: { id }, hint: 'Scan with the 网易UU远程 (UU Remote) phone app and confirm on the phone' };
  },

  async poll(ctx, state) {
    const entry = state && logins.get(state.id);
    if (!entry || entry.upstreamId !== (ctx.upstream && ctx.upstream.id)) return { status: 'expired', message: 'QR login session not found; start again' };
    entry.lastPoll = Date.now();
    if (entry.result) {
      logins.delete(entry.id); entry.stopped = true;
      return entry.result;
    }
    return { status: entry.status, message: entry.status === 'scanned' ? 'Scanned; confirm the sign-in on your phone' : 'Waiting for scan…' };
  },

  /** Local sign-out like the reference UI: drop token/csrf, keep the device identity. No cloud logout call exists there. */
  async logout(ctx) {
    for (const [k, e] of logins) if (e.upstreamId === (ctx.upstream && ctx.upstream.id)) { e.stopped = true; e.abort.abort(); logins.delete(k); }
    await ctx.saveSecrets({ token: '', csrf: '', user_id: '', account_name: '' });
  },
};
