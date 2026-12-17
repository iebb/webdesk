// Keeps this browser's clipboard and the device's in step.
// Off on shared computers: remote text must not land in a shared PC's clipboard, and local text must not
// leak to the host. On your own device: copy on the host -> it is in your clipboard; Cmd/Ctrl+V in the
// viewer sends your clipboard first, then the keystroke.
import { ClipboardSync, hostSupportsClipboard } from './clipboard.js';
import { decodeWire } from '../lib/wire.js';

/** channel(): the open data channel for clipboard messages, or null. hostOs(): 'mac' | 'windows' | null. */
export function clipboardBridge({ enabled, channel, hostOs }) {
  const clip = enabled && navigator.clipboard ? new ClipboardSync(decodeWire) : null;
  let host = false; let pendingCopy = null;
  const post = (messages) => { const ch = channel(); if (ch) for (const m of messages) ch.send(Uint8Array.from(m)); };
  const writeLocal = (text) => navigator.clipboard.writeText(text).then(() => { pendingCopy = null; }, () => { pendingCopy = text; });
  const send = (text) => { if (clip && host && channel()) post(clip.offer(text, hostOs())); };
  return {
    enabled: !!clip,
    get active() { return !!clip && host; },
    send,
    /** The host's echo response says whether it can do this. */
    hostReady(echo) { host = !!clip && hostSupportsClipboard(echo, decodeWire); if (host) this.syncQuietly(); },
    receive(data) {
      if (!clip) return;
      const { text, replies } = clip.receive(data);
      post(replies);
      if (text != null) writeLocal(text); // may need a user gesture: retried on the next click or key
    },
    flush() { if (pendingCopy != null) writeLocal(pendingCopy); },
    /** Read the local clipboard without prompting: only when the browser already allows it. */
    async syncQuietly() {
      if (!clip || !host || !document.hasFocus()) return;
      try { const p = await navigator.permissions.query({ name: 'clipboard-read' }); if (p.state !== 'granted') return; } catch { return; }
      try { send(await navigator.clipboard.readText()); } catch { /* not allowed now */ }
    },
  };
}
