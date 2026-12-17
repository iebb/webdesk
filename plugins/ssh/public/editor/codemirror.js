// Loads the vendored CodeMirror 5 (classic scripts) and the editor's styles, once per page.
import { t as tr } from '/i18n/index.js';
import { el } from './dom.js';

const BASE = new URL('../', import.meta.url).href;
const V = BASE + 'vendor/codemirror/';
const SCRIPTS = [
  'lib/codemirror.js', 'addon/mode/simple.js', 'addon/search/searchcursor.js', 'addon/dialog/dialog.js', 'addon/search/search.js',
  'addon/edit/matchbrackets.js', 'addon/edit/closebrackets.js', 'addon/selection/active-line.js',
  'mode/xml/xml.js', 'mode/javascript/javascript.js', 'mode/css/css.js', 'mode/htmlmixed/htmlmixed.js', 'mode/markdown/markdown.js',
  'mode/python/python.js', 'mode/go/go.js', 'mode/rust/rust.js', 'mode/shell/shell.js', 'mode/yaml/yaml.js', 'mode/sql/sql.js',
  'mode/dockerfile/dockerfile.js', 'mode/toml/toml.js', 'mode/clike/clike.js', 'mode/diff/diff.js',
].map((f) => V + f);
const STYLES = [V + 'lib/codemirror.css', V + 'addon/dialog/dialog.css', BASE + 'editor.css'];

let assets = null;
export function loadAssets() {
  const have = new Set([...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href));
  for (const href of STYLES) if (!have.has(href)) document.head.append(el('link', { rel: 'stylesheet', href }));
  if (window.CodeMirror?.modes?.diff) return Promise.resolve(window.CodeMirror);
  if (!assets) {
    assets = new Promise((resolve, reject) => {
      let left = SCRIPTS.length;
      for (const src of SCRIPTS) {
        const s = document.createElement('script');
        s.src = src; s.async = false; // execute in order
        s.onload = () => { if (--left === 0) resolve(window.CodeMirror); };
        s.onerror = () => { assets = null; reject(new Error(tr('ssh.ed.loadFailed'))); };
        document.head.append(s);
      }
    });
  }
  return assets;
}
