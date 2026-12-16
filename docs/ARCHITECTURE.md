# Architecture

webdesk is a Node.js gateway (`server/`), a browser UI (`public/`) and plugins (`plugins/`). There is no framework and no build step: the files in the repository are the files that run.

## Where things live

| Path | What it does |
|---|---|
| `server/index.js` | Starts the server and wires the parts together. No features here. |
| `server/http/` | Request basics: `router.js` (route table), `io.js` (JSON in and out, `httpError`), `security.js` (headers, CSP), `static.js` |
| `server/api/` | The JSON API, one file per area. `index.js` lists them and checks CSRF. |
| `server/sockets.js`, `live.js` | WebSocket sessions, and which are open per web session |
| `server/connections.js` | Saved connections: plugin context, form fields, what the browser may see |
| `server/plugins.js`, `hooks.js`, `record.js` | Plugin host, gateway events, recording |
| `server/auth.js`, `identity.js` | Web sessions, sign-in methods, users |
| `server/store.js` | Everything saved to disk, with secrets encrypted |
| `server/agents.js`, `assistant.js` | Agent (MCP) access and the in-app assistant |
| `server/relay.js`, `deploy/relay/` | Optional TURN relay for "Via server" |
| `public/app.js`, `public/app/` | The UI, one module per view or concern. `boot.js` starts it, `state.js` holds the shared state. |
| `public/sdk/` | Browser code shared with plugins |
| `public/i18n/` | UI texts in six languages |
| `plugins/<id>/` | Everything specific to a protocol or service. See [PLUGINS.md](../PLUGINS.md). |

## Rules

- **Protocol code belongs in a plugin.** The core asks plugins for labels, icons, order, fields and actions. If you are about to write `kind === '...'` in `server/` or `public/app/`, add a field to the adapter instead.
- **The server decides.** Access checks happen in the API and sockets, never only in the UI.
- **Secrets stay on the server.** Fields marked `secret` are encrypted at rest and never sent to a browser. Don't log them.
- **Text goes in as text.** Build DOM with `h()`; never use `innerHTML` with data.
- **Modules may import each other in circles**, so don't use an import while a module is loading; use it inside functions.
- **Only the owner writes.** Imported variables are read-only, so a module that owns changing state exports a function for it (`holdUrl`, `touch`).

## Common changes

**An API endpoint.** Add a `route(...)` to the right file in `server/api/`:

```js
route('PUT', '/things/:id', async ({ user, params, body }) => {
  const b = await body(4096);                      // size limit in bytes
  if (!b.name) throw httpError(400, 'Name it.');   // the message is shown to the user
  return save(user, params.id, b);                 // sent as JSON
}, { admin: true })                                // optional: admins only
```

**A UI view.** Add a module in `public/app/`, import it where it is used, and add its `modulepreload` line to `public/index.html`.

**A text.** Add the key to every file in `public/i18n/` (or the plugin's `i18n.js`). Tests fail on missing keys.

**A connection type or service.** Write a plugin.

## Checks

`npm run check` runs the linter and all tests; CI runs the same before building an image. Tests start the real server with a temporary data folder. `server/modules.test.js` checks every import, since no bundler does.
