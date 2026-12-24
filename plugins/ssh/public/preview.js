// Web apps on an SSH host, or that it can reach, shown in a frame (../server/preview.js). Each app has a web
// address of its own, so its pages can't touch webdesk; webdesk can't look into them either.
import { keepAlive } from '/sdk/keepalive.js';
import { handlePrompt } from '/sdk/prompts.js';
import { h } from '/app/core/dom.js';
import { icon } from '/app/core/icons.js';
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('ssh', strings);

const last = new Map(); // connection -> the app shown last, so Reconnect brings it back
const short = (address, path = '/') => address.replace(/^http:\/\//, '') + (path === '/' ? '' : path);

export async function mount(container, { upstream, wsUrl, viewerConfig: { publicMode, previews }, onStatus, onClose }) {
  if (!document.querySelector('link[data-sshpv]')) document.head.append(h('link', { rel: 'stylesheet', href: '/plugins/ssh/preview.css', 'data-sshpv': '1' }));
  if (!previews) { // only admins get here: see listDevices
    onStatus('');
    const note = h('div', { class: 'pv' }, h('div', { class: 'pv-stage' }, h('div', { class: 'pv-home' }, h('h3', {}, t('ssh.pv.setupTitle')), h('p', { class: 'muted' }, t('ssh.pv.setupText')),
      h('button', { type: 'button', class: 'btn primary', onclick: async () => (await import('/app/core/router.js')).go('admin') }, t('ssh.pv.setupGo')))));
    container.append(note);
    return { dispose() { note.remove(); } };
  }

  const recentKey = `webdesk.preview.${upstream.id}`;
  const recent = () => { if (publicMode) return []; try { return JSON.parse(localStorage.getItem(recentKey) || '[]'); } catch { return []; } };
  const remember = (a) => { if (publicMode) return; try { localStorage.setItem(recentKey, JSON.stringify([a, ...recent().filter((x) => x !== a)].slice(0, 5))); } catch {} };

  let disposed = false, error = '', ports = null, shown = null; // shown: { id, address, path, origin }
  const button = (ic, label, run) => h('button', { type: 'button', class: 'btn sm', title: label, 'aria-label': label, onclick: run }, icon(ic));
  const home = button('grid', t('ssh.pv.apps'), () => showHome()), reload = button('refresh', t('ssh.pv.reload'), () => showFrame());
  const input = h('input', { type: 'text', placeholder: t('ssh.pv.address'), 'aria-label': t('ssh.pv.address'), spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', inputmode: 'url' });
  const cert = h('span', { class: 'chip warn', hidden: true, title: t('ssh.pv.certHint') }, t('ssh.pv.cert'));
  const tab = h('a', { class: 'btn sm', target: '_blank', rel: 'noopener', title: t('ssh.pv.newTab'), 'aria-label': t('ssh.pv.newTab') }, icon('newtab'), h('span', {}, t('ssh.pv.newTab')));
  const problem = h('p', { class: 'err pv-err', hidden: true });
  const stage = h('div', { class: 'pv-stage' });
  const root = h('div', { class: 'pv' },
    h('form', { class: 'pv-bar', onsubmit: (e) => { e.preventDefault(); open(input.value); } }, h('div', { class: 'pv-group' }, home, reload), input, cert, !publicMode && tab), problem, stage);
  container.append(root);

  const ws = new WebSocket(`${wsUrl}?mode=preview`);
  keepAlive(ws);
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  function open(address) { problem.hidden = true; if (address.trim()) send({ t: 'open', address }); else input.focus(); }

  function showHome() {
    shown = null; cert.hidden = true; reload.disabled = true; tab.hidden = true; input.value = '';
    const item = (address, name, ic) => h('button', { type: 'button', class: 'pv-app', onclick: () => open(address) }, icon(ic), h('b', {}, short(address)), name && h('span', { class: 'muted small' }, name));
    const old = recent().filter((a) => !ports?.some((p) => short(p.address) === a));
    stage.replaceChildren(h('div', { class: 'pv-home' },
      h('div', { class: 'pv-head' }, h('h3', {}, t('ssh.pv.running')), h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { ports = null; send({ t: 'ports' }); showHome(); } }, icon('refresh'), t('ssh.pv.refresh'))),
      !ports ? h('p', { class: 'muted' }, t('ssh.pv.looking')) : ports.length ? h('div', { class: 'pv-list' }, ports.map((p) => item(p.address, p.name, 'globe'))) : h('p', { class: 'muted' }, t('ssh.pv.none')),
      old.length > 0 && [h('h3', {}, t('ssh.pv.recent')), h('div', { class: 'pv-list' }, old.map((a) => item(a, '', 'note')))],
      h('p', { class: 'muted small' }, t('ssh.pv.help'))));
  }
  const link = (frame) => `/api/previews/${shown.id}?${new URLSearchParams({ ...(frame ? { frame: '1' } : {}), path: shown.path })}`;
  const label = () => { if (document.activeElement !== input) input.value = short(shown.address, shown.path); tab.href = link(false); };
  function showFrame() {
    if (!shown) return;
    reload.disabled = false; tab.hidden = false; label();
    // The page gets scripts, forms, dialogs and new tabs, but it can't send this tab elsewhere. No downloads on a shared computer.
    stage.replaceChildren(h('iframe', { src: link(true), title: shown.address, referrerpolicy: 'no-referrer',
      sandbox: `allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock${publicMode ? '' : ' allow-popups allow-popups-to-escape-sandbox allow-downloads'}`,
      allow: publicMode ? 'fullscreen' : 'fullscreen; clipboard-write' }));
  }
  // The address for previews was changed after this page was loaded: the page's own rules still name the old one.
  const blocked = (e) => { if (e.effectiveDirective === 'frame-src' && shown) stage.replaceChildren(h('div', { class: 'pv-home' }, h('p', {}, t('ssh.pv.stale')), h('button', { type: 'button', class: 'btn primary', onclick: () => location.reload() }, t('ssh.pv.staleGo')))); };
  document.addEventListener('securitypolicyviolation', blocked);

  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (handlePrompt(container, ws, m, { onWait: onStatus })) return onStatus('');
    if (m.t === 'error') error = m.message;
    else if (m.t === 'ready') { onStatus(''); const a = last.get(upstream.id); if (a) open(a); else { showHome(); input.focus({ preventScroll: true }); } }
    else if (m.t === 'ports') { ports = m.list; if (!shown && stage.querySelector('.pv-home')) showHome(); }
    else if (m.t === 'opened') { input.blur(); cert.hidden = true; shown = m; last.set(upstream.id, short(m.address, m.path)); showFrame(); }
    else if (m.t === 'at' && m.id === shown?.id) { if (!shown.kept) { shown.kept = true; remember(last.get(upstream.id)); } shown.path = m.path; last.set(upstream.id, short(shown.address, m.path)); label(); }
    else if (m.t === 'cert' && m.id === shown?.id) cert.hidden = false;
    else if (m.t === 'bad') { problem.textContent = m.message; problem.hidden = false; if (!shown) showHome(); }
  };
  ws.onclose = () => { if (!disposed) onClose(error || t('ssh.disconnected')); };

  return { focus: () => (stage.querySelector('iframe') || input).focus({ preventScroll: true }), dispose() {
    disposed = true; document.removeEventListener('securitypolicyviolation', blocked);
    // On a shared computer, have the browser forget what the app stored.
    if (publicMode && shown) { const f = h('iframe', { src: `${shown.origin}/.webdesk/end`, hidden: true }); document.body.append(f); setTimeout(() => f.remove(), 4000); }
    try { ws.close(); } catch {} root.remove(); container.querySelectorAll('.termcard').forEach((c) => c.remove());
  } };
}
