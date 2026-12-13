# Protocol adapter contract

Every protocol (UU, RustDesk, RDP, VNC, SSH, ...) is one **adapter**.
Every configured account/server of that protocol is one **upstream** (an instance).
You can add any number of upstreams per adapter: several UU accounts, several RustDesk
servers, several RDP hosts, and so on.

## Server side: `server/adapters/<kind>.js` or `server/adapters/<kind>/index.js`

```js
export default {
  kind: 'uu',                       // unique id
  label: 'UU Remote account',       // shown in the "Add upstream" menu
  viewer: 'uu',                     // browser module /viewers/<viewer>.js
  // Form fields for adding/editing an upstream. secret:true values are encrypted at rest
  // (AES-256-GCM) and never sent back to the browser.
  fields: [ { key, label, type: 'text'|'password'|'number'|'textarea', secret?: bool, required?: bool, default? } ],

  // Optional: account sign-in by QR code (UU). The UI shows `qr` as a QR code and polls.
  login: {
    async start(ctx)        -> { qr: string, state: object, hint?: string },
    async poll(ctx, state)  -> { status: 'pending'|'scanned'|'done'|'expired'|'error',
                                  message?: string, secrets?: object, config?: object },
                                  // on 'done' the gateway merges secrets/config into the upstream
    async logout?(ctx)      -> void,
  },

  async listDevices(ctx)    -> [{ id: string, name: string, online?: bool, platform?: string, meta?: object }],

  // Optional: data the browser viewer needs before connecting (never include secrets).
  async viewerConfig?(ctx, deviceId, req) -> object,

  // Optional: one browser WebSocket per remote session, at
  // /ws/session/<upstreamId>/<deviceId>  (cookie-authenticated, Origin-checked).
  async wsSession?(ctx, ws, { deviceId, query }) -> void,

  // Optional: extra raw WebSocket proxies (RustDesk uses /ws/proxy/<upstreamId>/<name>).
  async wsProxy?(ctx, ws, { name, query }) -> void,

  // Optional: extra JSON POST endpoints at /api/upstreams/<id>/x/<name>.
  async action?(ctx, name, body) -> object,
}
```

`ctx` = `{ upstream: { id, kind, name, config }, secrets, session: { user, csrf, publicMode }, saveSecrets(obj), saveConfig(obj), log(...args) }`.
`session.publicMode` is true when the user signed in as "public / shared computer": adapters and viewers should
then disable clipboard and file transfer. Field `type` may also be `'checkbox'` (boolean).
`saveSecrets` / `saveConfig` merge (shallow) and persist.

## Browser side: `public/viewers/<viewer>.js`

```js
export async function mount(container, { upstream, device, viewerConfig, wsUrl, publicMode, onStatus, onClose }) -> { dispose() }
```

`onStatus(text)` shows an overlay message (pass `''` to hide it once video is showing). `onClose(reason)` reports
that the session ended. `container` is a positioned element that fills the tab.

`wsUrl` is the absolute `wss://…/ws/session/<upstreamId>/<deviceId>` URL. `dispose()` must close
every socket and peer connection, and drop any decoded frames or keys it holds.
