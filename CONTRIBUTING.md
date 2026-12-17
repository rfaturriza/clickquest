# Contributing to ClickQuest

Thank you for helping. ClickQuest is small on purpose: one Next.js app, a pure TypeScript core and
a local disk store. These notes explain how to make a change that is easy to review and safe to
release.

## Ground rules

- **No paid APIs and no required accounts.** Everything must work offline on a laptop with
  `npm run dev`. Optional hosted backends have to stay optional.
- **Original examples only.** Screenshots, tasks, sample data and copy have to be your own work or
  generated synthetically, like the fixtures in `tests/fixtures.mjs`. Do not use screenshots of real
  products, real people's names or real customer data.
- **Privacy first.** Do not add analytics, tracking pixels, fingerprinting or third-party requests.
  Never store raw IP addresses, user agents or creator keys. Hash them as `src/server/rules.ts` does.
- **No outcome claims.** Results and feedback text describe what was observed. Do not add copy that
  predicts conversions, revenue or other business results. The tests check for such words.
- **English UI**, written in plain, short sentences.
- Be kind in issues and reviews. Assume good intent, and critique the code, not the person.

## Setup

```sh
pnpm install            # or: npm install   (Node.js 24+)
npm run dev             # http://localhost:3000
```

For browser tests, install Playwright's Chromium once: `npx playwright install chromium`.

## Checks a change has to pass

| When | Command |
| --- | --- |
| Every change | `npm run verify` (unit tests, `tsc --noEmit`, production build) |
| Any UI, API or storage change | `npm run build && npm run e2e` |
| Before a release | `npm run check:release` |
| Changes to `supabase/migrations` | `npm run check:db` (needs local `initdb`, `pg_ctl`, `psql`) |

The Playwright suites run at **1440, 768, 390 and 360 CSS pixels**, with touch on the three smaller
sizes. They start their own servers on ports 3107–3110 with temporary data folders. If a check
cannot run in your environment, for example because the browser cannot launch, say so in the pull
request. Do not report it as passing.

Add tests with the change:

- Pure logic goes in `src/core/` with a unit test in `tests/*.test.mjs`. Cover the failure paths
  too: invalid input, empty data and edges.
- New screens or flows need a Playwright check in `tests/e2e/`. Check that there is no horizontal
  scroll at every width, that keyboard use works and that no page errors occur.
- `tests/e2e/release.e2e.mjs` is the release journey: create, share, single response, reload,
  heatmap and deletion. Keep it passing, and extend it when you change any of those steps.

## Code layout

| Folder | Put here |
| --- | --- |
| `src/core/` | Framework-free logic: scoring, geometry, image checks, results and feedback. |
| `src/server/` | Limits, hashing, HTTP helpers and storage. The `ChallengeStore` interface lives in `local-store.ts`. |
| `src/app/` | Next.js pages, client components and API routes. Keep them thin and call the core. |
| `tests/` | Unit tests, Playwright suites, fixtures and SQL checks. |
| `docs/` | Hosting, API and research guidance. Update it when behavior changes. |

Limits are defined in `CHALLENGE_LIMITS` in `src/server/rules.ts` and repeated in the SQL function
`clickquest_record_response`. Change both together.

## UI rules

Follow [`design-system/clickquest/MASTER.md`](design-system/clickquest/MASTER.md). Where
[`pages/demo.md`](design-system/clickquest/pages/demo.md) applies, it takes precedence. In practice:

- Playful orange and blue palette on warm paper, with chunky outlined controls. Use Lucide icons,
  never emoji as icons.
- Every control works with a keyboard and has a visible focus ring. Image answers work with arrow
  keys and Enter as well as mouse and touch.
- Respect `prefers-reduced-motion`. Under reduced motion, transitions and animations are off.
- Text contrast is at least 4.5:1. Touch targets are at least 44 px tall, like the existing buttons.
- No horizontal scrolling from 360 px up, and nothing hidden behind fixed headers.
- Keep the demo entry at `/` working. Its sample data has to stay clearly labeled as sample data.

## Regenerating demo.html

`demo.html` is a single-file snapshot of the demo page (`src/app/Demo.tsx`) that opens from disk.
It contains the bundled script and the CSS inlined. It is **not** produced by `npm run build`, and
there is no script for it in the repository yet. If you change the demo page or the CSS it uses,
regenerate the snapshot and mention it in your pull request. If you cannot, say that it is stale.
Links that need the server, such as **Create**, do not work in the snapshot.

## Pull requests

1. Keep each pull request to one change, and explain the reason for it.
2. List the checks you ran and their results, including any that were blocked.
3. Add screenshots at a phone width and at desktop width for UI changes. The e2e suites save them to
   `test-results/e2e/`.
4. Update the README or `docs/` when setup, hosting or behavior changes.

By contributing, you agree that your contribution is licensed under the project's
[MIT License](LICENSE).
