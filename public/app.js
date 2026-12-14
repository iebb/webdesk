// webdesk UI. No framework and no web storage: state lives in memory and dies with the tab.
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
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  plug: 'M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5',
  share: 'M18 8a3 3 0 1 0-2.8-4M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  phone: 'M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2',
  google: 'M21 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3.1c1.8-1.7 2.7-4.1 2.7-7.1zM12 21c2.6 0 4.7-.9 6.3-2.3l-3.1-2.4c-.9.6-2 .9-3.2.9-2.5 0-4.6-1.7-5.3-3.9H3.5v2.5A9.5 9.5 0 0 0 12 21zM6.7 13.3a5.7 5.7 0 0 1 0-3.6V7.2H3.5a9.5 9.5 0 0 0 0 8.6zM12 6.8c1.4 0 2.6.5 3.6 1.4l2.7-2.7A9.5 9.5 0 0 0 3.5 7.2l3.2 2.5C7.4 8.5 9.5 6.8 12 6.8z',
};
const icon = (name, attrs = {}) => h('svg', { viewBox: '0 0 24 24', fill: name === 'google' || name === 'play' ? 'currentColor' : 'none', stroke: name === 'google' || name === 'play' ? 'none' : 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', ...attrs }, h('path', { d: P[name] }));

// ---------------- state, api, toast ----------------
const state = { me: null, kinds: [], upstreams: [], devices: new Map(), sessions: new Map(), view: 'devices', filter: 'all', query: '', methods: { google: false } };
const root = () => $('#root');

async function api(path, { method = 'GET', body, bg = false } = {}) {
  const res = await fetch('/api/' + path + (bg ? (path.includes('?') ? '&' : '?') + 'bg=1' : ''), {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(state.me ? { 'X-CSRF-Token': state.me.csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('auth/')) { signedOut(); throw new Error('Signed out'); }
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { data, status: res.status });
  return data;
}
function toast(msg, bad = false) {
  const t = h('div', { class: bad ? 'bad' : '' }, msg);
  $('#toast').append(t); setTimeout(() => t.remove(), 4200);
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
const passkeyErr = (e) => (e?.name === 'NotAllowedError' ? 'Passkey request was cancelled or timed out.' : e?.name === 'InvalidStateError' ? 'This passkey is already registered.' : e?.message || 'Passkey failed.');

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
    if (!r.ok) { err.textContent = d.error || 'Sign-in failed'; return; }
    start();
  } },
    h('label', { class: 'field' }, 'User', h('input', { name: 'user', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', required: true })),
    h('label', { class: 'field' }, 'Password', h('input', { name: 'password', type: 'password', autocomplete: 'off', required: true })),
    h('label', { class: 'field' }, 'Authenticator code', h('input', { name: 'totp', inputmode: 'numeric', pattern: '[0-9]{6}', maxlength: '6', autocomplete: 'one-time-code', required: true })),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Sign in'));
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, 'Sign in'), h('p', { class: 'sub' }, 'Reach your computers from any browser.'),
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary block', disabled: !passkeysSupported(), onclick: async () => {
        err.textContent = '';
        try {
          const { flow, options } = await api('auth/passkey/options', { method: 'POST', body: {} });
          const response = await passkeyGet(options);
          await api('auth/passkey/verify', { method: 'POST', body: { flow, response} });
          start();
        } catch (e) { err.textContent = e.data?.error || passkeyErr(e); }
      } }, icon('key'), 'Sign in with a passkey'),
      state.methods.google && h('button', { class: 'btn block', onclick: () => { location.href = '/auth/google'; } }, icon('google'), 'Continue with Google')),
    h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'On a shared computer, choose “use a phone or tablet” in the passkey prompt and scan the QR code with your phone.'),
    h('div', { class: 'divider' }, 'or'),
    h('button', { class: 'btn ghost block', onclick: (e) => { e.target.hidden = true; pwForm.hidden = false; pwForm.user.focus(); } }, 'Use password and authenticator code'),
    pwForm, err)));
}

async function showInvite(token) {
  const err = h('p', { class: 'err', role: 'alert' });
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, 'Welcome'), h('p', { class: 'sub' }, 'You were invited to webdesk. Continue, then add a passkey or another way to sign in.'),
    h('button', { class: 'btn primary block', onclick: async () => {
      try { await api('auth/invite', { method: 'POST', body: { token} }); history.replaceState(null, '', '/'); start(); }
      catch (e) { err.textContent = e.message; }
    } }, 'Continue'), err)));
}

// Asked once per sign-in, whatever the method. Until answered, the session counts as shared.
function showModePrompt() {
  const choose = async (publicMode) => {
    try { await api('session/mode', { method: 'POST', body: { publicMode } }); state.me.publicMode = publicMode; state.me.modeAsked = true; start(); }
    catch (e) { toast(e.message, true); }
  };
  const opt = (ic, title, desc, publicMode, primary) => h('button', { class: 'choice' + (primary ? ' primary' : ''), onclick: () => choose(publicMode) },
    h('div', { class: 'kicon' }, icon(ic)), h('div', {}, h('b', {}, title), h('span', {}, desc)));
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, 'Whose computer is this?'), h('p', { class: 'sub' }, `Signed in as ${state.me.user}. This decides what webdesk lets this browser do.`),
    h('div', { class: 'stack' },
      opt('users', 'Shared or public computer', 'Hotel, office, a friend’s PC. Clipboard and file transfer stay off, and you are signed out after 15 idle minutes.', true, true),
      opt('laptop', 'My own device', 'Your phone or laptop. Clipboard and file transfer are allowed.', false, false)),
    h('p', { class: 'muted small', style: 'margin-top:14px' }, 'Not sure? Choose shared. You can switch to shared later, but not back.'))));
}

function showEnroll() {
  const err = h('p', { class: 'err', role: 'alert' });
  root().replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth-card' }, brand(),
    h('h1', {}, `Hi ${state.me.user}`), h('p', { class: 'sub' }, 'Add a way to sign in next time. A passkey on your phone works on any computer: no password to type on a shared keyboard.'),
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary block', disabled: !passkeysSupported(), onclick: async () => {
        try { await addPasskey(); start(); } catch (e) { err.textContent = e.data?.error || passkeyErr(e); }
      } }, icon('key'), 'Add a passkey'),
      state.methods.google && h('button', { class: 'btn block', onclick: () => { location.href = '/auth/google?mode=link'; } }, icon('google'), 'Link a Google account'),
      h('button', { class: 'btn ghost block', onclick: () => setPassword().then((ok) => ok && start()) }, 'Set a password + authenticator code')),
    err,
    state.me.role === 'admin' && !state.methods.google && h('p', { class: 'muted small' }, 'Google sign-in can be turned on later under Admin.'),
    h('div', { class: 'divider' }), h('button', { class: 'btn ghost block', onclick: () => logout(false) }, 'Cancel and sign out'))));
}

async function addPasskey(name) {
  const { flow, options } = await api('account/passkeys/options', { method: 'POST', body: {} });
  const response = await passkeyCreate(options);
  const label = name ?? (/iPhone|Android/.test(navigator.userAgent) ? 'Phone' : 'Passkey') + ' · ' + new Date().toLocaleDateString();
  return api('account/passkeys', { method: 'POST', body: { flow, response, name: label } });
}

function setPassword() {
  return new Promise(async (resolve) => {
    let started;
    try { started = await api('account/password/totp', { method: 'POST', body: {} }); } catch (e) { toast(e.message, true); return resolve(false); }
    dialog('Password + authenticator', [
      h('div', { class: 'steps' },
        h('div', {}, h('span', {}, 'Scan with an authenticator app (Google Authenticator, 1Password, …).', h('img', { class: 'qr', src: started.qrDataUrl, alt: 'Authenticator QR' }), h('span', { class: 'muted small mono' }, started.secret))),
        h('div', {}, h('label', { class: 'field', style: 'margin:0' }, 'Enter the 6-digit code', h('input', { name: 'code', inputmode: 'numeric', maxlength: '6', required: true, autocomplete: 'one-time-code' }))),
        h('div', {}, h('label', { class: 'field', style: 'margin:0' }, 'Choose a password (12+ characters)', h('input', { name: 'password', type: 'password', minlength: '12', required: true, autocomplete: 'new-password' })))),
    ], { submit: 'Save', onSubmit: async (fd) => { await api('account/password', { method: 'PUT', body: { flow: started.flow, code: fd.get('code'), password: fd.get('password') } }); toast('Password sign-in is set.'); resolve(true); }, onClose: () => resolve(false) });
  });
}

// ---------------- dialog ----------------
function dialog(title, body, { submit, onSubmit, onClose, cancel = 'Cancel', wide = false } = {}) {
  const dlg = $('#dlg'), form = $('#dlg-form');
  dlg.style.width = wide ? 'min(640px, 94vw)' : '';
  const err = h('p', { class: 'err' });
  let done = false;
  form.replaceChildren(h('h2', {}, title), ...[].concat(body), err,
    h('div', { class: 'buttons' }, cancel && h('button', { class: 'btn ghost', value: 'cancel', formnovalidate: true }, cancel), onSubmit && h('button', { class: 'btn primary', value: 'ok' }, submit || 'Save')));
  form.onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true; err.textContent = '';
    try { await onSubmit(new FormData(form)); done = true; dlg.close(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  };
  dlg.onclose = () => { form.replaceChildren(); if (!done) onClose?.(); };
  dlg.showModal();
  return dlg;
}

// ---------------- shell ----------------
const kindOf = (k) => state.kinds.find((x) => x.kind === k);
const KIND_ICON = { uu: 'monitor', rustdesk: 'devices', rdp: 'win', vnc: 'monitor', ssh: 'terminal' };
const KIND_ORDER = ['uu', 'rustdesk', 'rdp', 'vnc', 'ssh'];
const KIND_SHORT = { uu: 'UU Remote', rustdesk: 'RustDesk', rdp: 'RDP', vnc: 'VNC', ssh: 'SSH' };
const byKind = (a, b) => (KIND_ORDER.indexOf(a.kind) + 1 || 99) - (KIND_ORDER.indexOf(b.kind) + 1 || 99) || a.name.localeCompare(b.name);
const KIND_DESC = { uu: 'Sign in with the UU app on your phone; see all your UU devices.', rustdesk: 'Your own RustDesk ID/relay server and its devices.', rdp: 'A Windows or xrdp host.', vnc: 'Any VNC server.', ssh: 'A shell on a Linux/macOS host.' };

function renderShell() {
  const nav = (id, ic, label, count) => h('button', { class: 'nav' + (state.view === id && !activeSession() ? ' active' : ''), onclick: () => go(id) }, icon(ic), h('span', { class: 'label' }, label), count != null && h('span', { class: 'count' }, count));
  const total = [...state.devices.values()].filter(Array.isArray).reduce((n, l) => n + l.length, 0);
  const side = h('aside', { class: 'side' }, brand(),
    nav('devices', 'devices', 'Devices', total || null),
    nav('connections', 'links', 'Connections', state.upstreams.length || null),
    h('div', { class: 'sect' }, 'Account'),
    nav('security', 'shield', 'Sign-in & security'),
    state.me.role === 'admin' && nav('admin', 'users', 'Admin'),
    h('div', { class: 'spacer' }),
    h('div', { class: 'me' }, h('div', { class: 'avatar' }, state.me.user.slice(0, 1).toUpperCase()),
      h('div', { class: 'who' }, h('b', {}, state.me.user), state.me.publicMode ? h('span', { class: 'muted small', id: 'idle' }, 'Shared computer') : h('button', { class: 'linkish small', title: 'Turn off clipboard and file transfer for this browser', onclick: async () => { if (!confirm('Switch this browser to shared mode? Open sessions will reconnect without clipboard or file transfer.')) return; await api('session/mode', { method: 'POST', body: { publicMode: true } }); state.me.publicMode = true; for (const s of [...state.sessions.values()]) s.close(); renderShell(); toast('Switched to shared mode'); } }, 'Own device · switch to shared')),
      h('button', { class: 'btn ghost iconbtn', title: 'Sign out', onclick: () => logout(false) }, icon('logout'))));
  const strip = h('div', { class: 'sesstrip' }, [...state.sessions.entries()].map(([key, s]) =>
    h('div', { class: 'stab' + (state.view === key ? ' active' : ''), onclick: () => go(key) }, h('span', { class: 'dot on' }), s.title,
      h('button', { class: 'x', title: 'Disconnect', onclick: (e) => { e.stopPropagation(); s.close(); } }, '×'))));
  const main = h('section', { class: 'main' }, strip);
  const sess = activeSession();
  if (sess) main.append(sess.el);
  else main.append(...renderView());
  for (const s of state.sessions.values()) if (s !== sess) s.el.hidden = true;
  if (sess) sess.el.hidden = false;
  // Keep live session elements attached so their video keeps playing.
  const park = h('div', { hidden: true }, [...state.sessions.values()].filter((s) => s !== sess).map((s) => s.el));
  root().replaceChildren(h('div', { class: 'shell' + (sess ? ' in-session' : '') }, side, main), park);
  if (sess) sess.focus?.();
}
const activeSession = () => state.sessions.get(state.view);
function go(view) { state.view = view; renderShell(); if (view === 'security') loadSecurity(); if (view === 'admin') loadAdmin(); }

function topbar(title, ...right) { return h('div', { class: 'topbar' }, h('h2', {}, title), ...right); }

// ---------------- devices ----------------
function renderView() {
  if (state.view === 'connections') return [topbar('Connections', h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), 'Add connection')), h('div', { class: 'content' }, renderConnections())];
  if (state.view === 'security') return [topbar('Sign-in & security'), h('div', { class: 'content', id: 'security' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  if (state.view === 'admin') return [topbar('Admin'), h('div', { class: 'content', id: 'admin' }, h('div', { class: 'skeleton', style: 'max-width:860px;height:120px' }))];
  const search = h('input', { type: 'search', placeholder: 'Search devices', value: state.query, autocomplete: 'off', oninput: (e) => { state.query = e.target.value; $('#devgrid').replaceChildren(...renderDevices()); } });
  return [topbar('Devices', h('div', { class: 'search' }, icon('search'), search), h('button', { class: 'btn ghost iconbtn', title: 'Refresh', onclick: () => loadUpstreams() }, icon('refresh'))),
    h('div', { class: 'content' },
      state.upstreams.length > 0 && h('div', { class: 'filters' }, [['all', 'All'], ['online', 'Online'], ...[...state.kinds].sort(byKind).filter((k) => state.upstreams.some((u) => u.kind === k.kind)).map((k) => [k.kind, KIND_SHORT[k.kind] || k.label])].map(([id, label]) =>
        h('button', { class: 'btn sm' + (state.filter === id ? ' on' : ''), onclick: () => { state.filter = id; renderShell(); } }, label))),
      h('div', { id: 'devgrid' }, ...renderDevices()))];
}

function platformOf(u, d) {
  const p = String(d.platform || '').toLowerCase();
  if (u.kind === 'ssh') return ['ssh', 'terminal', 'SSH'];
  if (u.kind === 'rustdesk') return ['rustdesk', 'devices', 'RustDesk'];
  if (p.includes('mac')) return ['mac', 'laptop', 'macOS'];
  if (p.includes('win') || u.kind === 'rdp') return ['windows', 'win', u.kind === 'rdp' ? 'RDP' : 'Windows'];
  if (p.includes('linux')) return ['linux', 'server', 'Linux'];
  return ['', 'monitor', d.platform || kindOf(u.kind)?.label || u.kind];
}

function renderDevices() {
  if (!state.upstreams.length) return [h('div', { class: 'empty' }, h('h3', {}, 'No connections yet'), h('p', {}, 'Add a UU Remote account, a RustDesk server, or an RDP / VNC / SSH host. Add as many as you like.'), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), 'Add connection'))];
  const q = state.query.trim().toLowerCase();
  const out = [];
  for (const u of state.upstreams) {
    if (!['all', 'online'].includes(state.filter) && state.filter !== u.kind) continue;
    const list = state.devices.get(u.id);
    const head = h('div', { class: 'section-h' }, h('h3', {}, u.name), h('span', { class: 'muted small' }, kindOf(u.kind)?.label || u.kind), u.access !== 'owner' && h('span', { class: 'chip' }, icon('share'), `shared by ${u.owner}`));
    if (u.signedIn === false) { out.push(head, h('div', { class: 'empty' }, h('p', {}, 'This account is signed out.'), h('button', { class: 'btn primary', onclick: () => qrLogin(u) }, icon('phone'), 'Sign in with QR'))); continue; }
    if (list === undefined) { out.push(head, h('div', { class: 'grid' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }))); continue; }
    if (list instanceof Error) { out.push(head, h('div', { class: 'empty' }, h('p', {}, list.message))); continue; }
    const devs = list.filter((d) => (state.filter !== 'online' || d.online !== false) && (!q || `${d.name} ${d.platform || ''} ${u.name}`.toLowerCase().includes(q)))
      .sort((a, b) => (b.online === true) - (a.online === true) || a.name.localeCompare(b.name));
    if (!devs.length) continue;
    out.push(head, h('div', { class: 'grid' }, devs.map((d) => deviceCard(u, d))));
  }
  return out.length ? out : [h('div', { class: 'empty' }, h('p', {}, q ? 'No devices match your search.' : 'No devices to show.'))];
}

function deviceCard(u, d) {
  const [cls, ic, label] = platformOf(u, d);
  const off = d.online === false;
  // Actions come from the protocol plugin (desktop, terminal, files, ...); a device may offer a subset.
  const all = kindOf(u.kind)?.actions || [{ id: 'desktop', label: 'Connect', icon: 'monitor' }];
  const acts = d.actions ? all.filter((x) => d.actions.includes(x.id)) : all;
  const main = acts[0] || all[0];
  const connect = () => !off && openSession(u, d, main.id);
  // A strip of attached action buttons along the card's bottom edge.
  const strip = h('div', { class: 'strip' }, acts.map((x, i) => h('button', { class: i === 0 ? 'act-main' : '', disabled: off, title: x.label, onclick: (e) => { e.stopPropagation(); openSession(u, d, x.id); } },
    icon(i === 0 && x.id === 'desktop' ? 'play' : P[x.icon] ? x.icon : 'monitor'), h('span', {}, i === 0 && x.id === 'desktop' ? 'Connect' : x.label))));
  return h('div', { class: `dev ${cls}${off ? ' offline' : ''}`, ondblclick: connect },
    h('div', { class: 'art', onclick: connect, title: off ? 'Offline' : `${main.label}: ${d.name}` }, icon(ic), h('span', { class: 'chip' + (off ? '' : ' ok') }, h('span', { class: 'dot ' + (off ? 'off' : d.online ? 'on' : '') }), off ? 'Offline' : d.online ? 'Online' : 'Ready')),
    h('div', { class: 'body' }, h('div', { class: 'name' }, h('span', { title: d.name }, d.name)), h('div', { class: 'via' }, `${label} · ${u.name}`)), strip);
}

async function loadUpstreams() {
  state.upstreams = (await api('upstreams')).sort(byKind);
  for (const id of [...state.devices.keys()]) if (!state.upstreams.some((u) => u.id === id)) state.devices.delete(id);
  renderShell();
  await Promise.all(state.upstreams.filter((u) => u.available && u.signedIn !== false).map(async (u) => {
    try { state.devices.set(u.id, await api(`upstreams/${u.id}/devices`, { bg: true })); } catch (e) { state.devices.set(u.id, e); }
    if (!activeSession()) renderShell();
  }));
}

// ---------------- connections ----------------
function renderConnections() {
  if (!state.upstreams.length) return h('div', { class: 'empty' }, h('h3', {}, 'No connections yet'), h('p', {}, 'Each connection is one account or server: add several UU accounts, several RustDesk servers, and so on.'), h('button', { class: 'btn primary', onclick: pickKind }, icon('plus'), 'Add connection'));
  return h('div', { class: 'cards' }, h('div', { class: 'card' }, state.upstreams.map((u) => {
    const k = kindOf(u.kind), n = state.devices.get(u.id);
    const status = !u.available ? 'Not available on this gateway' : u.signedIn === false ? 'Signed out' : n instanceof Error ? n.message : Array.isArray(n) ? `${n.length} device${n.length === 1 ? '' : 's'}${n.some((d) => d.online) ? ` · ${n.filter((d) => d.online).length} online` : ''}` : 'Loading…';
    const mine = u.access === 'owner', manage = mine || u.access === 'manage';
    const shareNote = mine ? (u.shares?.length ? `shared with ${u.shares.map((x) => (x.to === 'everyone' ? 'everyone' : x.to.slice(5)) + (x.role === 'manage' ? ' (manage)' : '')).join(', ')}` : '')
      : `shared by ${u.owner}${u.access === 'manage' ? ' · you can manage' : ''}`;
    return h('div', { class: 'row' }, h('div', { class: `kicon ${u.kind}` }, icon(KIND_ICON[u.kind] || 'plug')),
      h('div', { class: 'grow' }, h('b', {}, u.name), h('span', {}, [`${k?.label || u.kind} · ${status}`, shareNote].filter(Boolean).join(' · '))),
      h('div', { class: 'acts' },
        manage && k?.hasLogin && h('button', { class: 'btn sm' + (u.signedIn ? '' : ' primary'), onclick: () => qrLogin(u) }, u.signedIn ? 'Re-sign in' : 'Sign in'),
        manage && k?.hasLogin && u.signedIn && h('button', { class: 'btn sm', onclick: () => signOutUpstream(u) }, 'Sign out'),
        mine && h('button', { class: 'btn sm', onclick: () => shareUpstream(u) }, icon('share'), 'Share'),
        manage && k && h('button', { class: 'btn sm', onclick: () => editUpstream(k, u) }, 'Edit'),
        mine && h('button', { class: 'btn sm danger', onclick: () => removeUpstream(u) }, 'Remove')));
  })));
}

function pickKind() {
  dialog('Add a connection', h('div', { class: 'kindpick' }, [...state.kinds].sort(byKind).map((k) =>
    h('button', { type: 'button', onclick: () => { $('#dlg').close(); setTimeout(() => addUpstream(k.kind), 0); } }, h('div', { class: `kicon ${k.kind}` }, icon(KIND_ICON[k.kind] || 'plug')), h('b', {}, k.label), h('span', {}, k.description || KIND_DESC[k.kind] || '')))), { wide: true });
}

function fieldInput(f, value, editing) {
  const name = 'f_' + f.key;
  if (f.type === 'checkbox') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: !!(value ?? f.default) }), f.label);
  const ph = f.secret && editing ? 'Unchanged. Leave blank to keep.' : '';
  const input = f.type === 'textarea'
    ? h('textarea', { name, placeholder: ph, spellcheck: 'false', required: f.required && !editing })
    : h('input', { name, type: f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text', placeholder: ph || (f.default ?? ''), autocomplete: 'off', spellcheck: 'false', required: f.required && !(f.secret && editing) });
  if (!f.secret && value != null) input.value = value;
  return h('label', { class: 'field' }, f.label + (f.required ? ' *' : ''), input);
}
function collect(k, fd) { const v = {}; for (const f of k.fields) v[f.key] = f.type === 'checkbox' ? fd.get('f_' + f.key) === 'on' : fd.get('f_' + f.key) ?? ''; return v; }

function addUpstream(kind) {
  const k = kindOf(kind);
  dialog(`Add ${k.label}`, [
    h('label', { class: 'field' }, 'Name *', h('input', { name: 'name', required: true, autocomplete: 'off', placeholder: kind === 'uu' ? 'e.g. UU personal' : 'e.g. Office' })),
    ...k.fields.filter((f) => !(kind === 'uu' && f.key === 'name')).map((f) => fieldInput(f, undefined, false)),
    k.hasLogin && h('p', { class: 'muted small' }, 'Next you will scan a QR code with the official app on your phone. Nothing is typed on this computer.'),
  ], { submit: k.hasLogin ? 'Continue' : 'Add', onSubmit: async (fd) => {
    const u = await api('upstreams', { method: 'POST', body: { kind, name: fd.get('name'), values: { ...collect(k, fd), ...(kind === 'uu' ? { name: fd.get('name') } : {}) } } });
    await loadUpstreams();
    if (k.hasLogin) setTimeout(() => qrLogin(u), 50);
  } });
}
function editUpstream(k, u) {
  dialog(`Edit ${u.name}`, [
    h('label', { class: 'field' }, 'Name', h('input', { name: 'name', value: u.name, autocomplete: 'off' })),
    ...k.fields.filter((f) => !(u.kind === 'uu' && f.key === 'name')).map((f) => fieldInput(f, u.config[f.key], true)),
    u.secretsSet.length > 0 && h('p', { class: 'muted small' }, `Stored securely on the gateway: ${u.secretsSet.join(', ')}.`),
  ], { onSubmit: async (fd) => { await api(`upstreams/${u.id}`, { method: 'PUT', body: { name: fd.get('name'), values: collect(k, fd) } }); await loadUpstreams(); } });
}
async function shareUpstream(u) {
  let people = [];
  try { people = await api('directory'); } catch {}
  let shares = (u.shares || []).map((x) => ({ ...x }));
  const listEl = h('div', { class: 'sharelist' });
  const label = (to) => (to === 'everyone' ? 'Everyone on this gateway' : to.slice(5));
  const draw = () => listEl.replaceChildren(...(shares.length ? shares.map((x, i) => h('div', { class: 'row' },
    h('div', { class: 'avatar' }, x.to === 'everyone' ? '★' : x.to.slice(5, 6).toUpperCase()), h('div', { class: 'grow' }, h('b', {}, label(x.to))),
    h('select', { onchange: (e) => { x.role = e.target.value; } }, h('option', { value: 'use', selected: x.role === 'use' }, 'Can use'), h('option', { value: 'manage', selected: x.role === 'manage' }, 'Can manage')),
    h('button', { type: 'button', class: 'btn sm ghost', title: 'Stop sharing', onclick: () => { shares.splice(i, 1); draw(); } }, '×')))
    : [h('p', { class: 'muted small' }, 'Only you can use this connection.')]));
  const pick = h('select', {}, h('option', { value: '' }, 'Add a person…'), h('option', { value: 'everyone' }, 'Everyone on this gateway'), people.map((n) => h('option', { value: 'user:' + n }, n)));
  pick.addEventListener('change', () => { if (pick.value && !shares.some((x) => x.to === pick.value)) { shares.push({ to: pick.value, role: 'use' }); draw(); } pick.value = ''; });
  draw();
  dialog(`Share “${u.name}”`, [
    h('p', { class: 'muted small' }, 'People you share with connect using the credentials stored here, without ever seeing them. “Can manage” also lets them edit settings and sign the account in again. Only you can delete it or change sharing.'),
    listEl, h('div', { style: 'margin-top:10px' }, pick),
    u.kind === 'uu' && h('p', { class: 'muted small' }, 'Note: free UU accounts allow one remote session at a time, across everyone sharing it.'),
  ], { submit: 'Save', onSubmit: async () => { await api(`upstreams/${u.id}/shares`, { method: 'PUT', body: { shares } }); toast('Sharing updated'); loadUpstreams(); } });
}

async function removeUpstream(u) { if (!confirm(`Remove “${u.name}”? Its stored credentials are deleted.`)) return; await api(`upstreams/${u.id}`, { method: 'DELETE' }); toast(`Removed ${u.name}`); loadUpstreams(); }
async function signOutUpstream(u) { if (!confirm(`Sign “${u.name}” out? Its tokens are deleted from the gateway.`)) return; await api(`upstreams/${u.id}/login/logout`, { method: 'POST' }); loadUpstreams(); }

async function qrLogin(u) {
  let stop = false;
  const img = h('img', { class: 'qr', alt: 'Sign-in QR code', style: 'opacity:.25' });
  const msg = h('p', { class: 'muted' }, 'Requesting a QR code…');
  dialog(`Sign in to ${u.name}`, h('div', { class: 'qrwrap' }, img, msg, h('p', { class: 'muted small' }, 'Open the UU Remote app → scan → confirm on the phone.')), { cancel: 'Close', onClose: () => { stop = true; } });
  try {
    const { loginId, qrDataUrl } = await api(`upstreams/${u.id}/login/start`, { method: 'POST', body: {} });
    img.src = qrDataUrl; img.style.opacity = 1; msg.textContent = 'Waiting for you to scan…';
    while (!stop) {
      await new Promise((r) => setTimeout(r, 2000));
      if (stop) break;
      const r = await api(`upstreams/${u.id}/login/poll`, { method: 'POST', body: { loginId } });
      if (r.status === 'scanned') msg.textContent = 'Scanned. Confirm on your phone…';
      if (r.status === 'done') { stop = true; $('#dlg').close(); toast(`${u.name} signed in`); loadUpstreams(); break; }
      if (r.status === 'expired' || r.status === 'error') { msg.textContent = r.message || 'The code expired. Close and try again.'; img.style.opacity = .2; break; }
    }
  } catch (e) { msg.textContent = e.message; }
}

// ---------------- security ----------------
const when = (t) => (t ? new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
async function loadSecurity() {
  const el = $('#security'); if (!el) return;
  let a;
  try { a = await api('account'); } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const guard = async (fn) => { try { await fn(); loadSecurity(); } catch (e) { toast(e.data?.reauth ? e.message : e.data?.error || passkeyErr(e), true); } };
  el.replaceChildren(h('div', { class: 'cards' },
    !a.fresh && h('div', { class: 'card', style: 'border-color:color-mix(in srgb,var(--warn) 45%,transparent)' }, h('b', {}, 'Changes need a recent sign-in.'), h('p', { class: 'desc', style: 'margin:4px 0 0' }, 'For safety, sign out and back in to add or remove sign-in methods.')),
    h('div', { class: 'card' }, h('h3', {}, 'Passkeys'), h('p', { class: 'desc' }, 'Recommended. On a shared computer, pick “use a phone or tablet” and scan the QR with your phone; nothing is typed here.'),
      a.passkeys.map((k) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('key')), h('div', { class: 'grow' }, h('b', {}, k.name), h('span', {}, `Added ${when(k.createdAt)} · last used ${when(k.lastUsed)}${k.synced ? ' · synced' : ''}`)),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: () => confirm(`Remove “${k.name}”?`) && guard(() => api(`account/passkeys/${encodeURIComponent(k.id)}`, { method: 'DELETE' })) }, 'Remove')))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', disabled: !passkeysSupported(), onclick: () => guard(async () => { await addPasskey(); toast('Passkey added'); }) }, icon('plus'), 'Add a passkey'))),
    h('div', { class: 'card' }, h('h3', {}, 'Google'), h('p', { class: 'desc' }, a.googleAvailable ? 'Sign in with a linked Google account. Each sign-in asks which account to use.' : 'Not turned on for this gateway. An admin can set it up under Admin.'),
      a.google.map((g) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('google')), h('div', { class: 'grow' }, h('b', {}, g.email), h('span', {}, `Linked ${when(g.linkedAt)} · last used ${when(g.lastUsed)}`)),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm danger', onclick: () => confirm(`Unlink ${g.email}?`) && guard(() => api(`account/google/${encodeURIComponent(g.sub)}`, { method: 'DELETE' })) }, 'Unlink')))),
      a.googleAvailable && h('div', { class: 'row' }, h('button', { class: 'btn sm', disabled: !a.fresh, onclick: () => { location.href = '/auth/google?mode=link'; } }, icon('google'), 'Link a Google account'))),
    h('div', { class: 'card' }, h('h3', {}, 'Password + authenticator code'), h('p', { class: 'desc' }, 'A fallback. Avoid typing it on computers you do not trust.'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, a.password ? 'On' : 'Off')),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => setPassword().then((ok) => ok && loadSecurity()) }, a.password ? 'Change' : 'Set up'),
          a.password && h('button', { class: 'btn sm danger', onclick: () => confirm('Turn off password sign-in?') && guard(() => api('account/password', { method: 'DELETE' })) }, 'Turn off')))),
    h('div', { class: 'card' }, h('h3', {}, 'Sessions'), h('p', { class: 'desc' }, 'Lost track of a shared computer? End every session of your account everywhere.'),
      h('button', { class: 'btn sm danger', onclick: () => logout(true) }, 'Sign out everywhere'))));
}

// ---------------- admin ----------------
async function loadAdmin() {
  const el = $('#admin'); if (!el) return;
  let users, st, pls;
  try { [users, st, pls] = await Promise.all([api('admin/users'), api('admin/settings'), api('admin/plugins')]); } catch (e) { el.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const methods = (m) => [m.passkeys && `${m.passkeys} passkey${m.passkeys > 1 ? 's' : ''}`, m.google && 'Google', m.password && 'password'].filter(Boolean).join(' · ') || 'no sign-in method yet';
  el.replaceChildren(h('div', { class: 'cards' },
    h('div', { class: 'card' }, h('h3', {}, 'Users'), h('p', { class: 'desc' }, 'Invite people with a one-time link (valid 72 hours). They add their own passkey or Google account.'),
      users.map((u) => h('div', { class: 'row' }, h('div', { class: 'avatar' }, u.name.slice(0, 1).toUpperCase()), h('div', { class: 'grow' }, h('b', {}, u.name, ' ', u.role === 'admin' && h('span', { class: 'chip' }, 'admin')), h('span', {}, methods(u.methods))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', title: 'Send a new link to regain access', onclick: () => invite(u.name, u.role, true) }, 'Recovery link'),
          u.name !== state.me.user && h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(`Remove ${u.name} and all their connections?`)) { await api(`admin/users/${encodeURIComponent(u.name)}`, { method: 'DELETE' }); loadAdmin(); } } }, 'Remove')))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary sm', onclick: () => invite() }, icon('plus'), 'Invite user'))),
    h('div', { class: 'card' }, h('h3', {}, 'Google sign-in'), h('p', { class: 'desc' }, 'Create an OAuth client (type “Web application”) in Google Cloud Console → APIs & Services → Credentials, and add this redirect URI:'),
      h('div', { class: 'linkbox' }, h('input', { readonly: true, value: st.redirectUri }), h('button', { class: 'btn sm', onclick: () => copy(st.redirectUri) }, 'Copy')),
      st.googleFromEnv ? h('p', { class: 'desc', style: 'margin-top:12px' }, 'Configured by environment variables.') :
        h('form', { onsubmit: async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('admin/settings', { method: 'PUT', body: { googleClientId: f.get('id'), googleClientSecret: f.get('secret') } }); toast('Google sign-in saved'); state.methods.google = !!f.get('id'); loadAdmin(); } catch (x) { toast(x.message, true); } } },
          h('label', { class: 'field' }, 'Client ID', h('input', { name: 'id', value: st.googleClientId, autocomplete: 'off', spellcheck: 'false' })),
          h('label', { class: 'field' }, 'Client secret', h('input', { name: 'secret', type: 'password', placeholder: st.googleSecretSet ? 'Saved. Leave blank to keep.' : '', autocomplete: 'off' })),
          h('button', { class: 'btn primary sm', type: 'submit' }, 'Save'))),
    h('div', { class: 'card' }, h('h3', {}, 'Plugins'), h('p', { class: 'desc' }, 'Every protocol is a plugin. Drop more into /data/plugins and restart; see PLUGINS.md. Turning one off hides its connections at once.'),
      pls.map((p) => h('div', { class: 'row' }, h('div', { class: 'kicon' }, icon('plug')),
        h('div', { class: 'grow' }, h('b', {}, p.name, ' ', h('span', { class: 'muted small' }, p.version), ' ', !p.builtin && h('span', { class: 'chip' }, 'external'), p.error && h('span', { class: 'chip warn' }, 'failed')),
          h('span', {}, p.error || [p.description, p.protocols.length && `protocols: ${p.protocols.join(', ')}`, p.license].filter(Boolean).join(' · '))),
        h('div', { class: 'acts' },
          p.settings && h('button', { class: 'btn sm', onclick: () => pluginSettings(p) }, 'Settings'),
          !p.error && h('button', { class: 'btn sm' + (p.enabled ? ' danger' : ''), onclick: async () => { await api(`admin/plugins/${p.id}`, { method: 'PUT', body: { enabled: !p.enabled } }); state.kinds = await api('kinds'); loadAdmin(); } }, p.enabled ? 'Turn off' : 'Turn on')))))));
}
function pluginSettings(p) {
  dialog(`${p.name} settings`, p.settings.map((f) => fieldInput(f, p.values?.[f.key], p.secretsSet.includes(f.key))),
    { onSubmit: async (fd) => { const values = {}; for (const f of p.settings) values[f.key] = f.type === 'checkbox' ? fd.get('f_' + f.key) === 'on' : fd.get('f_' + f.key) ?? ''; await api(`admin/plugins/${p.id}`, { method: 'PUT', body: { values } }); toast('Saved'); loadAdmin(); } });
}
function invite(name = '', role = 'user', recover = false) {
  dialog(recover ? `Recovery link for ${name}` : 'Invite a user', [
    h('label', { class: 'field' }, 'User name', h('input', { name: 'name', value: name, required: true, readonly: recover, autocomplete: 'off', spellcheck: 'false', placeholder: 'e.g. alice' })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'admin', checked: role === 'admin' }), 'Admin (can invite users and change gateway settings)'),
  ], { submit: 'Create link', onSubmit: async (fd) => {
    const r = await api('admin/users', { method: 'POST', body: { name: fd.get('name'), role: fd.get('admin') === 'on' ? 'admin' : 'user', recover } });
    setTimeout(() => dialog('Invite link', [h('p', { class: 'muted' }, `Send this to ${fd.get('name')}. It works once and expires in ${r.expiresInHours} hours.`),
      h('div', { class: 'linkbox' }, h('input', { readonly: true, value: r.link }), h('button', { type: 'button', class: 'btn sm', onclick: () => copy(r.link) }, 'Copy'))], { cancel: 'Done' }), 0);
    loadAdmin();
  } });
}
function copy(t) { navigator.clipboard?.writeText(t).then(() => toast('Copied'), () => toast('Copy failed. Select and copy manually.', true)); }

// ---------------- sessions ----------------
async function openSession(u, d, mode = '') {
  const key = `s:${u.id}:${d.id}:${mode}`;
  if (state.sessions.has(key)) return go(key);
  const stage = h('div', { class: 'stage' });
  const ovText = h('div', {}, `Connecting to ${d.name}…`);
  const overlay = h('div', { class: 'overlay' }, h('div', {}, h('div', { class: 'spin' }), ovText, h('div', { class: 'muted small', style: 'margin-top:6px' }, `via ${u.name}`)));
  const stat = h('span', { class: 'stat' });
  const btn = (ic, label, title, fn, cls = '') => h('button', { title, onclick: fn, class: cls }, icon(ic), label && h('span', {}, label));
  const cadBtn = btn('cad', '', 'Send Ctrl+Alt+Del', () => handle?.ctrlAltDel?.());
  const kbd = softKeyboard(() => handle);
  const kbdBtn = btn('keyboard', '', 'Keyboard', () => kbd.toggle());
  kbdBtn.hidden = true;
  const capsule = h('div', { class: 'capsule tucked' },
    btn('back', '', 'Back to devices (keeps the session open)', () => go('devices')),
    h('span', { class: 'sep' }), stat,
    cadBtn, kbdBtn,
    btn('expand', '', 'Fullscreen', () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())),
    h('span', { class: 'sep' }),
    btn('x', 'End', 'Disconnect', () => sess.close(), 'end'));
  const el = h('section', { class: 'session' + (mode && mode !== 'desktop' ? ' term' : '') + (mode === 'files' ? ' files' : '') }, stage, overlay, capsule, kbd.el);
  let handle = null, statTimer = null;
  const sess = {
    el, title: mode && mode !== 'desktop' ? `${d.name} · ${(kindOf(u.kind)?.actions || []).find((x) => x.id === mode)?.label.toLowerCase() || mode}` : d.name, mode,
    focus() { handle?.focus?.(); },
    close() {
      clearInterval(statTimer); kbd.dispose();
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
    handle = await mod.mount(stage, { upstream, device: d, viewerConfig, wsUrl, publicMode: state.me.publicMode,
      onStatus: (t) => { overlay.hidden = !t; ovText.textContent = t || ''; },
      onClose: (why) => { overlay.hidden = false; overlay.classList.add('failed'); ovText.textContent = why || 'Disconnected.'; if (!overlay.querySelector('.btn')) overlay.firstChild.append(h('button', { class: 'btn', onclick: () => sess.close() }, 'Close')); } });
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
  } catch (e) { overlay.classList.add('failed'); ovText.textContent = 'Could not connect: ' + e.message; }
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
  const ta = h('textarea', { class: 'softkbd', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Type into the remote computer' });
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

// ---------------- sign-out, idle ----------------
function signedOut(msg = 'You were signed out.') { for (const s of [...state.sessions.values()]) s.close(); state.me = null; state.devices.clear(); showLogin(msg); }
async function logout(all = false) {
  if (all && !confirm('End every session of your account, on every computer?')) return;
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
  if (idle && state.me.publicMode && !state.sessions.size && left < 5 * 60_000) idle.textContent = `Signing out in ${Math.max(0, Math.ceil(left / 60000))} min`;
  if ((left <= 0 && !state.sessions.size) || Date.now() > state.me.expiresAt) logout(false);
}, 5000);
addEventListener('pagehide', () => { for (const s of [...state.sessions.values()]) s.close(); });

// ---------------- boot ----------------
async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('invite')) return showInvite(hash.get('invite'));
  const authErr = hash.get('auth-error');
  const goSecurity = location.hash === '#security';
  if (location.hash) history.replaceState(null, '', '/');
  try { state.me = await api('me'); } catch { return showLogin(authErr || ''); }
  try { state.methods = await (await fetch('/api/auth/methods', { cache: 'no-store' })).json(); } catch {}
  if (state.me.enrolling) return showEnroll();
  if (!state.me.modeAsked) return showModePrompt();
  state.kinds = await api('kinds');
  lastActivity = Date.now();
  state.view = goSecurity ? 'security' : 'devices';
  if (authErr) setTimeout(() => toast(authErr, true), 100);
  await loadUpstreams();
  if (goSecurity) loadSecurity();
}
start();
