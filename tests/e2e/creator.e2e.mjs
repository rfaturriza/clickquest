// End-to-end checks for the creator flow (US-003) and the demo entry.
// Run after `npm run build`: npm run e2e. Screenshots go to E2E_OUT (default test-results/e2e).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { makePng, metaChunks, webp, riffChunk, vp8l, vp8x } from '../fixtures.mjs'

const PORT = Number(process.env.E2E_PORT ?? 3107)
const BASE = process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`
const OUT = process.env.E2E_OUT ?? 'test-results/e2e'
const WIDTHS = [
  { width: 1440, height: 900, mobile: false },
  { width: 768, height: 1024, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 360, height: 740, mobile: true },
]
mkdirSync(OUT, { recursive: true })

let server
let browser
before(async () => {
  if (!process.env.BASE_URL) {
    server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore' })
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(BASE + '/create')).ok) break } catch {}
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  server?.kill()
})

const dirty = Buffer.from(makePng(640, 400, {
  before: [metaChunks.exif],
  after: [metaChunks.text],
  trailing: [...Buffer.from('PK hidden zip with Jordan')],
}))
const file = (name, mimeType, buffer) => ({ name, mimeType, buffer: Buffer.from(buffer) })

async function open(vp, path = '/create', extra = {}) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    hasTouch: vp.mobile,
    isMobile: vp.mobile,
    ...extra,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(BASE + path)
  return { context, page, errors }
}
const noHorizontalScroll = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const fieldValues = async (page) => {
  const out = {}
  for (const k of ['Left', 'Top', 'Width', 'Height']) out[k] = Number(await page.getByLabel(k, { exact: true }).inputValue())
  return out
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`)
/** Box geometry relative to the displayed image, in percent. */
const boxRatios = (page) =>
  page.evaluate(() => {
    const i = document.querySelector('.surface img').getBoundingClientRect()
    const b = document.querySelector('[data-testid=target]').getBoundingClientRect()
    return {
      Left: ((b.left - i.left) / i.width) * 100,
      Top: ((b.top - i.top) / i.height) * 100,
      Width: (b.width / i.width) * 100,
      Height: (b.height / i.height) * 100,
    }
  })

async function upload(page, files) {
  await page.locator('input[type=file]').setInputFiles(files)
}

async function drag(page, vp, from, to) {
  if (!vp.mobile) {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 8 })
    await page.mouse.up()
    return
  }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] })
  for (let s = 1; s <= 8; s++) {
    const x = from.x + ((to.x - from.x) * s) / 8
    const y = from.y + ((to.y - from.y) * s) / 8
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

for (const vp of WIDTHS) {
  test(`creator flow at ${vp.width}px (${vp.mobile ? 'touch' : 'mouse'} + keyboard)`, async () => {
    const { context, page, errors } = await open(vp)
    await page.screenshot({ path: `${OUT}/create-empty-${vp.width}.png`, fullPage: true })
    assert.ok(await noHorizontalScroll(page), 'no horizontal scroll (empty)')
    await page.getByText('Check for private details first').waitFor()
    assert.match(await page.getByTestId('draft-state').innerText(), /Complete the steps/)

    await upload(page, file('billing settings.png', 'image/png', dirty))
    const meta = page.getByTestId('metadata')
    await meta.waitFor()
    assert.match(await meta.innerText(), /Removed: EXIF data, Text notes, Hidden trailing data/)
    const img = page.locator('.surface img')
    assert.equal(await img.evaluate((i) => i.naturalWidth), 640)
    const leaked = await img.evaluate(async (i) => {
      const t = new TextDecoder('latin1').decode(await (await fetch(i.src)).arrayBuffer())
      return ['Jordan', 'GPS', 'PK hidden', 'eXIf', 'tEXt'].filter((s) => t.includes(s))
    })
    assert.deepEqual(leaked, [], 'preview blob contains no metadata')

    // Task and privacy confirmation gate the draft.
    const task = page.getByLabel('What should participants try to do?')
    await task.fill('Find')
    await task.blur()
    await page.getByText('Use at least 8 characters').waitFor()
    assert.equal(await task.getAttribute('aria-invalid'), 'true')
    await task.fill('Find where to change your billing plan')
    assert.match(await page.getByTestId('draft-state').innerText(), /Complete the steps/)
    await page.getByLabel('I checked this screenshot').check()
    await page.getByText('Draft ready. Everything is checked.').waitFor()

    // Draw a target with mouse or touch.
    await img.scrollIntoViewIfNeeded()
    let b = await img.boundingBox()
    const at = (px, py) => ({ x: b.x + b.width * px, y: b.y + b.height * py })
    await drag(page, vp, at(0.2, 0.2), at(0.6, 0.5))
    let v = await fieldValues(page)
    const tol = (100 / b.width) * 1.5 + 0.2
    near(v.Left, 20, tol, 'draw left'); near(v.Top, 20, tol, 'draw top')
    near(v.Width, 40, tol, 'draw width'); near(v.Height, 30, tol, 'draw height')

    // Move by dragging the box body.
    b = await img.boundingBox()
    await drag(page, vp, at(0.4, 0.35), at(0.5, 0.45))
    const moved = await fieldValues(page)
    near(moved.Left, v.Left + 10, tol, 'move x'); near(moved.Top, v.Top + 10, tol, 'move y')
    near(moved.Width, v.Width, 0.11, 'move keeps width')

    // Resize from the bottom-right corner handle.
    const handle = await page.locator('.handle.se').boundingBox()
    const hc = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
    await drag(page, vp, hc, { x: hc.x + b.width * 0.1, y: hc.y + b.height * 0.05 })
    v = await fieldValues(page)
    near(v.Width, moved.Width + 10, tol, 'resize width'); near(v.Left, moved.Left, 0.11, 'resize keeps left')

    // Keyboard: arrows move, Shift resizes, Alt is fine.
    const target = page.getByTestId('target')
    await target.focus()
    assert.equal(await target.evaluate((el) => el.matches(':focus')), true)
    const k0 = await fieldValues(page)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Alt+ArrowUp')
    const k1 = await fieldValues(page)
    near(k1.Left, k0.Left - 4, 0.11, 'keyboard move')
    near(k1.Height, k0.Height + 2, 0.11, 'keyboard resize')
    near(k1.Top, k0.Top - 0.5, 0.11, 'keyboard fine step')
    assert.match(await target.getAttribute('aria-label'), /Left [\d.]+%, top/)

    // Number fields, including invalid input that must be ignored.
    await page.getByLabel('Left', { exact: true }).fill('10')
    await page.getByLabel('Top', { exact: true }).fill('')
    await page.getByLabel('Top', { exact: true }).blur()
    const f = await fieldValues(page)
    assert.equal(f.Left, 10)
    assert.equal(f.Top, k1.Top, 'empty field keeps value')

    // On-screen box matches normalized values.
    const r = await boxRatios(page)
    for (const k of Object.keys(f)) near(r[k], f[k], 0.6, `box ${k}`)
    await page.screenshot({ path: `${OUT}/create-filled-${vp.width}.png`, fullPage: true })
    assert.ok(await noHorizontalScroll(page), 'no horizontal scroll (filled)')

    // Resize the viewport: normalized bounds and relative box position stay put.
    for (const other of WIDTHS.filter((o) => o.width !== vp.width)) {
      await page.setViewportSize({ width: other.width, height: other.height })
      await page.waitForTimeout(100)
      assert.deepEqual(await fieldValues(page), f, `values after resize to ${other.width}`)
      const rr = await boxRatios(page)
      for (const k of Object.keys(f)) near(rr[k], f[k], 0.8, `box ${k} after resize to ${other.width}`)
      assert.ok(await noHorizontalScroll(page), `no horizontal scroll after resize to ${other.width}`)
    }
    assert.deepEqual(errors, [])
    await context.close()
  })
}

test('upload failure paths keep the previous screenshot and explain the problem', async () => {
  const { context, page, errors } = await open(WIDTHS[0])
  const alert = page.getByRole('alert')
  await upload(page, file('photo.jpg', 'image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
  await alert.getByText('Only PNG or WebP screenshots are supported.').waitFor()
  // The input accepts one file; several files can still arrive by drag and drop.
  const transfer = await page.evaluateHandle((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([bytes], 'a.png', { type: 'image/png' }))
    dt.items.add(new File([bytes], 'b.png', { type: 'image/png' }))
    return dt
  }, dirty.toString('base64'))
  await page.locator('.drop').dispatchEvent('drop', { dataTransfer: transfer })
  await alert.getByText('Choose one image. You selected 2.').waitFor()
  await upload(page, file('fake.png', 'image/png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')))
  await alert.getByText('not a PNG or WebP image').waitFor()
  await upload(page, file('empty.png', 'image/png', []))
  await alert.getByText('This file is empty.').waitFor()
  assert.equal(await page.locator('.surface img').count(), 0)

  await upload(page, file('ok.png', 'image/png', dirty))
  await page.getByTestId('metadata').waitFor()
  // A single dropped file is accepted too.
  const one = await page.evaluateHandle((b64) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'dropped.png', { type: 'image/png' }))
    return dt
  }, dirty.toString('base64'))
  await page.locator('.drop').dispatchEvent('drop', { dataTransfer: one })
  await page.getByText('dropped.png').waitFor()
  await page.getByLabel('I checked this screenshot').check()
  const huge = makePng(96, 64, { ihdr: [6000, 6000] })
  await upload(page, file('huge.png', 'image/png', huge))
  await alert.getByText(/36\.0 megapixels.*Your previous screenshot is still in use/).waitFor()
  const bad = Buffer.from(makePng(200, 120)); bad[60] ^= 0xff
  await upload(page, file('bad.png', 'image/png', bad))
  await alert.getByText(/damaged or incomplete/).waitFor()
  const big = Buffer.alloc(8 * 1024 * 1024 + 10); dirty.copy(big)
  await upload(page, file('big.png', 'image/png', big))
  await alert.getByText(/The limit is 8\.0 MB/).waitFor()
  await upload(page, file('anim.png', 'image/png', makePng(200, 120, { before: [metaChunks.actl] })))
  await alert.getByText('Animated images are not supported').waitFor()
  await upload(page, file('wrong.webp', 'image/webp', dirty))
  await alert.getByText('contains PNG data').waitFor()
  // Headers pass but the bitstream cannot be decoded: browser decode failure path.
  await upload(page, file('undecodable.webp', 'image/webp', webp([vp8l(200, 120)])))
  await alert.getByText(/could not open this image/).waitFor()
  assert.equal(await page.locator('.surface img').evaluate((i) => i.naturalWidth), 640, 'previous image kept')
  assert.equal(await page.getByLabel('I checked this screenshot').isChecked(), true, 'failed upload keeps confirmation')
  await page.screenshot({ path: `${OUT}/create-error-1440.png`, fullPage: true })

  // Remove image clears preview and confirmation.
  await page.getByRole('button', { name: 'Remove image' }).click()
  assert.equal(await page.locator('.surface img').count(), 0)
  await page.getByText('Your screenshot will appear here.').waitFor()
  assert.deepEqual(errors, [])
  await context.close()
})

test('WebP from the browser encoder with EXIF/XMP is cleaned and previewed', async () => {
  const { context, page } = await open(WIDTHS[2])
  const encoded = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 180
    const g = c.getContext('2d'); g.fillStyle = '#2563eb'; g.fillRect(0, 0, 300, 180)
    g.fillStyle = '#f97316'; g.fillRect(200, 20, 80, 40)
    const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.9))
    return [...new Uint8Array(await blob.arrayBuffer())]
  })
  const bytes = Buffer.from(encoded)
  assert.equal(bytes.toString('latin1', 8, 12), 'WEBP', 'Chromium produced WebP')
  const chunks = []
  for (let p = 12; p < bytes.length;) {
    const len = bytes.readUInt32LE(p + 4)
    chunks.push([...bytes.subarray(p, p + 8 + len + (len & 1))])
    p += 8 + len + (len & 1)
  }
  const first = Buffer.from(chunks[0]).toString('latin1', 0, 4)
  const enriched = first === 'VP8X'
    ? (chunks[0][8] |= 0x0c, webp([...chunks, riffChunk('EXIF', [...Buffer.from('GPS Jordan')]), riffChunk('XMP ', [...Buffer.from('<x>secret</x>')])]))
    : webp([vp8x(300, 180, 0x0c), ...chunks, riffChunk('EXIF', [...Buffer.from('GPS Jordan')]), riffChunk('XMP ', [...Buffer.from('<x>secret</x>')])])
  await upload(page, file('mock.webp', 'image/webp', enriched))
  await page.getByTestId('metadata').waitFor()
  assert.match(await page.getByTestId('metadata').innerText(), /Removed: .*EXIF data, XMP data/)
  const img = page.locator('.surface img')
  assert.deepEqual(await img.evaluate((i) => [i.naturalWidth, i.naturalHeight]), [300, 180])
  const leaked = await img.evaluate(async (i) => {
    const t = new TextDecoder('latin1').decode(await (await fetch(i.src)).arrayBuffer())
    return ['Jordan', 'secret', 'EXIF', 'XMP'].filter((s) => t.includes(s))
  })
  assert.deepEqual(leaked, [])
  await context.close()
})

test('reduced motion disables transitions; keyboard focus is visible', async () => {
  const { context, page } = await open(WIDTHS[3], '/create', { reducedMotion: 'reduce' })
  const duration = await page.locator('label.btn').evaluate((el) => getComputedStyle(el).transitionDuration)
  assert.equal(duration, '0s')
  await page.keyboard.press('Tab') // brand link
  await page.keyboard.press('Tab') // demo link
  await page.keyboard.press('Tab') // file input
  const fileFocused = await page.evaluate(() => document.activeElement?.getAttribute('type'))
  assert.equal(fileFocused, 'file')
  const outline = await page.locator('label.btn').evaluate((el) => getComputedStyle(el).outlineStyle)
  assert.equal(outline, 'solid', 'focus ring shows on the visible upload button')
  await context.close()
})

for (const vp of WIDTHS) {
  test(`demo entry still works at ${vp.width}px and links to the creator`, async () => {
    const { context, page, errors } = await open(vp, '/')
    await page.getByRole('heading', { name: /export this invoice/ }).waitFor()
    assert.ok(await noHorizontalScroll(page), 'no horizontal scroll on demo')
    const link = page.getByRole('link', { name: 'Create your own challenge' })
    const box = await link.boundingBox()
    assert.ok(box && box.x + box.width <= vp.width, 'create link fits in header')
    await page.screenshot({ path: `${OUT}/demo-${vp.width}.png` })
    // One keyboard selection still reveals the target.
    await page.getByRole('button', { name: /Invoice test/ }).focus()
    await page.keyboard.press('Enter')
    await page.getByText(/sample clicks \+ your blue marker/).waitFor()
    await link.click()
    await page.waitForURL('**/create')
    await page.getByRole('heading', { name: 'Set up a first click test' }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  })
}
