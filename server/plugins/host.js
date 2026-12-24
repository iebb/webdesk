// Plugin host. Everything protocol-specific lives in plugins: built-ins in ./plugins, extra ones in
// $WEBREMOTE_DATA_DIR/plugins (or WEBDESK_PLUGIN_DIRS, colon-separated). A plugin is a folder:
//
//   plugin.json   { id, name, version, description, server?: "server/index.js", license?, csp?: { "connect-src": ["data:"] } }
//   server/        export default function setup(webdesk) { ... }   (see docs/PLUGINS.md for the API)
//   public/       browser files, served at /plugins/<id>/...
//
// Plugins run inside the gateway with full privileges: install only code you trust.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Settings } from '../core/store.js';
import * as hooks from '../core/hooks.js';
import * as record from '../core/record.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIRS = [path.join(ROOT, 'plugins'), ...(process.env.WEBDESK_PLUGIN_DIRS || path.join(process.env.WEBREMOTE_DATA_DIR || path.join(ROOT, 'data'), 'plugins')).split(':').filter(Boolean)];
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
/** A plugin icon: SVG path data for a 24×24 stroked line icon (or a built-in icon name). */
export const ICON = /^([a-z][a-z0-9-]{0,30}|[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{4,4000})$/;
const DEFAULT_ACTIONS = { desktop: ['Desktop', 'monitor'], terminal: ['Terminal', 'terminal'], files: ['Files', 'folder'] };

export const plugins = new Map();   // id -> { manifest, dir, publicDir, protocols, routes, settings, error, builtin }
const protocols = new Map();        // kind -> adapter (with .plugin)
const tools = [];                   // standalone agent tools from webdesk.tool()
const pages = [];                   // sidebar pages from webdesk.page()
const services = new Map();         // name -> { api, plugin } from webdesk.provide()
const signins = [];                 // sign-in providers from webdesk.signin()
// Top-level paths the app already uses; plugin pages cannot take them.
const RESERVED = new Set(['api', 'auth', 'ws', 'mcp', 'plugins', 'vendor', 'sdk', 'i18n', 'app', 'resources', 'connections', 'settings', 'admin', 'open', 'index.html', 'app.js', 'css', 'icon.svg', 'manifest.webmanifest']);

const enabledMap = () => Settings.get().plugins || {};
export const isEnabled = (id) => { const v = enabledMap()[id]; return v === undefined ? plugins.get(id)?.manifest?.defaultEnabled !== false : v !== false; };
export function setEnabled(id, on) {
  const was = isEnabled(id);
  Settings.update({ config: { plugins: { ...enabledMap(), [id]: !!on } } });
  if (was && !on) for (const fn of plugins.get(id)?.offs || []) Promise.resolve().then(fn).catch((e) => console.warn(`[plugin:${id}] while turning off: ${e.message}`));
}

function pluginApi(p) {
  const log = (...a) => console.log(`[plugin:${p.manifest.id}]`, ...a);
  return {
    id: p.manifest.id,
    log,
    /** Add a protocol. See docs/PLUGINS.md for the adapter shape. */
    protocol(adapter) {
      if (!adapter?.kind || !Array.isArray(adapter.fields) || typeof adapter.listDevices !== 'function') throw new Error('protocol() needs kind, fields and listDevices');
      if (protocols.has(adapter.kind)) throw new Error(`protocol kind "${adapter.kind}" is already registered by ${protocols.get(adapter.kind).plugin}`);
      // actions: { desktop: 'viewer.js', terminal: { viewer: 'term.js', label, icon } } -> resolved viewer URLs
      const actions = {};
      for (const [id, v] of Object.entries(adapter.actions || {})) {
        const spec = typeof v === 'string' ? { viewer: v } : v;
        const [label, icon] = DEFAULT_ACTIONS[id] || [id[0].toUpperCase() + id.slice(1), 'monitor'];
        actions[id] = { label: spec.label || label, icon: spec.icon || icon, viewer: spec.viewer.startsWith('/') ? spec.viewer : `/plugins/${p.manifest.id}/${spec.viewer.replace(/^\.?\//, '')}` };
      }
      if (!Object.keys(actions).length) throw new Error(`protocol "${adapter.kind}" declares no actions`);
      if (adapter.icon !== undefined && !ICON.test(String(adapter.icon))) { log(`ignoring invalid icon for ${adapter.kind}`); adapter = { ...adapter, icon: undefined }; }
      const a = Object.assign(Object.create(adapter), { plugin: p.manifest.id, resolvedActions: actions, defaultAction: Object.keys(actions)[0] });
      protocols.set(adapter.kind, a); p.protocols.push(adapter.kind);
      return a;
    },
    /** Agent (MCP) tool not tied to one connection: { name, description, perm, inputSchema, handler({ user, token }, args, call) } */
    tool(def) {
      if (!/^[a-z][a-z0-9_]{1,62}$/.test(def?.name || '') || typeof def.handler !== 'function') throw new Error('tool() needs a snake_case name and a handler');
      tools.push({ ...def, plugin: p.manifest.id });
    },
    /**
     * JSON API route for signed-in users: /api/plugins/<id><path>. The path may hold parameters
     * ('/items/:id'), passed as ctx.params. handler(ctx, body, req, res) -> object; a handler that
     * writes the response itself (streams, files) just returns after using res.
     */
    route(method, routePath, handler) {
      const keys = [];
      const re = new RegExp('^' + String(routePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/:([A-Za-z_]\w*)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '$');
      p.routes.push({ method: method.toUpperCase(), path: routePath, re, keys, handler });
    },
    /**
     * A page in the sidebar and command palette: { id, path, label, icon?, module, adminOnly? }.
     * path is its top-level address (/path/...); module is a browser file in public/ exporting
     * mount(container, sdk) -> { dispose(), update?(rest) }. See docs/PLUGINS.md for the sdk.
     */
    page(def) {
      if (!/^[a-z][a-z0-9-]{1,30}$/.test(def?.path || '') || RESERVED.has(def.path) || pages.some((x) => x.path === def.path)) throw new Error(`page() needs a free, lower-case path (got "${def?.path}")`);
      if (!def.module || !def.label) throw new Error('page() needs label and module');
      pages.push({ plugin: p.manifest.id, id: String(def.id || def.path), path: def.path, label: def.label, labels: def.labels || null, icon: ICON.test(String(def.icon || '')) ? def.icon : 'plug', adminOnly: !!def.adminOnly,
        module: `/plugins/${p.manifest.id}/${String(def.module).replace(/^\.?\//, '')}` });
    },
    /**
     * A sign-in method that trusts an identity the request already carries (an SSO proxy, mTLS, …):
     * { id, label, detect(req) -> Promise<{ subject, label? } | null> }. Users link it once from
     * Settings while signed in; after that, detect() finding the same subject signs them in.
     */
    signin(def) {
      if (!/^[a-z][a-z0-9-]{1,30}$/.test(def?.id || '') || typeof def.detect !== 'function') throw new Error('signin() needs an id and detect(req)');
      signins.push({ plugin: p.manifest.id, id: def.id, label: def.label || def.id, detect: def.detect });
    },
    /**
     * Use another of a user's connections from this plugin: { ctx, adapter } for the connection with
     * this id or exact name, which `user` must be able to reach with at least `need` access
     * ('use' | 'manage' | 'owner'). The adapter is the protocol's own (e.g. ssh.runCommand(ctx, cmd)).
     */
    connection(user, ref, { kind, need = 'use' } = {}) {
      if (!resolveConn) throw new Error('connections are not available yet');
      return resolveConn(user, ref, { kind, need });
    },
    /** Offer functions to the gateway or other plugins under a name: plugins.service(name). */
    provide(name, api) {
      if (services.has(name)) throw new Error(`service "${name}" is already provided`);
      services.set(name, { api, plugin: p.manifest.id });
    },
    /** Receive what happens in sessions and agent runs to store or forward it (see core/record.js). */
    recorder(sink) { record.register(p.manifest.id, sink, () => isEnabled(p.manifest.id)); },
    /** Subscribe to gateway events (see core/hooks.js for names). always: also while this plugin is turned off, for cleaning up. */
    on: (event, fn, { always = false } = {}) => hooks.on(event, fn, p.manifest.id, always ? undefined : () => isEnabled(p.manifest.id)),
    /** Do something regularly while this plugin is turned on. Use this instead of setInterval. */
    every(ms, fn) { setInterval(() => { if (isEnabled(p.manifest.id)) Promise.resolve().then(fn).catch((e) => log(e.message)); }, ms).unref(); },
    /** Is this plugin turned on right now? */
    enabled: () => isEnabled(p.manifest.id),
    /** An admin turned this plugin off: stop what it still has running. (Its open sessions are closed for you.) */
    onTurnOff(fn) { p.offs.push(fn); },
    /** Admin-editable settings for this plugin; secret fields are encrypted at rest. */
    settings(fields) { p.settings = fields; },
    getSettings() {
      const all = Settings.get().pluginSettings?.[p.manifest.id] || {};
      const defaults = Object.fromEntries((p.settings || []).filter((f) => f.default !== undefined).map((f) => [f.key, f.default]));
      return { ...defaults, ...all, ...(Settings.secrets()[`plugin:${p.manifest.id}`] || {}) };
    },
  };
}

let resolveConn = null;
/** Injected by index.js: (user, ref, { kind, need }) -> { ctx, adapter }. */
export function setResolver(fn) { resolveConn = fn; }

export async function loadAll() {
  for (const dir of DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      const pdir = path.join(dir, name);
      const mf = path.join(pdir, 'plugin.json');
      if (!fs.existsSync(mf)) continue;
      const p = { dir: pdir, publicDir: path.join(pdir, 'public'), protocols: [], routes: [], offs: [], settings: null, builtin: dir === DIRS[0] };
      try {
        p.manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
        if (!ID.test(p.manifest.id || '')) throw new Error('invalid id in plugin.json');
        if (plugins.has(p.manifest.id)) throw new Error(`duplicate plugin id ${p.manifest.id}`);
        plugins.set(p.manifest.id, p);
        if (p.manifest.server) {
          const mod = await import(pathToFileURL(path.join(pdir, p.manifest.server)).href);
          await (mod.default || mod.setup)(pluginApi(p));
        }
        console.log(`[plugins] loaded ${p.manifest.id}@${p.manifest.version || '0'}${p.builtin ? '' : ' (external)'}${p.protocols.length ? ' protocols: ' + p.protocols.join(', ') : ''}`);
      } catch (e) {
        p.error = e.message;
        if (p.manifest?.id && !plugins.has(p.manifest.id)) plugins.set(p.manifest.id, p);
        console.warn(`[plugins] failed to load ${name}: ${e.message}`);
      }
    }
  }
}

/** Protocol adapter for a kind, or undefined if missing or its plugin is disabled. */
export function protocol(kind) { const a = protocols.get(kind); return a && isEnabled(a.plugin) ? a : undefined; }
export const standaloneTools = () => tools.filter((t) => isEnabled(t.plugin));
export const enabledProtocols = () => [...protocols.values()].filter((a) => isEnabled(a.plugin));

export function publicKinds() {
  return enabledProtocols().map((a) => ({
    kind: a.kind, label: a.label, description: a.description || '', icon: a.icon || null, plugin: a.plugin,
    // category groups devices of the same type across adapters; monogram is the grey adapter badge on cards
    category: a.category || (a.resolvedActions.desktop ? 'desktop' : 'server'), monogram: a.monogram || a.kind.slice(0, 3).toUpperCase(),
    single: !!a.single, // the connection is one device: show it under the connection's name
    shortLabel: a.shortLabel || a.label, order: Number.isFinite(a.order) ? a.order : 1000, // filter chips; list position (low first)
    hasLogin: !!a.login,
    // Connection paths the user can choose between: { default: 'direct' | 'server' }, or null.
    paths: (typeof a.paths === 'function' ? a.paths() : a.paths) || null,
    actions: Object.entries(a.resolvedActions).map(([id, x]) => ({ id, label: x.label, icon: x.icon })),
    fields: a.fields.map(({ key, label, type, secret, required, default: def, help, options, kind, need }) => ({ key, label, type, secret: !!secret, required: !!required, default: def, help, options, kind, need })),
  }));
}

/** Static file under a plugin's public/ dir (null if not found). */
export function staticFile(id, rel) {
  const p = plugins.get(id);
  if (!p || p.error || !isEnabled(id)) return null;
  const file = path.resolve(p.publicDir, '.' + path.posix.normalize('/' + rel));
  if (!file.startsWith(p.publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return file;
}
/** Extra CSP sources a plugin asked for, applied only to its own /plugins/<id>/ responses. */
export const cspExtra = (id) => plugins.get(id)?.manifest?.csp || null;

export function findRoute(id, method, subpath) {
  const p = plugins.get(id);
  if (!p || p.error || !isEnabled(id)) return null;
  for (const r of p.routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(subpath); if (!m) continue;
    const params = {}; r.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch { params[k] = m[i + 1]; } });
    return { ...r, params };
  }
  return null;
}
/** Plugin pages the user may see (enabled plugins only). */
export const pagesFor = (role) => pages.filter((x) => isEnabled(x.plugin) && (!x.adminOnly || role === 'admin'));
export const pageByPath = (seg) => pages.find((x) => x.path === seg && isEnabled(x.plugin)) || null;
/** Functions a plugin provides to the core (webdesk.provide), so the core never imports a plugin. */
export function service(name) {
  const s = services.get(name);
  if (!s) throw Object.assign(new Error(`The ${name} plugin is not available.`), { status: 503 });
  if (!isEnabled(s.plugin)) throw Object.assign(new Error(`The “${plugins.get(s.plugin).manifest.name || name}” plugin is turned off.`), { status: 503 });
  return s.api;
}
/** Enabled sign-in providers. */
export const signinProviders = () => signins.filter((x) => isEnabled(x.plugin));

export function adminList() {
  return [...plugins.values()].map((p) => ({
    id: p.manifest?.id, name: p.manifest?.name || p.manifest?.id, version: p.manifest?.version || '', description: p.manifest?.description || '',
    license: p.manifest?.license || '', builtin: p.builtin, enabled: isEnabled(p.manifest?.id), error: p.error || null,
    protocols: p.protocols, routes: p.routes.length, pages: pages.filter((x) => x.plugin === p.manifest?.id).map((x) => x.label), signins: signins.filter((x) => x.plugin === p.manifest?.id).map((x) => x.label),
    settings: p.settings ? p.settings.map(({ key, label, type, secret, help, options }) => ({ key, label, type, secret: !!secret, help, options })) : null,
    values: p.settings ? Object.fromEntries(p.settings.filter((f) => !f.secret).map((f) => [f.key, (Settings.get().pluginSettings?.[p.manifest.id] || {})[f.key] ?? f.default ?? ''])) : null,
    secretsSet: p.settings ? Object.keys(Settings.secrets()[`plugin:${p.manifest.id}`] || {}) : [],
  }));
}
export function saveSettings(id, values = {}) {
  const p = plugins.get(id);
  if (!p?.settings) throw Object.assign(new Error('This plugin has no settings'), { status: 404 });
  const config = {}, secrets = {};
  for (const f of p.settings) {
    if (!(f.key in values)) continue;
    const v = f.type === 'checkbox' ? !!values[f.key] : String(values[f.key] ?? '').slice(0, 8192);
    if (f.secret) { if (v) secrets[f.key] = v; } else config[f.key] = v;
  }
  const cur = Settings.get().pluginSettings || {};
  Settings.update({ config: { pluginSettings: { ...cur, [id]: { ...(cur[id] || {}), ...config } } }, secrets: Object.keys(secrets).length ? { [`plugin:${id}`]: { ...(Settings.secrets()[`plugin:${id}`] || {}), ...secrets } } : undefined });
}
