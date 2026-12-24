// A remote session: opens the viewer and wraps it with the session bar.
import { t } from '../../i18n/index.js';
import { api } from '../core/api.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { kindOf } from '../core/kinds.js';
import { loadDevices } from '../views/devices.js';
import { orgKey } from '../views/organizer.js';
import { go } from '../core/router.js';
import { pathLabel, pathOf, setPath } from './session-path.js';
import { renderShell } from '../views/shell.js';
import { softKeyboard } from './soft-keyboard.js';
import { state } from '../core/state.js';
import { toast } from '../core/ui.js';

// Is this kind of session recorded right now (admin policy)? Shown as ● REC in the session bar.
function recordedNow(u, mode) {
  const p = state.recording; if (!p) return false;
  if (u.kind === 'rdp' || u.kind === 'vnc') return p.desktop;
  if (u.kind === 'workspace') return p.terminal && mode !== 'login';
  if (u.kind === 'ssh') return p.terminal && ['terminal', 'agent', 'docker', ''].includes(mode);
  return false;
}

export async function openSession(u, d, mode = '') {
  const key = `s:${u.id}:${d.id}:${mode}`;
  if (state.sessions.has(key)) return go(key);
  let stage = h('div', { class: 'stage' });
  const ovText = h('div', {}, t('sess.connecting', { name: d.name }));
  const overlay = h('div', { class: 'overlay' }, h('div', {}, h('div', { class: 'spin' }), ovText, h('div', { class: 'muted small', style: 'margin-top:6px' }, t('sess.via', { name: u.name }))));
  const stat = h('span', { class: 'stat' });
  const btn = (ic, label, title, fn, cls = '') => h('button', { title, onclick: fn, class: cls }, icon(ic), label && h('span', {}, label));
  const cadBtn = btn('cad', '', t('sess.cad'), () => handle?.ctrlAltDel?.());
  const kbd = softKeyboard(() => handle);
  const kbdBtn = btn('keyboard', '', t('sess.keyboard'), () => kbd.toggle());
  kbdBtn.hidden = true;
  const tools = h('span', { class: 'tools', hidden: true }); // the viewer's own buttons, such as a terminal's snippets
  // Shows the chosen path; a click switches to the other one and reconnects.
  const flipPath = () => { setPath(u, d, pathOf(u, d) === 'server' ? 'direct' : 'server'); sess.reconnect(); };
  const pathBtn = h('button', { class: 'pathbtn', onclick: flipPath }), pathAlt = h('button', { class: 'btn', onclick: flipPath });
  const drawPath = () => { const p = pathOf(u, d); if (!p) return; const to = pathLabel(p === 'server' ? 'direct' : 'server'); pathBtn.replaceChildren(icon(p === 'server' ? 'server' : 'links'), h('span', {}, pathLabel(p))); pathBtn.title = `${t('path.hint.' + p)} ${t('path.switch', { to })}`; pathAlt.textContent = t('path.try', { to }); };
  const capsule = h('div', { class: 'capsule tucked' },
    btn('back', '', t('sess.back'), () => go('devices')),
    h('span', { class: 'sep' }), stat,
    recordedNow(u, mode) && h('span', { class: 'recdot', title: t('act.recordedHint') }, '● REC'),
    cadBtn, kbdBtn, tools,
    pathOf(u, d) && pathBtn,
    btn('expand', '', t('sess.fullscreen'), () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())),
    btn('refresh', '', t('sess.reconnect'), () => sess.reconnect()),
    h('span', { class: 'sep' }),
    btn('x', t('sess.end'), t('sess.disconnect'), () => { handle?.end?.(); sess.close(); }, 'end'));
  const el = h('section', { class: 'session' + (mode && mode !== 'desktop' ? ' term' : '') + (mode === 'files' ? ' files' : '') }, stage, overlay, capsule, kbd.el);
  let handle = null, statTimer = null, snapTimer = null, firstSnap = null;
  let attempt = 0; // each (re)connect gets a number; callbacks from an older one are ignored
  const dot = h('span', { class: 'dot' });
  // 'connecting' | 'on' | 'off', shown as the dot in the session's tab
  const setLink = (x) => { sess.link = x; dot.className = 'dot' + (x === 'on' ? ' on' : x === 'off' ? ' lost' : ''); };
  const ovActs = h('div', { class: 'ovacts', hidden: true },
    h('button', { class: 'btn primary', onclick: () => sess.reconnect() }, icon('refresh'), t('sess.reconnect')),
    pathOf(u, d) && pathAlt,
    h('button', { class: 'btn', onclick: () => sess.close() }, t('common.close')));
  overlay.firstChild.append(ovActs);
  const lost = (msg) => { overlay.hidden = false; overlay.classList.add('failed'); ovText.textContent = msg; ovActs.hidden = false; setLink('off'); };
  // Let go of the current connection; the tab stays.
  const drop = () => {
    attempt++; clearInterval(statTimer); clearInterval(snapTimer); clearTimeout(firstSnap); takeSnapshot();
    try { handle?.dispose(); } catch {}
    handle = null; tools.hidden = true;
  };
  // Remote desktops: keep a small snapshot of the screen for the device card (every minute and on close).
  const takeSnapshot = () => { if (mode && mode !== 'desktop') return; const img = snapshotOf(handle, stage); if (img) { state.thumbs[orgKey(u, d)] = { at: Date.now(), image: img }; api(`thumbs/${u.id}/${encodeURIComponent(d.id)}`, { method: 'POST', body: { image: img }, bg: true }).catch(() => {}); } };
  const sess = {
    el, dot, link: 'connecting', title: mode && mode !== 'desktop' ? `${d.name} · ${(kindOf(u.kind)?.actions || []).find((x) => x.id === mode)?.label.toLowerCase() || mode}` : d.name, mode,
    get tools() { return handle?.tools || []; },
    focus() { handle?.focus?.(); },
    /** Close the tab. Some viewers, such as terminals, leave their program running. */
    leave() { const kept = handle?.keeps?.(); sess.close(); if (kept) { toast(t('sess.kept', { name: d.name })); setTimeout(() => loadDevices(u), 300); } },
    close() {
      drop(); kbd.dispose(); el.remove(); state.sessions.delete(key);
      if (state.view === key) state.view = 'devices';
      if (state.me) renderShell();
    },
    reconnect() {
      if (mode === 'editor' && sess.link === 'on' && !confirm(t('sess.reconnectEditor'))) return;
      drop();
      const fresh = h('div', { class: 'stage' }); stage.replaceWith(fresh); stage = fresh;
      overlay.hidden = false; overlay.classList.remove('failed'); ovActs.hidden = true; stat.textContent = '';
      ovText.textContent = t('sess.connecting', { name: d.name });
      if (state.view !== key) go(key);
      connect();
    },
  };
  state.sessions.set(key, sess);
  go(key);
  setTimeout(() => capsule.classList.add('tucked'), 2500);
  capsule.classList.remove('tucked');
  return connect();

  async function connect() {
  const mine = ++attempt, current = () => mine === attempt;
  setLink('connecting'); drawPath();
  const via = pathOf(u, d);
  try {
    const qs = new URLSearchParams({ ...(mode ? { mode } : {}), ...(via ? { path: via } : {}) }).toString();
    const { viewer, viewerConfig, upstream } = await api(`upstreams/${u.id}/devices/${encodeURIComponent(d.id)}/viewer${qs ? '?' + qs : ''}`);
    const mod = await import(viewer); // a URL under /plugins/<id>/
    if (!current()) return;
    const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/session/${u.id}/${encodeURIComponent(d.id)}${via ? '?path=' + via : ''}`;
    snapTimer = setInterval(takeSnapshot, 60_000); firstSnap = setTimeout(takeSnapshot, 8000);
    const mounted = await mod.mount(stage, { upstream, device: d, viewerConfig, wsUrl, publicMode: state.me.publicMode,
      onStatus: (s) => { if (!current() || sess.link === 'off') return; overlay.hidden = !s; ovText.textContent = s || ''; setLink(s ? 'connecting' : 'on'); },
      onClose: (why) => { if (current()) lost(why || t('sess.disconnected')); } });
    if (!current()) { try { mounted?.dispose?.(); } catch {} return; } // closed or reconnected meanwhile
    handle = mounted;
    cadBtn.hidden = !handle?.ctrlAltDel;
    tools.replaceChildren(...sess.tools.map((x) => btn(x.icon, '', x.label, x.run))); tools.hidden = !sess.tools.length;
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
  } catch (e) { if (current()) lost(t('sess.failed', { msg: e.message })); }
  }
}

function snapshotOf(handle, stage) {
  try {
    let src = handle?.snapshot?.() || null;
    const v = stage.querySelector('video');
    if (!src && v && v.videoWidth) src = v;
    if (!src) return null;
    const w = src.videoWidth || src.width, hgt = src.videoHeight || src.height;
    if (!w || !hgt) return null;
    const scale = Math.min(1, 480 / w), c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(hgt * scale);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.68);
  } catch { return null; }
}
