// Tests for plugins/uu/public/viewer.js input encoders, ported from VallierDev/uu-remote-linux src/viewer/input.rs tests (GPL-3.0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { preferH264 } from '../public/desktop/codecs.js';
import { contentRect, heartbeat, InputState, motion, wheel } from '../public/desktop/input-state.js';
import { macKeycode, windowsVk } from '../public/desktop/keymap.js';

test('windows VK mapping (input.rs mappings_encoding_and_focus)', () => {
  for (const [scan, vk] of [[4, 65], [29, 90], [39, 48], [58, 112], [80, 37], [224, 162], [230, 165], [52, 222]]) assert.equal(windowsVk(scan), vk);
  assert.equal(windowsVk(100), null);
  const i = new InputState(false);
  assert.deepEqual(i.key('KeyA', true), { action: 'kbd_press', key: 65 });
  assert.equal(i.key('KeyA', true), null);
  i.key('ShiftLeft', true); i.button(1, true);
  const release = i.releaseAll();
  assert.equal(release.length, 3);
  assert.ok(release.every((m) => m.action.endsWith('release')));
  assert.deepEqual(i.releaseAll(), []);
  assert.deepEqual(heartbeat(), { heartbeat: 'kbd_heartbeat' });
});

test('mac target uses native codes (input.rs mac_target_uses_native_codes_and_releases_same_keys)', () => {
  const codes = { Digit1: 18, Digit0: 29, Backspace: 51, Space: 49, KeyC: 8, KeyA: 0, Enter: 36, Tab: 48, ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126, ControlLeft: 59, ShiftLeft: 56, AltLeft: 58, MetaLeft: 55 };
  const i = new InputState(true);
  for (const [code, key] of Object.entries(codes)) {
    assert.equal(i.key(code, true).key, key, code);
    assert.equal(i.key(code, false).key, key, code);
  }
  assert.equal(macKeycode(4), 0);
  assert.equal(new InputState(false).key('Digit1', true).key, 49);
});

test('mac focus release keeps zero keycode and modifiers, sorted', () => {
  const i = new InputState(true);
  assert.ok(i.key('KeyA', true)); i.key('ShiftLeft', true); i.key('MetaLeft', true);
  assert.deepEqual(i.releaseAll(), [{ action: 'kbd_release', key: 0 }, { action: 'kbd_release', key: 55 }, { action: 'kbd_release', key: 56 }]);
});

test('aliased physical keys release only after the last keyup; buttons map Left=1 Right=2 Middle=16', () => {
  const i = new InputState(false);
  assert.ok(i.key('Enter', true)); assert.equal(i.key('NumpadEnter', true), null);
  assert.equal(i.key('Enter', false), null);
  assert.deepEqual(i.key('NumpadEnter', false), { action: 'kbd_release', key: 13 });
  assert.deepEqual(i.button(0, true), { action: 'mouse_press', button: 1 });
  assert.deepEqual(i.button(2, true), { action: 'mouse_press', button: 2 });
  assert.deepEqual(i.button(1, true), { action: 'mouse_press', button: 16 });
  assert.equal(i.button(1, true), null);
  assert.equal(i.button(3, true), null);
  assert.deepEqual(i.button(1, false), { action: 'mouse_release', button: 16 });
});

test('Ctrl+Alt+Del sequence (secure_input.rs)', () => {
  assert.deepEqual(new InputState(false).ctrlAltDel().map((m) => [m.action, m.key]),
    [['kbd_press', 0xa2], ['kbd_press', 0xa4], ['kbd_press', 0x2e], ['kbd_release', 0x2e], ['kbd_release', 0xa4], ['kbd_release', 0xa2]]);
  assert.deepEqual(new InputState(true).ctrlAltDel().map((m) => m.key), [59, 58, 117, 117, 58, 59]);
});

test('wheel uses 120 per notch, positive y is wheel-up', () => {
  assert.deepEqual(wheel(0, -100, 0), { action: 'mouse_scroll', delta_x: 0, delta_y: 120 });
  assert.equal(wheel(0, 100, 0).delta_y, -120);
  assert.deepEqual(wheel(100, 200, 0), { action: 'mouse_scroll', delta_x: 120, delta_y: -240 });
  assert.equal(wheel(0, -3, 1).delta_y, 120);
  assert.equal(wheel(0, -10, 0).delta_y, 12);
  assert.equal(wheel(0, 0, 0), null);
});

test('letterbox mapping (input.rs letterbox / padded canvas)', () => {
  const v = contentRect(1000, 1000, 1920, 1080);
  assert.equal(motion(v, 500, 500).abs_y, 0.5);
  assert.equal(motion(v, -10, 0).abs_y, 0);
  assert.equal(motion(v, 1010, 1000).abs_x, 1);
  assert.equal(motion(v, NaN, 0), null);
  assert.deepEqual(contentRect(1920, 1080, 1280, 800), { x: 96, y: 0, width: 1728, height: 1080 });
  const p = contentRect(1920, 1080, 1280, 800);
  assert.equal(motion(p, 96, 540).abs_x, 0); assert.equal(motion(p, 960, 540).abs_x, 0.5); assert.equal(motion(p, 1824, 540).abs_x, 1);
  assert.equal(contentRect(0, 1080, 640, 480), null);
});

test('codec preference puts H.264 packetization-mode=1 42e01f first and drops other codecs', () => {
  const codecs = [
    { mimeType: 'video/VP8' }, { mimeType: 'video/rtx', sdpFmtpLine: 'apt=96' },
    { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42e01f' },
    { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c1f' },
    { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f' },
    { mimeType: 'video/AV1' },
  ];
  const out = preferH264(codecs);
  assert.equal(out[0].sdpFmtpLine, 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f');
  assert.equal(out.length, 4);
  assert.ok(!out.some((c) => /VP8|AV1/.test(c.mimeType)));
  assert.equal(preferH264([{ mimeType: 'video/VP8' }]), null);
});

test('a key whose key-up was lost (macOS + ⌘) is released, not swallowed', () => {
  const s = new InputState(true);
  assert.equal(s.key('MetaLeft', true).action, 'kbd_press');
  assert.equal(s.key('KeyC', true).action, 'kbd_press');
  // browser never sends KeyC up; ⌘ goes up:
  assert.equal(s.key('MetaLeft', false).action, 'kbd_release');
  assert.deepEqual(s.releaseNonModifiers().map((m) => m.action), ['kbd_release']);
  assert.equal(s.key('KeyC', true).action, 'kbd_press', 'next C press goes through');
  // and if a key-up is lost without ⌘, the next press first releases it
  assert.equal(s.unstick('KeyC').action, 'kbd_release');
  assert.equal(s.key('KeyC', true).action, 'kbd_press');
});

test('lost mouse-ups are released', () => {
  const s = new InputState(false);
  s.button(0, true);
  assert.deepEqual(s.releaseButtons(), [{ action: 'mouse_release', button: 1 }]);
  assert.equal(s.button(0, true).action, 'mouse_press');
});
