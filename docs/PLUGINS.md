# Writing webdesk plugins

Everything protocol-specific in webdesk is a plugin, including the built-ins: [`plugins/uu`](../plugins/uu),
[`plugins/rustdesk`](../plugins/rustdesk), [`plugins/guacamole`](../plugins/guacamole) (RDP/VNC) and
[`plugins/ssh`](../plugins/ssh) (terminal + SFTP). Use them as worked examples.

> Plugins run inside the gateway process with full access to it. Install only code you trust.

**License your plugin however you like.** The plugin interface and SDK are MIT, and a plugin that only uses them is
not a derivative work of webdesk, so it can be MIT, Apache, GPL or closed source. See [LICENSING.md](../LICENSING.md).

## Where plugins live

| Location | Use |
|---|---|
| `plugins/` in the image | Built-ins |
| `/data/plugins/` (the data volume) | Your own plugins. Restart to load. |
| `WEBDESK_PLUGIN_DIRS=/a:/b` | Replaces the `/data/plugins` default |

Admins can turn any plugin on or off under **Admin → Plugins**. The change applies immediately: the plugin's protocols,
routes and files disappear until you turn it back on. A plugin that fails to load is listed with its error and doesn't
affect the others.

## Layout

```
my-plugin/
  plugin.json        manifest
  server.mjs         gateway side (ESM; use .mjs, or add package.json {"type":"module"})
  public/            browser side, served at /plugins/<id>/...
    viewer.js
```

```json
{
  "id": "my-plugin",
  "name": "My plugin",
  "version": "1.0.0",
  "description": "One line shown in Admin → Plugins",
  "server": "server.mjs",
  "license": "MIT",
  "csp": { "connect-src": ["data:"] }
}
```

`csp` is optional. It adds sources to the Content-Security-Policy only for responses under `/plugins/<id>/`. Only
`data:`, `blob:`, `'wasm-unsafe-eval'` and explicit `https://` or `wss://` hosts are accepted; anything else is
ignored.

## Server API

```js
export default function setup(webdesk) {
  webdesk.protocol({ ... });                   // add a protocol (below)
  webdesk.route('GET', '/stats', async (ctx, query, req) => ({ ... }));   // → /api/plugins/<id>/stats
  webdesk.on('session.open', (e) => { ... });  // gateway events (below)
  webdesk.settings([{ key: 'apiKey', label: 'API key', type: 'password', secret: true }]);
  const { apiKey } = webdesk.getSettings();    // admin-edited values; secrets are decrypted for you
  webdesk.every(60_000, () => { ... });        // a timer that rests while the plugin is turned off
  webdesk.onTurnOff(() => { ... });            // stop what is still running
  webdesk.log('hello');
}
```

### Turning off

An admin can turn a plugin off at any time. The gateway then closes its sessions and answers no requests for it. Its
event handlers, `every` timers and services rest until it is turned on again.
- **Work in progress:** end it in `webdesk.onTurnOff(fn)`, such as connections, child processes and queues.
- **Long work of your own:** `webdesk.enabled()` tells you whether to go on. Don't use `setInterval`, which never rests.
- **Cleaning up:** `webdesk.on(event, fn, { always: true })` also runs while the plugin is off. Use it only to delete
  data, for `user.remove` and `upstream.delete`.

### Routes

`route(method, path, handler)` adds a JSON endpoint at `/api/plugins/<id><path>` for signed-in users.
- **Writes are protected:** they go through the gateway's CSRF and same-origin checks.
- **Inputs:** the handler gets `ctx = { user, role, publicMode, params, upstreams() }`, then the parsed JSON body (or the
  query string for GET and DELETE), then the raw request and response.
- **Parameters:** paths may contain `:name` segments, such as `/items/:id/data`. They arrive decoded in `ctx.params`.
- **Output:** return a JSON-serializable value. To fail, throw an error with a `status` property. To stream a file or
  any other body, write to the response yourself (`res.writeHead(…)`, `stream.pipe(res)`) and return nothing.

### Events

`webdesk.on(name, fn)` subscribes to gateway events. Handlers run asynchronously, and their errors are logged but never
break the gateway.

| Event | Payload |
|---|---|
| `agent.call` | `{ user, owner?, token, tool, connection, ok }` |
| `auth.login` | `{ user, method, ip, ua }` |
| `auth.logout` | `{ user, all }` |
| `session.open` | `{ user, owner, upstream: { id, kind, name }, deviceId, action }`. `owner` differs from `user` on shared connections. |
| `session.close` | same as `session.open`, plus `durationMs` |
| `upstream.create` / `upstream.update` / `upstream.delete` | `{ user, upstream }` |
| `user.remove` | `{ user }`: an account was deleted. Delete what you store for it, or a new user with that name gets it. |
| `alert` | `{ user, state: 'open' \| 'over', upstream, rule, subject, value, limit, text }`: a watched server has a problem, or it is over |
| `task.done` | `{ user, task: { id, name }, status, text, run }`: a scheduled task has something to report |
| `agent.message` | `{ user, text }`: an agent used `notify_user` |
| `agent.approval` | `{ user, tool, connection?, input, via }`: an agent is waiting for the user to approve a step |
| `agent.run.start` | `{ user, title, agent, via, id }` |
| `agent.run.end` | `{ user, title, agent, via, id, tools, errors, approvals, declined, connections, started, ended }` |

These are enough for an audit log, notifications, usage metering, and similar. The built-in
[`plugins/notify`](../plugins/notify) posts them to Slack, Discord, ntfy or any webhook in about 100 lines.

### Agent tools (MCP)

Agents reach webdesk through its MCP server (`/mcp`) using personal tokens scoped to connections and permissions. A
plugin can add tools in two ways:

```js
// Per protocol: the agent passes `connection`, and you get the usual ctx for it.
webdesk.protocol({ ..., tools: [{
  name: 'myproto_restart', perm: 'exec',               // perm: read | exec | files
  description: 'Restart the service on a device',
  inputSchema: { properties: { device: { type: 'string' } }, required: ['device'] },
  async handler(ctx, args, call) { call.detail = `restart ${args.device}`; return { ok: true }; },
}] });

// Standalone (not tied to a connection):
webdesk.tool({ name: 'oncall_page', perm: 'exec', description: '…', inputSchema: { properties: {} }, handler: async ({ user, token, role, connections, perms }, args, call) => '…' });
```

Standalone tools get the token's owner, its `role` (`admin` or `user`), and the `connections` and `perms` the token
allows, so a tool can refuse non-admins or stay inside the token's scope. See [`plugins/cloudflare`](../plugins/cloudflare).

- **Arguments:** the gateway adds the `connection` argument for you, checks the token's scope and permission, rate-limits
  calls, and writes the call to the audit log. Set `call.detail` to say what happened.
- **Results:** return a string or a JSON-serializable value. Throw an error to report a failure to the agent.
- **No browser:** an agent never has a browser behind it, so never prompt for anything. Fail with a clear message
  instead (see `connect(ctx, null)` in the SSH plugin).

### Pages

`webdesk.page({ id, path, label, labels?, icon?, module, adminOnly? })` adds a page to the sidebar and the command
palette, at `/<path>` (and `/<path>/<anything>` for detail views). `module` is a file in `public/` that exports:

```js
export function mount(container, sdk, { rest, navigate }) {
  // sdk: { h, icon, md, t, api, toast, lang, pressable, copy, dialog, me, go, openSession }
  //   h(tag, attrs, ...children) builds elements like the core UI; api('plugins/<id>/x') calls your routes.
  // rest: what follows /<path>/ in the address; navigate(rest) changes it (Back/Forward work).
  return { update(rest) { /* the address changed */ }, dispose() { /* stop timers */ } };
}
```

`labels` is `{ en, 'zh-CN', ja, … }` for the sidebar name. Paths the app already uses can't be taken. The Activity
page ([`plugins/activity`](../plugins/activity)) is a complete example.

### Sign-in methods

`webdesk.signin({ id, label, detect(req) })` adds a sign-in method based on an identity the request already carries,
such as a header from an SSO proxy. `detect` returns `{ subject, label }` or `null`, and must verify what it trusts (a
signed token, not a plain header). Users link the identity once under **Settings → Account** while signed in. After that,
the login screen offers **Continue with <label>**. It never creates accounts. See the Cloudflare Access sign-in in
[`plugins/cloudflare`](../plugins/cloudflare).

### Recording

`webdesk.provide(name, functions)` offers functions to the gateway under a name. The core uses them through
`plugins.service(name)` instead of importing a plugin; the workspace plugin does this for the assistant. While the plugin
is turned off, asking for one of its services fails with a clear message.

`webdesk.recorder(sink)` receives what happens in sessions and agent runs. With no enabled recorder, nothing is
recorded at all.

```js
webdesk.recorder({
  terminal(ctx, { device, cols, rows, title }) { return { id, output(chunk) {}, resize(cols, rows) {}, close() {} }; },  // or null
  desktop(ctx, { protocol, width, height })    { return { id, output(guacInstructions) {}, close() {} }; },
  agentRun(key, { title, user, agent, via })   { return { id, event(e) {}, close() {} }; },  // e.t: prompt | tool | reply | note
  records(kind) { return true; },  // 'agent' | 'terminal' | 'desktop': shows ● REC in session bars
});
```

Several recorders can run at once. For example, the Activity plugin stores recordings while another plugin forwards tool
calls to a SIEM.

### Using other connections

A field of type `connection` (`{ key, label, type: 'connection', kind: 'ssh', need: 'manage' }`) lets the user pick one of
their other connections; its id is stored. `need` is `manage` or `owner`. Check it again in `validate`.

`webdesk.connection(user, ref, { kind, need })` gives a plugin `{ ctx, adapter }` for another connection the user can
reach (`need`: `use`, `manage` or `owner`). The SSH adapter offers `runCommand(ctx, command, { stdin, timeoutS })`.
The Databases plugin uses this to open SQLite files on an SSH host with the owner's own SSH connection.

### Settings

`settings(fields)` uses the same field types as protocols (`text`, `number`, `password`, `textarea`, `checkbox`,
`select` with `options`). `default` values apply until an admin changes them, and `getSettings()` returns them merged.

### Protocols

A **protocol** is a kind of connection. Each configured account or server is an **upstream**: users can add as many as
they like and share them with other users. Each upstream lists **devices**, and each device offers **actions**.

```js
webdesk.protocol({
  kind: 'myproto',                      // unique id
  label: 'My protocol',                 // shown in "Add connection"
  description: 'One line for the picker',
  shortLabel: 'MyProto',                // optional: for filter chips (default: label)
  single: true,                         // optional: a connection is one device; lists show the connection's name
  order: 45,                            // optional: position in lists, low first (built-ins use 10-80; default 1000)
  actions: {                            // first one is the default; viewers resolve to /plugins/<id>/<file>
    desktop:  'viewer.js',
    terminal: { viewer: 'term.js', label: 'Shell', icon: 'terminal' },
    files:    'files.js',
  },
  fields: [                             // the add/edit form. secret: true → encrypted at rest, never sent to browsers
    { key: 'host', label: 'Host', type: 'text', required: true },
    { key: 'password', label: 'Password', type: 'password', secret: true },
  ],                                    // types: text | password | number | textarea | checkbox | select | connection

  async listDevices(ctx) { return [{ id: 'a', name: 'Box A', online: true, platform: 'Linux', actions: ['desktop'] }]; },
  async viewerConfig(ctx, deviceId, req, action) { return { /* non-secret data for the viewer */ }; },
  async wsSession(ctx, ws, { deviceId, action, query }) { /* one browser WebSocket per session */ },
  async wsProxy(ctx, ws, { name, query }) { /* raw proxies at /ws/proxy/<upstream>/<name> */ },
  async action(ctx, name, body) { /* POST /api/upstreams/<id>/x/<name> */ },

  probes: true,                         // optional: listDevices() really checks `online`, so alerts can watch it
  async watch(ctx) { return { async sample() { /* { disks, mem, load, cores } */ }, close() {} }; },  // optional: figures for alerts

  login: {                              // optional QR sign-in (see the UU plugin)
    async start(ctx) { return { qr: 'text to encode', state: {} }; },
    async poll(ctx, state) { return { status: 'pending' | 'scanned' | 'done' | 'expired' | 'error', secrets, config }; },
    async logout(ctx) {},
  },
});
```

`ctx` contains:

| Field | |
|---|---|
| `upstream` | `{ id, kind, name, config }` |
| `secrets` | decrypted secret fields, server side only |
| `session` | `{ user, csrf, publicMode }` |
| `access` | `'owner' \| 'manage' \| 'use'`: how the user holds this upstream |
| `owner` | name of the user who owns the upstream |
| `saveSecrets(obj)`, `saveConfig(obj)` | shallow-merge and persist |
| `log(...)` | logger |

Rules every protocol should follow:
- **Shared computers:** when `ctx.session.publicMode` is true, the user said this is a shared computer. Don't offer
  clipboard or file transfer.
- **Shared upstreams:** someone with `ctx.access === 'use'` uses the owner's credentials but shouldn't change
  trust-on-first-use state (such as pinning a new SSH host key).
- **Credentials:** keep them on the gateway. If a browser-side component needs to prove knowledge of a password, hand
  it a one-time derived value (see the RustDesk plugin's `rd-hash`), not the password.

## Browser API

A viewer is an ES module served from your plugin's `public/` folder:

```js
export async function mount(container, { upstream, device, viewerConfig, wsUrl, publicMode, onStatus, onClose }) {
  // container: positioned element filling the session tab
  // wsUrl: wss://…/ws/session/<upstream>/<device>; add ?mode=<action> for non-default actions
  // onStatus(text) shows a connecting overlay ('' hides it); onClose(reason) reports the end
  return {
    dispose() {},          // required: close sockets, drop buffers
    focus() {},            // optional
    ctrlAltDel() {},       // optional: shows the Ctrl+Alt+Del button
    stats: async () => ({ rttMs, fps, bytes, width, height, route }),  // optional: live readout in the toolbar
    typeText(text) {},     // optional: phone soft keyboard support (or expose keyTarget: element)
    keeps: () => false,    // optional: does its program go on when the tab is closed? Then implement end() too
    end() {},              // optional: the End button was pressed (dispose() follows)
    tools: [],             // optional: extra buttons in the session bar: { id, icon, label, run }. Pass on a terminal's own (term.tools)
  };
}
```

Shared building blocks under `/sdk/`:

| Module | Gives you |
|---|---|
| `/sdk/term.js` | `createTerminal(container, { onData, onResize, publicMode })`: xterm.js with a phone key bar and sizing that tracks the on-screen keyboard |
| `/sdk/files.js` | `createFileBrowser(container, provider)`: file manager UI. You supply `list`, `download`, `upload`, `mkdir`, `rename` and `remove`. |
| `/sdk/prompts.js` | `handlePrompt(container, ws, msg)`: host-key trust and password / two-factor prompt cards |

## Testing

Put `*.test.js` files next to your code; `npm test` runs every `*.test.js` under `server/`, `plugins/` and `public/`. For the plugin host itself,
`server/plugins/host.test.js` loads a throwaway external plugin. Copy it as a starting point.

## Translating plugins

The app ships English, 简体中文, 繁體中文, 日本語, 한국어 and Español. A plugin carries its own strings and registers
them under a namespace (by convention, the plugin id):

```js
// public/i18n.js: plain data, no imports, so tests can load it in Node
export default {
  en:      { connecting: 'Connecting to {name}…', failed: 'Could not connect' },
  'zh-CN': { connecting: '正在连接 {name}…',      failed: '无法连接' },
  ja:      { connecting: '{name} に接続中…',       failed: '接続できませんでした' },
  es:      { connecting: 'Conectando con {name}…', failed: 'No se pudo conectar' },
  // 'zh-TW' and ko are optional
};
```

```js
// public/viewer.js
import { t, register } from '/i18n/index.js';   // absolute URL: the app's own i18n module
import strings from './i18n.js';
register('myplugin', strings);

onStatus(t('myplugin.connecting', { name: device.name }));
```

- `t('<namespace>.<key>', vars)` uses the user's language, then `en`, then the key itself. `{name}` placeholders are
  filled from `vars`.
- Registering again (several viewers of one plugin) replaces the table. A namespace may not clash with the app's own
  key prefixes (`common`, `conn`, …).
- `en` is required. Every other language must have the same keys and the same `{placeholders}`;
  `public/i18n/i18n.test.js` checks this for every `plugins/*/public/i18n.js`, and that each `'<ns>.key'` used in the
  viewers exists.
- The `/sdk/` modules translate their own UI (namespace `sdk`).
- If a browser module is also imported by Node tests, `/i18n/index.js` won't resolve there; import it lazily and fall
  back to English, as `plugins/uu/public/i18n.js` (`loadT()`) does.
