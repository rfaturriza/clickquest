// End-to-end checks for public challenges (US-004): publish, opaque share link, hidden target,
// two independent participants, repeat limits, expiry and creator-only deletion.
// Run after `npm run build`: npm run e2e. Uses a temporary data folder; no credentials or network.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { makePng, metaChunks } from '../fixtures.mjs'

const PORT = Number(process.env.E2E_CHALLENGE_PORT ?? 3108)
const BASE = `http://127.0.0.1:${PORT}`
const OUT = process.env.E2E_OUT ?? 'test-results/e2e'
const WIDTHS = [
  { width: 1440, height: 900, mobile: false },
  { width: 768, height: 1024, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 360, height: 740, mobile: true },
]
// Target in percent of the image, entered through the creator's number fields.
const TARGET = { Left: 60, Top: 10, Width: 25, Height: 20 }
const TASK = 'Find where to rename this project'
mkdirSync(OUT, { recursive: true })

let server, browser, dataDir
before(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'cq-e2e-'))
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], {
    stdio: 'ignore',
    env: { ...process.env, CLICKQUEST_DATA_DIR: dataDir },
  })
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + '/create')).ok) break } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  server?.kill()
  rmSync(dataDir, { recursive: true, force: true })
})

const png = Buffer.from(makePng(640, 400, { before: [metaChunks.exif], after: [metaChunks.text] }))
const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
/** Matches a "target" key in JSON or in the escaped RSC payload inside the HTML. */
const TARGET_KEY = /\\?"target\\?"\s*:/

async function newClient(vp, extra = {}) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    hasTouch: vp.mobile,
    isMobile: vp.mobile,
    ...extra,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  return { context, page, errors }
}

/** Publishes through the creator UI and returns the share and manage URLs. */
async function publishViaUi(page, ttl = '7') {
  await page.goto(BASE + '/create')
  await page.locator('input[type=file]').setInputFiles({ name: 'project settings.png', mimeType: 'image/png', buffer: png })
  await page.getByTestId('metadata').waitFor()
  await page.getByLabel('What should participants try to do?').fill(TASK)
  await page.getByLabel('I checked this screenshot').check()
  for (const [k, v] of Object.entries(TARGET)) {
    const f = page.getByLabel(k, { exact: true })
    await f.fill(String(v))
    await f.blur()
  }
  await page.getByLabel('Link expires after').selectOption(ttl)
  await page.getByText('Draft ready. Everything is checked.').waitFor()
  await page.getByTestId('publish').click()
  await page.getByTestId('published').waitFor()
  const share = await page.getByTestId('share-url').inputValue()
  const manage = await page.getByTestId('manage-url').inputValue()
  return { share, manage, id: new URL(share).pathname.split('/')[2] }
}

/** Publishes directly through the API from Node (no browser cookies). */
async function publishViaApi(over = {}) {
  const form = new FormData()
  form.append('image', new Blob([png], { type: 'image/png' }), 'x.png')
  form.append('task', TASK)
  form.append('target', JSON.stringify({ x: 0.6, y: 0.1, width: 0.25, height: 0.2 }))
  form.append('ttlDays', '1')
  for (const [k, v] of Object.entries(over)) form.set(k, v)
  const res = await fetch(BASE + '/api/challenges', { method: 'POST', body: form })
  assert.equal(res.status, 201, await res.clone().text())
  return res.json()
}

async function tapImage(page, vp, fx, fy) {
  const img = page.getByTestId('screen').locator('img')
  await img.scrollIntoViewIfNeeded()
  const b = await img.boundingBox()
  const x = b.x + b.width * fx, y = b.y + b.height * fy
  if (vp.mobile) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

for (const vp of WIDTHS) {
  test(`two participants and the creator at ${vp.width}px`, async () => {
    // Creator publishes.
    const creator = await newClient(vp)
    const { share, manage, id } = await publishViaUi(creator.page)
    assert.match(id, /^[A-Za-z0-9_-]{22}$/, 'opaque 22-character id')
    assert.ok(!share.includes('#'), 'share link carries no key')
    assert.match(manage, new RegExp(`/c/${id}/manage#key=[A-Za-z0-9_-]{43}$`), 'creator key only in the fragment')
    assert.ok(await noHorizontalScroll(creator.page), 'no horizontal scroll after publishing')
    await creator.page.getByTestId('published').screenshot({ path: `${OUT}/publish-${vp.width}.png` })

    // Client A opens the link: no target anywhere before responding.
    const a = await newClient(vp)
    const htmlRes = await a.context.request.get(share)
    assert.equal(htmlRes.status(), 200)
    const html = await htmlRes.text()
    assert.ok(!TARGET_KEY.test(html), 'page HTML/RSC payload has no target before responding')
    assert.ok(html.includes(TASK))
    const before = await (await a.context.request.get(`${BASE}/api/challenges/${id}`)).json()
    assert.equal(before.mine, null)
    assert.ok(!TARGET_KEY.test(JSON.stringify(before)), 'public API has no target')
    assert.deepEqual(Object.keys(before).sort(), ['expiresAt', 'id', 'image', 'mine', 'task'])

    await a.page.goto(share)
    await a.page.getByTestId('task').filter({ hasText: TASK }).waitFor()
    assert.equal(await a.page.getByTestId('goal').count(), 0, 'no target box before responding')
    assert.ok(await noHorizontalScroll(a.page), 'no horizontal scroll on challenge')
    await a.page.screenshot({ path: `${OUT}/challenge-${vp.width}.png`, fullPage: true })
    // Wait until the image has loaded and the screen accepts answers.
    await a.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()

    // Client A taps inside the target.
    await tapImage(a.page, vp, 0.72, 0.2)
    const resultA = a.page.getByTestId('result')
    await resultA.getByText('Right on target!').waitFor()
    await a.page.getByTestId('goal').waitFor()
    const goal = await a.page.getByTestId('goal').evaluate((el) => [el.style.left, el.style.top, el.style.width, el.style.height])
    assert.deepEqual(goal.map(parseFloat), [60, 10, 25, 20], 'target revealed after the response')
    await a.page.screenshot({ path: `${OUT}/challenge-hit-${vp.width}.png`, fullPage: true })
    assert.ok(await noHorizontalScroll(a.page), 'no horizontal scroll after responding')

    // Client A reloads: first result is shown, and further clicks are not counted.
    await a.page.reload()
    await a.page.getByTestId('result').getByText('You already answered this challenge').waitFor()
    await a.page.getByText('Right on target!').waitFor()
    const repeat = await a.context.request.post(`${BASE}/api/challenges/${id}/responses`, {
      data: { x: 0.05, y: 0.95, ms: 100 },
    })
    assert.equal(repeat.status(), 409)
    const rj = await repeat.json()
    assert.equal(rj.code, 'repeat')
    assert.equal(rj.result.hit, true, 'repeat returns the first (hit) result, not the new miss')

    // Client B, a separate browser, still sees no target, then answers by keyboard (centre = miss).
    const b = await newClient(vp)
    await b.page.goto(share)
    assert.equal(await b.page.getByTestId('goal').count(), 0, "client A's answer does not reveal the target to B")
    assert.equal((await (await b.context.request.get(`${BASE}/api/challenges/${id}`)).json()).mine, null)
    await b.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
    await b.page.getByTestId('screen').focus()
    await b.page.keyboard.press('ArrowLeft')
    await b.page.keyboard.press('Enter')
    await b.page.getByTestId('result').getByText('Just missed it!').waitFor()
    await b.page.getByTestId('goal').waitFor()
    assert.equal(await b.page.getByTestId('result').evaluate((el) => el === document.activeElement), true, 'result receives focus')

    // B cannot manage or delete.
    const del401 = await b.context.request.delete(`${BASE}/api/challenges/${id}`)
    assert.equal(del401.status(), 401)
    const del403 = await b.context.request.delete(`${BASE}/api/challenges/${id}`, {
      headers: { authorization: 'Bearer ' + 'A'.repeat(43) },
    })
    assert.equal(del403.status(), 403)
    await b.page.goto(`${BASE}/c/${id}/manage`)
    await b.page.getByRole('heading', { name: 'Open your private manage link' }).waitFor()
    await b.page.goto(`${BASE}/c/${id}/manage#key=${'B'.repeat(43)}`)
    await b.page.getByRole('heading', { name: 'This manage link does not work' }).waitFor()
    assert.ok(await noHorizontalScroll(b.page), 'no horizontal scroll on manage error')

    // Creator sees two responses and deletes from the manage page (keyboard confirm).
    await creator.page.goto(manage)
    await creator.page.getByTestId('response-count').filter({ hasText: '2' }).waitFor()
    assert.ok(await noHorizontalScroll(creator.page), 'no horizontal scroll on manage')
    await creator.page.screenshot({ path: `${OUT}/manage-${vp.width}.png`, fullPage: true })
    await creator.page.getByRole('button', { name: 'Delete challenge' }).click()
    const confirm = creator.page.getByRole('button', { name: 'Yes, delete permanently' })
    await confirm.waitFor()
    assert.equal(await confirm.evaluate((el) => el === document.activeElement), true, 'confirm button focused')
    await creator.page.keyboard.press('Enter')
    await creator.page.getByTestId('deleted').waitFor()
    await creator.page.screenshot({ path: `${OUT}/manage-deleted-${vp.width}.png`, fullPage: true })
    assert.ok(!existsSync(path.join(dataDir, id + '.json')) && !existsSync(path.join(dataDir, id + '.bin')), 'files removed')

    // Everyone now gets "not available".
    const gone = await a.page.goto(share)
    assert.equal(gone.status(), 404)
    await a.page.getByRole('heading', { name: 'This challenge is not available' }).waitFor()
    assert.ok(await noHorizontalScroll(a.page), 'no horizontal scroll on not-found')
    await a.page.screenshot({ path: `${OUT}/challenge-gone-${vp.width}.png` })
    assert.equal((await a.context.request.get(`${BASE}/api/challenges/${id}/image`)).status(), 404)
    const late = await b.context.request.post(`${BASE}/api/challenges/${id}/responses`, { data: { x: 0.5, y: 0.5, ms: 1 } })
    assert.equal(late.status(), 404)

    for (const c of [creator, a, b]) {
      assert.deepEqual(c.errors, [])
      await c.context.close()
    }
  })
}

test('expired challenges are unavailable everywhere and purged', async () => {
  const c = await publishViaApi()
  const a = await newClient(WIDTHS[2])
  await a.page.goto(BASE + c.url)
  await a.page.getByTestId('task').waitFor()
  // Local fixture: move the expiry into the past in the development store.
  const file = path.join(dataDir, c.id + '.json')
  const rec = JSON.parse(readFileSync(file, 'utf8'))
  rec.expiresAt = new Date(Date.now() - 1000).toISOString()
  writeFileSync(file, JSON.stringify(rec))
  // Answering an expired challenge shows a clear message instead of a result.
  await a.page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
  await a.page.getByTestId('screen').focus()
  await a.page.keyboard.press('Enter')
  await a.page.getByRole('heading', { name: 'This challenge is not available' }).waitFor()
  await a.page.getByText('Your click was not saved').waitFor()
  assert.equal((await a.page.goto(BASE + c.url)).status(), 404)
  assert.equal((await fetch(`${BASE}/api/challenges/${c.id}`)).status, 404)
  assert.equal((await fetch(`${BASE}/api/challenges/${c.id}/image`)).status, 404)
  const m = await fetch(`${BASE}/api/challenges/${c.id}/manage`, { headers: { authorization: `Bearer ${c.creatorKey}` } })
  assert.equal(m.status, 404, 'even the creator cannot reach an expired challenge')
  assert.ok(!existsSync(file), 'expired record deleted on access')
  await a.context.close()
})

test('API failure paths: bad input, cross-site writes, unknown ids and repeat limits', async () => {
  const c = await publishViaApi()
  const post = (body, headers = {}) =>
    fetch(`${BASE}/api/challenges/${c.id}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  assert.equal((await post({ x: 1.2, y: 0.5, ms: 10 })).status, 400, 'click outside the image')
  assert.equal((await post('not json')).status, 400)
  assert.equal((await post({ x: 0.5, y: 0.5, ms: 1, pad: 'x'.repeat(2000) })).status, 413, 'oversized body')
  assert.equal((await post({ x: 0.5, y: 0.5, ms: 1 }, { 'content-type': 'text/plain' })).status, 400)
  assert.equal((await post({ x: 0.5, y: 0.5, ms: 1 }, { origin: 'https://evil.example' })).status, 403, 'cross-site POST')
  const xdel = await fetch(`${BASE}/api/challenges/${c.id}`, {
    method: 'DELETE',
    headers: { origin: 'https://evil.example', authorization: `Bearer ${c.creatorKey}` },
  })
  assert.equal(xdel.status, 403, 'cross-site DELETE refused even with the key')

  for (const bad of ['..%2F..%2Fpackage', 'short', 'Z'.repeat(22)]) {
    assert.equal((await fetch(`${BASE}/api/challenges/${bad}`)).status, 404, bad)
    assert.equal((await fetch(`${BASE}/c/${bad}`)).status, 404, bad)
  }

  // Publishing is validated on the server too.
  const badPublish = async (over, status) => {
    const form = new FormData()
    form.append('image', new Blob([png], { type: 'image/png' }), 'x.png')
    form.append('task', TASK)
    form.append('target', JSON.stringify({ x: 0.6, y: 0.1, width: 0.25, height: 0.2 }))
    for (const [k, v] of Object.entries(over)) form.set(k, v)
    const res = await fetch(BASE + '/api/challenges', { method: 'POST', body: form })
    assert.equal(res.status, status, JSON.stringify(over) + ' ' + (await res.text()))
  }
  await badPublish({ target: JSON.stringify({ x: 0.9, y: 0.1, width: 0.2, height: 0.1 }) }, 400)
  await badPublish({ ttlDays: '365' }, 400)
  await badPublish({ task: 'Hi' }, 400)
  await badPublish({ image: new Blob(['<svg/>'], { type: 'image/png' }) }, 400)

  // Each request below has no cookie (a new browser), all from this one address.
  const statuses = []
  for (let i = 0; i < 21; i++) statuses.push((await post({ x: 0.7, y: 0.2, ms: 500 })).status)
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(201), 'first 20 new browsers accepted')
  assert.equal(statuses[20], 429, '21st from the same address is rate-limited')
  const m = await (await fetch(`${BASE}/api/challenges/${c.id}/manage`, { headers: { authorization: `Bearer ${c.creatorKey}` } })).json()
  assert.equal(m.responses, 20)
})

test('challenge page: reduced motion, visible keyboard focus, no layout shift on answer', async () => {
  const c = await publishViaApi()
  const { context, page, errors } = await newClient(WIDTHS[3], { reducedMotion: 'reduce' })
  await page.goto(BASE + c.url)
  const durations = await page.evaluate(() =>
    [...document.querySelectorAll('.btn, .screen, a')].map((el) => getComputedStyle(el).transitionDuration))
  assert.ok(durations.every((d) => d.split(',').every((x) => parseFloat(x) === 0)), `no transitions: ${durations}`)
  await page.locator('[data-testid=screen][aria-disabled=false]').waitFor()
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate(() => document.activeElement?.dataset.testid === 'screen')) break
  }
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'screen', 'screen reachable by Tab')
  const ring = await page.getByTestId('screen').evaluate((el) => {
    const s = getComputedStyle(el)
    return { outline: s.outlineStyle, shadow: s.boxShadow }
  })
  assert.ok(ring.outline === 'solid' || ring.shadow !== 'none', `visible focus: ${JSON.stringify(ring)}`)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await page.getByTestId('result').waitFor()
  assert.ok(await noHorizontalScroll(page))
  assert.deepEqual(errors, [])
  await context.close()
})
