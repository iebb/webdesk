// Turns mouse, wheel and key events on the picture into input messages for the device.
import { contentRect, motion, wheel } from './input-state.js';

/** getInput(): the InputState, or null while view-only. send(message). Returns { releaseAll, dispose }. */
export function captureInput({ root, video, audio, clip, getInput, send }) {
  const listeners = [];
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); listeners.push(() => target.removeEventListener(type, fn, opts)); };
  const sendAll = (messages) => { for (const m of messages) send(m); };
  let moveFrame = 0; let pendingMove = null; let pasting = null; const heldKeys = [];

  // ---- mouse ----
  const at = (ev) => {
    const r = video.getBoundingClientRect();
    const c = contentRect(r.width, r.height, video.videoWidth, video.videoHeight);
    return c && motion(c, ev.clientX - r.left, ev.clientY - r.top);
  };
  const flushMove = (ev) => { const m = at(ev); if (m) send(m); pendingMove = null; };
  on(video, 'pointermove', (ev) => {
    if (!getInput()) return;
    const m = at(ev); if (!m) return;
    pendingMove = m;
    if (!moveFrame) moveFrame = requestAnimationFrame(() => { moveFrame = 0; if (pendingMove) send(pendingMove); pendingMove = null; });
  });
  on(video, 'pointerdown', (ev) => {
    clip.flush();
    root.focus({ preventScroll: true });
    audio.play().catch(() => {});
    const input = getInput(); if (!input) return;
    ev.preventDefault();
    try { video.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    flushMove(ev);
    const m = input.button(ev.button, true); if (m) send(m);
  });
  on(video, 'pointerup', (ev) => {
    const input = getInput(); if (!input) return;
    ev.preventDefault();
    flushMove(ev);
    const m = input.button(ev.button, false); if (m) send(m);
  });
  // A lost mouse-up (capture cancelled, window switched) would leave the remote button held down.
  const releaseButtons = () => sendAll(getInput()?.releaseButtons() || []);
  on(video, 'pointercancel', releaseButtons);
  on(video, 'lostpointercapture', releaseButtons);
  on(video, 'wheel', (ev) => { if (!getInput()) return; ev.preventDefault(); const m = wheel(ev.deltaX, ev.deltaY, ev.deltaMode); if (m) send(m); }, { passive: false });
  on(video, 'contextmenu', (ev) => ev.preventDefault());

  // ---- keyboard ----
  const keyNow = (down, ev) => {
    const input = getInput(); if (!input) return;
    if (ev.repeat && down) return; // input.rs ignores repeats of held keys
    if (down) { const r = input.unstick(ev.code); if (r) send(r); }
    const m = input.key(ev.code, down); if (m) send(m);
    // macOS: keys pressed with Cmd never get a key-up, so release them when Cmd itself goes up.
    if (!down && (ev.code === 'MetaLeft' || ev.code === 'MetaRight' || ev.key === 'Meta')) sendAll(input.releaseNonModifiers());
  };
  const onKey = (down) => (ev) => {
    if (!getInput()) return;
    ev.preventDefault(); ev.stopPropagation();
    if (down) clip.flush();
    if (pasting) { heldKeys.push([down, ev]); return; }
    if (down && clip.active && ev.code === 'KeyV' && (ev.ctrlKey || ev.metaKey) && !ev.repeat) {
      heldKeys.push([down, ev]);
      pasting = navigator.clipboard.readText().then(clip.send, () => {})
        .then(() => new Promise((r) => setTimeout(r, 150))) // let the host apply it before the keystroke
        .finally(() => { pasting = null; for (const [d, e] of heldKeys.splice(0)) keyNow(d, e); });
      return;
    }
    keyNow(down, ev);
  };
  on(root, 'keydown', onKey(true));
  on(root, 'keyup', onKey(false));

  // ---- let go of everything when the viewer loses focus ----
  const releaseAll = () => sendAll(getInput()?.releaseAll() || []);
  on(root, 'blur', releaseAll);
  on(window, 'blur', releaseAll);
  on(document, 'visibilitychange', () => { if (document.hidden) releaseAll(); });
  if (clip.enabled) on(window, 'focus', () => clip.syncQuietly());

  return {
    releaseAll,
    dispose() { for (const off of listeners.splice(0)) off(); if (moveFrame) cancelAnimationFrame(moveFrame); moveFrame = 0; },
  };
}
