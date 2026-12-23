# Contributing

Bug reports, fixes, translations and plugins are welcome. For a larger change, open an issue first so we can agree on the approach.

## Set up

You need Node.js 22 or later. Docker is only needed for the local test machines.

```bash
npm install
WEBREMOTE_INSECURE_COOKIE=1 npm start            # http://127.0.0.1:8443, prints a setup link
docker compose -f dev/docker-compose.yml up -d   # optional: an SSH host, guacd and a RustDesk server
npm run check                                    # linter and all tests
npm run test:browser                             # the real app in headless Chrome (needs Chrome, git, python3, sqlite3)
```

There is no build step: the files in the repository are the files that run. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows what lives where and how to add an endpoint, a screen or a text.

## Before you open a pull request

- `npm run check` passes (and `npm run test:browser`, if you changed a screen), and a bug fix comes with a test that fails without it.
- New texts are in all six languages. A test fails if one is missing.
- Protocol or service code goes into a [plugin](docs/PLUGINS.md), not the core.
- No real host names, addresses or tokens in code, tests or screenshots. Use `example.com`.
- If a screen in the README changed, run `node dev/screenshots.mjs`. It uses made-up data.
- User-visible changes get a line in [CHANGELOG.md](CHANGELOG.md).

Report security problems privately: see [SECURITY.md](SECURITY.md). Contributions are accepted under the license of the part they change: see [LICENSING.md](LICENSING.md).
