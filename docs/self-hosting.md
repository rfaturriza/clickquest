# Self-hosting ClickQuest

This guide covers running ClickQuest on your own server. Storage rules, limits and the HTTP API are
in [public-challenges.md](public-challenges.md).

## What this build supports

| Option | Status |
| --- | --- |
| One Node.js process with the **local disk store** | Supported. This is the only store in this build. |
| Several instances, serverless or edge hosting | **Not supported.** The local store keeps files on one disk and serializes writes inside one process. On serverless hosts the disk is temporary, so challenges would disappear. |
| Supabase (Postgres + Storage) | **Schema only.** The migrations in [`supabase/migrations`](../supabase/migrations) have been checked against local PostgreSQL 14 with `npm run check:db`. The server adapter is not written yet, and `CLICKQUEST_STORE` accepts only `local`. See [Hosting with Supabase](public-challenges.md#hosting-with-supabase). |

ClickQuest calls no paid or third-party APIs at runtime. The design system names Fredoka and Nunito,
but the app does not load fonts from a CDN. It uses system font stacks, so pages make no requests to
other hosts.

## Requirements

- Node.js 24 or newer.
- A persistent folder the app can write to, such as `/var/lib/clickquest`.
- A reverse proxy that terminates HTTPS, such as Caddy, nginx or Traefik.
- About 8 MB of disk per challenge at most. Uploads are capped at 8 MB and stored after metadata
  is removed.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `CLICKQUEST_DATA_DIR` | `.data/challenges` in the working directory | Where challenge files are written. Use an absolute path outside the code folder so upgrades do not touch it. |
| `CLICKQUEST_STORE` | `local` | Storage backend. Any other value stops the server with an error in this build. |
| `PORT` | `3000` | Port for `next start`. You can also pass `-p`. |

Limits such as the 500-response cap, 20 responses per network address and expiry choices of 1, 7 or
30 days are constants in `CHALLENGE_LIMITS` in [`src/server/rules.ts`](../src/server/rules.ts).

## Build and run

```sh
git clone <your fork> clickquest && cd clickquest
pnpm install --frozen-lockfile      # or: npm install
npm run verify                      # unit tests, type check, production build
CLICKQUEST_DATA_DIR=/var/lib/clickquest npm start -- -p 3000 -H 127.0.0.1
```

Bind to `127.0.0.1` so that only the reverse proxy can reach the app.

### Example systemd unit

```ini
[Unit]
Description=ClickQuest
After=network.target

[Service]
User=clickquest
WorkingDirectory=/opt/clickquest
Environment=NODE_ENV=production
Environment=CLICKQUEST_DATA_DIR=/var/lib/clickquest
ExecStart=/usr/bin/npm start -- -p 3000 -H 127.0.0.1
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/clickquest

[Install]
WantedBy=multi-user.target
```

Run exactly **one** instance per data folder.

## Reverse proxy: required headers

> [!WARNING]
> The app reads the client's address from `X-Forwarded-For` (or `X-Real-IP`) and the host from
> `X-Forwarded-Host` (or `Host`). If the Node.js port is reachable directly, anyone can fake these
> headers. They could then get around the per-address limit, or pass the cross-site check with a
> matching fake host. Keep the app on `127.0.0.1` and have the proxy **replace** these headers rather
> than append to them.

The proxy must:

1. Terminate HTTPS and send `X-Forwarded-Proto: https`. The participant cookie gets the `Secure`
   flag only when the request is HTTPS.
2. Set `X-Forwarded-For` to the real client address, replacing any value the client sent. The app
   uses the first entry.
3. Pass the public host in `Host` or `X-Forwarded-Host`. It must match the `Origin` the browser
   sends, or publishing, answering and deleting will fail with `403`.
4. Allow request bodies of at least 9 MB for `POST /api/challenges`. The app itself accepts up to
   8 MB plus 64 KB for the form fields.

Caddy example:

```caddyfile
clickquest.example.org {
  request_body {
    max_size 9MB
  }
  reverse_proxy 127.0.0.1:3000 {
    header_up X-Forwarded-For {remote_host}
    header_up X-Real-IP {remote_host}
  }
}
```

nginx example:

```nginx
server {
  listen 443 ssl;
  server_name clickquest.example.org;
  client_max_body_size 9m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Real-IP $remote_addr;
  }
}
```

## Data, backups and privacy

- Each challenge is two files: `<id>.json` (task, target, salted hashes and responses) and
  `<id>.bin` (the cleaned screenshot). To back up, copy the folder. To restore, copy it back while
  the app is stopped.
- Responses store a normalized position, hit or miss, time to click, when the answer was saved, a
  salted hash of the browser cookie and a salted hash of the network address. Raw addresses, user
  agents and names are not stored. Creator keys are stored only as SHA-256 hashes.
- The salt for each challenge is kept in the same file as its hashes. That stops participants from
  being linked across challenges, but it is pseudonymous rather than anonymous. Anyone who can read
  the data folder can check whether a known address answered. Protect the folder and its backups
  like personal data.
- Expired challenges are deleted the next time they are accessed and whenever a new challenge is
  created. No background job is needed.
- Deleting a challenge from its manage page removes both files immediately. Backups you made still
  contain it, so set a retention period for backups that fits your privacy notice.
- Screenshots can contain personal data. The creator sees a warning before publishing, but you run
  the server, so you are responsible for a privacy notice and for handling removal requests.

## Upgrades

```sh
git pull
pnpm install --frozen-lockfile
npm run verify
sudo systemctl restart clickquest
```

The data folder is separate from the code, so it is kept. Challenges and responses survive a
restart. The release checks in `tests/e2e/release.e2e.mjs` test this by restarting the server
between a response and the results view.

## Release checklist

Before you tag a release or deploy a new version:

1. `npm run verify` passes.
2. `npm run build && npm run e2e` passes. This includes the release journey at 1440, 768, 390 and
   360 CSS pixels: create, share, single response, reload, heatmap and deletion.
3. If the Supabase migrations changed, `npm run check:db` passes.
4. If the demo page changed, `demo.html` has been regenerated (see
   [CONTRIBUTING.md](../CONTRIBUTING.md#regenerating-demohtml)).
5. The copyright line in [LICENSE](../LICENSE) has been confirmed.
