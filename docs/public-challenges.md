# Public challenges: storage and hosting

A published challenge has an opaque link, `/c/<id>`. Anyone with the link can answer once. Only the
creator can delete it, using a private manage link, `/c/<id>/manage#key=<creator key>`.

## Rules (both storage options)

| Rule | How it works |
| --- | --- |
| Opaque link | `id` is 128 random bits (22 base64url characters). Ids are not sequential and cannot be listed. Anything else returns 404 before the disk or database is touched. |
| Target hidden before response | The page and `GET /api/challenges/:id` return the task, the image URL, the size and the expiry. They never return the target. The target comes back only in the response to that browser's own click. After that it is also returned on reload. |
| One response per browser | An HttpOnly cookie (`cq_pid`) identifies the browser. Only a salted hash is stored, and the salt is different for each challenge. A second click returns `409` with the **first** result. It is never stored again. |
| Network cap | At most 20 responses per network address per challenge (`429` after that). Only a salted hash of the address is stored. This is best effort only: shared networks and proxies affect it. |
| Response cap | At most 500 responses per challenge (`409 full`). |
| Expiry | The creator chooses 1, 7 or 30 days (7 by default). Expired challenges return 404 everywhere, including the image, and are deleted when next accessed. Creating a new challenge also clears all expired challenges. |
| Creator-only deletion | Publishing returns a 256-bit creator key once. Only its SHA-256 hash is stored. `DELETE /api/challenges/:id` needs `Authorization: Bearer <key>`. If the key is missing the API returns `401`. If it is wrong it returns `403`. Responses and the image are deleted along with the challenge. |
| Server-side image check | The upload is checked again on the server: PNG/WebP only, 8 MB, size limits, no animation, and metadata removed. The browser's own cleanup is not trusted. The original file name is not sent. |
| Cross-site writes | POST and DELETE requests with an `Origin` from another host are refused (`403`). |

The values live in `CHALLENGE_LIMITS` in [`src/server/rules.ts`](../src/server/rules.ts). They are
repeated as constants in the SQL function `clickquest_record_response`, so change both together.

### API

| Method and path | Who | Result |
| --- | --- | --- |
| `POST /api/challenges` (multipart: `image`, `task`, `target` JSON, `ttlDays`) | anyone | `201 {id, creatorKey, expiresAt, url, manageUrl}` |
| `GET /api/challenges/:id` | anyone | public view. Includes `mine` (with target) only after this browser has answered |
| `GET /api/challenges/:id/image` | anyone | cleaned image, `Cache-Control: no-store` |
| `POST /api/challenges/:id/responses` (JSON `{x, y, ms}`, normalized 0–1) | anyone | `201` first click, `409` repeat with first result, `400` outside image, `429`, `404` |
| `GET /api/challenges/:id/manage` | creator (Bearer key) | task, dates, response count, target and `results` (see below) |
| `DELETE /api/challenges/:id` | creator (Bearer key) | `204` |

### Creator results

`results` in the manage response is built by `buildResults` in
[`src/core/results.ts`](../src/core/results.ts) from the stored responses:
`{total, hits, misses, rate, medianMs, points: [{x, y, hit}]}`. `rate` and `medianMs` are `null`
when there are no responses, and the manage page shows an empty state instead of numbers. Points are
normalized (0–1 of the image), rounded and sorted by position. They carry no participant or
address hashes, no times and no answer order. Participants never receive `results`.

The manage page draws the heatmap from these points, writes feedback text from the observed misses
(where they cluster relative to the target, plus a sample-size note), and exports a branded PNG
with an optional credit. The PNG is made in the browser, so nothing is uploaded. The text describes
only what was observed. It does not predict business outcomes.

## Local development storage (default)

There is nothing to set up. `npm run dev` or `npm run build && npm start` stores challenges on the
local disk:

```
.data/challenges/<id>.json   task, target, hashes, responses
.data/challenges/<id>.bin    cleaned screenshot
```

- Set `CLICKQUEST_DATA_DIR` to use another folder (the end-to-end tests use a temporary folder).
- `.data/` is ignored by git. Delete the folder to reset everything.
- Each write goes to a temporary file first and is then renamed. Writes to one challenge are
  serialized inside the Node.js process, so two people answering at the same moment do not
  overwrite each other.
- This store is meant for one Node.js process on one machine. Do not use it with several server
  instances or on serverless hosts, where the disk is temporary.

## Hosting with Supabase

The schema is in [`supabase/migrations`](../supabase/migrations):

- `20261217120000_public_challenges.sql`: `challenges` and `challenge_responses` tables with
  constraints (opaque id format, target inside the image, at most 30 days of life, one response per
  participant), the `clickquest_public_challenges` view without target columns, and the functions
  `clickquest_record_response`, `clickquest_own_result`, `clickquest_delete_challenge` and
  `clickquest_purge_expired`.
- `20261217120100_challenge_images_bucket.sql`: a private `challenge-images` storage bucket
  (8 MB, PNG/WebP).

### Security model

Only the Next.js server talks to Supabase, using the **service role key** stored as a server-side
environment variable. Never expose it to the browser or put it in a `NEXT_PUBLIC_` variable.

Row level security is enabled with no policies. All table, view and function privileges are revoked
from `anon` and `authenticated`, so the public Supabase API cannot read targets, responses or key
hashes. Clicks are scored inside `clickquest_record_response`, which locks the challenge row. That
keeps the repeat, network and full limits exact when responses arrive at the same moment.

### Apply the migrations

```sh
supabase link --project-ref <your-project-ref>   # once
supabase db push                                 # applies supabase/migrations in order
```

You can also paste both files, in order, into the SQL editor of your project.

Optional hourly cleanup with the `pg_cron` extension. Expired rows are already hidden without it.
The returned image paths still need deleting from storage, which the server does when it purges:

```sql
select cron.schedule('clickquest-purge', '0 * * * *', $$select public.clickquest_purge_expired()$$);
```

### Check the migrations locally

```sh
npm run check:db
```

This starts a throwaway Postgres in a temporary folder, using a Unix socket only. It adds stub
Supabase roles (`anon`, `authenticated`, `service_role`) and a `storage.buckets` table, applies
both migrations and runs [`tests/supabase/checks.sql`](../tests/supabase/checks.sql). The checks
cover repeats, the network and response caps, expiry, creator-only deletion, cascades, constraints
and that anonymous roles are denied. You need `initdb`, `pg_ctl` and `psql`. It has been run on
PostgreSQL 14. It has not been run against a live Supabase project.

### Current limitation

This build ships only the local store. `src/server/store.ts` refuses any `CLICKQUEST_STORE`
other than `local`. A Supabase adapter should implement the `ChallengeStore` interface in
[`src/server/local-store.ts`](../src/server/local-store.ts) by calling the functions above
through PostgREST (`/rest/v1/rpc/...`) and Storage. Hash keys, cookies and addresses with the
helpers in `src/server/rules.ts` before sending them. For the manage view, read the challenge's
`challenge_responses` rows (`x`, `y`, `hit`, `ms`) with the service role and pass them to
`buildResults`, so the response shape matches the local store.
