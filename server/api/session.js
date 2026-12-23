// The signed-in web session: who am I, whose computer, remembered browsers, signing out.
import fs from 'node:fs';
import { REVISION } from '../services/updates.js';
import { route } from '../http/router.js';
import { httpError } from '../http/io.js';
import * as auth from '../auth/sessions.js';
import * as hooks from '../core/hooks.js';
import * as live from '../http/live.js';

const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const clearData = (s) => ({ 'Set-Cookie': auth.clearCookie(), 'Clear-Site-Data': s.publicMode ? '"cache", "cookies", "storage"' : '"cache", "storage"' });

export default [
  route('GET', '/about', () => ({ version, revision: REVISION })),

  route('GET', '/me', ({ req, s, role, enrolling, send }) => {
    // A browser remembered as the user's own device skips the "whose computer" question.
    if (!s.modeAsked && !enrolling && auth.trustedDevice(req, s.user)) { auth.setMode(s, false); s.publicMode = false; s.modeAsked = true; }
    const lim = auth.limitsOf(s.ref);
    // Own device: keep the cookie across browser restarts, for as long as the session may live.
    send(200, { user: s.user, role, csrf: s.csrf, publicMode: s.ref.publicMode, modeAsked: s.ref.modeAsked, method: s.method, enrolling, idleMs: lim.idleMs, expiresAt: s.created + lim.maxMs },
      s.ref.publicMode === false ? { 'Set-Cookie': auth.cookieFor(s.sid, s.ref) } : {});
  }),

  route('POST', '/session/mode', async ({ req, s, body, send }) => {
    const b = await body(1024);
    if (!auth.setMode(s, b.publicMode !== false)) throw httpError(400, 'This session is already trusted; sign out to change it.');
    // Tightening to shared closes live sessions so their clipboard/file settings are re-applied.
    if (b.publicMode !== false && s.modeAsked) live.closeSession(s.sid, 4409, 'Switched to shared mode');
    // Own device: remember it in this browser (unless asked not to). Shared: forget this browser.
    let cookie;
    if (b.publicMode === false && b.remember !== false) cookie = auth.rememberDevice(s.user, req.headers['user-agent']);
    if (b.publicMode !== false) { const id = auth.currentDeviceId(req); if (id) auth.forgetDevice(s.user, id); cookie = auth.forgetDeviceCookie(); }
    send(200, { publicMode: s.ref.publicMode }, { 'Set-Cookie': [auth.cookieFor(s.sid, s.ref), ...(cookie ? [cookie] : [])] });
  }),

  route('GET', '/devices', ({ req, rec }) => {
    const cur = auth.currentDeviceId(req);
    return (rec?.devices || []).filter((d) => d.expires > Date.now()).map(({ id, label, created, lastUsed, expires }) => ({ id, label, created, lastUsed, expires, current: id === cur }));
  }),
  route('DELETE', '/devices/:id', ({ req, s, params, send }) => {
    const cur = auth.currentDeviceId(req);
    auth.forgetDevice(s.user, params.id);
    send(200, { ok: true }, params.id === cur ? { 'Set-Cookie': auth.forgetDeviceCookie() } : {});
  }),

  route('POST', '/logout', ({ req, s, send }) => {
    live.closeSession(s.sid, 4401, 'Signed out');
    auth.logout(req);
    hooks.emit('auth.logout', { user: s.user, all: false });
    send(200, { ok: true }, clearData(s));
  }),
  route('POST', '/logout-all', ({ s, send }) => {
    live.closeUser(s.user, 4401, 'Signed out everywhere');
    auth.logoutAllFor(s.user);
    hooks.emit('auth.logout', { user: s.user, all: true });
    send(200, { ok: true }, clearData(s));
  }),
];
