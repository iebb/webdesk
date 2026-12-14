import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DICTS, LANGS, t, setLang, lang } from './index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const en = DICTS.en;
const vars = (s) => new Set(s.match(/\{\w+\}/g) || []);

test('every LANGS code has a dictionary', () => {
  for (const [code] of LANGS) if (code !== 'auto') assert.ok(DICTS[code], code);
});

for (const [code, dict] of Object.entries(DICTS)) {
  if (code === 'en') continue;
  test(`${code} has exactly the keys of en`, () => {
    const missing = Object.keys(en).filter((k) => !(k in dict));
    const extra = Object.keys(dict).filter((k) => !(k in en));
    assert.deepEqual({ missing, extra }, { missing: [], extra: [] });
  });
  test(`${code} keeps every {placeholder} of en`, () => {
    const bad = [];
    for (const [k, s] of Object.entries(en)) for (const v of vars(s)) if (!String(dict[k] ?? '').includes(v)) bad.push(`${k} ${v}`);
    assert.deepEqual(bad, []);
  });
  test(`${code} has no empty strings`, () => {
    assert.deepEqual(Object.entries(dict).filter(([, s]) => typeof s !== 'string' || !s.trim()).map(([k]) => k), []);
  });
}

test("every t('…') key used in app.js exists in en", () => {
  const src = fs.readFileSync(path.join(here, '..', 'app.js'), 'utf8');
  // Literal keys only: t('a.b') or t('a.b', {...}). Dynamic ones like t('theme.' + id) are checked below.
  const used = [...src.matchAll(/\bt\(\s*(['"])([^'"]+)\1\s*[,)]/g)].map((m) => m[2]);
  assert.ok(used.length > 100, `found only ${used.length} t() calls`);
  assert.deepEqual([...new Set(used)].filter((k) => !(k in en)), []);
  // Theme names are looked up as t('theme.' + id) from the THEMES table.
  const themes = [...src.matchAll(/\['([a-z-]+)', '[^']+', '#/g)].map((m) => 'theme.' + m[1]);
  assert.equal(themes.length, 7);
  assert.deepEqual(themes.filter((k) => !(k in en)), []);
});

test('t interpolates and falls back to English, then to the key', () => {
  setLang('ja');
  assert.equal(lang(), 'ja');
  assert.equal(t('sess.failed', { msg: 'x' }), '接続できませんでした：x');
  assert.equal(t('no.such.key'), 'no.such.key');
  const saved = DICTS.ja['common.save'];
  delete DICTS.ja['common.save'];
  try { assert.equal(t('common.save'), 'Save'); } finally { DICTS.ja['common.save'] = saved; }
  setLang('en');
  assert.equal(t('conn.devicesMany', { n: 3 }), '3 devices');
  assert.equal(t('login.usePassword'), 'Use password and authenticator code');
});

test("'auto' resolves from navigator.languages", () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const use = (languages) => Object.defineProperty(globalThis, 'navigator', { value: { languages, language: languages[0] }, configurable: true, writable: true });
  try {
    use(['zh-TW', 'en']); assert.equal(setLang('auto'), 'zh-TW');
    use(['zh-Hant-HK']); assert.equal(setLang('auto'), 'zh-TW');
    use(['zh']); assert.equal(setLang('auto'), 'zh-CN');
    use(['fr-FR', 'ko-KR']); assert.equal(setLang('auto'), 'ko');
    use(['ja-JP']); assert.equal(setLang('auto'), 'ja');
    use(['de']); assert.equal(setLang('auto'), 'en');
    assert.equal(setLang('bogus'), 'en');
  } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc); else delete globalThis.navigator;
    setLang('en');
  }
});
