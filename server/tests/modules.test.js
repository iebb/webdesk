import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// There is no build step, so a wrong import only fails in the browser. Check them all here.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const skip = new Set(['node_modules', 'vendor', 'data', 'dev', '.git']);
const files = [];
(function walk(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (skip.has(e.name)) continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } })(root);

const IMPORT = /^import\s+(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\}|\*\s+as\s+\w+)?\s*from\s+'((?:\.|\/|#)[^']+)'/gm;
function exportsOf(src) {
  const names = new Set([...src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm)].map((m) => m[1]));
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm)) for (const n of m[1].split(',')) if (n.trim()) names.add(n.trim().split(/\s+as\s+/).pop());
  if (/^export\s+default\b/m.test(src)) names.add('default');
  return names;
}
/** The file behind an import: relative, or a browser address (/sdk/…, /plugins/<id>/…). */
function resolve(from, spec) {
  if (spec.startsWith('#server/')) return path.join(root, spec.slice(1));
  if (spec.startsWith('.')) return path.resolve(path.dirname(from), spec);
  const plugin = /^\/plugins\/([^/]+)\/(.+)$/.exec(spec);
  return plugin ? path.join(root, 'plugins', plugin[1], 'public', plugin[2]) : path.join(root, 'public', spec);
}

test('every local import points at a file that exports the name', () => {
  let checked = 0;
  for (const file of files) {
    for (const [, def, named, spec] of fs.readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const where = `${path.relative(root, file)} imports ${spec}`;
      const target = resolve(file, spec.split('?')[0]);
      assert.ok(fs.existsSync(target), `${where}: no such file`);
      if (target.includes(`${path.sep}vendor${path.sep}`)) continue;
      const src = fs.readFileSync(target, 'utf8'), names = exportsOf(src);
      if (/^export\s+\*/m.test(src)) continue;
      if (def) assert.ok(names.has('default'), `${where}: no default export`);
      for (const n of (named || '').split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) { assert.ok(names.has(n), `${where}: does not export ${n}`); checked++; }
    }
  }
  assert.ok(checked > 200, `only ${checked} imports found`);
});

test('index.html preloads every app module (else each import level costs a round trip)', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  const listed = [...html.matchAll(/modulepreload" href="\/app\/([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(listed, files.filter((f) => f.startsWith(path.join(root, 'public', 'app') + path.sep)).map((f) => path.relative(path.join(root, 'public', 'app'), f)).sort());
});
