import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DICTS, LANGS, PLUGINS, t, setLang, lang, register } from './index.js';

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

test("every t('…') key used in the app and plugin pages exists in en", () => {
  const pagesDir = path.join(here, '..', '..', 'plugins');
  const pages = fs.readdirSync(pagesDir).map((d) => path.join(pagesDir, d, 'public', 'page.js')).filter((f) => fs.existsSync(f) && !fs.existsSync(path.join(path.dirname(f), 'i18n.js'))); // those with texts of their own are checked below
  const appDir = path.join(here, '..', 'app');
  const appFiles = fs.readdirSync(appDir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fs.readdirSync(path.join(appDir, e.name)).map((f) => path.join(appDir, e.name, f)) : [path.join(appDir, e.name)]));
  const src = [...appFiles, ...pages].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  // Literal keys only: t('a.b') or t('a.b', {...}). Dynamic ones like t('theme.' + id) are checked below.
  const used = [...src.matchAll(/\bt\(\s*(['"])([^'"]+)\1\s*[,)]/g)].map((m) => m[2]);
  assert.ok(used.length > 100, `found only ${used.length} t() calls`);
  assert.deepEqual([...new Set(used)].filter((k) => !(k in en)), []);
});

test('built-in theme names and every appearance option have a text', async () => {
  const { PRESETS } = await import('../app/core/theme-presets.js');
  const S = await import('../app/core/theme-schema.js');
  const keys = [...PRESETS.map((p) => 'theme.' + p.id), ...S.FONTS.map((x) => 'look.font.' + x), ...S.BACKDROPS.map((x) => 'look.bd.' + x),
    ...S.MOTIONS.map((x) => 'look.motion.' + x), ...S.STYLES.map((x) => 'look.chrome.' + x), ...S.COLOR_KEYS.map((x) => 'look.c.' + x), 'look.base.dark', 'look.base.light',
    ...['textOnBg', 'textOnCards', 'mutedOnCards', 'textOnAccent'].map((x) => 'look.cc.' + x), ...['surfaces', 'text', 'accents', 'status'].map((x) => 'look.g.' + x)];
  assert.ok(PRESETS.length >= 24);
  assert.deepEqual(keys.filter((k) => !(k in en)), []);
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
  assert.equal(t('conn.devicesMany', { n: 3 }), en['conn.devicesMany'].replace('{n}', '3'));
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
    use(['zh-HK']); assert.equal(setLang('auto'), 'zh-TW');
    use(['zh_TW']); assert.equal(setLang('auto'), 'zh-TW');
    use(['zh-Hans-HK']); assert.equal(setLang('auto'), 'zh-CN');
    use(['zh-SG']); assert.equal(setLang('auto'), 'zh-CN');
    use(['es-MX', 'en']); assert.equal(setLang('auto'), 'es');
    use(['es']); assert.equal(setLang('auto'), 'es');
    use(['de']); assert.equal(setLang('auto'), 'en');
    assert.equal(setLang('bogus'), 'en');
  } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc); else delete globalThis.navigator;
    setLang('en');
  }
});

// ---- plugin / SDK namespaces (register) -------------------------------------------------------
// Every string file is pure data exporting { en: {...}, ja: {...}, ... }. The namespace is the
// plugin folder name, or "sdk" for /sdk/. Viewers register it and call t('<namespace>.<key>').
const root = path.join(here, '..', '..');
const NAMESPACES = [['sdk', path.join(root, 'public', 'sdk')]];
for (const id of fs.readdirSync(path.join(root, 'plugins')).sort()) {
  const dir = path.join(root, 'plugins', id, 'public');
  if (fs.existsSync(path.join(dir, 'i18n.js'))) NAMESPACES.push([id, dir]);
}
const loaded = await Promise.all(NAMESPACES.map(async ([ns, dir]) => [ns, dir, (await import(pathToFileURL(path.join(dir, 'i18n.js')).href)).default]));
const sameVars = (a, b) => [...vars(a)].sort().join() === [...vars(b)].sort().join();

test('the expected plugin namespaces have string files', () => {
  const have = loaded.map(([ns]) => ns);
  for (const ns of ['guacamole', 'rustdesk', 'sdk', 'ssh', 'uu', 'workspace']) assert.ok(have.includes(ns), ns);
});

for (const [ns, dir, dicts] of loaded) {
  test(`${ns}: every language has exactly the keys and {placeholders} of en`, () => {
    assert.ok(dicts.en && Object.keys(dicts.en).length, 'en table');
    for (const code of ['zh-CN', 'ja', 'es']) assert.ok(dicts[code], `${ns} is missing ${code}`);
    const enKeys = Object.keys(dicts.en);
    for (const [code, dict] of Object.entries(dicts)) {
      assert.ok(DICTS[code], `${ns}: ${code} is not a language the app ships`);
      const missing = enKeys.filter((k) => !(k in dict));
      const extra = Object.keys(dict).filter((k) => !(k in dicts.en));
      const empty = Object.entries(dict).filter(([, s]) => typeof s !== 'string' || !s.trim()).map(([k]) => k);
      const badVars = enKeys.filter((k) => k in dict && !sameVars(dicts.en[k], dict[k]));
      assert.deepEqual({ code, missing, extra, empty, badVars }, { code, missing: [], extra: [], empty: [], badVars: [] });
    }
  });

  test(`${ns}: every '${ns}.…' key used by its viewers exists in en`, () => {
    const files = fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (!e.isDirectory() ? [e.name] : ['vendor', 'i18n'].includes(e.name) ? [] : fs.readdirSync(path.join(dir, e.name)).map((f) => path.join(e.name, f)))).filter((f) => f.endsWith('.js') && f !== 'i18n.js' && !f.endsWith('.test.js'));
    const re = new RegExp(`'${ns}\\.([\\w.]+)'(?!\\s*\\+)`, 'g'); // skip prefixes such as t('sdk.files.word' + w)
    const used = new Set();
    for (const f of files) for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(re)) used.add(m[1]);
    assert.ok(used.size > 0, `no ${ns}.* keys used`);
    assert.deepEqual([...used].filter((k) => !(k in dicts.en)), []);
    // No dead strings either (sdk's files.word* keys are built dynamically).
    assert.deepEqual(Object.keys(dicts.en).filter((k) => !used.has(k) && !(ns === 'sdk' && k.startsWith('files.word'))), []);
  });
}

test('register: namespaced lookup, per-language fallback to English, then to the key', () => {
  register('demo', { en: { hi: 'Hello {name}', only: 'English only' }, ja: { hi: 'こんにちは {name}' } });
  try {
    setLang('ja');
    assert.equal(t('demo.hi', { name: 'A' }), 'こんにちは A');
    assert.equal(t('demo.only'), 'English only');
    assert.equal(t('demo.nope'), 'demo.nope');
    setLang('es');
    assert.equal(t('demo.hi', { name: 'B' }), 'Hello B');
    assert.equal(t('common.save'), 'Guardar'); // core keys are unaffected
    assert.throws(() => register('common', { en: {} }), /used by the app/);
    assert.throws(() => register('Bad NS', { en: {} }), /bad namespace/);
    assert.throws(() => register('nolang', { ja: {} }), /needs an "en" table/);
  } finally { delete PLUGINS.demo; setLang('en'); }
});

test('uu loadT falls back to English outside the browser app', async () => {
  const { loadT } = await import(pathToFileURL(path.join(root, 'plugins', 'uu', 'public', 'i18n.js')).href);
  const tr = await loadT();
  assert.equal(tr('uu.shellExitedCode', { code: 3 }), 'Shell exited with code 3');
});
