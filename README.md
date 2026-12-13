# webdesk

Self-hosted web remote desktop for shared computers. Open a browser on any PC, sign in with a passkey on your phone,
and control your machines over **UU Remote, RustDesk, RDP, VNC or SSH**. All of them sit in one device list, and you
can add as many accounts and servers per protocol as you like.

| Protocol | One connection is… | How it works |
|---|---|---|
| **UU Remote** (网易UU远程) | one UU account, signed in by scanning a QR code with the UU phone app | The gateway talks to the UU cloud. Video goes directly from the host to your browser over WebRTC (P2P or UU's TURN relay). |
| **RustDesk** | one self-hosted RustDesk server (hbbs/hbbr) plus a device list | The CortenDesk TypeScript client runs in the browser. Its ID and relay WebSockets go through the gateway. |
| **RDP / VNC / SSH** | one host | The bundled Apache guacd draws the session in the browser. |

## Run it

One container holds everything (gateway + guacd), for amd64 and arm64:

```bash
docker run -d --name webdesk -p 8080:8080 -v webdesk-data:/data \
  -e WEBREMOTE_PUBLIC_URL=https://desk.example.com -e WEBREMOTE_TRUST_PROXY=1 \
  ghcr.io/iebb/webdesk:latest
docker logs webdesk     # prints a one-time first-run setup link
```

Put it behind HTTPS. Passkeys need a real certificate, and session cookies are `Secure`. The simplest setup is
[deploy/docker-compose.yml](deploy/docker-compose.yml), which runs webdesk behind Caddy and gets certificates
automatically:

```bash
cd deploy && echo "DOMAIN=desk.example.com" > .env && docker compose up -d && docker compose logs webdesk
```

Open the setup link and add a passkey: that account is the admin. Invite more people from **Admin**.

### Hosting

The gateway needs:
- one always-on container
- long-lived WebSockets
- a small volume
- HTTPS on your own domain

UU sessions send video browser-to-host, so they use almost no gateway bandwidth. RDP/VNC/SSH and RustDesk traffic does
pass through the gateway.

| Option | Fit | Notes |
|---|---|---|
| **Vultr / Linode Tokyo, ~$5/mo VPS** | Best | Low latency to Japan and China, no WebSocket limits, ~1 TB transfer. Install Tailscale on the host to reach home or office machines. |
| **Fly.io, Tokyo region** | Good | Managed container with a volume and a custom domain. Egress is billed per GB, and sessions reconnect on redeploy. |
| **Oracle Cloud free ARM (Tokyo/Osaka)** | Free if you can get it | Capacity is scarce, and idle machines can be reclaimed. |
| Sakura / ConoHa VPS | Good | Japanese billing and support. |
| Home server + Cloudflare Tunnel | Works, with caveats | Cloudflare's terms restrict video-like traffic on free plans. |
| Cloud Run, Render free, Tailscale Funnel | Avoid | Cloud Run cuts requests at 60 minutes, Render free sleeps, and Funnel can't use a custom domain (passkeys need one). |

To reach machines on a private network, run the gateway on a host that is on that network or on a Tailscale/WireGuard
VPN, and use the private address as the RDP/VNC/SSH host or RustDesk server.

## Sign-in

- **Passkeys** (recommended): on a shared PC, pick "use a phone or tablet" and scan the QR code. Nothing secret is
  typed on the shared keyboard.
- **Google**: an admin pastes an OAuth client ID and secret into **Admin** (or sets `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET`). Each user links their Google account under **Sign-in & security**. A Google account that
  isn't linked can't sign in, and every sign-in asks which Google account to use.
- **Password + authenticator code**: a fallback.
- **Invite links**: one use, 72 hours. An admin can send a recovery link to a user who lost their passkey.

## Built for shared PCs

- **Shared computer mode** (on by default): clipboard and file transfer are off, and you are signed out after 15 idle
  minutes. Every session ends after 8 hours.
- **Signing out** closes all remote sessions and clears the site's browser data. **Sign out everywhere** also ends
  sessions on other computers.
- **Credentials stay on the gateway:**
  - UU tokens, host passwords and RustDesk device passwords are encrypted (AES-256-GCM) and never sent to the browser.
  - RustDesk logins get only a one-time `SHA256(password‖salt)`.
- **Changing sign-in methods** needs a sign-in within the last 10 minutes, and you can't remove your last method.
- **Request checks:** API writes need a CSRF token and a same-origin `Origin`. WebSocket upgrades need the session
  cookie and a same-origin `Origin`.
- **Headers:** strict CSP with no inline scripts.

## Configuration

| Variable | Default | |
|---|---|---|
| `WEBREMOTE_PUBLIC_URL` | (from request) | Public origin. Set it in production; passkeys and Google redirects use it. |
| `WEBREMOTE_TRUST_PROXY` | off | Trust `X-Forwarded-*` headers. Turn it on only behind your own proxy. |
| `WEBREMOTE_MASTER_KEY` | generated in `/data` | 32 bytes, base64. Encrypts the stored secrets. |
| `WEBREMOTE_IDLE_MIN` / `WEBREMOTE_ABSOLUTE_HOURS` | 15 / 8 | Session timeouts. |
| `WEBREMOTE_RECORDING_DIR` | off | guacd session recordings. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | none | Alternative to setting Google up in Admin. |

## Development

```bash
npm install
docker compose -f dev/docker-compose.yml up -d     # guacd + SSH target + RustDesk server
WEBREMOTE_INSECURE_COOKIE=1 npm start              # http://127.0.0.1:8443, prints a setup link
npm test
```

To add a protocol, follow [ADAPTERS.md](ADAPTERS.md).

## License and notes

**AGPL-3.0**. If you run a modified webdesk for other people, offer them its source. Bundled components:

| Component | License |
|---|---|
| CortenDesk web client (`public/vendor/rdclient`, pinned commit in `SOURCE_COMMIT`) | AGPL-3.0 |
| UU adapter (a port of [VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux)) | GPL-3.0 |
| Apache Guacamole | Apache-2.0 |

The UU adapter is an unofficial implementation and isn't affiliated with NetEase. Use it only with your own accounts.
NetEase can change the protocol at any time. Signing in registers the gateway as a Windows device on your UU account.
