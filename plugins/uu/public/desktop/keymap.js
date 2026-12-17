// Key codes: browser KeyboardEvent.code -> USB HID usage -> Windows virtual key or Mac key code.
// Port of VallierDev/uu-remote-linux src/viewer/input.rs (GPL-3.0).

/** KeyboardEvent.code -> USB HID usage (= SDL scancode, which input.rs translates). */
export const HID = (() => {
  const m = {};
  for (let i = 0; i < 26; i++) m[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
  for (let i = 1; i <= 9; i++) m[`Digit${i}`] = 29 + i;
  m.Digit0 = 39;
  Object.assign(m, {
    Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48,
    Backslash: 49, IntlHash: 50, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57,
    PrintScreen: 70, ScrollLock: 71, Pause: 72, Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78,
    ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85,
    NumpadSubtract: 86, NumpadAdd: 87, NumpadEnter: 88, Numpad0: 98, NumpadDecimal: 99, IntlBackslash: 100,
    ContextMenu: 101, NumpadEqual: 103,
    ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227, OSLeft: 227,
    ControlRight: 228, ShiftRight: 229, AltRight: 230, MetaRight: 231, OSRight: 231,
  });
  for (let i = 1; i <= 12; i++) m[`F${i}`] = 57 + i;
  for (let i = 13; i <= 24; i++) m[`F${i}`] = 91 + i;
  for (let i = 1; i <= 9; i++) m[`Numpad${i}`] = 88 + i;
  return m;
})();

/** input.rs windows_vk. */
export function windowsVk(s) {
  if (s >= 4 && s <= 29) return 0x41 + s - 4;
  if (s >= 30 && s <= 38) return 0x31 + s - 30;
  if (s >= 58 && s <= 69) return 0x70 + s - 58;
  if (s >= 89 && s <= 97) return 0x61 + s - 89;
  if (s >= 104 && s <= 115) return 0x7c + s - 104;
  const t = {
    39: 0x30, 40: 0x0d, 41: 0x1b, 42: 8, 43: 9, 44: 0x20, 45: 0xbd, 46: 0xbb, 47: 0xdb, 48: 0xdd, 49: 0xdc, 51: 0xba, 52: 0xde,
    53: 0xc0, 54: 0xbc, 55: 0xbe, 56: 0xbf, 57: 0x14, 70: 0x2c, 71: 0x91, 72: 0x13, 73: 0x2d, 74: 0x24, 75: 0x21, 76: 0x2e,
    77: 0x23, 78: 0x22, 79: 0x27, 80: 0x25, 81: 0x28, 82: 0x26, 83: 0x90, 84: 0x6f, 85: 0x6a, 86: 0x6d, 87: 0x6b, 88: 0x0d,
    98: 0x60, 99: 0x6e, 101: 0x5d, 224: 0xa2, 225: 0xa0, 226: 0xa4, 227: 0x5b, 228: 0xa3, 229: 0xa1, 230: 0xa5, 231: 0x5c,
  };
  return t[s] ?? null;
}
/** input.rs mac_keycode (inverted SDL Darwin table). */
const MAC = {
  4: 0, 22: 1, 7: 2, 9: 3, 11: 4, 10: 5, 29: 6, 27: 7, 6: 8, 25: 9, 100: 10, 5: 11, 20: 12, 26: 13, 8: 14, 21: 15, 28: 16, 23: 17,
  30: 18, 31: 19, 32: 20, 33: 21, 35: 22, 34: 23, 46: 24, 38: 25, 36: 26, 45: 27, 37: 28, 39: 29, 48: 30, 18: 31, 24: 32, 47: 33,
  12: 34, 19: 35, 40: 36, 15: 37, 13: 38, 52: 39, 14: 40, 51: 41, 49: 42, 54: 43, 56: 44, 17: 45, 16: 46, 55: 47, 43: 48, 44: 49,
  53: 50, 42: 51, 41: 53, 231: 54, 227: 55, 225: 56, 57: 57, 226: 58, 224: 59, 229: 60, 230: 61, 228: 62, 108: 64, 99: 65, 85: 67,
  87: 69, 83: 71, 84: 75, 88: 76, 86: 78, 109: 79, 110: 80, 103: 81, 98: 82, 89: 83, 90: 84, 91: 85, 92: 86, 93: 87, 94: 88, 95: 89,
  96: 91, 97: 92, 62: 96, 63: 97, 64: 98, 60: 99, 65: 100, 66: 101, 68: 103, 104: 105, 107: 106, 105: 107, 70: 105, 71: 107,
  72: 113, 67: 109, 101: 110, 69: 111, 106: 113, 73: 114, 74: 115, 75: 116, 76: 117, 61: 118, 77: 119, 59: 120, 78: 121, 58: 122,
  80: 123, 79: 124, 81: 125, 82: 126,
};
export function macKeycode(s) { return MAC[s] ?? null; }
