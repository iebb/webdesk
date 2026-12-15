// webdesk UI. No framework and no web storage: state lives in memory and dies with the tab.
import { t, setLang, lang, LANGS } from './i18n/index.js';
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(tag === 'svg' || tag === 'path' || tag === 'rect' || tag === 'circle' ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat(9)) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

// ---------------- icons (simple line glyphs) ----------------
const P = {
  devices: 'M3 5h18v11H3zM8 20h8M12 16v4',
  links: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  users: 'M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  key: 'M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7zM16 10h.01',
  play: 'M7 4l13 8-13 8z',
  laptop: 'M4 5h16v10H4zM2 19h20',
  win: 'M3 5l8-1v8H3zM13 4l8-1v9h-8zM3 13h8v8l-8-1zM13 13h8v8l-8-1z',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  terminal: 'M4 5h16v14H4zM8 10l3 2-3 2M13 15h4',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  back: 'M15 18l-6-6 6-6',
  cad: 'M4 7h16v10H4zM7 11h2M11 11h2M15 11h2M8 14h8',
  x: 'M6 6l12 12M18 6L6 18',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10',
  agent: 'M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9zM5 15l.7 1.6L7 17l-1.3.6L5 19l-.7-1.4L3 17l1.3-.4z',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  palette: 'M12 3a9 9 0 1 0 0 18c.8 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1-.2-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8zM7.5 12h.01M10 8h.01M14 8h.01M16.5 12h.01',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2M14 18h2v2h4',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  note: 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h5',
  chevD: 'M6 9l6 6 6-6',
  chevR: 'M9 6l6 6-6 6',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  plug: 'M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5',
  share: 'M18 8a3 3 0 1 0-2.8-4M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  phone: 'M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2',
  google: 'M21 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3.1c1.8-1.7 2.7-4.1 2.7-7.1zM12 21c2.6 0 4.7-.9 6.3-2.3l-3.1-2.4c-.9.6-2 .9-3.2.9-2.5 0-4.6-1.7-5.3-3.9H3.5v2.5A9.5 9.5 0 0 0 12 21zM6.7 13.3a5.7 5.7 0 0 1 0-3.6V7.2H3.5a9.5 9.5 0 0 0 0 8.6zM12 6.8c1.4 0 2.6.5 3.6 1.4l2.7-2.7A9.5 9.5 0 0 0 3.5 7.2l3.2 2.5C7.4 8.5 9.5 6.8 12 6.8z',
};
const icon = (name, attrs = {}) => h('svg', { viewBox: '0 0 24 24', fill: name === 'google' || name === 'play' ? 'currentColor' : 'none', stroke: name === 'google' || name === 'play' ? 'none' : 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', ...attrs }, h('path', { d: P[name] }));

// ---------------- state, api, toast ----------------
const state = { folder: null, org: { folders: [], place: {}, memos: {} }, thumbs: {}, me: null, kinds: [], upstreams: [], devices: new Map(), sessions: new Map(), view: 'devices', filter: 'all', query: '', methods: { google: false } };
const root = () => $('#root');

async function api(path, { method = 'GET', body, bg = false } = {}) {
  const res = await fetch('/api/' + path + (bg ? (path.includes('?') ? '&' : '?') + 'bg=1' : ''), {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(state.me ? { 'X-CSRF-Token': state.me.csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('auth/')) { signedOut(); throw new Error(t('err.signedOut')); }
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { data, status: res.status });
  return data;
}
function toast(msg, bad = false) {
  const el = h('div', { class: bad ? 'bad' : '' }, msg);
  $('#toast').append(el); setTimeout(() => el.remove(), 4200);
}

// ---------------- WebAuthn helpers ----------------
const b2u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const u2b = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const passkeysSupported = () => !!window.PublicKeyCredential && !!navigator.credentials;
async function passkeyGet(options) {
  const cred = await navigator.credentials.get({ publicKey: { ...options, challenge: u2b(options.challenge), allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: u2b(c.id) })) } });
  const r = cred.response;
  return { id: cred.id, rawId: b2u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment, clientExtensionResults: cred.getClientExtensionResults(),
    response: { clientDataJSON: b2u(r.clientDataJSON), authenticatorData: b2u(r.authenticatorData), signature: b2u(r.signature), userHandle: r.userHandle ? b2u(r.userHandle) : undefined } };
}
async function passkeyCreate(options) {
  const cred = await navigator.credentials.create({ publicKey: { ...options, challenge: u2b(options.challenge), user: { ...options.user, id: u2b(options.user.id) }, excludeCredentials: (options.excludeCredentials || []).map((c) => ({ ...c, id: u2b(c.id) })) } });
  const r = cred.response;
  return { id: cred.id, rawId: b2u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment, clientExtensionResults: cred.getClientExtensionResults(),
    response: { clientDataJSON: b2u(r.clientDataJSON), attestationObject: b2u(r.attestationObject), transports: r.getTransports ? r.getTransports() : [] } };
}
const passkeyErr = (e) => (e?.name === 'NotAllowedError' ? t('passkey.cancelled') : e?.name === 'InvalidStateError' ? t('passkey.exists') : e?.message || t('passkey.failed'));

// ---------------- sign-in screens ----------------
function brand() { return h('div', { class: 'brandmark' }, h('img', { src: '/icon.svg', alt: '' }), h('b', {}, 'webdesk')); }

async function showLogin(msg = '') {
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
      state.methods.google && h('button', { class: 'btn block', onclick: () => { location.href = '/auth/google'; } }, icon('google'), t('login.google'))),
    h('p', { class: 'muted small', style: 'margin:8px 0 0' }, t('login.sharedHint')),
    h('div', { class: 'divider' }, t('common.or')),
    h('button', { class: 'btn ghost block', onclick: (e) => { e.target.hidden = true; pwForm.hidden = false; pwForm.user.focus(); } }, t('login.usePassword')),
    pwForm, err)));
}

async function showInvite(token) {
  const err = h('p', { class: 'err', role: 'alert' });
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, t('invite.title')), h('p', { class: 'sub' }, t('invite.sub')),
    h('button', { class: 'btn primary block', onclick: async () => {
      try { await api('auth/invite', { method: 'POST', body: { token} }); history.replaceState(null, '', '/resources'); start(); }
      catch (e) { err.textContent = e.message; }
    } }, t('common.continue')), err)));
}

// Asked once per sign-in, whatever the method. Until answered, the session counts as shared.
function showModePrompt() {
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

function showEnroll() {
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

async function addPasskey(name) {
  const { flow, options } = await api('account/passkeys/options', { method: 'POST', body: {} });
  const response = await passkeyCreate(options);
  const label = name ?? (/iPhone|Android/.test(navigator.userAgent) ? t('passkey.namePhone') : t('passkey.nameDefault')) + ' · ' + new Date().toLocaleDateString(lang());
  return api('account/passkeys', { method: 'POST', body: { flow, response, name: label } });
}

function setPassword() {
  return new Promise(async (resolve) => {
    let started;
    try { started = await api('account/password/totp', { method: 'POST', body: {} }); } catch (e) { toast(e.message, true); return resolve(false); }
    dialog(t('pw.title'), [
      h('div', { class: 'steps' },
        h('div', {}, h('span', {}, t('pw.scan'), h('img', { class: 'qr', src: started.qrDataUrl, alt: t('pw.qrAlt') }), h('span', { class: 'muted small mono' }, started.secret))),
        h('div', {}, h('label', { class: 'field', style: 'margin:0' }, t('pw.code'), h('input', { name: 'code', inputmode: 'numeric', maxlength: '6', required: true, autocomplete: 'one-time-code' }))),
        h('div', {}, h('label', { class: 'field', style: 'margin:0' }, t('pw.choose'), h('input', { name: 'password', type: 'password', minlength: '12', required: true, autocomplete: 'new-password' })))),
    ], { submit: t('common.save'), onSubmit: async (fd) => { await api('account/password', { method: 'PUT', body: { flow: started.flow, code: fd.get('code'), password: fd.get('password') } }); toast(t('pw.done')); resolve(true); }, onClose: () => resolve(false) });
  });
}

// ---------------- dialog ----------------
function dialog(title, body, { submit, onSubmit, onClose, cancel = t('common.cancel'), wide = false } = {}) {
  const dlg = $('#dlg'), form = $('#dlg-form');
  dlg.style.width = wide ? 'min(640px, 94vw)' : '';
  const err = h('p', { class: 'err' });
  let done = false;
  form.replaceChildren(h('h2', {}, title), ...[].concat(body).filter((x) => x != null && x !== false), err,
    h('div', { class: 'buttons' }, cancel && h('button', { class: 'btn ghost', value: 'cancel', formnovalidate: true }, cancel), onSubmit && h('button', { class: 'btn primary', value: 'ok' }, submit || t('common.save'))));
  form.onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true; err.textContent = '';
    try { await onSubmit(new FormData(form)); done = true; dlg.close(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  };
  // A stale close event (from the dialog this one replaced) can arrive after we reopened: ignore it.
  dlg.onclose = () => { if (dlg.open) return; form.replaceChildren(); if (!done) onClose?.(); };
  dlg.showModal();
  return dlg;
}

// A card that acts like a button: reachable with Tab, opened with Enter or Space. Its inner buttons
// keep their own keys (the event comes from them, not the card).
const pressable = (fn, label) => ({ role: 'button', tabindex: '0', 'aria-label': label, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fn(); } } });

// ---------------- shell ----------------
const kindOf = (k) => state.kinds.find((x) => x.kind === k);
const KIND_ICON = { uu: 'monitor', rustdesk: 'devices', rdp: 'win', vnc: 'monitor', ssh: 'terminal', workspace: 'agent' };
const KIND_ORDER = ['uu', 'rustdesk', 'rdp', 'vnc', 'ssh', 'browser', 'workspace'];
const KIND_SHORT = { uu: 'UU Remote', rustdesk: 'RustDesk', rdp: 'RDP', vnc: 'VNC', ssh: 'SSH', get workspace() { return t('kind.agents'); } };
const byKind = (a, b) => (KIND_ORDER.indexOf(a.kind) + 1 || 99) - (KIND_ORDER.indexOf(b.kind) + 1 || 99) || a.name.localeCompare(b.name);
const KIND_DESC = (kind) => ({ uu: t('kind.desc.uu'), rustdesk: t('kind.desc.rustdesk'), rdp: t('kind.desc.rdp'), vnc: t('kind.desc.vnc'), ssh: t('kind.desc.ssh') })[kind];

function renderShell() {
  const nav = (id, ic, label, count) => h('button', { class: 'nav' + (state.view === id && !activeSession() ? ' active' : ''), onclick: () => go(id) }, icon(ic), h('span', { class: 'label' }, label), count != null && h('span', { class: 'count' }, count));
  const total = [...state.devices.values()].filter(Array.isArray).reduce((n, l) => n + l.length, 0);
  const side = h('aside', { class: 'side' }, brand(),
    h('button', { class: 'nav palbtn', title: `${t('pal.title')} (${PAL_KEY})`, onclick: () => openPalette() }, icon('search'), h('span', { class: 'label' }, t('pal.short')), h('kbd', {}, PAL_KEY)),
    nav('devices', 'devices', t('nav.devices'), total || null),
    nav('connections', 'links', t('nav.connections'), state.upstreams.length || null),
    nav('activity', 'activity', t('nav.activity')),
    state.assistant?.enabled && h('button', { class: 'nav' + (chat.open ? ' active' : ''), onclick: () => toggleChat() }, icon('agent'), h('span', { class: 'label' }, t('chat.title'))),
    h('div', { class: 'sect' }, t('nav.account')),
    nav('security', 'gear', t('nav.settings')),
    state.me.role === 'admin' && nav('admin', 'users', t('nav.admin')),
    h('div', { class: 'spacer' }),
    h('div', { class: 'me' }, h('button', { type: 'button', class: 'avatar', title: t('nav.settings'), onclick: () => openSettings('account') }, state.me.user.slice(0, 1).toUpperCase()),
      h('div', { class: 'who' }, h('button', { type: 'button', class: 'linkish whoname', title: t('nav.settings'), onclick: () => openSettings('account') }, state.me.user), h('span', { class: 'muted small', id: state.me.publicMode ? 'idle' : null }, state.me.publicMode ? t('me.shared') : t('me.ownShort'))),
      h('button', { class: 'btn ghost iconbtn', title: t('me.signOut'), onclick: () => logout(false) }, icon('logout'))));
  const strip = h('div', { class: 'sesstrip' }, [...state.sessions.entries()].map(([key, s]) =>
    h('div', { class: 'stab' + (state.view === key ? ' active' : ''), onclick: () => go(key), ...pressable(() => go(key), s.title) }, h('span', { class: 'dot on' }), s.title,
      h('button', { class: 'x', title: t('sess.disconnect'), onclick: (e) => { e.stopPropagation(); s.close(); } }, '×'))));
  const main = h('main', { class: 'main', id: 'main' }, strip);
  const sess = activeSession();
  if (sess) main.append(sess.el);
  else main.append(...renderView());
  for (const s of state.sessions.values()) if (s !== sess) s.el.hidden = true;
  if (sess) sess.el.hidden = false;
  // Keep live session elements attached so their video keeps playing.
  const park = h('div', { hidden: true }, [...state.sessions.values()].filter((s) => s !== sess).map((s) => s.el));
  root().replaceChildren(h('div', { class: 'shell' + (sess ? ' in-session' : '') + (chat.open ? ' with-chat' : '') }, side, chat.open && chatPanel(), main), park);
  if (sess) sess.focus?.();
  syncUrl();
}
const activeSession = () => state.sessions.get(state.view);
// ---------------- page URLs ----------------
// Every view has its own address, so Back/Forward work and pages can be bookmarked or reloaded.
//   /resources[/f/<folder>]  /connections  /settings/<tab>  /admin  /open/<connection>/<device>[/<mode>]
const enc = encodeURIComponent;
function urlOf() {
  const v = state.view;
  if (v.startsWith('s:')) { const [, up, ...rest] = v.split(':'); const mode = rest.pop(); return `/open/${enc(up)}/${enc(rest.join(':'))}${mode ? '/' + enc(mode) : ''}`; }
  if (v === 'connections') return '/connections';
  if (v === 'security') return '/settings/' + (state.setTab || 'account');
  if (v === 'admin') return '/admin';
  if (v === 'activity') return '/activity' + (state.recId ? '/' + enc(state.recId) : '');
  return state.folder ? `/resources/f/${enc(state.folder)}` : '/resources';
}
let routing = false;
function syncUrl() {
  if (!state.me || routing) return;
  const u = urlOf();
  if (location.pathname !== u) history.pushState(null, '', u);
}
function parseRoute(p = location.pathname) {
  const seg = p.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return ''; } });
  if (seg[0] === 'connections') return { view: 'connections' };
  if (seg[0] === 'settings') return { view: 'security', tab: seg[1] || 'account' };
  if (seg[0] === 'admin') return { view: 'admin' };
  if (seg[0] === 'activity') return { view: 'activity', rec: seg[1] || null };
  if (seg[0] === 'open' && seg[1] && seg[2]) return { view: 'open', up: seg[1], dev: seg[2], mode: seg[3] || '' };
  return { view: 'devices', folder: seg[0] === 'resources' && seg[1] === 'f' ? seg[2] || null : null };
}
// Apply an address: from Back/Forward, or once at start (fresh: reopen a session that was open before reload).
function applyRoute(fresh = false, r = parseRoute()) {
  routing = true;
  try {
    if (r.view === 'open') {
      const key = `s:${r.up}:${r.dev}:${r.mode}`;
      if (state.sessions.has(key)) return go(key);
      const u = state.upstreams.find((x) => x.id === r.up), list = state.devices.get(r.up);
      const d = Array.isArray(list) && list.find((x) => x.id === r.dev);
      if (fresh && u && d) { routing = false; return openSession(u, d, r.mode); }
      state.folder = null; return go('devices');
    }
    if (r.view === 'security') state.setTab = r.tab;
    if (r.view === 'activity') { $('#activity .recstage')?._dispose?.(); state.recId = r.rec; }
    if (r.view === 'devices') state.folder = r.folder;
    state.view = r.view; renderShell();
    if (r.view === 'security') loadSecurity();
    if (r.view === 'admin') loadAdmin();
    if (r.view === 'activity') loadActivity();
  } finally { routing = false; syncUrlReplace(); }
}
const syncUrlReplace = () => { if (state.me && location.pathname !== urlOf()) history.replaceState(null, '', urlOf()); };
addEventListener('popstate', () => { if (state.me && !state.me.enrolling) applyRoute(); });
function go(view) { if (view === 'devices' && state.view === 'devices') state.folder = null; if (view === 'activity' && state.view !== 'activity') state.recId = null; $('#activity .recstage')?._dispose?.(); state.view = view; renderShell(); if (view === 'security') loadSecurity(); if (view === 'admin') loadAdmin(); if (view === 'activity') loadActivity(); }

function topbar(title, ...right) { return h('div', { class: 'topbar' }, h('h1', {}, title), ...right); }

// ---------------- devices ----------------
function renderView() {
  if (state.view === 'connections') return [topbar(t('nav.connections'), h('button', { class: 'btn', onclick: importSessions }, icon('folder'), t('imp.button')), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), t('conn.add'))), h('div', { class: 'content' }, renderConnections())];
  if (state.view === 'security') return [topbar(t('nav.settings')), h('div', { class: 'content', id: 'security' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  if (state.view === 'activity') {
    const q = h('input', { type: 'search', placeholder: t('act.search'), value: state.actQuery || '', autocomplete: 'off', oninput: (e) => { state.actQuery = e.target.value; clearTimeout(q._t); q._t = setTimeout(loadActivity, 250); } });
    return [topbar(t('nav.activity'), !state.recId && h('div', { class: 'search' }, icon('search'), q), !state.recId && h('button', { class: 'icon-act', title: t('common.refresh'), onclick: () => loadActivity() }, icon('refresh'))), h('div', { class: 'content', id: 'activity' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  }
  if (state.view === 'admin') return [topbar(t('nav.admin')), h('div', { class: 'content', id: 'admin' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  const search = h('input', { type: 'search', placeholder: t('dev.search'), value: state.query, autocomplete: 'off', oninput: (e) => { state.query = e.target.value; $('#devgrid').replaceChildren(...renderDevices()); } });
  return [topbar(t('nav.devices'), h('div', { class: 'search' }, icon('search'), search), h('button', { class: 'icon-act', title: t('common.refresh'), onclick: () => loadUpstreams() }, icon('refresh'))),
    h('div', { class: 'content' },
      state.upstreams.length > 0 && h('div', { class: 'filters' }, [['all', t('dev.filterAll')], ['online', t('dev.filterOnline')], ...[...state.kinds].sort(byKind).filter((k) => state.upstreams.some((u) => u.kind === k.kind)).map((k) => [k.kind, KIND_SHORT[k.kind] || k.label])].map(([id, label]) =>
        h('button', { class: 'btn sm' + (state.filter === id ? ' on' : ''), onclick: () => { state.filter = id; renderShell(); } }, label))),
      h('div', { id: 'devgrid' }, ...renderDevices()))];
}

function platformOf(u, d) {
  const p = String(d.platform || '').toLowerCase();
  if (u.kind === 'ssh') return ['ssh', 'terminal', 'SSH'];
  if (u.kind === 'workspace') return ['ssh', 'agent', t('dev.onServer')];
  if (u.kind === 'rustdesk') return ['rustdesk', 'devices', 'RustDesk'];
  if (p.includes('mac')) return ['mac', 'laptop', 'macOS'];
  if (p.includes('win') || u.kind === 'rdp') return ['windows', 'win', u.kind === 'rdp' ? 'RDP' : 'Windows'];
  if (p.includes('linux')) return ['linux', 'server', 'Linux'];
  return ['', 'monitor', d.platform || kindOf(u.kind)?.label || u.kind];
}

// ---------------- organizer: folders you make, then everything else merged by type ----------------
const CATS = [['desktop', 'org.desktop'], ['server', 'org.server'], ['browser', 'org.browser'], ['agent', 'org.agent'], ['other', 'org.other']];
const orgKey = (u, d) => `${u.id}:${d.id}`;
async function saveOrg() { try { state.org = await api('organizer', { method: 'PUT', body: state.org }); } catch (e) { toast(e.message, true); } }
function folderPath(f) { const parts = []; let x = f, n = 0; while (x && n++ < 32) { parts.unshift(x.name); x = state.org.folders.find((y) => y.id === x.parent); } return parts.join(' / '); }
function newFolder(parent) {
  dialog(t('org.newFolder'), h('label', { class: 'field' }, t('org.folderName'), h('input', { name: 'n', required: true, autocomplete: 'off' })), { submit: t('common.create'), onSubmit: async (fd) => {
    state.org.folders.push({ id: Math.random().toString(36).slice(2, 10), name: String(fd.get('n')).trim() || t('org.newFolder'), parent, collapsed: false });
    await saveOrg(); renderShell();
  } });
}
function folderMenu(f) {
  dialog(f.name, [h('label', { class: 'field' }, t('org.rename'), h('input', { name: 'n', value: f.name, autocomplete: 'off' })),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => { $('#dlg').close(); setTimeout(() => newFolder(f.id), 0); } }, icon('folder'), t('org.subfolder')),
      h('button', { type: 'button', class: 'btn sm danger', onclick: async () => {
        if (!confirm(t('org.deleteConfirm', { name: f.name }))) return;
        const gone = new Set([f.id]); let grew = true;
        while (grew) { grew = false; for (const x of state.org.folders) if (x.parent && gone.has(x.parent) && !gone.has(x.id)) { gone.add(x.id); grew = true; } }
        state.org.folders = state.org.folders.filter((x) => !gone.has(x.id));
        for (const [k, v] of Object.entries(state.org.place)) if (gone.has(v)) delete state.org.place[k];
        $('#dlg').close(); await saveOrg(); renderShell();
      } }, t('org.deleteFolder')))],
  { onSubmit: async (fd) => { f.name = String(fd.get('n')).trim() || f.name; await saveOrg(); renderShell(); } });
}
function memoDialog(key, title, hint) {
  dialog(t('org.memoFor', { name: title }), [h('textarea', { name: 'memo', rows: 5, placeholder: t('org.memoPlaceholder'), class: 'memo-input' }, state.org.memos[key] || ''), h('p', { class: 'muted small' }, hint)],
    { onSubmit: async (fd) => { const v = String(fd.get('memo') || '').trim(); if (v) state.org.memos[key] = v; else delete state.org.memos[key]; await saveOrg(); renderShell(); } });
}
function deviceMenu(u, d) {
  const key = orgKey(u, d);
  const opts = [h('option', { value: '' }, t('org.noFolder')), ...state.org.folders.map((f) => h('option', { value: f.id, selected: state.org.place[key] === f.id }, folderPath(f)))];
  const all = kindOf(u.kind)?.actions || [];
  const acts = (d.actions ? all.filter((x) => d.actions.includes(x.id)) : all);
  const open = (d.online !== false || d.probed) && acts.length > 0 && h('div', { class: 'acts', style: 'margin-bottom:6px' }, acts.map((x) => h('button', { type: 'button', class: 'btn sm', onclick: () => { $('#dlg').close(); openSession(u, d, x.id); } }, icon(P[x.icon] ? x.icon : 'monitor'), x.id === 'desktop' ? t('dev.connect') : x.label)));
  dialog(d.name, [open, h('label', { class: 'field' }, t('org.moveTo'), h('select', { name: 'folder' }, opts)),
    h('label', { class: 'field' }, t('org.memo'), h('textarea', { name: 'memo', rows: 4, placeholder: t('org.memoPlaceholder'), class: 'memo-input' }, state.org.memos[key] || '')),
    h('p', { class: 'muted small' }, t('org.memoHintDev'))],
  { onSubmit: async (fd) => {
    const f = fd.get('folder'); if (f) state.org.place[key] = f; else delete state.org.place[key];
    const v = String(fd.get('memo') || '').trim(); if (v) state.org.memos[key] = v; else delete state.org.memos[key];
    await saveOrg(); renderShell();
  } });
}

function folderCard(f, count) {
  const openFolder = () => { state.folder = f.id; state.query = ''; renderShell(); };
  return h('div', { class: 'fcard', onclick: openFolder, title: f.name, ...pressable(openFolder, f.name) },
    h('div', { class: 'fico' }, icon('folder')),
    h('div', { class: 'fmeta' }, h('b', {}, f.name), h('span', {}, t('org.inFolder', { n: count }))),
    h('button', { class: 'icon-act', title: t('org.more'), onclick: (e) => { e.stopPropagation(); folderMenu(f); } }, icon('dots')));
}

function renderDevices() {
  if (!state.upstreams.length) return [h('div', { class: 'empty' }, h('h3', {}, t('dev.emptyTitle')), h('p', {}, t('dev.emptyText')), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), t('conn.add')))];
  const q = state.query.trim().toLowerCase();
  const items = [], notices = []; let loading = false;
  for (const u of state.upstreams) {
    if (!['all', 'online'].includes(state.filter) && state.filter !== u.kind) continue;
    const list = state.devices.get(u.id);
    const note = (msg, ...btn) => notices.push(h('div', { class: 'row' }, h('div', { class: 'kicon mono' }, kindOf(u.kind)?.monogram || u.kind), h('div', { class: 'grow' }, h('b', {}, u.name), h('span', {}, msg)), h('div', { class: 'acts' }, ...btn)));
    if (u.signedIn === false) { note(t('dev.signedOut'), h('button', { class: 'btn sm primary', onclick: () => qrLogin(u) }, icon('qr'), t('dev.signInQr'))); continue; }
    if (list === undefined) { loading = true; continue; }
    if (list instanceof Error) { note(list.message); continue; }
    for (const d of list) {
      if (state.filter === 'online' && d.online === false) continue;
      items.push({ u, d, key: orgKey(u, d) });
    }
  }
  items.sort((a, b) => (b.d.online === true) - (a.d.online === true) || a.d.name.localeCompare(b.d.name));
  const folders = state.org.folders;
  const ids = new Set(folders.map((f) => f.id));
  if (state.folder && !ids.has(state.folder)) state.folder = null;
  const where = (i) => (ids.has(state.org.place[i.key]) ? state.org.place[i.key] : null);
  const countIn = (fid) => items.filter((i) => where(i) === fid).length + folders.filter((x) => x.parent === fid).reduce((n, x) => n + countIn(x.id), 0);
  const out = [];

  // breadcrumb
  const trail = []; let x = folders.find((f) => f.id === state.folder), n = 0;
  while (x && n++ < 32) { trail.unshift(x); x = folders.find((f) => f.id === x.parent); }
  if (trail.length) out.push(h('div', { class: 'crumbs' },
    h('button', { onclick: () => { state.folder = null; renderShell(); } }, t('org.root')),
    trail.map((f, k) => [h('span', {}, '/'), k === trail.length - 1 ? h('b', {}, f.name) : h('button', { onclick: () => { state.folder = f.id; renderShell(); } }, f.name)])));

  if (notices.length && !state.folder && !q) out.push(h('div', { class: 'section-h' }, h('h3', {}, t('org.attention'))), h('div', { class: 'card notices' }, notices));

  const byCat = (list) => {
    for (const [cat, label] of CATS) {
      const group = list.filter((i) => { const c = kindOf(i.u.kind)?.category; return c === cat || (cat === 'other' && !CATS.some(([cc]) => cc === c)); });
      if (!group.length) continue;
      out.push(h('div', { class: 'section-h' }, h('h3', {}, t(label)), h('span', { class: 'muted small' }, group.length)), h('div', { class: 'rgrid' }, group.map((i) => deviceCard(i.u, i.d))));
    }
  };

  if (q) { // search: flat results across every folder
    const hits = items.filter((i) => `${i.d.name} ${i.d.platform || ''} ${i.u.name} ${state.org.memos[i.key] || ''}`.toLowerCase().includes(q));
    const fhits = folders.filter((f) => f.name.toLowerCase().includes(q));
    if (fhits.length) out.push(h('div', { class: 'section-h' }, h('h3', {}, t('org.folders'))), h('div', { class: 'fgrid' }, fhits.map((f) => folderCard(f, countIn(f.id)))));
    if (hits.length) byCat(hits);
    return out.length ? out : [h('div', { class: 'empty' }, h('p', {}, t('dev.noMatch')))];
  }

  // folder cards for this level, then a "new folder" card
  const sub = folders.filter((f) => (f.parent || null) === state.folder);
  out.push(h('div', { class: 'section-h' }, h('h3', {}, t('org.folders')), h('span', { class: 'muted small' }, sub.length || '')),
    h('div', { class: 'fgrid' }, sub.map((f) => folderCard(f, countIn(f.id))),
      h('button', { class: 'fcard add', onclick: () => newFolder(state.folder) }, h('div', { class: 'fico' }, icon('plus')), h('div', { class: 'fmeta' }, h('b', {}, t('org.newFolder'))))));

  const here = items.filter((i) => where(i) === state.folder);
  if (here.length) byCat(here);
  else if (state.folder) out.push(h('p', { class: 'muted small' }, t('org.empty')));
  if (loading) out.push(h('div', { class: 'rgrid' }, h('div', { class: 'skeleton short' }), h('div', { class: 'skeleton short' })));
  return out;
}

function deviceCard(u, d) {
  const [, , label] = platformOf(u, d);
  const off = d.online === false && !d.probed; // a failed reachability check still lets you try
  const k = kindOf(u.kind) || {};
  // Actions come from the protocol plugin (desktop, terminal, editor, files, ...); a device may offer a subset.
  const all = k.actions || [{ id: 'desktop', label: t('dev.connect'), icon: 'monitor' }];
  const acts = d.actions ? all.filter((x) => d.actions.includes(x.id)) : all;
  const main = acts[0] || all[0];
  const connect = () => !off && openSession(u, d, main.id);
  const key = orgKey(u, d);
  const thumb = state.thumbs[key], memo = state.org.memos[key];
  const cardLabel = off ? `${d.name} · ${t('dev.offline')}` : `${main.label}: ${d.name}`;
  return h('div', { class: `rcard${off ? ' offline' : ''}`, onclick: connect, title: cardLabel, ...pressable(connect, cardLabel), 'aria-disabled': off ? 'true' : null },
    h('div', { class: 'rbadge' + (thumb ? ' thumb' : ''), style: thumb ? `background-image:url("${thumb.image}")` : null },
      !thumb && (k.monogram || u.kind), h('i', { class: 'dot ' + (d.online === false ? 'off' : d.online ? 'on' : ''), title: d.online === false ? t('dev.offline') : null })),
    h('div', { class: 'rmeta' },
      h('b', { title: d.name }, d.name),
      h('span', {}, memo ? [icon('note'), ' ', memo.split('\n')[0]] : `${label} · ${u.name}`)),
    h('div', { class: 'racts' },
      !off && acts.slice(1).map((a) => h('button', { class: 'icon-act', title: a.label, onclick: (e) => { e.stopPropagation(); openSession(u, d, a.id); } }, icon(P[a.icon] ? a.icon : 'monitor'))),
      h('button', { class: 'icon-act', title: t('org.more'), onclick: (e) => { e.stopPropagation(); deviceMenu(u, d); } }, icon('dots'))));
}

// Background data (device lists, snapshots) redraws only the list views; Settings and Admin load their
// own content and would otherwise be wiped back to a skeleton.
const refreshLists = () => { if (state.me && !activeSession() && ['devices', 'connections'].includes(state.view)) renderShell(); };
async function loadUpstreams() {
  state.upstreams = (await api('upstreams')).sort(byKind);
  for (const id of [...state.devices.keys()]) if (!state.upstreams.some((u) => u.id === id)) state.devices.delete(id);
  refreshLists();
  await Promise.all(state.upstreams.filter((u) => u.available && u.signedIn !== false).map(async (u) => {
    try { state.devices.set(u.id, await api(`upstreams/${u.id}/devices`, { bg: true })); } catch (e) { state.devices.set(u.id, e); }
    refreshLists();
  }));
}

// ---------------- connections ----------------
function renderConnections() {
  if (!state.upstreams.length) return h('div', { class: 'empty' }, h('h3', {}, t('dev.emptyTitle')), h('p', {}, t('conn.emptyText')), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), t('conn.add')));
  return h('div', { class: 'cards' }, h('div', { class: 'card' }, state.upstreams.map((u) => {
    const k = kindOf(u.kind), n = state.devices.get(u.id);
    const status = !u.available ? t('conn.unavailable') : u.signedIn === false ? t('conn.signedOut') : n instanceof Error ? n.message : Array.isArray(n) ? (n.length === 1 ? t('conn.devicesOne', { n: 1 }) : t('conn.devicesMany', { n: n.length })) + (n.some((d) => d.online) ? ' · ' + t('conn.online', { n: n.filter((d) => d.online).length }) : '') : t('common.loading');
    const mine = u.access === 'owner', manage = mine || u.access === 'manage';
    const shareNote = mine ? (u.shares?.length ? t('conn.sharedWith', { list: u.shares.map((x) => { const nm = x.to === 'everyone' ? t('conn.everyone') : x.to.slice(5); return x.role === 'manage' ? t('conn.withManage', { name: nm }) : nm; }).join(', ') }) : '')
      : t('conn.sharedBy', { owner: u.owner }) + (u.access === 'manage' ? ' · ' + t('conn.youCanManage') : '');
    return h('div', { class: 'row' }, h('div', { class: 'kicon mono' }, k?.monogram || u.kind),
      h('div', { class: 'grow' }, h('b', {}, u.name), h('span', {}, [`${k?.label || u.kind} · ${status}`, shareNote].filter(Boolean).join(' · ')), state.org.memos[u.id] && h('span', { class: 'memo' }, icon('note'), state.org.memos[u.id].split('\n')[0])),
      h('div', { class: 'racts always' },
        manage && k?.hasLogin && h('button', { class: 'icon-act' + (u.signedIn ? '' : ' attn'), title: u.signedIn ? t('conn.resignIn') : t('conn.signIn'), onclick: () => qrLogin(u) }, icon('qr')),
        manage && k?.hasLogin && u.signedIn && h('button', { class: 'icon-act', title: t('conn.signOut'), onclick: () => signOutUpstream(u) }, icon('logout')),
        h('button', { class: 'icon-act' + (state.org.memos[u.id] ? ' on' : ''), title: t('org.memo'), onclick: () => memoDialog(u.id, u.name, t('org.memoHintConn')) }, icon('note')),
        mine && h('button', { class: 'icon-act' + (u.shares?.length ? ' on' : ''), title: t('conn.share'), onclick: () => shareUpstream(u) }, icon('share')),
        manage && k && h('button', { class: 'icon-act', title: t('common.edit'), onclick: () => editUpstream(k, u) }, icon('pencil')),
        mine && h('button', { class: 'icon-act danger', title: t('common.remove'), onclick: () => removeUpstream(u) }, icon('trash'))));
  })));
}

// Import sessions from Termius, SSH config, PuTTY, MobaXterm, .rdp, Remmina or CSV. Files are read in the
// browser and parsed on the gateway; nothing is created until the user confirms the preview.
function importSessions() {
  const files = [];
  const list = h('div', { class: 'imp-list' });
  const pasteBox = h('textarea', { rows: 5, placeholder: t('imp.pastePh'), spellcheck: 'false', class: 'mono' });
  const picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.csv,.reg,.mxtsessions,.rdp,.remmina,.txt,.conf,config,*', onchange: async () => { for (const f of picker.files) { if (f.size > 2 << 20) { toast(t('imp.tooLarge', { name: f.name }), true); continue; } files.push({ name: f.name, text: await f.text() }); } picker.value = ''; preview(); } });
  let items = [];
  const WARN = { noUser: t('imp.w.noUser'), keyFile: t('imp.w.keyFile'), jumpHost: t('imp.w.jumpHost'), password: t('imp.w.password') };
  async function preview() {
    const all = [...files, ...(pasteBox.value.trim() ? [{ name: t('imp.pasted'), text: pasteBox.value }] : [])];
    if (!all.length) { list.replaceChildren(); return; }
    try { items = (await api('import/preview', { method: 'POST', body: { files: all } })).items; } catch (e) { toast(e.message, true); return; }
    items.forEach((x) => { x.pick = x.available && !x.duplicate; });
    draw();
  }
  function draw() {
    list.replaceChildren(items.length ? h('div', { class: 'imp-head muted small' }, t('imp.found', { n: items.length }), ' · ', [...new Set(items.map((x) => x.format))].join(', ')) : h('p', { class: 'muted small' }, t('imp.none')),
      ...items.map((x) => h('label', { class: 'imp-row' + (x.available ? '' : ' off') },
        h('input', { type: 'checkbox', checked: x.pick, disabled: !x.available, onchange: (e) => { x.pick = e.target.checked; } }),
        h('span', { class: 'kicon mono' }, kindOf(x.kind)?.monogram || x.kind.toUpperCase()),
        h('span', { class: 'grow' }, h('b', {}, x.name), h('span', { class: 'muted small' }, [`${x.values.username ? x.values.username + '@' : ''}${x.values.host}${x.values.port ? ':' + x.values.port : ''}`, x.folder.length && '📁 ' + x.folder.join(' / '), x.duplicate && t('imp.dup'), !x.available && t('imp.unavailable'), ...x.warnings.map((w) => WARN[w])].filter(Boolean).join(' · '))))));
  }
  dialog(t('imp.title'), [
    h('p', { class: 'muted small' }, t('imp.desc')),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => picker.click() }, icon('plus'), t('imp.choose')), h('button', { type: 'button', class: 'btn sm', onclick: preview }, t('imp.check'))),
    picker, pasteBox, list,
    h('p', { class: 'muted small' }, t('imp.secrets')),
  ], { wide: true, submit: t('imp.go'), onSubmit: async () => {
    if (!items.length) await preview();
    const pick = items.filter((x) => x.pick);
    if (!pick.length) throw new Error(t('imp.nothing'));
    const r = await api('import/apply', { method: 'POST', body: { items: pick } });
    state.org = await api('organizer');
    toast(t('imp.done', { n: r.created }) + (r.skipped.length ? ' · ' + t('imp.skipped', { n: r.skipped.length }) : ''));
    loadUpstreams();
  } });
}

function pickKind() {
  dialog(t('conn.addTitle'), h('div', { class: 'kindpick' }, [...state.kinds].sort(byKind).map((k) =>
    h('button', { type: 'button', onclick: () => { $('#dlg').close(); setTimeout(() => addUpstream(k.kind), 0); } }, h('div', { class: `kicon ${k.kind}` }, icon(KIND_ICON[k.kind] || 'plug')), h('b', {}, k.label), h('span', {}, k.description || KIND_DESC(k.kind) || '')))), { wide: true });
}

function fieldInput(f, value, editing, u) {
  const name = 'f_' + f.key;
  if (f.type === 'sshkey') return sshKeyField(f, name, u);
  if (f.type === 'hidden') return null; // rendered by another field (keyRef: the SSH key picker)
  if (f.key === 'passphrase' && f.secret) return null; // part of the SSH key picker (only for a connection's own key)
  if (f.type === 'checkbox') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: !!(value ?? f.default) }), f.label);
  if (f.type === 'select') return h('label', { class: 'field' }, f.label, h('select', { name }, (f.options || []).map((o) => h('option', { value: o.value, selected: (value ?? f.default) === o.value }, o.label))));
  const ph = f.secret && editing ? t('field.unchanged') : '';
  const input = f.type === 'textarea'
    ? h('textarea', { name, placeholder: ph, spellcheck: 'false', required: f.required && !editing })
    : h('input', { name, type: f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text', placeholder: ph || (f.default ?? ''), autocomplete: 'off', spellcheck: 'false', required: f.required && !(f.secret && editing) });
  if (!f.secret && value != null) input.value = value;
  return h('label', { class: 'field' }, f.label + (f.required ? ' *' : ''), input);
}
// SSH private key on a connection: one picker. A saved key (Settings → SSH keys), a key kept with this
// connection only (upload, paste or generate), or none. Private keys are checked on save and never shown again.
function sshKeyField(f, name, u) {
  let info = u?.config?.keyInfo;
  const isOwner = !u || u.access === 'owner', canEdit = !u || ['owner', 'manage'].includes(u.access);
  const ref = h('input', { type: 'hidden', name: 'f_keyRef', value: u?.config?.keyRef || '' });
  const ta = h('textarea', { name, hidden: true, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-gramm': 'false', placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----', class: 'keybox' });
  const status = h('div', { class: 'keystatus' });
  const show = (label, fp, tone = '') => status.replaceChildren(h('span', { class: 'kicon mono' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, label), fp && h('span', { class: /^SHA256:/.test(fp) ? 'mono' : '' }, fp)), tone && h('span', { class: 'chip ' + tone }, tone === 'ok' ? t('key.stored') : t('key.pending')));
  const showInfo = () => (info ? show(`${keyType(info)}${info.generated ? ' · ' + t('key.generated') : ''}${info.encrypted ? ' · ' + t('key.encrypted') : ''}`, info.fingerprint, 'ok') : show(t('key.noneOwn'), t('key.noneOwnHint')));
  showInfo();
  const file = h('input', { type: 'file', hidden: true, accept: '.pem,.key,.ppk,text/plain,application/octet-stream', onchange: async () => {
    const fl = file.files[0]; file.value = '';
    if (!fl) return;
    if (fl.size > 16 * 1024) { toast(t('key.tooLarge'), true); return; }
    const text = await fl.text();
    if (/^(ssh-|ecdsa-|sk-)\S+ AAAA/.test(text.trim())) { toast(t('key.isPublic'), true); return; }
    if (!/PRIVATE KEY-----|^PuTTY-User-Key-File/m.test(text)) { toast(t('key.notKey'), true); return; }
    ta.value = text; ta.hidden = true;
    show(t('key.loaded', { name: fl.name }), t('key.checkedOnSave'), 'warn');
  } });
  const ownBtns = h('div', { class: 'acts' },
    canEdit && h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, icon('folder'), t('key.upload')),
    canEdit && h('button', { type: 'button', class: 'btn sm', onclick: () => { ta.hidden = !ta.hidden; if (!ta.hidden) ta.focus(); } }, t('key.paste')),
    u && canEdit && h('button', { type: 'button', class: 'btn sm', onclick: async () => {
      if (info && !confirm(t('key.replaceConfirm'))) return;
      try { const r = await api(`upstreams/${u.id}/x/key-generate`, { method: 'POST', body: {} }); $('#dlg').close(); await loadUpstreams(); setTimeout(() => showPublicKey(r.publicKey, r.keyInfo), 0); } catch (e) { toast(e.message, true); }
    } }, t('key.generate')),
    u && info?.publicKey && h('button', { type: 'button', class: 'btn sm', onclick: () => showPublicKey(info.publicKey, info) }, t('key.showPublic')),
    u && info && canEdit && h('button', { type: 'button', class: 'btn sm danger', onclick: async () => {
      if (!confirm(t('key.removeConfirm'))) return;
      try { await api(`upstreams/${u.id}/x/key-remove`, { method: 'POST', body: {} }); info = null; showInfo(); toast(t('key.removed')); } catch (e) { toast(e.message, true); }
    } }, t('common.remove')));
  const pass = h('label', { class: 'field', style: 'margin:4px 0 0' }, t('keys.passphrase'), h('input', { name: 'f_passphrase', type: 'password', autocomplete: 'off', placeholder: u ? t('field.unchanged') : '' }));
  const ownPanel = h('div', { class: 'keyown' }, status, ownBtns, ta, file, canEdit && pass);
  const savedInfo = h('div', { class: 'keystatus' });
  const sel = h('select', { disabled: !isOwner, 'aria-label': f.label });
  const opts = (keys) => {
    const cur = ref.value;
    sel.replaceChildren(
      h('optgroup', { label: t('key.savedGroup') }, keys.length ? keys.map((k) => h('option', { value: 'k:' + k.id }, `${k.name} · ${keyType(k)}`)) : h('option', { value: '', disabled: true }, t('key.noSaved'))),
      cur && !keys.some((k) => k.id === cur) && h('option', { value: 'k:' + cur }, isOwner ? t('key.missingSaved') : t('key.ownersSaved')),
      h('option', { value: 'own' }, t('key.ownOption')),
      h('option', { value: 'none' }, t('key.noneOption')));
    sel.value = cur ? 'k:' + cur : info ? 'own' : 'none';
    sync();
  };
  const sync = () => {
    const v = sel.value;
    ref.value = v.startsWith('k:') ? v.slice(2) : '';
    ownPanel.hidden = v !== 'own';
    const k = (state.sshKeys || []).find((x) => 'k:' + x.id === v);
    savedInfo.hidden = !v.startsWith('k:');
    if (k) savedInfo.replaceChildren(h('span', { class: 'kicon mono' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, k.name), h('span', { class: 'mono' }, `${keyType(k)} · ${k.fingerprint}`)),
      h('button', { type: 'button', class: 'btn ghost iconbtn', title: t('keys.copyPublic'), onclick: () => copy(k.publicKey) }, icon('copy')));
    else savedInfo.replaceChildren(h('span', { class: 'kicon mono' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, isOwner ? t('key.missingSaved') : t('key.ownersSaved'))));
    noneNote.hidden = !(v === 'none' && info);
  };
  const noneNote = h('p', { class: 'small warn-text', hidden: true }, t('key.noneButStored'));
  sel.addEventListener('change', sync);
  const manage = isOwner && h('button', { type: 'button', class: 'btn sm', title: t('key.manage'), onclick: () => { $('#dlg').close(); openSettings('keys'); } }, icon('key'), t('key.manageShort'));
  opts(state.sshKeys || []);
  if (isOwner && !state.me.publicMode) api('plugins/ssh/keys', { bg: true }).then((k) => { state.sshKeys = k; opts(k); }).catch(() => {});
  return h('div', { class: 'field keyfield' }, f.label,
    h('div', { class: 'acts keypick' }, sel, manage), savedInfo, ownPanel, noneNote, ref,
    h('p', { class: 'muted small' }, isOwner ? t('key.hint2') : t('key.notOwner')));
}
function showPublicKey(pub, info) {
  dialog(t('key.publicTitle'), [h('p', { class: 'muted small' }, t('key.publicHint')), h('div', { class: 'codeline' }, pub),
    h('p', { class: 'muted small mono' }, info?.fingerprint || ''), h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => copy(pub) }, t('key.copy')))], { cancel: t('common.done') });
}

function collect(k, fd) { const v = {}; for (const f of k.fields) v[f.key] = f.type === 'checkbox' ? fd.get('f_' + f.key) === 'on' : fd.get('f_' + f.key) ?? ''; return v; }

function addUpstream(kind) {
  const k = kindOf(kind);
  dialog(t('conn.addKind', { kind: k.label }), [
    h('label', { class: 'field' }, t('common.name') + ' *', h('input', { name: 'name', required: true, autocomplete: 'off', placeholder: kind === 'uu' ? t('conn.phUu') : t('conn.phOther') })),
    ...k.fields.filter((f) => !(kind === 'uu' && f.key === 'name')).map((f) => fieldInput(f, undefined, false)),
    k.hasLogin && h('p', { class: 'muted small' }, t('conn.qrNext')),
  ], { submit: k.hasLogin ? t('common.continue') : t('common.add'), onSubmit: async (fd) => {
    const u = await api('upstreams', { method: 'POST', body: { kind, name: fd.get('name'), values: { ...collect(k, fd), ...(kind === 'uu' ? { name: fd.get('name') } : {}) } } });
    await loadUpstreams();
    if (k.hasLogin) setTimeout(() => qrLogin(u), 50);
  } });
}
function editUpstream(k, u) {
  dialog(t('conn.editTitle', { name: u.name }), [
    h('label', { class: 'field' }, t('common.name'), h('input', { name: 'name', value: u.name, autocomplete: 'off' })),
    ...k.fields.filter((f) => !(u.kind === 'uu' && f.key === 'name')).map((f) => fieldInput(f, u.config[f.key], true, u)),
    u.secretsSet.length > 0 && h('p', { class: 'muted small' }, t('conn.stored', { list: u.secretsSet.join(', ') })),
  ], { onSubmit: async (fd) => { await api(`upstreams/${u.id}`, { method: 'PUT', body: { name: fd.get('name'), values: collect(k, fd) } }); await loadUpstreams(); } });
}
async function shareUpstream(u) {
  let people = [];
  try { people = await api('directory'); } catch {}
  let shares = (u.shares || []).map((x) => ({ ...x }));
  const listEl = h('div', { class: 'sharelist' });
  const label = (to) => (to === 'everyone' ? t('share.everyone') : to.slice(5));
  const draw = () => listEl.replaceChildren(...(shares.length ? shares.map((x, i) => h('div', { class: 'row' },
    h('div', { class: 'avatar' }, x.to === 'everyone' ? '★' : x.to.slice(5, 6).toUpperCase()), h('div', { class: 'grow' }, h('b', {}, label(x.to))),
    h('select', { onchange: (e) => { x.role = e.target.value; } }, h('option', { value: 'use', selected: x.role === 'use' }, t('share.canUse')), h('option', { value: 'manage', selected: x.role === 'manage' }, t('share.canManage'))),
    h('button', { type: 'button', class: 'btn sm ghost', title: t('share.stop'), onclick: () => { shares.splice(i, 1); draw(); } }, '×')))
    : [h('p', { class: 'muted small' }, t('share.onlyYou'))]));
  const pick = h('select', {}, h('option', { value: '' }, t('share.addPerson')), h('option', { value: 'everyone' }, t('share.everyone')), people.map((n) => h('option', { value: 'user:' + n }, n)));
  pick.addEventListener('change', () => { if (pick.value && !shares.some((x) => x.to === pick.value)) { shares.push({ to: pick.value, role: 'use' }); draw(); } pick.value = ''; });
  draw();
  dialog(t('share.title', { name: u.name }), [
    h('p', { class: 'muted small' }, t('share.desc')),
    listEl, h('div', { style: 'margin-top:10px' }, pick),
    u.kind === 'uu' && h('p', { class: 'muted small' }, t('share.uuNote')),
  ], { submit: t('common.save'), onSubmit: async () => { await api(`upstreams/${u.id}/shares`, { method: 'PUT', body: { shares } }); toast(t('share.updated')); loadUpstreams(); } });
}

async function removeUpstream(u) { if (!confirm(t('conn.removeConfirm', { name: u.name }))) return; await api(`upstreams/${u.id}`, { method: 'DELETE' }); toast(t('conn.removed', { name: u.name })); loadUpstreams(); }
async function signOutUpstream(u) { if (!confirm(t('conn.signOutConfirm', { name: u.name }))) return; await api(`upstreams/${u.id}/login/logout`, { method: 'POST' }); loadUpstreams(); }

async function qrLogin(u) {
  let stop = false;
  const img = h('img', { class: 'qr', alt: t('qr.alt'), style: 'opacity:.25' });
  const msg = h('p', { class: 'muted' }, t('qr.requesting'));
  dialog(t('qr.title', { name: u.name }), h('div', { class: 'qrwrap' }, img, msg, h('p', { class: 'muted small' }, t('qr.hint'))), { cancel: t('common.close'), onClose: () => { stop = true; } });
  try {
    const { loginId, qrDataUrl } = await api(`upstreams/${u.id}/login/start`, { method: 'POST', body: {} });
    img.src = qrDataUrl; img.style.opacity = 1; msg.textContent = t('qr.waiting');
    while (!stop) {
      await new Promise((r) => setTimeout(r, 2000));
      if (stop) break;
      const r = await api(`upstreams/${u.id}/login/poll`, { method: 'POST', body: { loginId } });
      if (r.status === 'scanned') msg.textContent = t('qr.scanned');
      if (r.status === 'done') { stop = true; $('#dlg').close(); toast(t('qr.done', { name: u.name })); loadUpstreams(); break; }
      if (r.status === 'expired' || r.status === 'error') { msg.textContent = r.message || t('qr.expired'); img.style.opacity = .2; break; }
    }
  } catch (e) { msg.textContent = e.message; }
}

// ---------------- activity: recordings of agent runs, terminals and desktops ----------------
const REC_KINDS = [['', 'act.all'], ['agent', 'act.agents'], ['terminal', 'act.terminals'], ['desktop', 'act.desktops']];
const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };
const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const recIcon = (m) => (m.kind === 'agent' ? 'agent' : m.kind === 'desktop' ? 'monitor' : 'terminal');
let actTimer = null;
async function loadActivity() {
  const el = $('#activity'); if (!el) return;
  clearTimeout(actTimer);
  if (state.recId) return showRecording(el, state.recId);
  const kind = state.actKind || '', q = state.actQuery || '';
  let list;
  try { list = await api(`recordings?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q)}`, { bg: true }); } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  if (state.view !== 'activity' || state.recId) return;
  const pol = state.recPolicy || {};
  const days = new Map();
  for (const m of list) { const d = new Date(m.started).toLocaleDateString(lang(), { weekday: 'short', month: 'short', day: 'numeric' }); if (!days.has(d)) days.set(d, []); days.get(d).push(m); }
  const row = (m) => {
    const who = m.kind === 'agent' ? `${m.agent || t('act.agent')} · ${m.user}` : m.viaAgent ? `${t('act.viaAgent')} · ${m.user}` : m.user;
    const conns = m.kind === 'agent' ? (m.connections || []).map((c) => c.name).join(', ') : m.connection?.name || '';
    const open = () => { state.recId = m.id; renderShell(); loadActivity(); };
    return h('div', { class: 'row actrow', onclick: open, ...pressable(open, m.title) },
      h('div', { class: 'kicon' }, icon(recIcon(m))),
      h('div', { class: 'grow' }, h('b', {}, m.title || '—'),
        h('span', {}, [who, conns, new Date(m.started).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' }), m.ended ? fmtDur(m.ended - m.started) : null].filter(Boolean).join(' · '))),
      h('div', { class: 'actchips' },
        m.live && h('span', { class: 'chip rec' }, '● ' + t('act.live')),
        m.kind === 'agent' && h('span', { class: 'chip' }, t('act.steps', { n: m.tools || 0 })),
        m.approvals > 0 && h('span', { class: 'chip' }, t('act.approved', { n: m.approvals })),
        m.errors > 0 && h('span', { class: 'chip warn' }, t('act.errors', { n: m.errors })),
        m.interrupted && h('span', { class: 'chip warn' }, t('act.interrupted')),
        h('span', { class: 'muted small' }, fmtSize(m.bytes || 0))));
  };
  const off = [!pol.agents && t('act.agents'), !pol.terminals && t('act.terminals'), !pol.desktops && t('act.desktops')].filter(Boolean);
  el.replaceChildren(
    h('div', { class: 'filters' }, REC_KINDS.map(([id, key]) => h('button', { class: 'btn sm' + (kind === id ? ' on' : ''), onclick: () => { state.actKind = id; loadActivity(); } }, t(key)))),
    h('p', { class: 'muted small actnote' }, t('act.policy', { days: pol.retentionDays || 30 }) + (off.length ? ' ' + t('act.off', { list: off.join(', ') }) : '')),
    list.length ? h('div', { class: 'cards' }, [...days].map(([d, items]) => h('div', { class: 'card actday' }, h('div', { class: 'actdate' }, d), items.map(row))))
      : h('div', { class: 'empty' }, h('h3', {}, t('act.emptyTitle')), h('p', {}, t('act.empty'))));
  if (list.some((m) => m.live)) actTimer = setTimeout(() => { if (state.view === 'activity' && !state.recId) loadActivity(); }, 10_000);
}

async function showRecording(el, id) {
  let m; try { m = await api(`recordings/${encodeURIComponent(id)}`); } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const back = h('button', { class: 'btn sm ghost', onclick: () => { state.recId = null; renderShell(); loadActivity(); } }, icon('back'), t('act.back'));
  const del = state.me.role === 'admin' && !m.live && h('button', { class: 'btn sm danger', onclick: async () => { if (!confirm(t('act.deleteConfirm'))) return; try { await api(`recordings/${id}`, { method: 'DELETE' }); state.recId = null; renderShell(); loadActivity(); } catch (e) { toast(e.message, true); } } }, t('common.remove'));
  const meta = [m.kind === 'agent' ? m.agent : null, m.user, m.connection?.name, new Date(m.started).toLocaleString(lang()), m.ended ? fmtDur(m.ended - m.started) : t('act.live')].filter(Boolean).join(' · ');
  const stage = h('div', { class: 'recstage' }, h('div', { class: 'skeleton', style: 'height:200px' }));
  el.replaceChildren(h('div', { class: 'rechead' }, back, h('div', { class: 'grow' }, h('b', {}, m.title), h('span', { class: 'muted small' }, meta)), del), stage);
  if (state.me.publicMode) { stage.replaceChildren(h('p', { class: 'muted' }, t('act.shared'))); return; }
  let res;
  try { res = await fetch(`/api/recordings/${encodeURIComponent(id)}/data`, { cache: 'no-store' }); if (!res.ok) throw new Error((await res.json()).error || res.statusText); }
  catch (e) { stage.replaceChildren(h('p', { class: 'err' }, e.message)); return; }
  if (m.kind === 'agent') return agentTimeline(stage, await res.text(), m);
  if (m.kind === 'terminal') return terminalPlayer(stage, await res.text());
  res.body?.cancel(); // the player streams it itself
  return desktopPlayer(stage, `/api/recordings/${encodeURIComponent(id)}/data`);
}

function agentTimeline(stage, text, m) {
  const ev = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const t0 = ev[0]?.at || m.started;
  const at = (e) => h('span', { class: 'tl-at' }, '+' + fmtDur(e.at - t0));
  const APPROVAL = { user: ['ok', 'act.apUser'], auto: ['warn', 'act.apAuto'], declined: ['bad', 'act.apDeclined'], denied: ['bad', 'act.apDenied'] };
  const items = ev.map((e) => {
    if (e.t === 'prompt') return h('div', { class: 'tl tl-prompt' }, h('div', { class: 'tl-head' }, icon('users'), h('b', {}, t('act.prompt')), at(e)), h('div', { class: 'tl-body' }, e.text));
    if (e.t === 'reply') return h('div', { class: 'tl tl-reply' }, h('div', { class: 'tl-head' }, icon('agent'), h('b', {}, t('act.reply')), at(e)), h('div', { class: 'tl-body' }, md(e.text || '')));
    if (e.t === 'note') return h('div', { class: 'tl tl-note' }, h('div', { class: 'tl-head' }, icon('x'), h('b', {}, e.text), at(e)));
    if (e.t !== 'tool') return null;
    const cmd = e.input && (e.input.command || e.input.path || e.input.url);
    const ap = APPROVAL[e.approval];
    const out = String(e.output ?? '');
    return h('div', { class: 'tl tl-tool' + (e.ok === false ? ' bad' : '') },
      h('div', { class: 'tl-head' }, icon(e.perm === 'exec' ? 'terminal' : e.perm === 'files' ? 'folder' : 'search'), h('b', {}, e.tool), e.connection && h('span', { class: 'chip' }, e.connection.name),
        ap && h('span', { class: 'chip ' + ap[0] }, t(ap[1])), e.ms != null && h('span', { class: 'muted small' }, fmtDur(e.ms)), at(e)),
      cmd && h('div', { class: 'codeline tl-cmd' }, String(cmd)),
      h('details', { class: 'tl-io', open: out.length < 600 && out.length > 0 },
        h('summary', {}, t('act.details')),
        h('div', { class: 'muted small' }, t('act.input')), h('pre', {}, JSON.stringify(e.input ?? {}, null, 2)),
        out && h('div', { class: 'muted small' }, t('act.output')), out && h('pre', {}, out)));
  }).filter(Boolean);
  stage.replaceChildren(h('div', { class: 'recsum' }, h('span', { class: 'chip' }, t('act.steps', { n: m.tools || 0 })), m.approvals > 0 && h('span', { class: 'chip ok' }, t('act.approved', { n: m.approvals })), m.errors > 0 && h('span', { class: 'chip warn' }, t('act.errors', { n: m.errors })),
    (m.connections || []).map((c) => h('span', { class: 'chip' }, c.name))), h('div', { class: 'timeline' }, items.length ? items : h('p', { class: 'muted' }, t('act.noSteps'))));
}

let xtermReady;
function loadXtermForPlayer() {
  const script = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); });
  if (!xtermReady) {
    if (!document.querySelector('link[data-xterm]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/xterm/xterm.css'; l.dataset.xterm = '1'; document.head.append(l); }
    xtermReady = window.Terminal ? Promise.resolve() : script('/vendor/xterm/xterm.js');
  }
  return xtermReady;
}
// asciicast v2 player: play/pause, speed, idle skipping (gaps longer than 1 s are shortened), seek.
async function terminalPlayer(stage, text) {
  const lines = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const head = lines[0] && !Array.isArray(lines[0]) ? lines.shift() : { width: 80, height: 24 };
  const raw = lines.filter((e) => Array.isArray(e) && (e[1] === 'o' || e[1] === 'r'));
  await loadXtermForPlayer();
  const css = getComputedStyle(document.documentElement);
  const term = new window.Terminal({ cols: head.width || 80, rows: head.height || 24, disableStdin: true, convertEol: false, scrollback: 5000, fontFamily: '"Google Sans Code", ui-monospace, monospace', fontSize: 13,
    theme: { background: css.getPropertyValue('--bg').trim() || '#0b0d12', foreground: css.getPropertyValue('--ink').trim() || '#e6e9ef' } });
  const screen = h('div', { class: 'recterm' });
  let skipIdle = true, speed = 1;
  const timeline = () => { let shift = 0, prev = 0; return raw.map(([tm, k, d]) => { if (skipIdle && tm - prev > 1) shift += tm - prev - 1; prev = tm; return [tm - shift, k, d]; }); };
  let evs = timeline(), total = evs.length ? evs[evs.length - 1][0] : 0, pos = 0, idx = 0, playing = false, last = 0, raf = 0;
  const slider = h('input', { type: 'range', min: 0, max: Math.max(1, Math.ceil(total * 10)), value: 0, class: 'recseek', 'aria-label': t('act.seek') });
  const clock = h('span', { class: 'muted small mono' });
  const apply = (e) => { if (e[1] === 'o') term.write(e[2]); else { const [c, r] = String(e[2]).split('x').map(Number); if (c > 0 && r > 0) term.resize(c, r); } };
  const showClock = () => { clock.textContent = `${fmtDur(pos * 1000)} / ${fmtDur(total * 1000)}`; slider.value = String(Math.round(pos * 10)); };
  const seek = (to) => { term.reset(); term.resize(head.width || 80, head.height || 24); idx = 0; pos = Math.max(0, Math.min(total, to)); while (idx < evs.length && evs[idx][0] <= pos) apply(evs[idx++]); showClock(); };
  const tick = (now) => {
    if (!playing) return;
    pos += ((now - last) / 1000) * speed; last = now;
    while (idx < evs.length && evs[idx][0] <= pos) apply(evs[idx++]);
    showClock();
    if (idx >= evs.length) { playing = false; playBtn.replaceChildren(icon('play'), t('act.play')); return; }
    raf = requestAnimationFrame(tick);
  };
  const playBtn = h('button', { class: 'btn sm primary', onclick: () => {
    if (playing) { playing = false; cancelAnimationFrame(raf); playBtn.replaceChildren(icon('play'), t('act.play')); return; }
    if (idx >= evs.length) seek(0);
    playing = true; last = performance.now(); raf = requestAnimationFrame(tick); playBtn.replaceChildren(t('act.pause'));
  } }, icon('play'), t('act.play'));
  slider.addEventListener('input', () => seek(Number(slider.value) / 10));
  const speedSel = h('select', { class: 'recspeed', 'aria-label': t('act.speed'), onchange: (e) => { speed = Number(e.target.value); } }, [1, 2, 4, 8, 16].map((n) => h('option', { value: n }, n + '×')));
  const idleBox = h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { skipIdle = e.target.checked; const p = total ? pos / total : 0; evs = timeline(); total = evs.length ? evs[evs.length - 1][0] : 0; slider.max = String(Math.max(1, Math.ceil(total * 10))); seek(p * total); } }), t('act.skipIdle'));
  const end = h('button', { class: 'btn sm', onclick: () => seek(total) }, t('act.end'));
  stage.replaceChildren(h('div', { class: 'recbar' }, h('div', { class: 'acts' }, playBtn, end), slider, clock, speedSel, idleBox), screen);
  term.open(screen);
  showClock();
  stage._dispose = () => { playing = false; cancelAnimationFrame(raf); term.dispose(); };
}

// RDP/VNC: Apache Guacamole's own recording player.
async function desktopPlayer(stage, url) {
  const { default: Guacamole } = await import('/plugins/guacamole/vendor/guacamole/guacamole-common.js');
  // Streamed through a static tunnel; frames become seekable as they arrive (onload when complete).
  const rec = new Guacamole.SessionRecording(new Guacamole.StaticHTTPTunnel(url, true));
  const display = rec.getDisplay();
  const view = h('div', { class: 'recdesk' }); view.append(display.getElement());
  const slider = h('input', { type: 'range', min: 0, max: 1, value: 0, class: 'recseek', disabled: true, 'aria-label': t('act.seek') });
  const clock = h('span', { class: 'muted small mono' }, t('common.loading'));
  const fit = () => { const w = display.getWidth(), hh = display.getHeight(); if (w && hh) display.scale(Math.min(1, view.clientWidth / w, (innerHeight * 0.7) / hh)); };
  const playBtn = h('button', { class: 'btn sm primary', disabled: true, onclick: () => (rec.isPlaying() ? rec.pause() : rec.play()) }, icon('play'), t('act.play'));
  rec.onload = () => { playBtn.disabled = false; slider.disabled = false; slider.max = String(rec.getDuration()); clock.textContent = `0s / ${fmtDur(rec.getDuration())}`; rec.seek(0, fit); };
  rec.onprogress = (d) => { slider.max = String(d); };
  rec.onplay = () => playBtn.replaceChildren(t('act.pause'));
  rec.onpause = () => playBtn.replaceChildren(icon('play'), t('act.play'));
  rec.onseek = (p) => { slider.value = String(p); clock.textContent = `${fmtDur(p)} / ${fmtDur(rec.getDuration())}`; fit(); };
  rec.onerror = (msg) => { clock.textContent = msg || t('act.failed'); };
  slider.addEventListener('input', () => rec.seek(Number(slider.value)));
  display.onresize = fit;
  stage.replaceChildren(h('div', { class: 'recbar' }, h('div', { class: 'acts' }, playBtn), slider, clock), view);
  rec.connect();
  stage._dispose = () => { try { rec.pause(); rec.disconnect(); } catch {} };
}

// Admin: what is recorded and for how long.
function recordingCard(p) {
  return h('div', { class: 'card', id: 'reccard' }, h('h3', {}, t('rec.title')), h('p', { class: 'desc' }, t('rec.desc')),
    h('form', { onsubmit: async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      try { state.recPolicy = await api('recordings/policy', { method: 'PUT', body: { agents: f.get('agents') === 'on', terminals: f.get('terminals') === 'on', desktops: f.get('desktops') === 'on', retentionDays: Number(f.get('retentionDays')), maxMB: Number(f.get('maxMB')) } }); toast(t('common.saved')); } catch (x) { toast(x.message, true); }
    } },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'agents', checked: p.agents }), t('rec.agents')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'terminals', checked: p.terminals }), t('rec.terminals')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'desktops', checked: p.desktops }), t('rec.desktops')),
      h('div', { class: 'row', style: 'border:0;gap:12px;flex-wrap:wrap' },
        h('label', { class: 'field', style: 'margin:0;max-width:160px' }, t('rec.days'), h('input', { type: 'number', name: 'retentionDays', min: 1, max: 3650, value: p.retentionDays })),
        h('label', { class: 'field', style: 'margin:0;max-width:160px' }, t('rec.maxMB'), h('input', { type: 'number', name: 'maxMB', min: 50, value: p.maxMB }))),
      h('p', { class: 'muted small' }, t('rec.note')),
      h('button', { class: 'btn sm primary', type: 'submit' }, t('common.save'))));
}

// ---------------- command palette (⌘K / Ctrl+K) ----------------
// One search box for everything: resources and each of their actions, open sessions, folders, pages,
// settings tabs and commands. Recently used entries come first (remembered only on your own device).
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const PAL_KEY = MAC ? '⌘K' : 'Ctrl+K';
const RECENT_KEY = 'webdesk.palette.recent';
const recentIds = () => { if (state.me?.publicMode) return []; try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 8); } catch { return []; } };
const remember = (id) => { if (state.me?.publicMode) return; try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 8))); } catch {} };

function paletteItems() {
  const out = [];
  const add = (id, group, ic, label, sub, run, words = '') => out.push({ id, group, ic, label, sub, run, hay: `${label} ${sub || ''} ${words}`.toLowerCase() });
  for (const [key, s] of state.sessions) add('sess:' + key, t('pal.gOpen'), 'play', s.title, t('pal.switchTo'), () => go(key));
  for (const u of state.upstreams) {
    const list = state.devices.get(u.id);
    if (!Array.isArray(list)) continue;
    const k = kindOf(u.kind) || {};
    const all = k.actions || [{ id: 'desktop', label: t('dev.connect'), icon: 'monitor' }];
    for (const d of list) {
      const acts = d.actions ? all.filter((x) => d.actions.includes(x.id)) : all;
      const [, ic, plat] = platformOf(u, d);
      const off = d.online === false ? ' · ' + t('dev.offline') : '';
      acts.forEach((a, i) => add(`dev:${u.id}:${d.id}:${a.id}`, t('pal.gResources'), i ? (P[a.icon] ? a.icon : 'monitor') : ic,
        i ? `${d.name} · ${a.label}` : d.name, `${plat} · ${u.name}${off}`, () => openSession(u, d, a.id), `${u.kind} ${a.id} ${state.org.memos[orgKey(u, d)] || ''}`));
    }
  }
  for (const f of state.org.folders) add('folder:' + f.id, t('pal.gFolders'), 'folder', folderPath(f), t('pal.folder'), () => { state.folder = f.id; state.query = ''; go('devices'); });
  const page = (view, ic, label, extra) => add('page:' + view + (extra || ''), t('pal.gPages'), ic, label, t('pal.page'), () => (extra ? openSettings(extra) : (view === 'devices' && (state.folder = null), go(view))));
  page('devices', 'devices', t('nav.devices'));
  page('connections', 'links', t('nav.connections'));
  page('activity', 'activity', t('nav.activity'));
  for (const [tab, ic] of SET_TABS) page('security', ic, `${t('nav.settings')} › ${t('set.' + tab)}`, tab);
  if (state.me.role === 'admin') page('admin', 'users', t('nav.admin'));
  const cmd = (id, ic, label, run, words) => add('cmd:' + id, t('pal.gCommands'), ic, label, '', run, words);
  cmd('add', 'plus', t('conn.add'), () => { go('connections'); pickKind(); }, 'new connection host server');
  cmd('import', 'folder', t('imp.button'), () => { go('connections'); importSessions(); }, 'termius ssh_config putty');
  cmd('newfolder', 'folder', t('org.newFolder'), () => { go('devices'); newFolder(state.folder); });
  cmd('refresh', 'refresh', t('pal.refresh'), () => loadUpstreams(), 'reload');
  if (state.assistant?.enabled) cmd('chat', 'agent', chat.open ? t('pal.chatClose') : t('pal.chatOpen'), () => toggleChat(), 'claude ai');
  if (!state.me.publicMode) cmd('keys', 'key', t('keys.generate') + ' · ' + t('set.keys'), () => { openSettings('keys'); setTimeout(generateKeyDialog, 50); }, 'ssh ed25519');
  for (const [id] of THEMES) cmd('theme:' + id, 'palette', t('pal.theme', { name: t('theme.' + id) }), async () => { applyTheme(id); try { state.prefs = await api('prefs', { method: 'PUT', body: { theme: id } }); } catch {} }, 'theme appearance dark light');
  if (!state.me.publicMode) cmd('shared', 'users', t('pc.switch'), switchToShared, 'public computer');
  cmd('signout', 'logout', t('me.signOut'), () => logout(false), 'logout');
  return out;
}

// Matching: every query word must appear; words at a word start score higher than mid-word, and a
// plain subsequence (e.g. "bsrv" for "build server") counts as a weak match.
function palScore(hay, q) {
  let score = 0;
  for (const w of q.split(/\s+/).filter(Boolean)) {
    const i = hay.indexOf(w);
    if (i === 0) score += 30; else if (i > 0) score += /[\s·/›:@._-]/.test(hay[i - 1]) ? 20 : 8;
    else { let j = 0; for (const c of hay) if (c === w[j]) j++; if (j < w.length) return -1; score += 2; }
  }
  return score;
}

let palette = null;
function openPalette() {
  if (!state.me || state.me.enrolling) return;
  if (palette) { palette.input.focus(); palette.input.select(); return; }
  const items = paletteItems(), recents = recentIds();
  const input = h('input', { type: 'text', class: 'pal-in', placeholder: t('pal.placeholder'), autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list' });
  const listEl = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' });
  const foot = h('div', { class: 'pal-foot' }, h('span', {}, h('kbd', {}, '↑↓'), ' ', t('pal.move')), h('span', {}, h('kbd', {}, '↵'), ' ', t('pal.run')), h('span', {}, h('kbd', {}, 'Esc'), ' ', t('pal.close')));
  const box = h('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('pal.title') }, h('div', { class: 'pal-top' }, icon('search'), input, h('kbd', {}, PAL_KEY)), listEl, foot);
  const back = h('div', { class: 'pal-back', onpointerdown: (e) => { if (e.target === back) close(); } }, box);
  const prevFocus = document.activeElement;
  let shown = [], active = 0;
  const close = () => { if (!palette) return; back.remove(); palette = null; prevFocus?.focus?.(); };
  const run = (it) => { if (!it) return; remember(it.id); close(); Promise.resolve().then(it.run).catch((e) => toast(e.message, true)); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      const rec = recents.map((id) => items.find((x) => x.id === id)).filter(Boolean).map((x) => ({ ...x, group: t('pal.gRecent') }));
      const seen = new Set(rec.map((x) => x.id));
      shown = [...rec, ...items.filter((x) => !seen.has(x.id) && !x.id.startsWith('cmd:theme:'))].slice(0, 60);
    } else {
      shown = items.map((x, i) => ({ x, s: palScore(x.hay, q) + (recents.includes(x.id) ? 5 : 0) - i / 1e4 })).filter((r) => r.s >= 0).sort((a, b) => b.s - a.s).slice(0, 60).map((r) => r.x);
    }
    active = Math.min(active, Math.max(0, shown.length - 1));
    let group = null;
    listEl.replaceChildren(...(shown.length ? shown.flatMap((it, i) => {
      const head = !q && it.group !== group ? (group = it.group, [h('div', { class: 'pal-group', role: 'presentation' }, it.group)]) : [];
      return [...head, h('div', { class: 'pal-item' + (i === active ? ' on' : ''), id: 'pal-' + i, role: 'option', 'aria-selected': String(i === active),
        onpointermove: () => { if (active !== i) { active = i; mark(); } }, onclick: () => run(it) },
        h('span', { class: 'pal-ic' }, icon(it.ic)), h('span', { class: 'pal-label' }, it.label), it.sub && h('span', { class: 'pal-sub' }, it.sub),
        q && h('span', { class: 'pal-kind' }, it.group))];
    }) : [h('div', { class: 'pal-empty' }, t('pal.none'))]));
    mark();
  };
  const mark = () => {
    listEl.querySelectorAll('.pal-item').forEach((el) => { const on = el.id === 'pal-' + active; el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); });
    input.setAttribute('aria-activedescendant', shown.length ? 'pal-' + active : '');
    $('#pal-' + active)?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { active = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); active = (active - 1 + shown.length) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); active = Math.max(0, Math.min(shown.length - 1, active + (e.key === 'PageDown' ? 8 : -8))); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[active]); }
    else if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); close(); }
    else if (e.key === 'Tab') e.preventDefault();
  });
  document.body.append(back);
  palette = { input, close };
  draw();
  input.focus();
}
// ⌘K / Ctrl+K anywhere outside a remote session (there the remote computer gets the keys);
// ⌘⇧K / Ctrl+Shift+K works inside sessions too.
addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
  if (!state.me || ($('#dlg')?.open && !palette)) return;
  if (activeSession() && !e.shiftKey) return;
  e.preventDefault(); e.stopPropagation();
  if (palette) palette.close(); else openPalette();
}, { capture: true });

// ---------------- themes ----------------
const THEMES = [
  ['system', 'System', '#1c212c', '#f3f5f9', '#22c993'], ['light', 'Light', '#ffffff', '#f3f5f9', '#10a877'], ['dark', 'Dark', '#161a23', '#0b0d12', '#22c993'],
  ['midnight', 'Midnight', '#111a33', '#070b18', '#6c8cff'], ['nord', 'Nord', '#3b4252', '#2e3440', '#88c0d0'], ['paper', 'Paper', '#fbf8f1', '#f6f1e7', '#b5651d'], ['contrast', 'High contrast', '#0a0a0a', '#000000', '#ffd400'],
];
function applyTheme(theme) {
  if (!theme || theme === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = theme;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', bg || '#0b0d12');
}

// ---------------- security ----------------
const when = (ts) => (ts ? new Date(ts).toLocaleDateString(lang(), { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
// ---------------- settings ----------------
// One page, four tabs: who you are (sign-in), how it looks, your SSH keys, and AI/agent access.
const SET_TABS = [['account', 'shield'], ['appearance', 'palette'], ['keys', 'key'], ['ai', 'agent']];
function openSettings(tab) { state.setTab = tab; if (state.view === 'security') loadSecurity(); else go('security'); }
async function loadSecurity() {
  const el = $('#security'); if (!el) return;
  const tab = SET_TABS.some(([x]) => x === state.setTab) ? state.setTab : 'account';
  const tabs = h('div', { class: 'acts settabs', role: 'tablist' }, SET_TABS.map(([id, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), class: 'btn sm' + (id === tab ? ' on' : ''), onclick: () => { state.setTab = id; loadSecurity(); } }, icon(ic), h('span', {}, t('set.' + id)))));
  const body = h('div', { class: 'cards' }, h('div', { class: 'skeleton', style: 'height:120px' }));
  el.replaceChildren(h('div', { class: 'settings' }, tabs, body));
  syncUrl();
  if (tab === 'account') return accountTab(body);
  if (tab === 'appearance') return body.replaceChildren(appearanceCard());
  if (tab === 'keys') return keysTab(body);
  body.replaceChildren(
    h('div', { class: 'card', id: 'asstcard' }, h('h3', {}, t('asst.title')), h('div', { class: 'skeleton', style: 'height:60px' })),
    h('div', { class: 'card', id: 'agentcard' }, h('h3', {}, t('agents.title')), h('div', { class: 'skeleton', style: 'height:60px' })));
  loadAsst(); loadAgents();
}
async function accountTab(body) {
  let a;
  try { a = await api('account'); } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const guard = async (fn) => { try { await fn(); loadSecurity(); } catch (e) { toast(e.data?.reauth ? e.message : e.data?.error || passkeyErr(e), true); } };
  body.replaceChildren(
    !a.fresh && h('div', { class: 'card', style: 'border-color:color-mix(in srgb,var(--warn) 45%,transparent)' }, h('b', {}, t('sec.freshTitle')), h('p', { class: 'desc', style: 'margin:4px 0 0' }, t('sec.freshDesc'))),
    h('div', { class: 'card' }, h('h3', {}, t('sec.passkeys')), h('p', { class: 'desc' }, t('sec.passkeysDesc')),
      a.passkeys.map((k) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, k.name), h('span', {}, t('sec.passkeyMeta', { added: when(k.createdAt), used: when(k.lastUsed) }) + (k.synced ? ' · ' + t('sec.synced') : ''))),
        h('div', { class: 'acts' }, h('button', { class: 'btn ghost iconbtn', title: t('common.remove'), onclick: () => confirm(t('sec.removeConfirm', { name: k.name })) && guard(() => api(`account/passkeys/${encodeURIComponent(k.id)}`, { method: 'DELETE' })) }, icon('trash'))))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', disabled: !passkeysSupported(), onclick: () => guard(async () => { await addPasskey(); toast(t('sec.passkeyAdded')); }) }, icon('plus'), t('passkey.add')))),
    h('div', { class: 'card' }, h('h3', {}, t('sec.google')), h('p', { class: 'desc' }, a.googleAvailable ? t('sec.googleOn') : t('sec.googleOff')),
      a.google.map((g) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('google')), h('div', { class: 'grow' }, h('b', {}, g.email), h('span', {}, t('sec.googleMeta', { linked: when(g.linkedAt), used: when(g.lastUsed) }))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: () => confirm(t('sec.unlinkConfirm', { email: g.email })) && guard(() => api(`account/google/${encodeURIComponent(g.sub)}`, { method: 'DELETE' })) }, t('sec.unlink'))))),
      a.googleAvailable && h('div', { class: 'row' }, h('button', { class: 'btn sm', disabled: !a.fresh, onclick: () => { location.href = '/auth/google?mode=link'; } }, icon('google'), t('google.link')))),
    h('div', { class: 'card' }, h('h3', {}, t('sec.password')), h('p', { class: 'desc' }, t('sec.passwordDesc')),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, a.password ? t('common.on') : t('common.off'))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => setPassword().then((ok) => ok && loadSecurity()) }, a.password ? t('sec.change') : t('sec.setUp')),
          a.password && h('button', { class: 'btn sm danger', onclick: () => confirm(t('sec.pwOffConfirm')) && guard(() => api('account/password', { method: 'DELETE' })) }, t('common.turnOff'))))),
    computerCard(),
    h('div', { class: 'card', id: 'devcard' }, h('h3', {}, t('trust.title')), h('div', { class: 'skeleton', style: 'height:50px' })),
    h('div', { class: 'card' }, h('h3', {}, t('sec.sessions')), h('p', { class: 'desc' }, t('sec.sessionsDesc')),
      h('button', { class: 'btn sm danger', onclick: () => logout(true) }, t('sec.signOutAll'))));
  loadDevices();
}
async function switchToShared() {
  if (!confirm(t('me.switchConfirm'))) return;
  await api('session/mode', { method: 'POST', body: { publicMode: true } }); state.me.publicMode = true;
  for (const x of [...state.sessions.values()]) x.close(); renderShell(); toast(t('me.switched'));
}
function computerCard() {
  const shared = state.me.publicMode;
  return h('div', { class: 'card' }, h('h3', {}, t('pc.title')), h('p', { class: 'desc' }, shared ? t('pc.sharedDesc') : t('pc.ownDesc')),
    h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon(shared ? 'users' : 'laptop')), h('div', { class: 'grow' }, h('b', {}, shared ? t('pc.shared') : t('pc.own'))),
      !shared && h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: switchToShared }, t('pc.switch')))));
}
function appearanceCard() {
  return h('div', { class: 'card' }, h('h3', {}, t('sec.appearance')), h('p', { class: 'desc' }, t('sec.appearanceDesc')),
    h('div', { class: 'themes' }, THEMES.map(([id, label, panel, bg, accent]) => h('button', { type: 'button', class: 'theme' + ((state.prefs?.theme || 'system') === id ? ' on' : ''),
      onclick: async () => { applyTheme(id); state.prefs = await api('prefs', { method: 'PUT', body: { theme: id } }); loadSecurity(); } },
      h('div', { class: 'sw', style: `--sw-accent:${accent}` }, h('i', { style: `background:${id === 'system' ? 'linear-gradient(135deg,#161a23 50%,#ffffff 50%)' : panel}` }), h('i', { style: `background:${id === 'system' ? 'linear-gradient(135deg,#0b0d12 50%,#f3f5f9 50%)' : bg}` })), h('b', {}, t('theme.' + id))))),
    h('label', { class: 'field', style: 'margin:14px 0 0;max-width:260px' }, t('sec.language'),
      h('select', { name: 'lang', onchange: async (e) => { const v = e.target.value; setLang(v); state.prefs = await api('prefs', { method: 'PUT', body: { lang: v } }); renderShell(); loadSecurity(); } },
        LANGS.map(([code, name]) => h('option', { value: code, selected: (state.prefs?.lang || 'auto') === code }, code === 'auto' ? t('lang.auto') : name)))));
}

// SSH keys: the user's own key manager. Private keys never come back to the browser.
const keyType = (k) => `${String(k.type || '').replace(/^ssh-|^ecdsa-sha2-/, '').toUpperCase()}${k.bits ? ' ' + k.bits : ''}`;
const keysUsing = (id) => state.upstreams.filter((u) => u.kind === 'ssh' && u.access === 'owner' && u.config?.keyRef === id);
async function keysTab(body) {
  let keys;
  try { keys = state.sshKeys = await api('plugins/ssh/keys'); } catch (e) { body.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'desc' }, e.message))); return; }
  const shared = state.me.publicMode;
  const row = (k) => {
    const used = keysUsing(k.id);
    return h('div', { class: 'row keyrow' }, h('div', { class: 'kicon' }, icon('key')),
      h('div', { class: 'grow' }, h('b', {}, k.name, k.generated && h('span', { class: 'chip' }, t('keys.madeHere')), k.encrypted && h('span', { class: 'chip' }, t('key.encrypted'))),
        h('span', { class: 'mono' }, `${keyType(k)} · ${k.fingerprint}`),
        h('span', {}, [t('keys.added', { when: when(k.createdAt) }), k.lastUsed ? t('keys.used', { when: when(k.lastUsed) }) : t('keys.neverUsed'),
          used.length ? t('keys.inUse', { n: used.length }) : t('keys.notInUse')].join(' · '))),
      h('div', { class: 'acts' },
        h('button', { class: 'btn ghost iconbtn', title: t('keys.copyPublic'), onclick: () => copy(k.publicKey) }, icon('copy')),
        h('button', { class: 'btn ghost iconbtn', title: t('keys.rename'), onclick: async () => { const n = prompt(t('keys.rename'), k.name); if (n && n.trim() !== k.name) { try { await api('plugins/ssh/keys/rename', { method: 'POST', body: { id: k.id, name: n } }); loadSecurity(); } catch (e) { toast(e.message, true); } } } }, icon('pencil')),
        !shared && h('button', { class: 'btn ghost iconbtn', title: t('common.remove'), onclick: async () => {
          if (!confirm(used.length ? t('keys.removeUsed', { name: k.name, list: used.map((u) => u.name).join(', ') }) : t('keys.removeConfirm', { name: k.name }))) return;
          try { await api('plugins/ssh/keys/delete', { method: 'POST', body: { id: k.id } }); toast(t('keys.removed')); loadSecurity(); } catch (e) { toast(e.message, true); }
        } }, icon('trash'))));
  };
  body.replaceChildren(h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('div', { class: 'grow' }, h('h3', {}, t('keys.title')), h('p', { class: 'desc' }, t('keys.desc'))),
      !shared && h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm primary', onclick: importKeyDialog }, icon('plus'), t('keys.import')), h('button', { type: 'button', class: 'btn sm', onclick: generateKeyDialog }, t('keys.generate')))),
    shared && h('p', { class: 'small warn-text' }, t('keys.sharedPc')),
    keys.length ? h('div', { class: 'keylist' }, keys.map(row)) : h('div', { class: 'keyempty' }, icon('key'), h('p', {}, t('keys.empty')))),
    h('p', { class: 'muted small', style: 'max-width:860px' }, t('keys.footnote')));
}
function importKeyDialog() {
  const nameIn = h('input', { name: 'name', autocomplete: 'off', maxlength: 60, placeholder: t('keys.namePh') });
  const ta = h('textarea', { name: 'privateKey', class: 'keybox', required: true, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-gramm': 'false', placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' });
  const take = async (f) => {
    if (!f) return;
    if (f.size > 16 * 1024) { toast(t('key.tooLarge'), true); return; }
    const text = await f.text();
    if (/^(ssh-|ecdsa-|sk-)\S+ AAAA/.test(text.trim())) { toast(t('key.isPublic'), true); return; }
    ta.value = text; if (!nameIn.value) nameIn.value = f.name.replace(/\.(pem|key|ppk|txt)$/i, '');
  };
  const file = h('input', { type: 'file', hidden: true, accept: '.pem,.key,.ppk,text/plain,application/octet-stream', onchange: () => { take(file.files[0]); file.value = ''; } });
  const drop = h('div', { class: 'keydrop', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); } },
    ta, h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn sm', onclick: () => file.click() }, icon('folder'), t('keys.chooseFile')), h('span', { class: 'muted small droptext' }, t('keys.orDrop'))), file);
  dialog(t('keys.importTitle'), [
    h('label', { class: 'field' }, t('common.name'), nameIn),
    h('div', { class: 'field' }, t('keys.privateKey'), drop),
    h('label', { class: 'field' }, t('keys.passphrase'), h('input', { name: 'passphrase', type: 'password', autocomplete: 'off', placeholder: t('keys.passphrasePh') })),
    h('p', { class: 'muted small' }, t('keys.importHint')),
  ], { submit: t('keys.import'), wide: true, onSubmit: async (fd) => {
    await api('plugins/ssh/keys/import', { method: 'POST', body: { name: fd.get('name'), privateKey: fd.get('privateKey'), passphrase: fd.get('passphrase') } });
    toast(t('keys.imported')); loadSecurity();
  } });
}
function generateKeyDialog(after) {
  dialog(t('keys.generateTitle'), [
    h('label', { class: 'field' }, t('common.name'), h('input', { name: 'name', autocomplete: 'off', maxlength: 60, placeholder: t('keys.namePh'), required: true })),
    h('p', { class: 'muted small' }, t('keys.generateHint')),
  ], { submit: t('keys.generate'), onSubmit: async (fd) => {
    const k = await api('plugins/ssh/keys/generate', { method: 'POST', body: { name: fd.get('name') } });
    if (state.view === 'security') loadSecurity();
    setTimeout(() => { showPublicKey(k.publicKey, k); if (typeof after === 'function') after(k); }, 0);
  } });
}

async function loadDevices() {
  const card = $('#devcard'); if (!card) return;
  let list; try { list = await api('devices'); } catch (e) { card.replaceChildren(h('h3', {}, t('trust.title')), h('p', { class: 'desc' }, e.message)); return; }
  const when = (x) => new Date(x).toLocaleDateString(lang());
  card.replaceChildren(h('h3', {}, t('trust.title')), h('p', { class: 'desc' }, t('trust.desc')),
    ...(list.length ? list.map((d) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('laptop')),
      h('div', { class: 'grow' }, h('b', {}, d.label, d.current && ' ', d.current && h('span', { class: 'chip ok' }, t('trust.this'))), h('span', {}, t('trust.meta', { added: when(d.created), used: when(d.lastUsed), until: when(d.expires) }))),
      h('div', { class: 'racts always' }, h('button', { class: 'icon-act danger', title: t('trust.forget'), onclick: async () => { if (!confirm(t('trust.forgetConfirm', { name: d.label }))) return; await api(`devices/${d.id}`, { method: 'DELETE' }); loadDevices(); } }, icon('trash')))))
      : [h('p', { class: 'muted small' }, t('trust.none'))]));
}

// Per-user assistant source: gateway key, own API key / API server, or own Claude Code / Codex login.
async function loadAsst() {
  const card = $('#asstcard'); if (!card) return;
  let a; try { a = await api('assistant/me'); } catch (e) { card.replaceChildren(h('h3', {}, t('asst.title')), h('p', { class: 'desc' }, e.message)); return; }
  const opts = [['gateway', t('asst.p.gateway')], ['apikey', t('asst.p.apikey')], ['claude-cli', t('asst.p.claude')], ['codex-cli', t('asst.p.codex')]];
  const sel = h('select', { name: 'provider' }, opts.map(([v, l]) => h('option', { value: v, selected: a.provider === v, disabled: v === 'gateway' && !a.gatewayAvailable }, l)));
  const keyBox = h('div', {},
    h('label', { class: 'field' }, t('asst.apiKey'), h('input', { name: 'apiKey', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: a.keySet ? t('chat.keySaved') : 'sk-ant-…' })),
    h('label', { class: 'field' }, t('asst.baseUrl'), h('input', { name: 'baseURL', type: 'url', value: a.baseURL, placeholder: 'https://api.anthropic.com', autocomplete: 'off', spellcheck: 'false' })),
    a.keySet && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'clearKey' }), t('asst.clearKey')));
  const cliBox = h('div', {},
    a.workspaces.length ? h('label', { class: 'field' }, t('asst.workspace'), h('select', { name: 'workspace' }, a.workspaces.map((w) => h('option', { value: w.id, selected: a.workspace === w.id }, w.name))))
      : h('p', { class: 'muted small' }, t('asst.noWorkspace')),
    h('p', { class: 'muted small' }, t('asst.cliHint')));
  const modelBox = h('label', { class: 'field' }, t('asst.model'), h('input', { name: 'model', value: a.model, placeholder: 'claude-opus-5-5', autocomplete: 'off', spellcheck: 'false' }));
  const sync = () => { keyBox.hidden = sel.value !== 'apikey'; cliBox.hidden = !sel.value.endsWith('-cli'); modelBox.hidden = sel.value.endsWith('-cli'); };
  sel.addEventListener('change', sync); sync();
  const subs = h('div', { class: 'subs' }, h('div', { class: 'skeleton', style: 'height:96px' }));
  loadSubs(subs);
  card.replaceChildren(h('h3', {}, t('asst.title')), h('p', { class: 'desc' }, t('asst.desc')),
    h('div', { class: 'sublabel' }, t('sub.title')), subs,
    h('details', { class: 'asst-more', open: !['claude-cli', 'codex-cli'].includes(a.provider) && a.provider !== 'gateway' }, h('summary', {}, t('sub.other')),
    h('form', { autocomplete: 'off', onsubmit: async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      try {
        await api('assistant/me', { method: 'PUT', body: { provider: f.get('provider'), apiKey: f.get('apiKey') || '', baseURL: f.get('baseURL') || '', model: f.get('model') || '', workspace: f.get('workspace') || '', clearKey: f.get('clearKey') === 'on' } });
        state.assistant = await api('assistant'); chat.ws?.close(); toast(t('common.saved')); renderShell(); go('security');
      } catch (x) { toast(x.message, true); }
    } },
      h('label', { class: 'field' }, t('asst.provider'), sel), keyBox, cliBox, modelBox,
      h('button', { class: 'btn primary sm', type: 'submit', disabled: state.me.publicMode, title: state.me.publicMode ? t('asst.shared') : '' }, t('common.save')),
      state.me.publicMode && h('p', { class: 'muted small' }, t('asst.shared')))));
}
// Subscriptions: the chat runs Claude Code (Claude Pro/Max) or Codex (ChatGPT) signed in with the
// user's own account, in a private workspace the gateway creates for it.
async function loadSubs(box) {
  let st; try { st = await api('assistant/subscription'); } catch (e) { box.replaceChildren(h('p', { class: 'muted small' }, e.message)); return; }
  if (st.unavailable) { box.replaceChildren(h('p', { class: 'muted small' }, st.unavailable)); return; }
  const shared = state.me.publicMode;
  const act = async (agent, action) => {
    try {
      const r = await api('assistant/subscription', { method: 'POST', body: { agent, action } });
      state.assistant = await api('assistant'); chat.ws?.close();
      return r;
    } catch (e) { toast(e.message, true); return null; }
  };
  const signIn = async (agent) => {
    const r = await act(agent, 'use'); if (!r) return;
    await loadUpstreams();
    const u = state.upstreams.find((x) => x.id === r.workspace.id);
    if (!u) return toast(t('sub.notFound'), true);
    toast(t('sub.followSteps'));
    openSession(u, { id: 'main', name: r.workspace.name }, 'login');
  };
  const row = (agent, title, plan) => {
    const s = st[agent];
    const chip = s.active && s.signedIn ? h('span', { class: 'chip ok' }, t('sub.inUse')) : s.signedIn ? h('span', { class: 'chip' }, t('sub.signedIn')) : h('span', { class: 'chip' }, t('sub.notSignedIn'));
    return h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('agent')),
      h('div', { class: 'grow' }, h('b', {}, title, ' ', chip), h('span', {}, plan)),
      !shared && h('div', { class: 'acts' },
        !s.signedIn && h('button', { class: 'btn sm primary', onclick: () => signIn(agent) }, t('sub.signIn')),
        s.signedIn && !s.active && h('button', { class: 'btn sm primary', onclick: async () => { if (await act(agent, 'use')) { toast(t('sub.nowUsing', { name: title })); renderShell(); loadSecurity(); } } }, t('sub.use')),
        s.signedIn && h('button', { class: 'btn sm', onclick: () => signIn(agent) }, t('sub.reSignIn')),
        s.signedIn && h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(t('sub.signOutConfirm', { name: title })) && await act(agent, 'signout')) { renderShell(); loadSecurity(); } } }, t('sub.signOut'))));
  };
  box.replaceChildren(
    row('claude', 'Claude', t('sub.claudePlan')),
    row('codex', 'ChatGPT · Codex', t('sub.codexPlan')),
    h('div', { class: 'row' }, h('p', { class: 'muted small', style: 'margin:0;flex:1' }, shared ? t('asst.shared') : t('sub.hint')),
      h('button', { class: 'btn sm ghost', onclick: () => loadSubs(box) }, icon('refresh'), t('sub.check'))));
}

async function loadAgents() {
  const card = $('#agentcard'); if (!card) return;
  let data, log;
  try { [data, log] = await Promise.all([api('agents/tokens'), api('agents/audit')]); } catch (e) { card.replaceChildren(h('h3', {}, t('agents.title')), h('p', { class: 'desc' }, e.message)); return; }
  const names = new Map(state.upstreams.map((u) => [u.id, u.name]));
  const endpoint = `${location.origin}/mcp`;
  const ago = (ts) => (ts ? new Date(ts).toLocaleString(lang()) : t('agents.never'));
  card.replaceChildren(...[h('h3', {}, t('agents.title')),
    h('p', { class: 'desc' }, t('agents.desc')),
    h('div', { class: 'codeline' }, endpoint),
    data.tokens.map((tk) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('agent')),
      h('div', { class: 'grow' }, h('b', {}, tk.name, ' ', tk.expired && h('span', { class: 'chip warn' }, t('agents.expired'))),
        h('span', {}, [tk.perms.join(' · '), tk.connections.map((id) => names.get(id) || t('agents.removed')).join(', ') || t('agents.noConns'), t('agents.lastUsed', { when: ago(tk.lastUsed) }), t('agents.expires', { date: new Date(tk.expires).toLocaleDateString(lang()) })].join(' · '))),
      h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(t('agents.revokeConfirm', { name: tk.name }))) { await api(`agents/tokens/${tk.id}`, { method: 'DELETE' }); loadAgents(); } } }, t('agents.revoke'))))),
    h('div', { class: 'row' }, h('button', { class: 'btn sm primary', disabled: state.me.publicMode, title: state.me.publicMode ? t('agents.ownDevice') : '', onclick: () => newToken(data.perms) }, icon('plus'), t('agents.new')),
      state.me.publicMode && h('span', { class: 'muted small' }, t('agents.notShared'))),
    log.length > 0 && h('div', { class: 'audit' }, h('h3', { style: 'margin-top:14px;font-size:13px' }, t('agents.activity')),
      log.slice(0, 25).map((e) => h('div', { class: 'row' }, h('span', { class: e.ok ? 'ok' : 'bad' }, e.ok ? '✓' : '✕'),
        h('div', { class: 'grow' }, h('b', { class: 'mono' }, e.tool), h('span', {}, [e.detail, e.connection && (names.get(e.connection) || e.connection), e.owner && e.owner !== state.me.user && t('agents.owner', { owner: e.owner })].filter(Boolean).join(' · '))),
        h('span', { class: 'muted' }, new Date(e.at).toLocaleTimeString(lang())))))].flat().filter(Boolean));
}

function newToken(perms) {
  const eligible = state.upstreams.filter((u) => (kindOf(u.kind) || {}).kind);
  dialog(t('agents.new'), [
    h('label', { class: 'field' }, t('common.name'), h('input', { name: 'name', required: true, placeholder: t('agents.namePh'), autocomplete: 'off' })),
    h('div', { class: 'field' }, t('agents.conns'), h('div', { class: 'checks' }, eligible.length ? eligible.map((u) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'c', value: u.id }), `${u.name} `, h('span', { class: 'muted small' }, `${kindOf(u.kind)?.label || u.kind}${u.access !== 'owner' ? ' · ' + t('conn.sharedBy', { owner: u.owner }) : ''}`))) : h('span', { class: 'muted small' }, t('agents.noConnsYet')))),
    h('div', { class: 'field' }, t('agents.perms'), h('div', { class: 'checks' }, Object.entries(perms).map(([k, d]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'p', value: k, checked: k === 'read' }), h('b', {}, k), ' ', h('span', { class: 'muted small' }, d))))),
    h('label', { class: 'field' }, t('agents.days'), h('input', { name: 'days', type: 'number', min: '1', max: '365', value: '30' })),
    h('p', { class: 'muted small' }, t('agents.sshNote')),
  ], { submit: t('common.create'), onSubmit: async (fd) => {
    const tk = await api('agents/tokens', { method: 'POST', body: { name: fd.get('name'), connections: fd.getAll('c'), perms: fd.getAll('p'), days: fd.get('days') } });
    const cmd = `claude mcp add --transport http webdesk ${location.origin}/mcp --header "Authorization: Bearer ${tk.token}"`;
    setTimeout(() => dialog(t('agents.created'), [
      h('p', { class: 'muted' }, t('agents.copyNow')),
      h('div', { class: 'tokbox' }, h('b', {}, t('agents.token')), h('code', {}, tk.token), h('b', {}, 'Claude Code'), h('code', {}, cmd),
        h('b', {}, t('agents.anyClient')), h('code', {}, `URL ${location.origin}/mcp · header Authorization: Bearer ${tk.token}`)),
      h('div', { class: 'acts', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn sm', onclick: () => copy(tk.token) }, t('agents.copyToken')), h('button', { type: 'button', class: 'btn sm', onclick: () => copy(cmd) }, t('agents.copyCmd'))),
    ], { cancel: t('common.done'), onClose: () => loadAgents() }), 0);
  } });
}

// ---------------- admin ----------------
// Updates: the host updater builds a newer version of the configured repository and restarts.
function updatesBody(u) {
  const refresh = async () => { const el = $('#updates'); if (el) { try { el.replaceChildren(...updatesBody(await api('admin/updates', { bg: true }))); } catch { /* restarting */ } } };
  const busy = ['queued', 'running'].includes(u.state);
  if (busy) setTimeout(async () => { try { await refresh(); } catch {} }, 3000);
  if (u.state === 'done' && u.current && u.message && !u.message.includes(u.current)) setTimeout(() => location.reload(), 1500); // new version is up
  if (!u.enabled) return [h('h3', {}, t('upd.title')), h('p', { class: 'desc' }, t('upd.off', { v: u.current }))];
  return [h('h3', {}, t('upd.title')),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, t('upd.running', { v: u.current })),
      h('span', {}, u.latest ? (u.upToDate ? t('upd.upToDate') : t('upd.available', { v: u.latest, n: u.changes.length })) : t('upd.unknown'), u.checked ? ' · ' + t('upd.checked', { when: new Date(u.checked).toLocaleString(lang()) }) : '')),
      h('div', { class: 'racts always' }, !busy && u.latest && !u.upToDate && h('button', { class: 'btn sm primary', onclick: async () => {
        if (!confirm(t('upd.confirm', { v: u.latest }))) return;
        try { $('#updates').replaceChildren(...updatesBody(await api('admin/updates', { method: 'POST', body: { ref: 'latest' } }))); } catch (e) { toast(e.message, true); }
      } }, t('upd.go')), busy && h('span', { class: 'chip warn' }, t('upd.busy')))),
    (u.state === 'error' || u.state === 'done' || busy) && u.message && h('p', { class: 'small ' + (u.state === 'error' ? 'err' : 'muted') }, u.message),
    !u.upToDate && u.changes.length > 0 && h('details', {}, h('summary', {}, t('upd.changes', { n: u.changes.length })), h('div', { class: 'audit' }, u.changes.map((c) => h('div', { class: 'row' }, h('span', { class: 'mono muted' }, c.id), h('div', { class: 'grow' }, h('span', {}, c.subject)))))),
    busy && u.log.length > 0 && h('pre', { class: 'codeline', style: 'max-height:140px;overflow:auto;white-space:pre-wrap' }, u.log.join('\n')),
    h('p', { class: 'muted small' }, t('upd.note'))];
}

// Add-ons: agent CLIs and Chromium are downloaded on first use, or here.
function addonsBody(ad) {
  if (ad.items.some((x) => x.busy)) setTimeout(async () => { const el = $('#addons'); if (el) { try { el.replaceChildren(...addonsBody(await api('admin/addons', { bg: true }))); } catch {} } }, 2000);
  const act = async (id, what) => { await api(`admin/addons/${id}/${what}`, { method: 'POST', body: {} }); $('#addons').replaceChildren(...addonsBody(await api('admin/addons'))); };
  return [h('h3', {}, t('addons.title')), h('p', { class: 'desc' }, t('addons.desc')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ad.autoInstall, onchange: async (e) => { await api('admin/addons', { method: 'PUT', body: { autoInstall: e.target.checked } }); } }), t('addons.auto')),
    ...ad.items.map((x) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon(x.id === 'chromium' ? 'monitor' : 'agent')),
      h('div', { class: 'grow' }, h('b', {}, x.label), h('span', {}, x.busy ? (x.log.slice(-1)[0] || t('addons.working')) : x.error ? x.error : x.system ? t('addons.system') : x.installed ? t('addons.installed') : t('addons.notInstalled', { size: x.size }))),
      h('div', { class: 'racts always' }, x.busy ? h('span', { class: 'chip' }, t('addons.working'))
        : x.system ? null
        : x.installed ? h('button', { class: 'icon-act danger', title: t('common.remove'), onclick: () => confirm(t('addons.removeConfirm', { name: x.label })) && act(x.id, 'remove') }, icon('trash'))
        : h('button', { class: 'btn sm', onclick: () => act(x.id, 'install') }, t('addons.install')))))];
}

async function loadAdmin() {
  const el = $('#admin'); if (!el) return;
  let users, st, pls, ai, ad, up;
  let rp;
  try { [users, st, pls, ai, ad, up, rp] = await Promise.all([api('admin/users'), api('admin/settings'), api('admin/plugins'), api('admin/assistant'), api('admin/addons'), api('admin/updates'), api('recordings/policy')]); } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const methods = (m) => [m.passkeys && (m.passkeys > 1 ? t('admin.passkeysMany', { n: m.passkeys }) : t('admin.passkeysOne', { n: m.passkeys })), m.google && 'Google', m.password && t('admin.password')].filter(Boolean).join(' · ') || t('admin.noMethod');
  el.replaceChildren(h('div', { class: 'cards' },
    h('div', { class: 'card' }, h('h3', {}, t('admin.users')), h('p', { class: 'desc' }, t('admin.usersDesc')),
      users.map((u) => h('div', { class: 'row' }, h('div', { class: 'avatar' }, u.name.slice(0, 1).toUpperCase()), h('div', { class: 'grow' }, h('b', {}, u.name, ' ', u.role === 'admin' && h('span', { class: 'chip' }, t('admin.admin'))), h('span', {}, methods(u.methods))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', title: t('admin.recoveryTitle'), onclick: () => invite(u.name, u.role, true) }, t('admin.recovery')),
          u.name !== state.me.user && h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(t('admin.removeConfirm', { name: u.name }))) { await api(`admin/users/${encodeURIComponent(u.name)}`, { method: 'DELETE' }); loadAdmin(); } } }, t('common.remove'))))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', onclick: () => invite() }, icon('plus'), t('admin.invite')))),
    h('div', { class: 'card' }, h('h3', {}, t('admin.google')), h('p', { class: 'desc' }, t('admin.googleDesc')),
      h('div', { class: 'linkbox' }, h('input', { readonly: true, value: st.redirectUri }), h('button', { class: 'btn sm', onclick: () => copy(st.redirectUri) }, t('common.copy'))),
      st.googleFromEnv ? h('p', { class: 'desc', style: 'margin-top:12px' }, t('admin.googleEnv')) :
        h('form', { onsubmit: async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('admin/settings', { method: 'PUT', body: { googleClientId: f.get('id'), googleClientSecret: f.get('secret') } }); toast(t('admin.googleSaved')); state.methods.google = !!f.get('id'); loadAdmin(); } catch (x) { toast(x.message, true); } } },
          h('label', { class: 'field' }, t('admin.clientId'), h('input', { name: 'id', value: st.googleClientId, autocomplete: 'off', spellcheck: 'false' })),
          h('label', { class: 'field' }, t('admin.clientSecret'), h('input', { name: 'secret', type: 'password', placeholder: st.googleSecretSet ? t('admin.secretSaved') : '', autocomplete: 'off' })),
          h('button', { class: 'btn primary sm', type: 'submit' }, t('common.save')))),
    h('div', { class: 'card' }, h('h3', {}, t('chat.adminTitle')), h('p', { class: 'desc' }, t('chat.adminDesc')),
      h('form', { onsubmit: async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('admin/assistant', { method: 'PUT', body: { enabled: f.get('enabled') === 'on', model: f.get('model'), effort: f.get('effort'), apiKey: f.get('key'), baseURL: f.get('baseURL') || '' } }); state.assistant = await api('assistant'); toast(t('common.saved')); renderShell(); loadAdmin(); } catch (x) { toast(x.message, true); } } },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'enabled', checked: ai.enabled || !ai.configured }), t('chat.enable')),
        h('label', { class: 'field' }, t('asst.baseUrl'), h('input', { name: 'baseURL', type: 'url', value: ai.baseURL || '', placeholder: 'https://api.anthropic.com', autocomplete: 'off' })),
        h('label', { class: 'field' }, t('chat.apiKey'), h('input', { name: 'key', type: 'password', autocomplete: 'off', placeholder: ai.configured ? (ai.keyFromEnv ? t('chat.keyEnv') : t('chat.keySaved')) : 'sk-ant-…' })),
        h('div', { class: 'two' },
          h('label', { class: 'field' }, t('chat.model'), h('select', { name: 'model' }, ai.models.map((m) => h('option', { value: m, selected: m === ai.model }, m)))),
          h('label', { class: 'field' }, t('chat.effort'), h('select', { name: 'effort' }, ai.efforts.map((x) => h('option', { value: x, selected: x === ai.effort }, x))))),
        h('button', { class: 'btn primary sm', type: 'submit' }, t('common.save')))),
    recordingCard(rp),
    h('div', { class: 'card', id: 'updates' }, updatesBody(up)),
    h('div', { class: 'card', id: 'addons' }, addonsBody(ad)),
    h('div', { class: 'card' }, h('h3', {}, t('admin.plugins')), h('p', { class: 'desc' }, t('admin.pluginsDesc')),
      pls.map((p) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('plug')),
        h('div', { class: 'grow' }, h('b', {}, p.name, ' ', h('span', { class: 'muted small' }, p.version), ' ', !p.builtin && h('span', { class: 'chip' }, t('admin.external')), p.error && h('span', { class: 'chip warn' }, t('admin.failed'))),
          h('span', {}, p.error || [p.description, p.protocols.length && t('admin.protocols', { list: p.protocols.join(', ') }), p.license].filter(Boolean).join(' · '))),
        h('div', { class: 'acts' },
          p.settings && h('button', { class: 'btn sm', onclick: () => pluginSettings(p) }, t('admin.settings')),
          !p.error && h('button', { class: 'btn sm' + (p.enabled ? ' danger' : ''), onclick: async () => { await api(`admin/plugins/${p.id}`, { method: 'PUT', body: { enabled: !p.enabled } }); state.kinds = await api('kinds'); loadAdmin(); } }, p.enabled ? t('common.turnOff') : t('common.turnOn'))))))));
}
function pluginSettings(p) {
  dialog(t('admin.pluginSettings', { name: p.name }), p.settings.map((f) => fieldInput(f, p.values?.[f.key], p.secretsSet.includes(f.key))),
    { onSubmit: async (fd) => { const values = {}; for (const f of p.settings) values[f.key] = f.type === 'checkbox' ? fd.get('f_' + f.key) === 'on' : fd.get('f_' + f.key) ?? ''; await api(`admin/plugins/${p.id}`, { method: 'PUT', body: { values } }); toast(t('common.saved')); loadAdmin(); } });
}
function invite(name = '', role = 'user', recover = false) {
  dialog(recover ? t('admin.recoveryFor', { name }) : t('admin.inviteTitle'), [
    h('label', { class: 'field' }, t('admin.userName'), h('input', { name: 'name', value: name, required: true, readonly: recover, autocomplete: 'off', spellcheck: 'false', placeholder: t('admin.userPh') })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'admin', checked: role === 'admin' }), t('admin.adminCheck')),
  ], { submit: t('admin.createLink'), onSubmit: async (fd) => {
    const r = await api('admin/users', { method: 'POST', body: { name: fd.get('name'), role: fd.get('admin') === 'on' ? 'admin' : 'user', recover } });
    setTimeout(() => dialog(t('admin.inviteLink'), [h('p', { class: 'muted' }, t('admin.sendThis', { name: fd.get('name'), hours: r.expiresInHours })),
      h('div', { class: 'linkbox' }, h('input', { readonly: true, value: r.link }), h('button', { type: 'button', class: 'btn sm', onclick: () => copy(r.link) }, t('common.copy')))], { cancel: t('common.done') }), 0);
    loadAdmin();
  } });
}
function copy(text) { navigator.clipboard?.writeText(text).then(() => toast(t('common.copied')), () => toast(t('common.copyFailed'), true)); }

// ---------------- sessions ----------------
// Is this kind of session recorded right now (admin policy)? Shown as ● REC in the session bar.
function recordedNow(u, mode) {
  const p = state.recPolicy; if (!p) return false;
  if (u.kind === 'rdp' || u.kind === 'vnc') return p.desktops;
  if (u.kind === 'workspace') return p.terminals && mode !== 'login';
  if (u.kind === 'ssh') return p.terminals && ['terminal', 'agent', ''].includes(mode);
  return false;
}
async function openSession(u, d, mode = '') {
  const key = `s:${u.id}:${d.id}:${mode}`;
  if (state.sessions.has(key)) return go(key);
  const stage = h('div', { class: 'stage' });
  const ovText = h('div', {}, t('sess.connecting', { name: d.name }));
  const overlay = h('div', { class: 'overlay' }, h('div', {}, h('div', { class: 'spin' }), ovText, h('div', { class: 'muted small', style: 'margin-top:6px' }, t('sess.via', { name: u.name }))));
  const stat = h('span', { class: 'stat' });
  const btn = (ic, label, title, fn, cls = '') => h('button', { title, onclick: fn, class: cls }, icon(ic), label && h('span', {}, label));
  const cadBtn = btn('cad', '', t('sess.cad'), () => handle?.ctrlAltDel?.());
  const kbd = softKeyboard(() => handle);
  const kbdBtn = btn('keyboard', '', t('sess.keyboard'), () => kbd.toggle());
  kbdBtn.hidden = true;
  const capsule = h('div', { class: 'capsule tucked' },
    btn('back', '', t('sess.back'), () => go('devices')),
    h('span', { class: 'sep' }), stat,
    recordedNow(u, mode) && h('span', { class: 'recdot', title: t('act.recordedHint') }, '● REC'),
    cadBtn, kbdBtn,
    btn('expand', '', t('sess.fullscreen'), () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())),
    h('span', { class: 'sep' }),
    btn('x', t('sess.end'), t('sess.disconnect'), () => sess.close(), 'end'));
  const el = h('section', { class: 'session' + (mode && mode !== 'desktop' ? ' term' : '') + (mode === 'files' ? ' files' : '') }, stage, overlay, capsule, kbd.el);
  let handle = null, statTimer = null, snapTimer = null;
  // Remote desktops: keep a small snapshot of the screen for the device card (every minute and on close).
  const takeSnapshot = () => { if (mode && mode !== 'desktop') return; const img = snapshotOf(handle, stage); if (img) { state.thumbs[orgKey(u, d)] = { at: Date.now(), image: img }; api(`thumbs/${u.id}/${encodeURIComponent(d.id)}`, { method: 'POST', body: { image: img }, bg: true }).catch(() => {}); } };
  const sess = {
    el, title: mode && mode !== 'desktop' ? `${d.name} · ${(kindOf(u.kind)?.actions || []).find((x) => x.id === mode)?.label.toLowerCase() || mode}` : d.name, mode,
    focus() { handle?.focus?.(); },
    close() {
      clearInterval(statTimer); clearInterval(snapTimer); takeSnapshot(); kbd.dispose();
      try { handle?.dispose(); } catch {}
      handle = null; el.remove(); state.sessions.delete(key);
      if (state.view === key) state.view = 'devices';
      if (state.me) renderShell();
    },
  };
  state.sessions.set(key, sess);
  go(key);
  setTimeout(() => capsule.classList.add('tucked'), 2500);
  capsule.classList.remove('tucked');
  try {
    const { viewer, viewerConfig, upstream } = await api(`upstreams/${u.id}/devices/${encodeURIComponent(d.id)}/viewer${mode ? '?mode=' + mode : ''}`);
    const mod = await import(viewer); // a URL under /plugins/<id>/
    const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/session/${u.id}/${encodeURIComponent(d.id)}`;
    snapTimer = setInterval(takeSnapshot, 60_000); setTimeout(takeSnapshot, 8000);
    handle = await mod.mount(stage, { upstream, device: d, viewerConfig, wsUrl, publicMode: state.me.publicMode,
      onStatus: (s) => { overlay.hidden = !s; ovText.textContent = s || ''; },
      onClose: (why) => { overlay.hidden = false; overlay.classList.add('failed'); ovText.textContent = why || t('sess.disconnected'); if (!overlay.querySelector('.btn')) overlay.firstChild.append(h('button', { class: 'btn', onclick: () => sess.close() }, t('common.close'))); } });
    cadBtn.hidden = !handle?.ctrlAltDel;
    kbdBtn.hidden = !(matchMedia('(pointer: coarse)').matches && (handle?.typeText || handle?.keyTarget));
    if (handle?.stats) {
      let lastBytes = 0, lastT = 0;
      statTimer = setInterval(async () => {
        const s = await handle?.stats?.().catch(() => null);
        if (!s) return;
        const now = performance.now(); const mbps = lastT ? ((s.bytes - lastBytes) * 8 / ((now - lastT) / 1000) / 1e6) : 0; lastBytes = s.bytes; lastT = now;
        stat.replaceChildren(s.route ? h('b', {}, s.route) : '', s.rttMs != null ? ` ${s.rttMs} ms` : '', s.fps != null ? ` · ${Math.round(s.fps)} fps` : '', mbps ? ` · ${mbps.toFixed(1)} Mb/s` : '', s.width ? ` · ${s.width}×${s.height}` : '');
      }, 1000);
    } else stat.textContent = kindOf(u.kind)?.label || '';
  } catch (e) { overlay.classList.add('failed'); ovText.textContent = t('sess.failed', { msg: e.message }); }
}

// ---------------- assistant chat ----------------
const chat = { open: false, ws: null, items: [], busy: false, exec: true, files: true, autoApprove: false, el: null, list: null };
function toggleChat() { chat.open = !chat.open; if (chat.open) ensureChatSocket(); renderShell(); }
function ensureChatSocket() {
  if (chat.ws && chat.ws.readyState <= 1) return;
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/assistant`);
  chat.ws = ws;
  let cur = null; // the assistant message being streamed
  const bubble = () => { if (!cur) { cur = { role: 'assistant', text: '', thinking: '' }; chat.items.push(cur); } return cur; };
  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'text') { bubble().text += m.d; }
    else if (m.t === 'thinking') { bubble().thinking += m.d; }
    else if (m.t === 'tool') { cur = null; chat.items.push({ role: 'tool', id: m.id, name: m.name, input: m.input, needsApproval: m.needsApproval, state: m.needsApproval ? 'ask' : 'run' }); }
    else if (m.t === 'tool_result') { const it = chat.items.find((x) => x.id === m.id); if (it) { it.state = m.isError ? 'err' : 'ok'; it.result = m.text; } }
    else if (m.t === 'ui_call') { const r = await runUiTool(m.name, m.input); ws.send(JSON.stringify({ t: 'ui_result', id: m.id, result: r })); }
    else if (m.t === 'notice' || m.t === 'error') { cur = null; chat.items.push({ role: 'notice', text: m.message, bad: m.t === 'error' }); }
    else if (m.t === 'done') { cur = null; chat.busy = false; }
    drawChat();
  };
  ws.onclose = () => { chat.busy = false; chat.ws = null; drawChat(); };
}
async function runUiTool(name, input) {
  if (name === 'show_view') { if (input.view === 'activity') state.recId = null; go(input.view === 'devices' ? 'devices' : input.view); return `Showing ${input.view}.`; }
  if (name === 'open_session') {
    const u = state.upstreams.find((x) => x.id === input.connection || x.name === input.connection);
    if (!u) return 'No such connection in this browser.';
    let list = state.devices.get(u.id); if (!Array.isArray(list)) { try { list = await api(`upstreams/${u.id}/devices`); state.devices.set(u.id, list); } catch (e) { return e.message; } }
    const d = list.find((x) => x.id === input.device || x.name === input.device);
    if (!d) return 'No such device.';
    openSession(u, d, input.action || ''); return `Opened ${d.name} (${input.action || 'default'}) in the user's tab.`;
  }
  return 'Unknown UI tool.';
}
function sendChat(text) {
  if (!text.trim() || chat.busy) return;
  ensureChatSocket();
  chat.items.push({ role: 'user', text });
  chat.busy = true;
  const go2 = () => chat.ws.send(JSON.stringify({ t: 'send', text, scope: { connections: null, exec: chat.exec, files: chat.files, autoApprove: chat.autoApprove } }));
  if (chat.ws.readyState === 1) go2(); else chat.ws.addEventListener('open', go2, { once: true });
  drawChat();
}
// Minimal, safe Markdown: fenced code, inline code, bold, links, paragraphs. Builds DOM, never innerHTML.
function md(text) {
  const out = h('div', { class: 'md' });
  const parts = String(text).split(/```(\w*)\n?([\s\S]*?)(?:```|$)/g);
  for (let i = 0; i < parts.length; i += 3) {
    for (const para of parts[i].split(/\n{2,}/)) {
      if (!para.trim()) continue;
      const p = h('p');
      const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
      let last = 0, mm;
      const lines = para;
      while ((mm = re.exec(lines))) {
        if (mm.index > last) p.append(lines.slice(last, mm.index));
        const tok = mm[0];
        if (tok.startsWith('`')) p.append(h('code', {}, tok.slice(1, -1)));
        else if (tok.startsWith('**')) p.append(h('b', {}, tok.slice(2, -2)));
        else { const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok); p.append(h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label)); }
        last = mm.index + tok.length;
      }
      if (last < lines.length) p.append(lines.slice(last));
      out.append(p);
    }
    if (parts[i + 2] !== undefined) out.append(h('pre', {}, h('code', {}, parts[i + 2].replace(/\n$/, ''))));
  }
  return out;
}
function toolSummary(it) {
  const a = it.input || {};
  const target = a.connection ? (state.upstreams.find((u) => u.id === a.connection)?.name || a.connection) : '';
  const what = a.command || a.url || a.path || a.view || a.device || a.name || a.key || '';
  return [it.name, target && `· ${target}`, what && `· ${String(what).slice(0, 120)}`].filter(Boolean).join(' ');
}
function chatPanel() {
  if (!chat.el) {
    chat.list = h('div', { class: 'chat-list' });
    const input = h('textarea', { rows: 2, placeholder: t('chat.placeholder'), onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(input.value); input.value = ''; } } });
    const sendBtn = h('button', { class: 'icon-act send', title: t('chat.send'), onclick: () => { if (chat.busy) chat.ws?.send(JSON.stringify({ t: 'stop' })); else { sendChat(input.value); input.value = ''; } } }, icon('play'));
    chat.sendBtn = sendBtn;
    const toggle = (key, label, title) => h('label', { class: 'chip toggle', title }, h('input', { type: 'checkbox', checked: chat[key], disabled: key === 'autoApprove' && state.me.publicMode, onchange: (e) => { chat[key] = e.target.checked; } }), label);
    chat.el = h('aside', { class: 'chat' },
      h('div', { class: 'chat-head' }, icon('agent'), h('b', {}, t('chat.title')), h('span', { class: 'muted small' }, state.assistant?.model || ''),
        h('div', { class: 'racts always' },
          h('button', { class: 'icon-act', title: t('chat.new'), onclick: () => { chat.items = []; chat.ws?.send(JSON.stringify({ t: 'reset' })); drawChat(); } }, icon('plus')),
          h('button', { class: 'icon-act', title: t('common.close'), onclick: () => toggleChat() }, icon('x')))),
      h('div', { class: 'chat-scope' }, toggle('exec', t('chat.allowExec'), t('chat.allowExecHint')), toggle('files', t('chat.allowFiles'), ''), toggle('autoApprove', t('chat.autoApprove'), state.me.publicMode ? t('chat.autoApproveShared') : t('chat.autoApproveHint'))),
      chat.list,
      h('div', { class: 'chat-input' }, input, sendBtn));
  }
  drawChat();
  return chat.el;
}
function drawChat() {
  if (!chat.list) return;
  const stick = chat.list.scrollHeight - chat.list.scrollTop - chat.list.clientHeight < 60;
  chat.list.replaceChildren(...(chat.items.length ? chat.items.map((it) => {
    if (it.role === 'user') return h('div', { class: 'msg user' }, it.text);
    if (it.role === 'notice') return h('div', { class: 'msg notice' + (it.bad ? ' bad' : '') }, it.text);
    if (it.role === 'tool') return h('div', { class: `msg tool ${it.state}` },
      h('div', { class: 'tool-line' }, icon(it.state === 'ok' ? 'terminal' : it.state === 'err' ? 'x' : 'agent'), h('span', { class: 'mono' }, toolSummary(it))),
      it.state === 'ask' && h('div', { class: 'acts' },
        h('button', { class: 'btn sm', onclick: () => { it.state = 'run'; chat.ws?.send(JSON.stringify({ t: 'approve', id: it.id, ok: false })); drawChat(); } }, t('chat.deny')),
        h('button', { class: 'btn sm primary', onclick: () => { it.state = 'run'; chat.ws?.send(JSON.stringify({ t: 'approve', id: it.id, ok: true })); drawChat(); } }, t('chat.approve'))),
      it.result && h('details', {}, h('summary', {}, t('chat.output')), h('pre', {}, it.result)));
    return h('div', { class: 'msg assistant' }, it.thinking && h('details', { class: 'thinking' }, h('summary', {}, t('chat.thinking')), h('p', {}, it.thinking)), md(it.text || (chat.busy ? '…' : '')));
  }) : [h('div', { class: 'chat-empty' }, h('b', {}, t('chat.emptyTitle')), h('p', { class: 'muted small' }, t('chat.emptyText')),
      ...[t('chat.ex1'), t('chat.ex2'), t('chat.ex3')].map((x) => h('button', { class: 'chip ex', onclick: () => sendChat(x) }, x)))]));
  if (chat.busy) chat.list.append(h('div', { class: 'msg typing' }, h('i'), h('i'), h('i')));
  if (stick) chat.list.scrollTop = chat.list.scrollHeight;
  chat.sendBtn?.replaceChildren(icon(chat.busy ? 'x' : 'play'));
  if (chat.sendBtn) chat.sendBtn.title = chat.busy ? t('chat.stop') : t('chat.send');
}

// ---------------- soft keyboard for desktop sessions on phones ----------------
// iOS only shows its keyboard for a focused text field, so a hidden textarea collects input and
// replays it: as text when the viewer can type text (guacd), else as US-layout key events (UU).
const US_SHIFT = { '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', '$': 'Digit4', '%': 'Digit5', '^': 'Digit6', '&': 'Digit7', '*': 'Digit8', '(': 'Digit9', ')': 'Digit0', '_': 'Minus', '+': 'Equal', '{': 'BracketLeft', '}': 'BracketRight', '|': 'Backslash', ':': 'Semicolon', '"': 'Quote', '~': 'Backquote', '<': 'Comma', '>': 'Period', '?': 'Slash' };
const US_PLAIN = { ' ': 'Space', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', '`': 'Backquote', ',': 'Comma', '.': 'Period', '/': 'Slash', '\n': 'Enter' };
function keyFor(ch) {
  if (/^[a-z]$/.test(ch)) return [`Key${ch.toUpperCase()}`, false];
  if (/^[A-Z]$/.test(ch)) return [`Key${ch}`, true];
  if (/^[0-9]$/.test(ch)) return [`Digit${ch}`, false];
  if (US_PLAIN[ch]) return [US_PLAIN[ch], false];
  if (US_SHIFT[ch]) return [US_SHIFT[ch], true];
  return null;
}
function synth(target, code, key, shift) {
  const fire = (type, c, k) => target.dispatchEvent(new KeyboardEvent(type, { code: c, key: k, shiftKey: shift, bubbles: true, cancelable: true }));
  if (shift) fire('keydown', 'ShiftLeft', 'Shift');
  fire('keydown', code, key); fire('keyup', code, key);
  if (shift) fire('keyup', 'ShiftLeft', 'Shift');
}
function softKeyboard(getHandle) {
  const ta = h('textarea', { class: 'softkbd', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': t('sess.typeRemote') });
  const type = (text) => {
    const hd = getHandle(); if (!hd) return;
    if (hd.typeText) return hd.typeText(text);
    for (const ch of text) { const k = keyFor(ch); if (k) synth(hd.keyTarget, k[0], ch === '\n' ? 'Enter' : ch, k[1]); }
  };
  const press = (name) => { const hd = getHandle(); if (hd?.pressKey) hd.pressKey(name); else if (hd?.keyTarget) synth(hd.keyTarget, name, name, false); };
  ta.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'deleteContentBackward') { e.preventDefault(); press('Backspace'); }
    else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') { e.preventDefault(); press('Enter'); }
  });
  ta.addEventListener('input', (e) => { if (e.isComposing) return; if (ta.value) { type(ta.value); ta.value = ''; } });
  ta.addEventListener('compositionend', () => { if (ta.value) { type(ta.value); ta.value = ''; } });
  return { el: ta, toggle() { if (document.activeElement === ta) ta.blur(); else ta.focus(); }, dispose() { ta.blur(); ta.remove(); } };
}

function snapshotOf(handle, stage) {
  try {
    let src = handle?.snapshot?.() || null, w, hgt;
    const v = stage.querySelector('video');
    if (!src && v && v.videoWidth) src = v;
    if (!src) return null;
    w = src.videoWidth || src.width; hgt = src.videoHeight || src.height;
    if (!w || !hgt) return null;
    const scale = Math.min(1, 480 / w), c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(hgt * scale);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.68);
  } catch { return null; }
}

// ---------------- sign-out, idle ----------------
function signedOut(msg) { applyTheme('system'); setLang('auto'); msg ??= t('auth.signedOut'); for (const s of [...state.sessions.values()]) s.close(); state.me = null; state.devices.clear(); showLogin(msg); }
async function logout(all = false) {
  if (all && !confirm(t('auth.endAllConfirm'))) return;
  for (const s of [...state.sessions.values()]) s.close();
  try { await api(all ? 'logout-all' : 'logout', { method: 'POST' }); } catch {}
  state.me = null; location.replace('/');
}
let lastActivity = Date.now();
for (const ev of ['pointerdown', 'keydown', 'wheel']) addEventListener(ev, () => { lastActivity = Date.now(); }, { capture: true, passive: true });
setInterval(() => {
  if (!state.me || state.me.enrolling) return;
  const left = state.me.idleMs - (Date.now() - lastActivity);
  const idle = $('#idle');
  if (idle && state.me.publicMode && !state.sessions.size && left < 5 * 60_000) idle.textContent = t('idle.countdown', { n: Math.max(0, Math.ceil(left / 60000)) });
  if ((left <= 0 && !state.sessions.size) || Date.now() > state.me.expiresAt) logout(false);
}, 5000);
addEventListener('pagehide', () => { for (const s of [...state.sessions.values()]) s.close(); });

// ---------------- boot ----------------
setLang('auto'); // before sign-in there are no prefs
async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('invite')) return showInvite(hash.get('invite'));
  const authErr = hash.get('auth-error');
  if (location.hash === '#security') history.replaceState(null, '', '/settings/account');
  else if (location.hash) history.replaceState(null, '', location.pathname);
  try { state.me = await api('me'); } catch { return showLogin(authErr || ''); }
  try { state.methods = await (await fetch('/api/auth/methods', { cache: 'no-store' })).json(); } catch {}
  if (state.me.enrolling) return showEnroll();
  if (!state.me.modeAsked) return showModePrompt();
  try { state.prefs = await api('prefs'); applyTheme(state.prefs.theme); setLang(state.prefs.lang || 'auto'); } catch {}
  state.kinds = await api('kinds');
  try { state.org = await api('organizer'); } catch {}
  try { state.assistant = await api('assistant'); } catch { state.assistant = null; }
  try { state.recPolicy = await api('recordings/policy'); } catch { state.recPolicy = null; }
  api('thumbs', { bg: true }).then((x) => { state.thumbs = x; refreshLists(); }).catch(() => {});
  lastActivity = Date.now();
  const route = parseRoute();
  state.view = route.view === 'open' ? 'devices' : route.view; state.folder = route.folder || null; state.setTab = route.tab || state.setTab;
  if (authErr) setTimeout(() => toast(authErr, true), 100);
  if (route.view === 'open') routing = true; // keep the /open address while device lists load
  const loading = loadUpstreams();
  if (route.view === 'open') { routing = true; await loading.finally(() => { routing = false; }); applyRoute(true, route); } else { applyRoute(false, route); await loading; }
}
start();
