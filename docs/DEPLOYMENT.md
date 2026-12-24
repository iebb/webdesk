# Deploying webdesk

webdesk is one container that needs three volumes and HTTPS on a domain you own (passkeys require both).

## Install with Docker Compose

This runs webdesk behind Caddy, which gets and renews the certificate. Point a DNS record at the server and open ports 80 and 443 first.

```bash
git clone https://github.com/iebb/webdesk.git && cd webdesk/deploy
echo "DOMAIN=desk.example.com" > .env
docker compose up -d
docker compose logs webdesk        # prints a one-time setup link
```

Open the link and add a passkey. That account becomes the admin.

| Volume | Holds |
|---|---|
| `/data` | Users, connections, encrypted secrets, recordings, and the master key unless you set your own |
| `/workspaces` | Agent workspaces |
| `/tools` | Agent CLIs and Chromium, downloaded on first use. Safe to delete. |

## Behind your own proxy

```bash
docker run -d --name webdesk --restart unless-stopped -p 127.0.0.1:8080:8080 \
  -v webdesk-data:/data -v webdesk-workspaces:/workspaces -v webdesk-tools:/tools \
  -e WEBREMOTE_PUBLIC_URL=https://desk.example.com -e WEBREMOTE_TRUST_PROXY=1 \
  ghcr.io/iebb/webdesk:latest
```

The proxy must pass WebSockets through, set `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`, and allow long-lived connections.

## Where to host it

webdesk needs one always-on container, long-lived WebSockets, a small volume and HTTPS on your domain. UU sessions send
video browser-to-host, so they barely use gateway bandwidth. RDP/VNC/SSH and RustDesk traffic does go through the
gateway.

| Option | Verdict |
|---|---|
| **A small VPS from any provider** | Best fit. Pick a region close to the people using it. 1 vCPU / 1 GB runs remote desktops and SSH; give it 2 vCPU / 4 GB for headless browsers or agent workspaces. No WebSocket limits; install Tailscale on the host to reach machines on private networks. |
| **A managed container host with volumes** (e.g. Fly.io) | Good. Outbound traffic is usually billed per GB, and sessions reconnect on redeploy. |
| **A free ARM tier** (e.g. Oracle Cloud) | Free when capacity exists. The image runs on arm64. |
| Home server + Cloudflare Tunnel | Works, but Cloudflare's free-plan terms restrict video-like traffic. |
| Cloud Run, Render free, Tailscale Funnel | Avoid. Cloud Run cuts connections at 60 minutes, Render free sleeps, and Funnel can't use your own domain (passkeys need one). |

## Configuration

Set these as environment variables on the container. Most other settings are on the **Admin** page.

| Variable | Default | What it does |
|---|---|---|
| `WEBREMOTE_PUBLIC_URL` | from the request | The public address, such as `https://desk.example.com`. Set it in production: passkeys and Google sign-in depend on it. |
| `WEBREMOTE_TRUST_PROXY` | off | `1` trusts `X-Forwarded-*` headers. Only behind your own proxy. |
| `WEBREMOTE_MASTER_KEY` | created in `/data` | 32 random bytes, base64. Encrypts stored secrets. Set it yourself to keep the key apart from the data. |
| `WEBREMOTE_TLS_CERT`, `WEBREMOTE_TLS_KEY` | none | Certificate and key files, to serve HTTPS without a proxy. |
| `WEBREMOTE_IDLE_MIN`, `WEBREMOTE_ABSOLUTE_HOURS` | 15, 8 | Sign-in limits on shared computers. Admins can change these, and the limits for people's own devices, on the Admin page. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | none | Google sign-in. Can also be set on the Admin page. |
| `ANTHROPIC_API_KEY` | none | The assistant's default key. Can also be set on the Admin page. |
| `WEBDESK_TURN_URLS`, `WEBDESK_TURN_SECRET` | none | Your relay for "Via server" connections. The relay installer writes them. |
| `WEBDESK_PREVIEW_URL` | none | The wildcard address for [app previews](#app-previews), such as `https://*.preview.example.com`. Can also be set on the Admin page. |
| `WEBDESK_PLUGIN_DIRS` | `/data/plugins` | Extra plugin folders, separated by colons. |
| `WEBDESK_SFTP_MAX_UPLOAD_MB` | 2048 | Largest SFTP upload. |

## Direct or via server

Connections that can work both ways have a switch in the session bar (and in the device's ⋯ menu):

| | Direct | Via server |
|---|---|---|
| UU Remote (default: direct) | Browser to device over WebRTC. UU's own relay is the fallback. | Only through your server's TURN relay |
| RustDesk (default: via server) | WebRTC with RustDesk 1.5+ devices. Falls back to the server. | Through the gateway to your hbbs/hbbr |
| RDP, VNC, SSH, databases | Not possible from a browser | Always |

UU needs a relay for **Via server**. Install one with `sudo sh deploy/relay/install.sh <public-ip>`, add `./relay/relay.env` to the webdesk service's `env_file`, and allow UDP+TCP 3478 and UDP 49160-49259.

Some networks block TURN. To get through those, add a DNS name that points straight at the server (not through a CDN) and has a Let's Encrypt certificate: `install.sh <public-ip> /opt/webdesk relay.example.com`. That adds TURN over TLS on TCP 5349, which you also need to allow. The certificate is copied again after each renewal.

Browsers get credentials that expire after 24 hours. The relay refuses private, loopback and link-local addresses; it can still send UDP to the server's own public address, so treat UDP services listening there as reachable by signed-in users. Media stays end-to-end encrypted, so the relay only sees ciphertext.

## App previews

Previews show web apps that run on your SSH hosts, such as a development server on port 3000. Those pages can contain anything, so webdesk never serves them from its own address. Each app gets a name of its own under a wildcard address, and webdesk checks your sign-in there too. Previews are off until you set one up.

**With the Docker Compose file:** point a wildcard DNS record, such as `*.preview.example.com`, at the server. Then add this line to `.env` and run `docker compose up -d`:

```
PREVIEW_DOMAIN=preview.example.com
```

Caddy gets a certificate for each app the first time you open it. Let's Encrypt allows about 50 new ones a week for a domain.

**Behind your own proxy or CDN:**

1. Add a wildcard DNS record that leads to the proxy. Cloudflare's free certificate covers one level only, so use `*.example.com` there, not `*.preview.example.com`.
2. Give the proxy a wildcard certificate for it.
3. Pass those names on to webdesk like webdesk's own, with the `Host` header, WebSockets and the path unchanged. For nginx, use `proxy_pass` without a path, `proxy_buffering off` and `client_max_body_size 0`. For Apache, use `ProxyPreserveHost On`, `AllowEncodedSlashes NoDecode`, and `ProxyPass` with `nocanon upgrade=websocket`.
4. Enter the address, such as `https://*.example.com`, under **Admin → App previews**. **Check** tells you whether it leads to webdesk.

Good to know:

- `WEBREMOTE_PUBLIC_URL` must be set. Under the wildcard, webdesk itself only answers at that address.
- A domain you use for nothing else is the safest choice. An app can set cookies for the whole domain it is on, and your other sites there would receive them.
- If a sign-in page such as Cloudflare Access protects webdesk, leave the wildcard out of it. It can keep apps from loading inside webdesk.

## Backups

Run `sudo sh deploy/backup/install.sh` on the docker host once. Every night it saves the data and workspace volumes and the settings in `/opt/webdesk` (including `.env`, which holds the master key) as one encrypted file in `/var/backups/webdesk`, and keeps the newest 14.

- **Keep the passphrase elsewhere.** It is created in `/opt/webdesk/backup/passphrase`. Without it the backups can't be read, and anyone with it and a backup can read your saved secrets.
- **Copy backups off the server.** Set `RSYNC_TARGET` or `RCLONE_TARGET` in `/opt/webdesk/backup/backup.conf`. A backup on the same disk doesn't survive losing that disk.
- **Restore** with `sudo /opt/webdesk/backup/restore.sh <file>`. It saves the current state first, then replaces it.
- **When to restore:** webdesk keeps two copies of accounts, connections, keys and settings, and uses the good one if the other is damaged. If both are, it doesn't start, and its log names the file.

## Updating from the web

**Admin → Updates** shows the running version, the newest commit on the configured branch and the changes in between. **Update now** builds that commit on the host, restarts webdesk and checks its health. If the new version doesn't come up healthy, it rolls back to the previous image.

The gateway never gets Docker access. A small host service in [`deploy/updater`](../deploy/updater) does the work:

```bash
sudo sh deploy/updater/install.sh https://github.com/iebb/webdesk.git main
```

Then add two mounts to the `webdesk` service and use a locally built image (`build: …`, `image: webdesk:local`):

```yaml
    volumes:
      - ./updates/inbox:/updates/inbox            # the gateway drops a one-line request here
      - ./updates/outbox:/updates/outbox:ro       # status, available changes, log
```

- The updater only deploys commits that are on that branch of that repository. A request names `latest` or a commit id, and nothing else.
- It only installs a commit whose tests passed on GitHub (the `test` check), and waits up to 15 minutes for them to finish. For a repository without that check, set `CI_CHECK=` in `/opt/webdesk/updater.conf`.
- After changing `update.sh`, run `install.sh` again: the updater doesn't update itself.
- It checks for new commits every 6 hours.
- An update needs an admin who signed in within the last 10 minutes.

To update an installation that uses the published image instead, run `docker compose pull && docker compose up -d`.

The `latest` image follows the `main` branch. To stay on a release, use its version as the tag, such as `ghcr.io/iebb/webdesk:1.1.3`. The [changelog](../CHANGELOG.md) lists what changed.
