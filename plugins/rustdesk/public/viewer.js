// RustDesk viewer: runs the CortenDesk client (AGPL-3.0, ./vendor/rdclient) in a same-origin
// frame. The frame gets its config through postMessage, never through the URL.
export async function mount(container, { upstream, device, viewerConfig, onStatus, onClose }) {
  const frame = document.createElement('iframe');
  frame.src = viewerConfig.mode === 'terminal' ? '/plugins/rustdesk/frame.html?mode=terminal' : '/plugins/rustdesk/frame.html';
  frame.allow = 'fullscreen; clipboard-read; clipboard-write; microphone';
  frame.title = `RustDesk ${device.name}`;
  container.append(frame);
  const onMsg = (e) => {
    if (e.source !== frame.contentWindow || e.origin !== location.origin) return;
    if (e.data?.t === 'rd-ready') frame.contentWindow.postMessage({ t: 'rd-config', rd: viewerConfig.rd, publicMode: viewerConfig.publicMode }, location.origin);
    if (e.data?.t === 'rd-started') onStatus('');
    if (e.data?.t === 'rd-error') onClose(e.data.message);
  };
  addEventListener('message', onMsg);
  onStatus(`Connecting to ${device.name} via ${upstream.name}…`);
  return {
    dispose() {
      removeEventListener('message', onMsg);
      try { frame.contentWindow?.postMessage({ t: 'rd-dispose' }, location.origin); } catch {}
      frame.src = 'about:blank';
      frame.remove();
    },
  };
}
