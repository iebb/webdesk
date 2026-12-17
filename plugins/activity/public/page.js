// Activity page (plugin page): recordings of agent runs, terminals and desktops.
//   /activity          the list, with a 24-hour / 7-day summary, filters and search
//   /activity/<id>     one recording: agent timeline (follows live runs), terminal or desktop player
// Uses the page sdk the core passes to mount(): h, icon, md, t, api, toast, lang, pressable, me.
export function mount(container, sdk, { rest, navigate }) {
  const { h, icon, md, t, toast, lang, pressable, me } = sdk;
  const api = (p, o) => sdk.api('plugins/activity/' + p, o);
  let kind = '', query = '', timer = null, dispose = null, alive = true;
  const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };
  const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
  const recIcon = (m) => (m.kind === 'agent' ? 'agent' : m.kind === 'desktop' ? 'monitor' : 'terminal');
  if (!document.querySelector('link[data-activity]')) document.head.append(h('link', { rel: 'stylesheet', href: '/plugins/activity/page.css', dataset: { activity: '1' } }));
  const root = h('div', { class: 'actpage' });
  container.append(root);
  const stop = () => { clearTimeout(timer); timer = null; try { dispose?.(); } catch {} dispose = null; };

  // ---------------- list ----------------
  const search = h('input', { type: 'search', placeholder: t('act.search'), autocomplete: 'off', oninput: () => { query = search.value; clearTimeout(search._t); search._t = setTimeout(list, 250); } });
  async function list() {
    stop();
    let items, sum;
    try { [items, sum] = await Promise.all([api(`recordings?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(query)}`, { bg: true }), api('summary', { bg: true })]); }
    catch (e) { root.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
    if (!alive || rest) return;
    const pol = sum.policy || {};
    const days = new Map();
    for (const m of items) { const d = new Date(m.started).toLocaleDateString(lang(), { weekday: 'short', month: 'short', day: 'numeric' }); if (!days.has(d)) days.set(d, []); days.get(d).push(m); }
    const row = (m) => {
      const who = m.kind === 'agent' ? `${m.agent || t('act.agent')} · ${m.user}` : m.viaAgent ? `${t('act.viaAgent')} · ${m.user}` : m.user;
      const conns = m.kind === 'agent' ? (m.connections || []).map((c) => c.name).join(', ') : m.connection?.name || '';
      const open = () => navigate(m.id);
      return h('div', { class: 'row actrow', onclick: open, ...pressable(open, m.title) },
        h('div', { class: 'kicon' }, icon(recIcon(m))),
        h('div', { class: 'grow' }, h('b', {}, m.title || '—'),
          h('span', {}, [who, conns, new Date(m.started).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' }), m.ended ? fmtDur(m.ended - m.started) : null].filter(Boolean).join(' · ')),
          m.commands?.length > 0 && h('span', { class: 'mono actcmds' }, m.commands.slice(0, 3).join('  ·  '))),
        h('div', { class: 'actchips' },
          m.live && h('span', { class: 'chip rec' }, '● ' + t('act.live')),
          m.kind === 'agent' && h('span', { class: 'chip' }, t('act.steps', { n: m.tools || 0 })),
          m.approvals > 0 && h('span', { class: 'chip' }, t('act.approved', { n: m.approvals })),
          m.errors > 0 && h('span', { class: 'chip warn' }, t('act.errors', { n: m.errors })),
          m.interrupted && h('span', { class: 'chip warn' }, t('act.interrupted')),
          h('span', { class: 'muted small' }, fmtSize(m.bytes || 0))));
    };
    const stat = (n, label, cls = '') => h('div', { class: 'actstat ' + cls }, h('b', {}, String(n)), h('span', {}, label));
    const off = [!pol.agents && t('act.agents'), !pol.terminals && t('act.terminals'), !pol.desktops && t('act.desktops')].filter(Boolean);
    root.replaceChildren(
      h('div', { class: 'actstats' },
        stat(sum.day.runs, t('act.sRuns')), stat(sum.day.steps, t('act.sSteps')), stat(sum.day.approvals, t('act.sApprovals')),
        stat(sum.day.errors, t('act.sErrors'), sum.day.errors ? 'warn' : ''), stat(sum.day.terminals + sum.day.desktops, t('act.sSessions')),
        sum.live > 0 && stat(sum.live, t('act.live'), 'rec'), h('span', { class: 'muted small actspan' }, t('act.last24'))),
      h('div', { class: 'actbar' },
        h('div', { class: 'filters' }, [['', 'act.all'], ['agent', 'act.agents'], ['terminal', 'act.terminals'], ['desktop', 'act.desktops']].map(([id, key]) => h('button', { class: 'btn sm' + (kind === id ? ' on' : ''), onclick: () => { kind = id; list(); } }, t(key)))),
        h('div', { class: 'search' }, icon('search'), search),
        h('button', { class: 'icon-act', title: t('common.refresh'), onclick: list }, icon('refresh'))),
      h('p', { class: 'muted small actnote' }, t('act.policy', { days: pol.retentionDays || 30 }) + (off.length ? ' ' + t('act.off', { list: off.join(', ') }) : '')),
      items.length ? h('div', { class: 'cards' }, [...days].map(([d, xs]) => h('div', { class: 'card actday' }, h('div', { class: 'actdate' }, d), xs.map(row))))
        : h('div', { class: 'empty' }, h('h3', {}, query ? t('pal.none') : t('act.emptyTitle')), !query && h('p', {}, t('act.empty'))));
    if (items.some((m) => m.live)) timer = setTimeout(() => { if (alive && !rest) list(); }, 10_000);
  }

  // ---------------- one recording ----------------
  async function show(id) {
    stop();
    let m; try { m = await api(`recordings/${encodeURIComponent(id)}`); } catch (e) { root.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
    if (!alive || rest !== id) return;
    const back = h('button', { class: 'btn sm ghost', onclick: () => navigate('') }, icon('back'), t('act.back'));
    const dl = !me.publicMode && h('a', { class: 'btn sm', href: `/api/plugins/activity/recordings/${encodeURIComponent(id)}/data?download=1`, download: '' }, t('act.download'));
    const del = m.canDelete && !m.live && h('button', { class: 'btn sm danger', onclick: async () => { if (!confirm(t('act.deleteConfirm'))) return; try { await api(`recordings/${encodeURIComponent(id)}`, { method: 'DELETE' }); navigate(''); } catch (e) { toast(e.message, true); } } }, t('common.remove'));
    const meta = [m.kind === 'agent' ? m.agent : null, m.user, m.connection?.name, new Date(m.started).toLocaleString(lang()), m.live ? '● ' + t('act.live') : m.ended ? fmtDur(m.ended - m.started) : null].filter(Boolean).join(' · ');
    const stage = h('div', { class: 'recstage' }, h('div', { class: 'skeleton', style: 'height:200px' }));
    root.replaceChildren(h('div', { class: 'rechead' }, back, h('div', { class: 'grow' }, h('b', {}, m.title), h('span', { class: 'muted small' }, meta)), h('div', { class: 'acts' }, dl, del)), stage);
    if (me.publicMode) { stage.replaceChildren(h('p', { class: 'muted' }, t('act.shared'))); return; }
    const url = `/api/plugins/activity/recordings/${encodeURIComponent(id)}/data`;
    if (m.kind === 'desktop') { dispose = await desktopPlayer(stage, url); return; }
    const load = async () => { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText); return r.text(); };
    let text; try { text = await load(); } catch (e) { stage.replaceChildren(h('p', { class: 'err' }, e.message)); return; }
    if (m.kind === 'terminal') { dispose = await terminalPlayer(stage, text); return; }
    agentTimeline(stage, text, m);
    // A run that is still going: follow it.
    if (m.live) {
      const follow = async () => {
        if (!alive || rest !== id) return;
        try { const [mm, tx] = await Promise.all([api(`recordings/${encodeURIComponent(id)}`, { bg: true }), load()]); agentTimeline(stage, tx, mm); if (mm.live) timer = setTimeout(follow, 3000); } catch {}
      };
      timer = setTimeout(follow, 3000);
    }
  }

  function agentTimeline(stage, text, m) {
    const ev = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const t0 = ev[0]?.at || m.started;
    const at = (e) => h('span', { class: 'tl-at' }, '+' + fmtDur(e.at - t0));
    const AP = { user: ['ok', 'act.apUser'], auto: ['warn', 'act.apAuto'], declined: ['bad', 'act.apDeclined'], denied: ['bad', 'act.apDenied'] };
    const items = ev.map((e) => {
      if (e.t === 'prompt') return h('div', { class: 'tl tl-prompt' }, h('div', { class: 'tl-head' }, icon('users'), h('b', {}, t('act.prompt')), at(e)), h('div', { class: 'tl-body' }, e.text));
      if (e.t === 'reply') return h('div', { class: 'tl tl-reply' }, h('div', { class: 'tl-head' }, icon('agent'), h('b', {}, t('act.reply')), at(e)), h('div', { class: 'tl-body' }, md(e.text || '')));
      if (e.t === 'note') return h('div', { class: 'tl tl-note' }, h('div', { class: 'tl-head' }, icon('x'), h('b', {}, e.text), at(e)));
      if (e.t !== 'tool') return null;
      const cmd = e.input && (e.input.command || e.input.path || e.input.url);
      const ap = AP[e.approval], out = String(e.output ?? '');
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

  // asciicast v2 player: play/pause, speed, idle skipping (gaps over 1 s shortened), seek.
  async function terminalPlayer(stage, text) {
    const lines = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const head = lines[0] && !Array.isArray(lines[0]) ? lines.shift() : { width: 80, height: 24 };
    const raw = lines.filter((e) => Array.isArray(e) && (e[1] === 'o' || e[1] === 'r'));
    await loadXterm();
    const css = getComputedStyle(document.documentElement);
    const term = new window.Terminal({ cols: head.width || 80, rows: head.height || 24, disableStdin: true, scrollback: 5000, fontFamily: '"Google Sans Code", ui-monospace, monospace', fontSize: 13,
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
    const playBtn = h('button', { class: 'btn sm primary' }, icon('play'), t('act.play'));
    const setPlaying = (on) => { playing = on; playBtn.replaceChildren(...(on ? [t('act.pause')] : [icon('play'), t('act.play')])); };
    const tick = (now) => {
      if (!playing) return;
      pos += ((now - last) / 1000) * speed; last = now;
      while (idx < evs.length && evs[idx][0] <= pos) apply(evs[idx++]);
      showClock();
      if (idx >= evs.length) { setPlaying(false); return; }
      raf = requestAnimationFrame(tick);
    };
    playBtn.onclick = () => {
      if (playing) { cancelAnimationFrame(raf); setPlaying(false); return; }
      if (idx >= evs.length) seek(0);
      setPlaying(true); last = performance.now(); raf = requestAnimationFrame(tick);
    };
    slider.addEventListener('input', () => seek(Number(slider.value) / 10));
    const speedSel = h('select', { class: 'recspeed', 'aria-label': t('act.speed'), onchange: (e) => { speed = Number(e.target.value); } }, [1, 2, 4, 8, 16].map((n) => h('option', { value: n }, n + '×')));
    const idleBox = h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { skipIdle = e.target.checked; const p = total ? pos / total : 0; evs = timeline(); total = evs.length ? evs[evs.length - 1][0] : 0; slider.max = String(Math.max(1, Math.ceil(total * 10))); seek(p * total); } }), t('act.skipIdle'));
    stage.replaceChildren(h('div', { class: 'recbar' }, h('div', { class: 'acts' }, playBtn, h('button', { class: 'btn sm', onclick: () => seek(total) }, t('act.end'))), slider, clock, speedSel, idleBox), screen);
    term.open(screen);
    showClock();
    return () => { playing = false; cancelAnimationFrame(raf); term.dispose(); };
  }

  // RDP/VNC: Apache Guacamole's own recording player, streamed through a static tunnel.
  async function desktopPlayer(stage, url) {
    const { default: Guacamole } = await import('/plugins/guacamole/vendor/guacamole/guacamole-common.js').catch(() => ({}));
    if (!Guacamole) { stage.replaceChildren(h('p', { class: 'err' }, t('act.needGuac'))); return null; }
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
    return () => { try { rec.pause(); rec.disconnect(); } catch {} };
  }

  const draw = () => (rest ? show(rest) : list());
  draw();
  return {
    update(r) { rest = r || ''; draw(); },
    dispose() { alive = false; stop(); root.remove(); },
  };
}

let xtermReady;
function loadXterm() {
  const script = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); });
  if (!xtermReady) {
    if (!document.querySelector('link[data-xterm]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/xterm/xterm.css'; l.dataset.xterm = '1'; document.head.append(l); }
    xtermReady = window.Terminal ? Promise.resolve() : script('/vendor/xterm/xterm.js');
  }
  return xtermReady;
}
