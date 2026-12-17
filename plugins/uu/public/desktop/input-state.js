// Which keys and buttons are held, and the input messages to send for mouse, wheel and keyboard.
// Port of VallierDev/uu-remote-linux src/viewer/input.rs + sdl.rs (GPL-3.0).
import { HID, macKeycode, windowsVk } from './keymap.js';

/** input.rs Input: de-duplicates aliased physical keys and held buttons; release_all on blur. */
export class InputState {
  constructor(mac) { this.mac = !!mac; this.keys = new Map(); this.buttons = new Set(); }
  key(code, down) {
    const scan = HID[code];
    if (scan === undefined) return null;
    const vk = this.mac ? macKeycode(scan) : windowsVk(scan);
    if (vk == null) return null;
    let changed;
    if (down) {
      // Already "held": its key-up was lost (macOS browsers drop key-ups while ⌘ is down).
      // Treat the new press as real instead of swallowing it; onKey sends a release first.
      if (this.keys.has(scan)) return null;
      const already = [...this.keys.values()].includes(vk);
      this.keys.set(scan, vk); changed = !already;
    } else {
      if (!this.keys.delete(scan)) return null;
      changed = ![...this.keys.values()].includes(vk);
    }
    return changed ? { action: down ? 'kbd_press' : 'kbd_release', key: vk } : null;
  }
  /** sdl.rs button(): Left=1, Right=2, Middle=16. DOM: 0 left, 1 middle, 2 right. */
  button(domButton, down) {
    const b = { 0: 1, 2: 2, 1: 16 }[domButton];
    if (b === undefined) return null;
    const changed = down ? !this.buttons.has(b) && !!this.buttons.add(b) : this.buttons.delete(b);
    return changed ? { action: down ? 'mouse_press' : 'mouse_release', button: b } : null;
  }
  /** Forget a key whose key-up never arrived; returns the release to send (or null). */
  unstick(code) {
    const scan = HID[code];
    if (scan === undefined || !this.keys.has(scan)) return null;
    const vk = this.keys.get(scan); this.keys.delete(scan);
    return [...this.keys.values()].includes(vk) ? null : { action: 'kbd_release', key: vk };
  }
  /** Release every held non-modifier key (used when ⌘/Meta goes up: their key-ups never came). */
  releaseNonModifiers() {
    const MODS = new Set([224, 225, 226, 227, 228, 229, 230, 231]);
    const out = [];
    for (const [scan, vk] of [...this.keys]) {
      if (MODS.has(scan)) continue;
      this.keys.delete(scan);
      if (![...this.keys.values()].includes(vk)) out.push({ action: 'kbd_release', key: vk });
    }
    return out;
  }
  releaseButtons() { const out = [...this.buttons].map((b) => ({ action: 'mouse_release', button: b })); this.buttons.clear(); return out; }
  releaseAll() {
    const out = [];
    for (const k of [...new Set(this.keys.values())].sort((a, b) => a - b)) out.push({ action: 'kbd_release', key: k });
    for (const b of this.buttons) out.push({ action: 'mouse_release', button: b });
    this.keys.clear(); this.buttons.clear();
    return out;
  }
  /** secure_input.rs {Ctrl+Alt+Del}: Ctrl, Alt, Del press then reverse release. */
  ctrlAltDel() {
    const [ctrl, alt, del] = this.mac ? [59, 58, 117] : [0xa2, 0xa4, 0x2e];
    return [['kbd_press', ctrl], ['kbd_press', alt], ['kbd_press', del], ['kbd_release', del], ['kbd_release', alt], ['kbd_release', ctrl]]
      .map(([action, key]) => ({ action, key }));
  }
}

/** input.rs Viewport::fit: the letterboxed picture inside an object-fit:contain element. */
export function contentRect(boxW, boxH, frameW, frameH) {
  if (!boxW || !boxH || !frameW || !frameH) return null;
  const scale = Math.min(boxW / frameW, boxH / frameH);
  const w = frameW * scale; const h = frameH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, width: w, height: h };
}
/** input.rs Viewport::motion: normalized absolute position, clamped to the picture. */
export function motion(rect, x, y) {
  if (!rect || rect.width <= 0 || rect.height <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const c = (v) => Math.min(1, Math.max(0, v));
  return { action: 'mouse_move_absolute', abs_x: c((x - rect.x) / rect.width), abs_y: c((y - rect.y) / rect.height) };
}
/**
 * input.rs scroll: one notch = 120, positive y = wheel up, positive x = right.
 * DOM deltaY > 0 is down; pixel deltas use 100 px per notch, line deltas 3 lines per notch.
 */
export function wheel(deltaX, deltaY, deltaMode) {
  const per = deltaMode === 1 ? 3 : deltaMode === 2 ? 1 : 100;
  const dx = Math.round((deltaX / per) * 120); const dy = Math.round((-deltaY / per) * 120);
  if (dx === 0 && dy === 0) return null;
  return { action: 'mouse_scroll', delta_x: dx, delta_y: dy };
}
export function heartbeat() { return { heartbeat: 'kbd_heartbeat' }; }
