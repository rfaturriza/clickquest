// Release checks (US-006): the whole journey in one pass at phone and desktop sizes.
// Create -> share (copy the link) -> single response -> reload -> heatmap -> deletion,
// plus failure paths and persistence across a server restart.
// Run after `npm run build`: npm run e2e (or npm run check:release). Temporary data folder,
// synthetic screenshot, no credentials or network.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { makePng, metaChunks } from '../fixtures.mjs'

const PORT = Number(process.env.E2E_RELEASE_PORT ?? 3110)
const BASE = `http://127.0.0.1:${PORT}`
const OUT = process.env.E2E_OUT ?? 'test-results/e2e'
const WIDTHS = [
  { width: 1440, height: 900, mobile: false, name: 'desktop' },
  { width: 768, height: 1024, mobile: true, name: 'tablet' },
  { width: 390, height: 844, mobile: true, name: 'phone' },
  { width: 360, height: 740, mobile: true, name: 'small phone' },
]
const TASK = 'Find where to change the delivery address'
// Target in percent of the image, entered through the creator's number fields.
const TARGET = { Left: 55, Top: 15, Width: 30, Height: 20 }
// Where the participant taps: a clear miss in the lower left, normalized to the image.
const TAP = { x: 0.25, y: 0.7 }
mkdirSync(OUT, { recursive: true })

const png = Buffer.from(makePng(800, 500, { before: [metaChunks.exif], after: [metaChunks.text] }))
const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const TARGET_KEY = /\\?"target\\?"\s*:/

let server, browser, dataDir

async function startServer() {
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], {
    stdio: 'ignore',
    env: { ...process.env, CLICKQUEST_DATA_DIR: dataDir },
  })
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + '/create')).ok) return } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('next start did not answer on ' + BASE)
}
async function stopServer() {
  if (!server || server.exitCode !== null) return
  const exited = new Promise((r) => server.once('exit', r))
  server.kill()
  await exited
  // Wait until the port is free again.
  for (let i = 0; i < 40; i++) {
    try { await fetch(BASE + '/create') } catch { return }
    await new Promise((r) => setTimeout(r, 250))
  }
}

before(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'cq-e2e-release-'))
  await startServer()
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  await stopServer()
  rmSync(dataDir, { recursive: true, force: true })
})

async function newClient(vp, extra = {}) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    hasTouch: vp.mobile,
    isMobile: vp.mobile,
    permissions: ['clipboard-read', 'clipboard-write'],
    ...extra,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  return { context, page, errors }
}
/** Tap on touch viewports, click with the mouse on desktop. */
const press = (vp, locator, opts = {}) => (vp.mobile ? locator.tap(opts) : locator.click(opts))

async function tapImage(page, vp, fx, fy) {
  const img = page.getByTestId('screen').locator('img')
  await img.scrollIntoViewIfNeeded()
  const b = await img.boundingBox()
  const x = b.x + b.width * fx, y = b.y + b.height * fy
  if (vp.mobile) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

/** Creates a challenge through the creator UI only (upload, task, check, target, publish). */
async function createViaUi(page, vp) {
  await page.goto(BASE + '/create')
  await page.locator('input[type=file]').setInputFiles({ name: 'checkout.png', mimeType: 'image/png', buffer: png })
  await page.getByTestId('metadata').waitFor()
  await page.getByLabel('What should participants try to do?').fill(TASK)
  await press(vp, page.getByLabel('I checked this screenshot'))
  for (const [k, v] of Object.entries(TARGET)) {
    const f = page.getByLabel(k, { exact: true })
    await f.fill(String(v))
    await f.blur()
  }
  await page.getByText('Draft ready. Everything is checked.').waitFor()
  await press(vp, page.getByTestId('publish'))
  await page.getByTestId('published').waitFor()
  return {
    share: await page.getByTestId('share-url').inputValue(),
    manage: await page.getByTestId('manage-url').inputValue(),
  }
}

async function heatAlpha(page, points) {
  return page.getByTestId('heat-layer').evaluate((cv, pts) => {
    const ctx = cv.getContext('2d')
    return pts.map(([x, y]) => ctx.getImageData(Math.floor(x * cv.width), Math.floor(y * cv.height), 1, 1).data[3])
  }, points)
}

const shots = (vp, step) => `${OUT}/release-${step}-${vp.width}.png`

for (const vp of WIDTHS) {
  test(`release journey at ${vp.width}px (${vp.name}): create, share, single response, reload, heatmap, deletion`, async () => {
    // 1. Create.
    const creator = await newClient(vp)
    const { share, manage } = await createViaUi(creator.page, vp)
    const id = new URL(share).pathname.split('/')[2]
    assert.match(id, /^[A-Za-z0-9_-]{22}$/)
    assert.ok(await noHorizontalScroll(creator.page), 'no horizontal scroll after publishing')
    await creator.page.screenshot({ path: shots(vp, 'create'), fullPage: true, animations: 'disabled' })

    // 2. Share: the copy button puts exactly the public link on the clipboard, without the key.
    await press(vp, creator.page.getByRole('button', { name: 'Copy share link' }))
    await creator.page.getByRole('button', { name: 'Copy share link' }).getByText('Copied').waitFor()
    const copied = await creator.page.evaluate(() => navigator.clipboard.readText())
    assert.equal(copied, share, 'clipboard holds the share link')
    assert.ok(!copied.includes('#') && !copied.includes('key'), 'share link carries no creator key')

    // 3. Single response: a separate participant opens the copied link and answers once.
    const p = await newClient(vp)
    const html = await (await p.context.request.get(copied)).text()
    assert.ok(!TARGET_KEY.test(html), 'target is not in the page before responding')
    await p.page.goto(copied)
    await p.page.getByTestId('task').filter({ hasText: TASK }).waitFor()
    assert.equal(await p.page.getByTestId('goal').count(), 0, 'target hidden before the response')
    await p.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
    await p.page.screenshot({ path: shots(vp, 'share'), fullPage: true, animations: 'disabled' })
    await tapImage(p.page, vp, TAP.x, TAP.y)
    await p.page.getByTestId('result').getByText('Just missed it!').waitFor()
    await p.page.getByTestId('goal').waitFor()
    assert.equal(await p.page.getByTestId('screen').getAttribute('aria-disabled'), 'true', 'no second answer on the page')
    // A second tap on the page does nothing: no request is sent.
    let extraPosts = 0
    p.page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/responses')) extraPosts++ })
    await tapImage(p.page, vp, 0.7, 0.25)
    await p.page.waitForTimeout(300)
    assert.equal(extraPosts, 0, 'second tap is ignored')
    assert.ok(await noHorizontalScroll(p.page), 'no horizontal scroll after responding')
    await p.page.screenshot({ path: shots(vp, 'response'), fullPage: true, animations: 'disabled' })

    // 4. Reload: the first result comes back, and the API refuses a new answer from this browser.
    await p.page.reload()
    await p.page.getByTestId('result').getByText('You already answered this challenge').waitFor()
    await p.page.getByText('Just missed it!').waitFor()
    assert.equal(await p.page.getByTestId('screen').getAttribute('aria-disabled'), 'true')
    const repeat = await p.context.request.post(`${BASE}/api/challenges/${id}/responses`, { data: { x: 0.7, y: 0.25, ms: 50 } })
    assert.equal(repeat.status(), 409)
    assert.equal((await repeat.json()).result.hit, false, 'repeat returns the first (missed) result')
    await p.page.screenshot({ path: shots(vp, 'reload'), fullPage: true, animations: 'disabled' })

    // 5. Heatmap: the creator follows "Manage" and sees exactly one response where it landed.
    await press(vp, creator.page.getByRole('link', { name: 'Manage' }))
    await creator.page.waitForURL(/\/manage#key=/)
    await creator.page.getByTestId('stat-total').filter({ hasText: '1' }).waitFor()
    assert.equal((await creator.page.getByTestId('response-count').textContent()).trim(), '1', 'repeat was not counted')
    assert.equal(await creator.page.getByTestId('stat-rate').textContent(), '0%')
    assert.equal(await creator.page.getByTestId('stat-misses').textContent(), '1')
    const heatmap = creator.page.getByTestId('heatmap')
    await heatmap.scrollIntoViewIfNeeded()
    const [hot, cold] = await heatAlpha(creator.page, [[TAP.x, TAP.y], [0.7, 0.25]])
    assert.ok(hot > 100, `heat over the participant's click (${hot})`)
    assert.equal(cold, 0, 'no heat where nobody clicked')
    assert.match(await heatmap.getAttribute('aria-label'), /Heatmap of 1 first click/)
    await press(vp, creator.page.getByTestId('show-dots'))
    const dot = creator.page.getByTestId('dot')
    assert.equal(await dot.count(), 1)
    const pos = await dot.evaluate((el) => [parseFloat(el.style.left), parseFloat(el.style.top)])
    assert.ok(Math.abs(pos[0] - TAP.x * 100) < 1.5 && Math.abs(pos[1] - TAP.y * 100) < 1.5, `dot at the tap (${pos})`)
    assert.ok(await noHorizontalScroll(creator.page), 'no horizontal scroll on results')
    await creator.page.screenshot({ path: shots(vp, 'heatmap'), fullPage: true, animations: 'disabled' })

    // Reload the manage page, then reopen it without the link (key saved in this browser).
    await creator.page.reload()
    await creator.page.getByTestId('stat-total').filter({ hasText: '1' }).waitFor()
    await creator.page.goto(`${BASE}/c/${id}/manage`)
    await creator.page.getByTestId('stat-total').filter({ hasText: '1' }).waitFor()

    // 6. Deletion: a failed request keeps everything; the retry deletes it for everyone.
    await creator.page.route('**/api/challenges/*', (r) => (r.request().method() === 'DELETE' ? r.abort() : r.fallback()))
    await press(vp, creator.page.getByRole('button', { name: 'Delete challenge' }))
    await press(vp, creator.page.getByRole('button', { name: 'Yes, delete permanently' }))
    await creator.page.getByRole('alert').filter({ hasText: 'The challenge could not be deleted' }).waitFor()
    assert.ok(existsSync(path.join(dataDir, id + '.json')), 'still stored after a failed delete')
    assert.equal((await fetch(`${BASE}/api/challenges/${id}`)).status, 200)
    await creator.page.unroute('**/api/challenges/*')
    await press(vp, creator.page.getByRole('button', { name: 'Delete challenge' }))
    await press(vp, creator.page.getByRole('button', { name: 'Yes, delete permanently' }))
    await creator.page.getByTestId('deleted').waitFor()
    assert.ok(!existsSync(path.join(dataDir, id + '.json')) && !existsSync(path.join(dataDir, id + '.bin')), 'files removed')
    assert.ok(await noHorizontalScroll(creator.page))
    await creator.page.screenshot({ path: shots(vp, 'deleted'), fullPage: true, animations: 'disabled' })

    // After deletion: the participant's reload, the manage page and the API all say it is gone.
    const gone = await p.page.reload()
    assert.equal(gone.status(), 404)
    await p.page.getByRole('heading', { name: 'This challenge is not available' }).waitFor()
    assert.ok(await noHorizontalScroll(p.page))
    await creator.page.goto(manage)
    await creator.page.getByRole('heading', { name: 'This challenge is not available' }).waitFor()
    assert.equal((await fetch(`${BASE}/api/challenges/${id}/image`)).status, 404)

    for (const c of [creator, p]) {
      assert.deepEqual(c.errors, [])
      await c.context.close()
    }
  })
}

test('a failed response can be retried and still counts once', async () => {
  const vp = WIDTHS[2]
  const creator = await newClient(vp)
  const { share, manage } = await createViaUi(creator.page, vp)
  const p = await newClient(vp)
  await p.page.goto(share)
  await p.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
  // First attempt: the network drops the request. Nothing is recorded and the page explains it.
  await p.page.route('**/api/challenges/*/responses', (r) => r.abort())
  await tapImage(p.page, vp, TAP.x, TAP.y)
  await p.page.getByRole('alert').filter({ hasText: 'Your click could not be sent' }).waitFor()
  assert.equal(await p.page.getByTestId('result').count(), 0)
  assert.equal(await p.page.getByTestId('goal').count(), 0, 'target stays hidden after a failed send')
  await p.page.unroute('**/api/challenges/*/responses')
  // Retry succeeds.
  await p.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
  await tapImage(p.page, vp, 0.7, 0.25)
  await p.page.getByTestId('result').getByText('Right on target!').waitFor()
  await creator.page.goto(manage)
  await creator.page.getByTestId('stat-total').filter({ hasText: '1' }).waitFor()
  assert.equal(await creator.page.getByTestId('stat-rate').textContent(), '100%')
  assert.deepEqual([...creator.errors, ...p.errors], [])
  await creator.context.close()
  await p.context.close()
})

test('challenges, responses and results survive a server restart', async () => {
  const vp = WIDTHS[0]
  const creator = await newClient(vp)
  const { share, manage } = await createViaUi(creator.page, vp)
  const p = await newClient(WIDTHS[3])
  await p.page.goto(share)
  await p.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
  await tapImage(p.page, WIDTHS[3], TAP.x, TAP.y)
  await p.page.getByTestId('result').waitFor()

  await stopServer()
  await startServer()

  await p.page.reload()
  await p.page.getByTestId('result').getByText('You already answered this challenge').waitFor()
  await creator.page.goto(manage)
  await creator.page.getByTestId('stat-total').filter({ hasText: '1' }).waitFor()
  assert.equal(await creator.page.getByTestId('heat-layer').count(), 1)
  assert.deepEqual([...creator.errors, ...p.errors], [])
  await creator.context.close()
  await p.context.close()
})

test('demo entry still loads at every width with clearly labeled demo data', async () => {
  for (const vp of WIDTHS) {
    const { context, page, errors } = await newClient(vp, { reducedMotion: 'reduce' })
    const res = await page.goto(BASE + '/')
    assert.equal(res.status(), 200)
    await page.getByText('Demo challenge').waitFor()
    assert.ok(await page.getByRole('link', { name: 'Create your own challenge' }).isVisible(), 'link to the creator')
    await page.getByRole('button', { name: /Invoice test/ }).focus()
    await page.keyboard.press('Enter')
    await page.getByText('31 sample clicks + your blue marker').waitFor()
    assert.ok(await noHorizontalScroll(page), `no horizontal scroll on demo at ${vp.width}`)
    assert.deepEqual(errors, [])
    await context.close()
  }
})

test('the release run leaves no stored challenges behind except the ones it kept on purpose', () => {
  // Every journey deleted its own challenge; only the retry and restart checks keep one each.
  const left = readdirSync(dataDir).filter((f) => f.endsWith('.json'))
  assert.ok(left.length <= 2, `unexpected leftovers: ${left}`)
})
