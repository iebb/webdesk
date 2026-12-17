// Keyboard names and codes for browser_press and the viewer.
import { clamp } from './config.js';

// Keys for browser_press and the viewer.
const KEYS = { Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'],
  ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  Home: [36, 'Home'], End: [35, 'End'], PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], Space: [32, 'Space', ' '], Insert: [45, 'Insert'] };
for (let i = 1; i <= 12; i++) KEYS['F' + i] = [111 + i, 'F' + i];
const MODS = { alt: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 };
const ALIASES = { esc: 'Escape', return: 'Enter', del: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', space: 'Space', pgup: 'PageUp', pgdn: 'PageDown' };
export const MAC_COMMANDS = { a: 'selectAll', z: 'undo', y: 'redo', x: 'cut', c: 'copy', v: 'paste' };

export function parseKey(spec) {
  const parts = String(spec || '').split('+').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) throw new Error('key is empty');
  let modifiers = 0;
  for (const m of parts.slice(0, -1)) { const v = MODS[m.toLowerCase()]; if (!v) throw new Error(`Unknown modifier "${m}"`); modifiers |= v; }
  let k = parts[parts.length - 1];
  k = ALIASES[k.toLowerCase()] || Object.keys(KEYS).find((x) => x.toLowerCase() === k.toLowerCase()) || k;
  if (KEYS[k]) { const [keyCode, code, text] = KEYS[k]; return { key: k === 'Space' ? ' ' : k, code, keyCode, text: modifiers & 7 ? undefined : text, modifiers }; }
  if ([...k].length !== 1) throw new Error(`Unknown key "${k}". Use a single character or a name like Enter, Tab, Escape, ArrowDown, PageDown, F5, Control+A.`);
  const up = k.toUpperCase();
  const code = /[a-z]/i.test(k) ? 'Key' + up : /\d/.test(k) ? 'Digit' + k : '';
  const key = modifiers & 8 && /[a-z]/.test(k) ? up : k;
  return { key, code, keyCode: /[a-z0-9]/i.test(k) ? up.charCodeAt(0) : 0, text: modifiers & 7 ? undefined : key, modifiers };
}

export const sizeOf = (cfg) => ({ w: clamp(cfg.width, 200, 3840, 1280), h: clamp(cfg.height, 200, 2400, 800) });
export const sigOf = (cfg, sec) => JSON.stringify([cfg.mode === 'cdp' ? 'cdp' : 'local', cfg.mode === 'cdp' ? String(sec.cdpUrl || '') : '']);
