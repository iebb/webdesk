// Database console: schema browser on the left, editor on top, results below.
// Talks to the plugin's actions: POST /api/upstreams/<id>/x/schema and /x/query (CSRF token from viewerConfig).
import { t, register } from '/i18n/index.js';
import strings from './i18n.js';
register('databases', strings);

const el = (tag, props = {}, ...kids) => {
  const { dataset, ...rest } = props;
  const e = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(e.dataset, dataset);
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const READ_START = /^\s*(select|show|describe|desc|explain|with|values|table|pragma)\b/i;
const MONGO_READ = /^\s*\{\s*"(find|aggregate|count|countDocuments|distinct|listCollections|listIndexes|collStats|dbStats|explain|ping)"/;
const REDIS_READ = /^\s*(get|mget|getrange|strlen|exists|type|ttl|pttl|h(get|mget|getall|keys|vals|len|exists|strlen|scan)|l(range|len|index|pos)|s(members|card|ismember|scan|randmember)|z(range|revrange|rangebyscore|card|count|score|rank|revrank|scan)|x(range|revrange|len|info)|scan|dbsize|info|ping|time|memory|object)\b/i;
const quoteIdent = (kind, n) => (kind === 'mysql' ? '`' + n.replace(/`/g, '``') + '`' : '"' + n.replace(/"/g, '""') + '"');

export async function mount(container, { upstream, viewerConfig: cfg, onStatus, onClose }) {
  onStatus?.('');
  if (!document.querySelector('link[data-dbconsole]')) document.head.append(el('link', { rel: 'stylesheet', href: '/plugins/databases/console.css', dataset: { dbconsole: '1' } }));
  const kind = cfg.kind, mongo = kind === 'mongodb', redis = kind === 'redis';
  const call = async (name, body = {}) => {
    const r = await fetch(`/api/upstreams/${encodeURIComponent(upstream.id)}/x/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': cfg.csrf }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  const histKey = `webdesk.db.${upstream.id}`;
  const history = () => { if (cfg.publicMode) return []; try { return JSON.parse(localStorage.getItem(histKey) || '[]'); } catch { return []; } };
  const remember = (q) => { if (cfg.publicMode) return; try { localStorage.setItem(histKey, JSON.stringify([q, ...history().filter((x) => x !== q)].slice(0, 30))); } catch {} };

  // ---- layout ----
  const filter = el('input', { type: 'search', className: 'dbc-filter', placeholder: t('databases.filter'), oninput: () => drawSchema() });
  const tree = el('div', { className: 'dbc-tree' }, el('div', { className: 'dbc-muted' }, t('databases.loading')));
  const side = el('aside', { className: 'dbc-side' }, el('div', { className: 'dbc-sidehead' }, el('b', { textContent: t('databases.schema') }), el('button', { type: 'button', className: 'btn sm ghost', textContent: '↻', title: 'Refresh', onclick: () => loadSchema() })), filter, tree);
  const editor = el('textarea', { className: 'dbc-editor', spellcheck: false, placeholder: mongo ? t('databases.phMongo') : redis ? t('databases.phRedis') : t('databases.phSql'), value: history()[0] || '' });
  editor.setAttribute('autocapitalize', 'off'); editor.setAttribute('autocomplete', 'off');
  const writeBox = el('input', { type: 'checkbox', disabled: !cfg.canWrite });
  const runBtn = el('button', { type: 'button', className: 'btn sm primary', textContent: t('databases.run'), title: t('databases.runHint'), onclick: () => runQuery() });
  const histSel = el('select', { className: 'dbc-hist', title: t('databases.history'), onchange: () => { if (histSel.value) { editor.value = histSel.value; editor.focus(); } histSel.value = ''; } });
  const drawHist = () => histSel.replaceChildren(el('option', { value: '', textContent: t('databases.history') }), ...history().map((q) => el('option', { value: q, textContent: q.replace(/\s+/g, ' ').slice(0, 80) })));
  drawHist();
  const info = el('span', { className: 'dbc-info' });
  const viewSel = el('div', { className: 'fb-tools' });
  const bar = el('div', { className: 'dbc-bar' },
    el('div', { className: 'fb-tools' }, runBtn), histSel,
    cfg.canWrite ? el('label', { className: 'dbc-write' }, writeBox, t('databases.allowChanges')) : el('span', { className: 'dbc-ro', title: t('databases.readOnlyHint'), textContent: t('databases.readOnly') }),
    info, viewSel);
  const help = mongo || redis ? el('div', { className: 'dbc-help', textContent: t(mongo ? 'databases.mongoHelp' : 'databases.redisHelp') }) : null;
  const results = el('div', { className: 'dbc-results' }, el('div', { className: 'dbc-muted dbc-pad', textContent: t('databases.empty') }));
  const main = el('section', { className: 'dbc-main' }, editor, help, bar, results);
  const root = el('div', { className: 'dbc' }, side, main);
  container.append(root);

  // ---- schema ----
  let schema = { items: [] };
  async function loadSchema() {
    tree.replaceChildren(el('div', { className: 'dbc-muted', textContent: t('databases.loading') }));
    try { schema = await call('schema'); drawSchema(); }
    catch (e) { tree.replaceChildren(el('div', { className: 'dbc-err', textContent: e.message })); }
  }
  function drawSchema() {
    const q = filter.value.trim().toLowerCase();
    const items = schema.items.filter((x) => !q || x.name.toLowerCase().includes(q) || (x.columns || []).some((c) => c.name.toLowerCase().includes(q)));
    tree.replaceChildren(...(schema.database ? [el('div', { className: 'dbc-db', textContent: schema.database.split('/').pop(), title: schema.database })] : []),
      ...(schema.databases?.length ? [el('div', { className: 'dbc-muted', textContent: schema.databases.join(', ') })] : []),
      ...items.map((x) => {
        const open = () => {
          editor.value = x.open || (mongo ? JSON.stringify({ find: x.name, filter: {}, limit: 100 }, null, 2) : `SELECT * FROM ${quoteIdent(kind, x.name)} LIMIT 100`);
          runQuery();
        };
        return el('details', { className: 'dbc-item' },
          el('summary', {}, el('span', { className: 'dbc-name', textContent: x.name, title: x.name }), x.type === 'view' || redis ? el('span', { className: 'dbc-tag', textContent: x.type }) : null,
            x.count != null ? el('span', { className: 'dbc-count', textContent: Number(x.count).toLocaleString() }) : null,
            el('button', { type: 'button', className: 'dbc-open', textContent: '▶', title: t('databases.run'), onclick: (e) => { e.preventDefault(); open(); } })),
          el('div', { className: 'dbc-cols' }, (x.columns || []).map((c) => el('div', { className: 'dbc-col', title: c.type, onclick: () => insert(mongo ? `"${c.name}"` : quoteIdent(kind, c.name)) },
            el('span', { textContent: c.name + (c.key === 'PRI' ? ' 🔑' : '') }), el('span', { className: 'dbc-type', textContent: c.type || '' })))));
      }));
  }
  const insert = (s) => { const a = editor.selectionStart, b = editor.selectionEnd; editor.setRangeText(s, a, b, 'end'); editor.focus(); };

  // ---- run ----
  let last = null, view = 'table', busy = false;
  async function runQuery() {
    if (busy) return;
    const query = (editor.selectionStart !== editor.selectionEnd ? editor.value.slice(editor.selectionStart, editor.selectionEnd) : editor.value).trim();
    if (!query) return;
    const write = writeBox.checked;
    const isRead = redis ? query.split('\n').every((l) => !l.trim() || REDIS_READ.test(l)) : mongo ? MONGO_READ.test(query) : READ_START.test(query.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, ''));
    if (write && !isRead && !confirm(t('databases.confirmWrite'))) return;
    busy = true; runBtn.disabled = true; info.textContent = t('databases.loading'); info.className = 'dbc-info';
    try {
      last = await call('query', { query, write, limit: 1000 });
      remember(query); drawHist();
      drawResult();
      if (write && !isRead) loadSchema();
    } catch (e) { info.textContent = e.message; info.className = 'dbc-info dbc-err'; results.replaceChildren(); last = null; viewSel.replaceChildren(); }
    finally { busy = false; runBtn.disabled = false; }
  }
  function drawResult() {
    const r = last; if (!r) return;
    const parts = [r.columns.length || r.rows.length ? (r.truncated ? t('databases.rowsMore', { n: r.rows.length }) : t('databases.rows', { n: r.rows.length })) : t('databases.done')];
    if (r.affected != null) parts.push(t('databases.affected', { n: r.affected }));
    parts.push(`${r.ms} ms`);
    info.textContent = parts.join(' · '); info.className = 'dbc-info';
    const tab = (id, label) => el('button', { type: 'button', className: 'btn sm' + (view === id ? ' on' : ''), textContent: label, onclick: () => { view = id; drawResult(); } });
    viewSel.replaceChildren(tab('table', t('databases.table')), tab('json', t('databases.json')), el('button', { type: 'button', className: 'btn sm', textContent: t('databases.csv'), onclick: exportCsv }));
    if (view === 'json') {
      const docs = r.docs || r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));
      results.replaceChildren(el('pre', { className: 'dbc-json', textContent: JSON.stringify(docs, null, 2) }));
      return;
    }
    if (!r.columns.length) { results.replaceChildren(el('div', { className: 'dbc-muted dbc-pad', textContent: r.affected != null ? t('databases.affected', { n: r.affected }) : t('databases.noRows') })); return; }
    const table = el('table', { className: 'dbc-table' },
      el('thead', {}, el('tr', {}, el('th', { className: 'dbc-rn', textContent: '#' }), r.columns.map((c) => el('th', { textContent: c, title: c })))),
      el('tbody', {}, r.rows.map((row, i) => el('tr', {}, el('td', { className: 'dbc-rn', textContent: String(i + 1) }),
        row.map((v) => el('td', { className: v === null ? 'dbc-null' : typeof v === 'number' ? 'dbc-num' : '', textContent: v === null ? 'NULL' : String(v), title: v === null ? '' : String(v).slice(0, 500),
          ondblclick: () => navigator.clipboard?.writeText(v === null ? '' : String(v)).then(() => { info.textContent = t('databases.copied'); }) }))))));
    results.replaceChildren(r.rows.length ? table : el('div', { className: 'dbc-muted dbc-pad', textContent: t('databases.noRows') }));
  }
  function exportCsv() {
    if (!last) return;
    const esc = (v) => (v === null ? '' : /[",\n\r]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
    const csv = [last.columns.map(esc).join(','), ...last.rows.map((r) => r.map(esc).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    el('a', { href: url, download: `${upstream.name.replace(/[^\w.-]+/g, '-')}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runQuery(); }
    else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); insert('  '); }
  });

  loadSchema();
  setTimeout(() => editor.focus(), 50);
  return {
    focus() { editor.focus(); },
    dispose() { root.remove(); },
  };
}
