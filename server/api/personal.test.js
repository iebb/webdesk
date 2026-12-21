import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLook, cleanTheme, cleanThemes, contrast, derive, fromAccent } from '../../public/app/core/theme-schema.js';
import { PRESETS } from '../../public/app/core/theme-presets.js';

const good = { id: 'my-abcd1234', name: 'Mine', base: 'dark', colors: { bg: '#000000', panel: '#111111', line: '#222222', ink: '#FFFFFF', muted: '#999999', accent: '#ff00aa' } };

test('themes: only colors, numbers in range and fixed choices get through', () => {
  const t = cleanTheme({ ...good, font: 'comic', round: 9, backdrop: 'url(x)', glass: 'yes', name: '  A\u0000B  ', colors: { ...good.colors, bg2: 'red; x', panel2: 'url(javascript:1)' }, ansi: ['#000'] });
  assert.equal(t.colors.ink, '#ffffff');
  assert.equal(t.colors.bg2, undefined); assert.equal(t.colors.panel2, undefined);
  assert.deepEqual([t.font, t.round, t.backdrop, t.glass, t.name, t.ansi], ['sans', 2, 'none', true, 'AB', undefined]);
  assert.equal(cleanTheme({ ...good, colors: { bg: '#000000' } }), null, 'missing required colors');
  assert.equal(JSON.stringify(cleanTheme(good)).match(/[;(){}]/g)?.filter((c) => c !== '{' && c !== '}').length ?? 0, 0);
});

test('a user keeps at most 24 themes, with unique "my-" ids', () => {
  const list = cleanThemes([good, good, { ...good, id: 'dark' }, ...Array.from({ length: 40 }, (_, i) => ({ ...good, id: 'my-x' + String(i).padStart(4, '0') }))]);
  assert.equal(list.length, 24);
  assert.equal(new Set(list.map((x) => x.id)).size, 24);
  assert.ok(list.every((x) => x.id.startsWith('my-')));
});

test('look settings are clamped', () => {
  const l = cleanLook({ mode: 'x', theme: 'Bad Id!', scale: 5, round: -1, accent: 'blue', font: 'mono', motion: 'fast', glass: 1 });
  assert.deepEqual([l.mode, l.theme, l.scale, l.round, l.accent, l.font, l.motion, l.glass], ['fixed', 'dark', 1.3, 0, '', 'mono', 'auto', null]);
});

test('every built-in theme is valid and readable', () => {
  for (const p of PRESETS) {
    assert.ok(cleanTheme(p), p.id);
    const c = derive(p);
    assert.ok(contrast(c.ink, c.bg) >= 7, `${p.id}: text on background ${contrast(c.ink, c.bg)}`);
    assert.ok(contrast(c.muted, c.panel) >= 3, `${p.id}: muted text ${contrast(c.muted, c.panel)}`);
    assert.ok(contrast(c.accentInk, c.accent) >= 3, `${p.id}: accent text ${contrast(c.accentInk, c.accent)}`);
  }
  for (const base of ['dark', 'light']) { const c = derive({ base, colors: fromAccent('#3b82f6', base) }); assert.ok(contrast(c.ink, c.bg) >= 7, base); }
});
