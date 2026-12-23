// Screens before the app: sign-in, phone QR, invites, first sign-in method, whose computer.
import { lang, t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { h, root } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { start } from '../boot.js';
import { logout } from '../core/signout.js';
import { state } from '../core/state.js';
import { dialog, toast } from '../core/ui.js';
import { passkeyCreate, passkeyErr, passkeyGet, passkeysSupported } from '../core/webauthn.js';

export function brand() { return h('div', { class: 'brandmark' }, h('img', { src: '/icon.svg', alt: '' }), h('b', {}, 'web', h('span', { class: 'brand-accent' }, 'desk'))); }

export async function showLogin(msg = '') {
  state.me = null;
  try { state.methods = await (await fetch('/api/auth/methods', { cache: 'no-store' })).json(); } catch {}
  const err = h('p', { class: 'err', role: 'alert' }, msg);
  const pwForm = h('form', { class: 'stack', hidden: true, autocomplete: 'off', onsubmit: async (e) => {
    e.preventDefault();
    const f = new FormData(e.target); err.textContent = '';
    const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: f.get('user'), password: f.get('password'), totp: f.get('totp')}) });
    e.target.reset();
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = d.error || t('login.failed'); return; }
    start();
  } },
    h('label', { class: 'field' }, t('login.user'), h('input', { name: 'user', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', required: true })),
    h('label', { class: 'field' }, t('login.password'), h('input', { name: 'password', type: 'password', autocomplete: 'off', required: true })),
    h('label', { class: 'field' }, t('login.totp'), h('input', { name: 'totp', inputmode: 'numeric', pattern: '[0-9]{6}', maxlength: '6', autocomplete: 'one-time-code', required: true })),
    h('button', { class: 'btn primary block', type: 'submit' }, t('login.submit')));
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, t('login.title')), h('p', { class: 'sub' }, t('login.sub')),
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary block', disabled: !passkeysSupported(), onclick: async () => {
        err.textContent = '';
        try {
          const { flow, options } = await api('auth/passkey/options', { method: 'POST', body: {} });
          const response = await passkeyGet(options);
          await api('auth/passkey/verify', { method: 'POST', body: { flow, response} });
          start();
        } catch (e) { err.textContent = e.data?.error || passkeyErr(e); }
      } }, icon('key'), t('login.passkey')),
      state.methods.google && h('button', { class: 'btn block', onclick: () => { location.href = '/auth/google'; } }, icon('google'), t('login.google')),
      ...(state.methods.ext || []).map((x) => h('button', { class: 'btn block', onclick: async () => {
        try { const r = await fetch('/api/auth/ext/' + encodeURIComponent(x.key), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); start(); }
        catch (e) { toast(e.message, true); }
      } }, icon('key'), t('login.ext', { name: x.label, who: x.identity }))),
      h('button', { class: 'btn block', onclick: () => qrSignIn() }, icon('qr'), t('qr.button'))),
    h('p', { class: 'muted small', style: 'margin:8px 0 0' }, t('login.sharedHint')),
    h('div', { class: 'divider' }, t('common.or')),
    h('button', { class: 'btn ghost block', onclick: (e) => { e.target.hidden = true; pwForm.hidden = false; pwForm.user.focus(); } }, t('login.usePassword')),
    pwForm, err)));
}

// Sign in with your phone: show a QR; the phone (already signed in) approves; this computer gets a session.
let qrTimer = null;
async function qrSignIn() {
  clearTimeout(qrTimer);
  let r;
  try { r = await api('auth/qr/start', { method: 'POST', body: {} }); } catch (e) { toast(e.data?.error || e.message, true); return; }
  const until = Date.now() + r.expiresIn;
  const left = h('span', { class: 'muted small' });
  const back = () => { clearTimeout(qrTimer); showLogin(); };
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card qrcard' }, brand(),
    h('h1', {}, t('qr.title')), h('p', { class: 'sub' }, t('qr.sub')),
    h('img', { class: 'qrimg', src: r.qrDataUrl, alt: t('qr.alt'), width: 240, height: 240 }),
    h('p', {}, t('qr.code'), ' ', h('b', { class: 'qrcode' }, r.code)),
    h('p', { class: 'muted small' }, t('qr.how')),
    left,
    h('div', { class: 'stack', style: 'margin-top:12px' }, h('button', { class: 'btn block', onclick: () => qrSignIn() }, icon('refresh'), t('qr.newCode')), h('button', { class: 'btn ghost block', onclick: back }, t('common.cancel'))))));
  const poll = async () => {
    const secs = Math.max(0, Math.round((until - Date.now()) / 1000));
    left.textContent = t('qr.expires', { s: secs });
    if (secs <= 0) { left.textContent = t('qr.expired'); return; }
    try {
      const p = await (await fetch('/api/auth/qr/poll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id, secret: r.secret }) })).json();
      if (p.status === 'approved') { start(); return; }
      if (p.status === 'denied') { showLogin(t('qr.denied')); return; }
      if (p.status === 'expired') { left.textContent = t('qr.expired'); return; }
    } catch {}
    qrTimer = setTimeout(poll, 2000);
  };
  qrTimer = setTimeout(poll, 1500);
}
// The phone side: opened from the QR (#approve=<id>), after signing in if needed.
export async function approveSignIn(id) {
  let v;
  try { v = await api(`qr/${encodeURIComponent(id)}`); } catch (e) { toast(e.data?.error || e.message, true); return; }
  dialog(t('qr.approveTitle'), [
    h('p', {}, t('qr.approveText', { device: v.device, ip: v.ip })),
    h('p', {}, t('qr.approveCode'), ' ', h('b', { class: 'qrcode' }, v.code)),
    h('p', { class: 'muted small' }, t('qr.approveWarn')),
  ], { submit: t('qr.approve'), cancel: t('qr.deny'),
    onSubmit: async () => { await api(`qr/${encodeURIComponent(id)}`, { method: 'POST', body: { approve: true } }); toast(t('qr.approved')); },
    onClose: () => { api(`qr/${encodeURIComponent(id)}`, { method: 'POST', body: { approve: false } }).catch(() => {}); } });
}

export async function showInvite(token) {
  const err = h('p', { class: 'err', role: 'alert' });
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, t('invite.title')), h('p', { class: 'sub' }, t('invite.sub')),
    h('button', { class: 'btn primary block', onclick: async () => {
      try { await api('auth/invite', { method: 'POST', body: { token} }); history.replaceState(null, '', '/resources'); start(); }
      catch (e) { err.textContent = e.message; }
    } }, t('common.continue')), err)));
}

// Asked once per sign-in, whatever the method. Until answered, the session counts as shared.
export function showModePrompt() {
  const choose = async (publicMode) => {
    try { await api('session/mode', { method: 'POST', body: { publicMode, remember: true } }); state.me.publicMode = publicMode; state.me.modeAsked = true; start(); }
    catch (e) { toast(e.message, true); }
  };
  const opt = (ic, title, desc, publicMode, primary) => h('button', { class: 'choice' + (primary ? ' primary' : ''), onclick: () => choose(publicMode) },
    h('div', { class: 'kicon' }, icon(ic)), h('div', {}, h('b', {}, title), h('span', {}, desc)));
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, t('mode.title')), h('p', { class: 'sub' }, t('mode.sub', { user: state.me.user })),
    h('div', { class: 'stack' },
      opt('users', t('mode.shared'), t('mode.sharedDesc'), true, true),
      opt('laptop', t('mode.own'), t('mode.ownDesc') + ' ' + t('trust.hint'), false, false)),
    h('p', { class: 'muted small', style: 'margin-top:14px' }, t('mode.hint')))));
}

export function showEnroll() {
  const err = h('p', { class: 'err', role: 'alert' });
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, t('enroll.title', { user: state.me.user })), h('p', { class: 'sub' }, t('enroll.sub')),
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary block', disabled: !passkeysSupported(), onclick: async () => {
        try { await addPasskey(); start(); } catch (e) { err.textContent = e.data?.error || passkeyErr(e); }
      } }, icon('key'), t('passkey.add')),
      state.methods.google && h('button', { class: 'btn block', onclick: () => { location.href = '/auth/google?mode=link'; } }, icon('google'), t('google.link')),
      h('button', { class: 'btn ghost block', onclick: () => setPassword().then((ok) => ok && start()) }, t('enroll.password'))),
    err,
    state.me.role === 'admin' && !state.methods.google && h('p', { class: 'muted small' }, t('enroll.googleLater')),
    h('div', { class: 'divider' }), h('button', { class: 'btn ghost block', onclick: () => logout(false) }, t('enroll.cancel')))));
}

export async function addPasskey(name) {
  const { flow, options } = await api('account/passkeys/options', { method: 'POST', body: {} });
  const response = await passkeyCreate(options);
  const label = name ?? (/iPhone|Android/.test(navigator.userAgent) ? t('passkey.namePhone') : t('passkey.nameDefault')) + ' · ' + new Date().toLocaleDateString(lang());
  return api('account/passkeys', { method: 'POST', body: { flow, response, name: label } });
}

export async function setPassword() {
  let started;
  try { started = await api('account/password/totp', { method: 'POST', body: {} }); } catch (e) { toast(e.message, true); return false; }
  return new Promise((resolve) => {
    dialog(t('pw.title'), [
      h('div', { class: 'steps' },
        h('div', {}, h('span', {}, t('pw.scan'), h('img', { class: 'qr', src: started.qrDataUrl, alt: t('pw.qrAlt') }), h('span', { class: 'muted small mono' }, started.secret))),
        h('div', {}, h('label', { class: 'field', style: 'margin:0' }, t('pw.code'), h('input', { name: 'code', inputmode: 'numeric', maxlength: '6', required: true, autocomplete: 'one-time-code' }))),
        h('div', {}, h('label', { class: 'field', style: 'margin:0' }, t('pw.choose'), h('input', { name: 'password', type: 'password', minlength: '12', required: true, autocomplete: 'new-password' })))),
    ], { submit: t('common.save'), onSubmit: async (fd) => { await api('account/password', { method: 'PUT', body: { flow: started.flow, code: fd.get('code'), password: fd.get('password') } }); toast(t('pw.done')); resolve(true); }, onClose: () => resolve(false) });
  });
}
