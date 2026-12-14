// Boots the vendored CortenDesk client inside rd.html once the parent sends the config.
// Shared-PC hygiene: CortenDesk can remember password hashes and preferences in
// localStorage, so this origin's web storage is wiped before start and on exit.
const wipe = () => { try { localStorage.clear(); sessionStorage.clear(); } catch {} };
wipe();
addEventListener('pagehide', wipe);

if (window.parent === window) {
  document.body.textContent = 'Open RustDesk sessions from the webremote device list.';
} else {
  addEventListener('message', async (e) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    if (e.data?.t === 'rd-dispose') { wipe(); return; }
    if (e.data?.t !== 'rd-config' || window.__RD__) return;
    const rd = e.data.rd;
    window.__RD__ = { ...rd, workerUrl: '/plugins/rustdesk/vendor/rdclient/session.worker.js' };
    try {
      await import('/plugins/rustdesk/vendor/rdclient/app.js');
      parent.postMessage({ t: 'rd-started' }, location.origin);
    } catch (err) {
      parent.postMessage({ t: 'rd-error', message: 'RustDesk client failed to load: ' + err.message }, location.origin);
    }
  });
  parent.postMessage({ t: 'rd-ready' }, location.origin);
}
