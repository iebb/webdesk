// Code editor with git for SSH hosts: connects, then hands over to editor/ui.js.
// Vanilla DOM + vendored CodeMirror 5. Talks the JSON protocol documented in ../server/editor/index.js
// over /ws/session/...?mode=editor.
import { keepAlive } from '/sdk/keepalive.js';
import { handlePrompt } from '/sdk/prompts.js';
import { register, t as tr } from '/i18n/index.js';
import { loadAssets } from './editor/codemirror.js';
import { buildUI } from './editor/ui.js';
import strings from './i18n.js';
register('ssh', strings);

export async function mount(container, { wsUrl, viewerConfig = {}, device = {}, publicMode, onStatus = () => {}, onClose = () => {} }) {
  publicMode = !!(publicMode ?? viewerConfig.publicMode);
  // Remember the tree root and recent files per connection, but never on a shared computer.
  const storeKey = 'webdesk.editor:' + (() => { try { return new URL(wsUrl).pathname; } catch { return String(wsUrl); } })();
  const store = {
    get() { if (publicMode) return {}; try { return JSON.parse(localStorage.getItem(storeKey)) || {}; } catch { return {}; } },
    set(patch) { if (publicMode) return; try { localStorage.setItem(storeKey, JSON.stringify({ ...store.get(), ...patch })); } catch {} },
  };

  onStatus(tr('ssh.ed.connecting'));
  const cmReady = loadAssets();
  cmReady.catch(() => {});
  const ws = new WebSocket(wsUrl + '?mode=editor');
  keepAlive(ws);
  let disposed = false, nextId = 1, ui = null;
  const pending = new Map();
  const request = (op, args = {}, onProgress) => new Promise((resolve, reject) => {
    if (ws.readyState !== 1) return reject(new Error(tr('ssh.disconnectedErr')));
    const id = nextId++;
    pending.set(id, { resolve, reject, onProgress });
    ws.send(JSON.stringify({ id, op, ...args }));
  });
  ws.onmessage = async (e) => {
    if (typeof e.data !== 'string') return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (handlePrompt(container, ws, m, { onWait: onStatus })) { onStatus(''); return; }
    if (m.t === 'ready') {
      try { const CM = await cmReady; if (disposed) return; ui = buildUI({ CodeMirror: CM, container, home: m.home || '/', publicMode, request, store }); onStatus(''); }
      catch (err) { onClose(err.message); }
      return;
    }
    if (m.t === 'error') { onClose(m.message); return; }
    const p = pending.get(m.id); if (!p) return;
    if (m.progress != null) { p.onProgress?.(m.progress); return; }
    pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error), { conflict: !!m.conflict, mtime: m.mtime }));
    else p.resolve(m);
  };
  ws.onclose = () => {
    for (const p of pending.values()) p.reject(new Error(tr('ssh.disconnectedErr')));
    pending.clear();
    if (!disposed) onClose(ui?.dirtyCount() ? tr('ssh.ed.disconnectedUnsaved') : tr('ssh.disconnected'));
  };
  const onBeforeUnload = (e) => { if (ui?.dirtyCount()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);

  return {
    focus: () => ui?.focus(),
    hasUnsavedChanges: () => !!ui?.dirtyCount(),
    dispose() {
      disposed = true;
      window.removeEventListener('beforeunload', onBeforeUnload);
      try { ws.close(); } catch {}
      ui?.dispose();
      container.querySelectorAll('.termcard').forEach((x) => x.remove());
    },
  };
}
