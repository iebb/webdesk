# Security

## Report a vulnerability

Please report it privately through [GitHub's security advisories](https://github.com/iebb/webdesk/security/advisories/new), not in a public issue. Include the version (shown under **Settings**), the steps to reproduce it, and what an attacker could do.

Fixes go into the latest version. Older versions don't get separate patches.

## How webdesk protects you

- **Sign-in:** passkeys, Google (linked accounts only), or a password with an authenticator code, which works once. Failed attempts are limited per address. Changing sign-in methods, creating agent tokens and updating need a recent sign-in.
- **Shared computers:** clipboard and file transfer are off, sessions end after 15 idle minutes, and signing out clears the site's data from the browser.
- **Stored secrets:** passwords, keys and tokens are encrypted with AES-256-GCM and never sent to a browser. SSH host keys are pinned on first use.
- **Requests:** a strict Content-Security-Policy, a CSRF token and an `Origin` check on every change, and a cookie and `Origin` check on every WebSocket.
- **Databases:** queries are read-only unless the owner allows changes. The database enforces it where it can. Still, give webdesk a database user that can only read if that is all you need.
- **Agents:** tokens are stored as hashes, expire, and only reach the connections and permissions you choose. Calls are limited in rate and logged.
- **Terminals left running** stay on the server, and only the same user can return to them. They end after 24 hours, when you sign out everywhere, or when you lose access to the connection. One that needed a typed password ends with the sign-in that typed it.
- **App previews:** every previewed app has its own web address, in a sandboxed frame. It can't reach webdesk's pages, cookies or API, and it never receives webdesk's cookies. Only the web session that opened a preview can use it, and it ends with its tab.
- **Isolation:** agent workspaces and browsers run as separate unprivileged users that can't read webdesk's data. RDP and VNC decoding runs as its own user too.
- **Updates:** the web app can only ask for a version. A small service on the host installs it, and only if its tests passed.

## What you need to know

- webdesk can reach every machine you add to it. Treat its server and its admin accounts as you would a password manager.
- Anyone with both the data volume and the master key can read the stored secrets.
- Previewed apps share a domain, so one can set cookies that the others receive. Don't preview an app you distrust next to one you are signed in to.
- Scheduled tasks act without asking, on the connections and with the permissions you gave them. What an agent reads, such as a log line written by an attacker, can mislead it. Saving a task that may run commands needs a recent sign-in, and every step is recorded.
- Plugins run with full access to webdesk. Install only code you trust.
- With the optional relay, signed-in users can send UDP to the relay server's own public address.
- webdesk has not had an independent security audit.
