// End-to-end checks for creator results (US-005): empty state, real counts, normalized heatmap,
// feedback from observed misses, copy, branded PNG export with optional credit, and failure paths.
// Run after `npm run build`: npm run e2e. Temporary data folder; no credentials or network.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { makePng } from '../fixtures.mjs'
import { reportLayout } from '../../src/core/report.ts'

const PORT = Number(process.env.E2E_RESULTS_PORT ?? 3109)
const BASE = `http://127.0.0.1:${PORT}`
const OUT = process.env.E2E_OUT ?? 'test-results/e2e'
const WIDTHS = [
  { width: 1440, height: 900, mobile: false },
  { width: 768, height: 1024, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 360, height: 740, mobile: true },
]
const TASK = 'Find where to rename this project'
const TARGET = { x: 0.6, y: 0.1, width: 0.25, height: 0.2 }
// Original sample: 6 hits, 3 misses in the bottom left, 1 miss just left of the target.
const CLICKS = [
  [0.7, 0.2, 900], [0.65, 0.15, 1200], [0.75, 0.25, 1500], [0.68, 0.18, 1800], [0.72, 0.22, 2100], [0.8, 0.12, 2400],
  [0.1, 0.85, 3000], [0.12, 0.88, 3300], [0.15, 0.82, 3600], [0.58, 0.2, 5000],
]
const CLAIMS = /convers|convert|revenue|sales|profit|roi\b|uplift|boost|increase|guarantee|more customers|sign-?ups/i
mkdirSync(OUT, { recursive: true })

let server, browser, dataDir
before(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'cq-e2e-results-'))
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

const png = Buffer.from(makePng(640, 400))
const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

async function publish() {
  const form = new FormData()
  form.append('image', new Blob([png], { type: 'image/png' }), 'x.png')
  form.append('task', TASK)
  form.append('target', JSON.stringify(TARGET))
  form.append('ttlDays', '1')
  const res = await fetch(BASE + '/api/challenges', { method: 'POST', body: form })
  assert.equal(res.status, 201, await res.clone().text())
  return res.json()
}

/** Each request is a new browser (no cookie) from its own address, like separate participants. */
async function seed(id, clicks = CLICKS) {
  let n = 0
  for (const [x, y, ms] of clicks) {
    const res = await fetch(`${BASE}/api/challenges/${id}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}` },
      body: JSON.stringify({ x, y, ms }),
    })
    assert.equal(res.status, 201)
  }
}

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

const press = (vp, locator, opts = {}) => (vp.mobile ? locator.tap(opts) : locator.click(opts))

async function exportPng(page, vp) {
  const [dl] = await Promise.all([page.waitForEvent('download'), press(vp, page.getByTestId('export'))])
  const bytes = readFileSync(await dl.path())
  return { name: dl.suggestedFilename(), bytes }
}
const pngSize = (b) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) })

/** Decodes PNGs in the page and counts pixels by kind inside layout regions. */
function inspectPngs(page, pngs, regions) {
  return page.evaluate(async ({ pngs, regions }) => {
    const out = []
    for (const b64 of pngs) {
      const img = new Image()
      img.src = 'data:image/png;base64,' + b64
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const r = {}
      for (const [name, box] of Object.entries(regions)) {
        const d = ctx.getImageData(box.x, box.y, box.width, box.height).data
        let dark = 0, orange = 0, heat = 0
        for (let i = 0; i < d.length; i += 4) {
          const [R, G, B] = [d[i], d[i + 1], d[i + 2]]
          if (R < 60 && G < 60 && B < 90) dark++
          if (R > 235 && G > 95 && G < 140 && B < 80) orange++
          if (R > 170 && G < 120 && B < 110) heat++
        }
        r[name] = { dark, orange, heat }
      }
      out.push(r)
    }
    return out
  }, { pngs: pngs.map((b) => b.toString('base64')), regions })
}

for (const vp of WIDTHS) {
  test(`creator results at ${vp.width}px: empty state, real numbers, heatmap, feedback and export`, async () => {
    const c = await publish()
    const { context, page, errors } = await newClient(vp)
    await page.goto(`${BASE}${c.manageUrl.replace(/^https?:\/\/[^/]+/, '')}`)

    // Empty state.
    await page.getByTestId('results-empty').getByText('No responses yet').waitFor()
    await page.getByTestId('followup-empty').waitFor()
    assert.equal(await page.getByTestId('heat-layer').count(), 0, 'no heatmap without data')
    assert.equal(await page.getByTestId('stat-total').count(), 0, 'no made-up numbers')
    assert.equal(await page.getByTestId('export').count(), 0, 'nothing to export yet')
    await page.getByTestId('results-goal').waitFor()
    assert.ok(await noHorizontalScroll(page), 'no horizontal scroll (empty)')
    await page.screenshot({ path: `${OUT}/results-empty-${vp.width}.png`, fullPage: true, animations: 'disabled' })

    // Participants answer; refresh shows the actual numbers.
    await seed(c.id)
    await press(vp, page.getByTestId('refresh'))
    await page.getByText('Updated. 10 responses so far.').waitFor()
    assert.equal(await page.getByTestId('stat-total').textContent(), '10')
    assert.equal(await page.getByTestId('stat-rate').textContent(), '60%')
    assert.equal(await page.getByTestId('stat-median').textContent(), '2.3 s')
    assert.equal(await page.getByTestId('stat-misses').textContent(), '4')
    assert.equal(await page.getByTestId('response-count').textContent().then((t) => t.trim()), '10')

    // The heatmap layer covers the displayed image exactly and is hot where people clicked.
    const heat = page.getByTestId('heat-layer')
    await heat.waitFor()
    const [hb, ib] = [await heat.boundingBox(), await page.getByTestId('heatmap').locator('img').boundingBox()]
    for (const k of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(hb[k] - ib[k]) < 1, `heat layer ${k} matches image`)
    const alpha = await heat.evaluate((cv, pts) => {
      const ctx = cv.getContext('2d')
      return pts.map(([x, y]) => ctx.getImageData(Math.floor(x * cv.width), Math.floor(y * cv.height), 1, 1).data[3])
    }, [[0.71, 0.19], [0.12, 0.85], [0.4, 0.55]])
    assert.ok(alpha[0] > 150, `hot over the hits (${alpha})`)
    assert.ok(alpha[1] > 40, `warm over clustered misses (${alpha})`)
    assert.equal(alpha[2], 0, `transparent where nobody clicked (${alpha})`)
    const label = await page.getByTestId('heatmap').getAttribute('aria-label')
    assert.match(label, /Heatmap of 10 first clicks\. 6 landed on the target and 4 missed\. Most misses landed near the bottom left/)

    await press(vp, page.getByTestId('show-dots'))
    assert.equal(await page.getByTestId('dot').count(), 10, 'one dot per real response')

    // Feedback from the observed misses.
    const text = await page.getByTestId('feedback').inputValue()
    assert.match(text, /10 responses: 6 on target, 4 missed \(60% success\)\. Median time to first click: 2\.3 s\./)
    assert.match(text, /3 of 4 misses landed near the bottom left of the screenshot, below and to the left of the target\./)
    assert.match(text, /just to the left of the target|1 other miss landed elsewhere/)
    assert.match(text, /"Find where to rename this project"/)
    assert.doesNotMatch(text, CLAIMS)
    const fits = await page.getByTestId('feedback').evaluate((el) => el.scrollHeight <= el.clientHeight + 2)
    assert.ok(fits, 'feedback text is fully visible without an inner scrollbar')
    await press(vp, page.getByTestId('copy-feedback'))
    await page.getByTestId('copy-feedback').getByText('Copied').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text, 'clipboard has the feedback')

    // Credit too long: explained, and export does nothing.
    const credit = page.getByTestId('credit')
    await credit.fill('x'.repeat(61))
    await page.getByText('Keep the credit to 60 characters or fewer.').waitFor()
    assert.equal(await page.getByTestId('export').getAttribute('aria-disabled'), 'true')
    assert.equal(await credit.getAttribute('aria-invalid'), 'true')
    let downloaded = false
    page.once('download', () => (downloaded = true))
    // aria-disabled keeps the button focusable; force the press to prove the handler ignores it.
    await press(vp, page.getByTestId('export'), { force: true })
    await page.waitForTimeout(400)
    assert.equal(downloaded, false, 'no export while the credit is invalid')

    // Export with a credit.
    await credit.fill('  Research by Sam Rivera ')
    assert.equal(await page.getByTestId('export').getAttribute('aria-disabled'), 'false')
    const withCredit = await exportPng(page, vp)
    assert.match(withCredit.name, new RegExp(`^clickquest-results-[A-Za-z0-9]{6}-\\d{4}-\\d{2}-\\d{2}\\.png$`))
    assert.deepEqual([...withCredit.bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG signature')
    const L = reportLayout(640, 400)
    assert.deepEqual(pngSize(withCredit.bytes), { width: L.width, height: L.height }, 'same size at every viewport')
    await page.getByTestId('export-note').getByText(`Image saved as ${withCredit.name}.`).waitFor()

    if (vp.width === 1440) {
      // Without credit: the credit area is blank. Brand mark and heatmap are always present.
      await credit.fill('')
      const plain = await exportPng(page, vp)
      const f = L.footer
      const regions = {
        credit: { x: Math.round(f.x + f.width * 0.62), y: f.y, width: Math.round(f.width * 0.38), height: f.height },
        brand: { x: L.header.x - 6, y: L.header.y - 6, width: 64, height: 72 },
        hits: {
          x: Math.round(L.image.x + 0.62 * L.image.width), y: Math.round(L.image.y + 0.1 * L.image.height),
          width: Math.round(0.2 * L.image.width), height: Math.round(0.18 * L.image.height),
        },
      }
      const [a, b] = await inspectPngs(page, [withCredit.bytes, plain.bytes], regions)
      assert.ok(a.credit.dark > 150, `credit drawn (${a.credit.dark} dark pixels)`)
      assert.equal(b.credit.dark, 0, 'no credit when left empty')
      assert.ok(a.brand.orange > 400 && b.brand.orange > 400, `brand mark (${a.brand.orange}, ${b.brand.orange})`)
      assert.ok(a.hits.heat > 200, `heatmap over the hits (${a.hits.heat})`)
      const { writeFileSync } = await import('node:fs')
      writeFileSync(`${OUT}/results-export-credit.png`, withCredit.bytes)
      writeFileSync(`${OUT}/results-export-plain.png`, plain.bytes)
    }

    assert.ok(await noHorizontalScroll(page), 'no horizontal scroll (results)')
    await page.screenshot({ path: `${OUT}/results-${vp.width}.png`, fullPage: true, animations: 'disabled' })
    assert.deepEqual(errors, [])
    await context.close()
  })
}

test('results stay creator-only; participants never get them', async () => {
  const c = await publish()
  await seed(c.id, CLICKS.slice(0, 3))
  const pub = await (await fetch(`${BASE}/api/challenges/${c.id}`)).json()
  assert.ok(!('results' in pub) && !JSON.stringify(pub).includes('points'), 'public view has no results')
  assert.equal((await fetch(`${BASE}/api/challenges/${c.id}/manage`)).status, 401)
  const wrong = await fetch(`${BASE}/api/challenges/${c.id}/manage`, { headers: { authorization: 'Bearer ' + 'Q'.repeat(43) } })
  assert.equal(wrong.status, 403)
  const m = await (await fetch(`${BASE}/api/challenges/${c.id}/manage`, { headers: { authorization: `Bearer ${c.creatorKey}` } })).json()
  assert.equal(m.results.total, 3)
  assert.deepEqual(Object.keys(m.results.points[0]).sort(), ['hit', 'x', 'y'])
})

test('failure paths: screenshot fails to load, refresh fails, challenge deleted meanwhile', async () => {
  const c = await publish()
  await seed(c.id, [CLICKS[0], CLICKS[1], CLICKS[2], CLICKS[6]])
  const manage = `${BASE}/c/${c.id}/manage#key=${c.creatorKey}`

  // Broken screenshot: numbers and feedback still show; export is blocked with a reason.
  const broken = await newClient(WIDTHS[2])
  await broken.page.route('**/api/challenges/*/image', (r) => r.abort())
  await broken.page.goto(manage)
  await broken.page.getByTestId('stat-total').filter({ hasText: '4' }).waitFor()
  await broken.page.getByText('The screenshot could not be loaded. Reload the page to try again.').waitFor()
  await broken.page.getByTestId('export-blocked').waitFor()
  assert.equal(await broken.page.getByTestId('export').getAttribute('aria-disabled'), 'true')
  assert.match(await broken.page.getByTestId('feedback').inputValue(), /4 responses: 3 on target, 1 missed/)
  await broken.page.screenshot({ path: `${OUT}/results-broken-image-390.png`, fullPage: true, animations: 'disabled' })
  await broken.context.close()

  // Refresh fails: the error is announced and the previous numbers stay.
  const { context, page, errors } = await newClient(WIDTHS[0])
  await page.goto(manage)
  await page.getByTestId('stat-total').filter({ hasText: '4' }).waitFor()
  await page.route('**/api/challenges/*/manage', (r) => r.abort())
  await page.getByTestId('refresh').click()
  await page.getByRole('alert').filter({ hasText: 'The results could not be refreshed.' }).waitFor()
  assert.equal(await page.getByTestId('stat-total').textContent(), '4')
  await page.unroute('**/api/challenges/*/manage')

  // Deleted elsewhere: refresh reports it instead of showing stale results.
  const del = await fetch(`${BASE}/api/challenges/${c.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${c.creatorKey}` } })
  assert.equal(del.status, 204)
  await page.getByTestId('refresh').click()
  await page.getByRole('heading', { name: 'This challenge is not available' }).waitFor()
  assert.deepEqual(errors, [])
  await context.close()
})

test('results page: reduced motion, keyboard-only use and visible focus', async () => {
  const c = await publish()
  await seed(c.id, CLICKS.slice(0, 5))
  const { context, page, errors } = await newClient(WIDTHS[3], { reducedMotion: 'reduce' })
  await page.goto(`${BASE}/c/${c.id}/manage#key=${c.creatorKey}`)
  await page.getByTestId('stat-total').filter({ hasText: '5' }).waitFor()
  const motion = await page.evaluate(() =>
    [...document.querySelectorAll('.btn, .board, .text-input, .spin, a')].map((el) => {
      const s = getComputedStyle(el)
      return [s.transitionDuration, s.animationName]
    }))
  assert.ok(motion.every(([t, a]) => t.split(',').every((x) => parseFloat(x) === 0) && a === 'none'), JSON.stringify(motion))

  // Tab through the controls in order and use them with the keyboard only.
  const reached = []
  for (let i = 0; i < 30 && reached.length < 40; i++) {
    await page.keyboard.press('Tab')
    const info = await page.evaluate(() => {
      const el = document.activeElement
      const s = getComputedStyle(el)
      return { id: el.dataset.testid ?? el.textContent?.trim().slice(0, 20), outline: s.outlineStyle }
    })
    reached.push(info)
    if (info.id === 'export') break
  }
  const ids = reached.map((r) => r.id)
  for (const want of ['refresh', 'show-dots', 'feedback', 'copy-feedback', 'credit', 'export'])
    assert.ok(ids.includes(want), `${want} reachable by Tab: ${ids}`)
  assert.ok(ids.indexOf('refresh') < ids.indexOf('feedback') && ids.indexOf('credit') < ids.indexOf('export'), 'logical order')
  assert.ok(reached.filter((r) => ['refresh', 'copy-feedback', 'credit', 'export'].includes(r.id)).every((r) => r.outline === 'solid'), 'visible focus ring')

  await page.getByTestId('show-dots').focus()
  await page.keyboard.press('Space')
  assert.equal(await page.getByTestId('dot').count(), 5)
  await page.getByTestId('credit').focus()
  await page.keyboard.type('Team Alpha')
  await page.getByTestId('export').focus()
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
  assert.match(dl.suggestedFilename(), /\.png$/)
  assert.ok(await noHorizontalScroll(page))
  assert.deepEqual(errors, [])
  await context.close()
})
