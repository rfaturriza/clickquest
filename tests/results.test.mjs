// US-005: results summary, normalized heatmap, miss patterns, feedback text and export helpers.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  areaName, buildResults, distanceToRect, feedback, heatColor, heatmapGrid, missPatterns, relationTo,
} from '../src/core/results.ts'
import { CREDIT_MAX, cleanCredit, creditProblem, reportFileName, reportLayout } from '../src/core/report.ts'

const TARGET = { x: 0.7, y: 0.1, width: 0.2, height: 0.1 }
const TASK = 'Find where to export this invoice'
const hit = (x = 0.8, y = 0.15, ms = 1500) => ({ x, y, hit: true, ms })
const miss = (x, y, ms = 2000) => ({ x, y, hit: false, ms })
// Original example: 6 hits, 3 misses in the bottom left, 1 miss just left of the target.
const SAMPLE = [
  hit(0.8, 0.15, 900), hit(0.75, 0.12, 1200), hit(0.85, 0.18, 1500), hit(0.78, 0.14, 1800), hit(0.82, 0.16, 2100), hit(0.88, 0.11, 2400),
  miss(0.1, 0.85, 3000), miss(0.12, 0.88, 3300), miss(0.15, 0.82, 3600), miss(0.68, 0.15, 5000),
]
// Words that would turn observed clicks into business promises.
const CLAIMS = /convers|convert|revenue|sales|profit|roi\b|uplift|boost|increase|guarantee|more customers|sign-?ups/i

test('results: empty data gives an empty state, not zeros dressed up as rates', () => {
  const r = buildResults([])
  assert.deepEqual(r, { total: 0, hits: 0, misses: 0, rate: null, medianMs: null, points: [] })
  assert.equal(feedback(TASK, r, TARGET, 1.6), null, 'no feedback without responses')
})

test('results: actual counts, success rate and median; invalid rows are skipped', () => {
  const r = buildResults([...SAMPLE, { x: 1.2, y: 0.5, hit: true, ms: 1 }, { x: 0.5, y: NaN, hit: false, ms: 1 }, { x: 0.5, y: 0.5, hit: 'yes', ms: 1 }])
  assert.equal(r.total, 10, 'only valid rows are counted')
  assert.equal(r.hits, 6)
  assert.equal(r.misses, 4)
  assert.equal(r.rate, 0.6)
  assert.equal(r.medianMs, (2100 + 2400) / 2, 'even count: mean of the two middle times')
  assert.equal(buildResults(SAMPLE.slice(0, 3)).medianMs, 1200, 'odd count: middle time')
  // No timing, order or identity leaks in the points.
  for (const p of r.points) assert.deepEqual(Object.keys(p).sort(), ['hit', 'x', 'y'])
  const ys = r.points.map((p) => p.y)
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b), 'sorted by position, not by answer time')
  assert.deepEqual(buildResults([{ x: 0.123456, y: 0.987654, hit: true, ms: 5 }]).points[0], { x: 0.1235, y: 0.9877, hit: true })
})

test('heatmap: normalized to a peak of 1 and independent of displayed size', () => {
  const empty = heatmapGrid([], 1.6)
  assert.equal(empty.peak, 0)
  assert.ok(empty.values.every((v) => v === 0), 'empty grid stays transparent')

  const pts = buildResults(SAMPLE).points
  const g = heatmapGrid(pts, 1.6)
  assert.equal(g.cols, 72)
  assert.equal(g.rows, 45)
  assert.equal(Math.max(...g.values), 1, 'busiest cell is exactly 1')
  assert.ok(Math.min(...g.values) >= 0)
  // The busiest area is the hit cluster near the target, and the bottom-left cluster is warm too.
  const at = (x, y) => g.values[Math.floor(y * g.rows) * g.cols + Math.floor(x * g.cols)]
  assert.ok(at(0.81, 0.15) > 0.8, 'hot over the hits')
  assert.ok(at(0.12, 0.85) > 0.3, 'warm over the clustered misses')
  assert.ok(at(0.45, 0.5) < 0.01, 'cold where nobody clicked')
  // Points are fractions of the image, so the same clicks give the same grid at any display size.
  assert.deepEqual(heatmapGrid(pts, 1600 / 1000).values, heatmapGrid(pts, 400 / 250).values)
  // Doubling every sample keeps the normalized map the same (within float32 rounding).
  const doubled = heatmapGrid([...pts, ...pts], 1.6).values
  assert.ok(doubled.every((v, k) => Math.abs(v - g.values[k]) < 1e-6), 'normalized by the peak, not the sample size')
})

test('heatmap: blobs stay round in wide and tall images; bad input is rejected', () => {
  for (const aspect of [2, 0.5]) {
    const g = heatmapGrid([{ x: 0.5, y: 0.5 }], aspect, 80)
    // Count warm cells along the center row and column, converted to image pixels (height = 1).
    const row = Math.floor(g.rows / 2), col = Math.floor(g.cols / 2)
    let wide = 0, tall = 0
    for (let i = 0; i < g.cols; i++) if (g.values[row * g.cols + i] > 0.5) wide++
    for (let j = 0; j < g.rows; j++) if (g.values[j * g.cols + col] > 0.5) tall++
    const pxW = (wide / g.cols) * aspect, pxH = tall / g.rows
    assert.ok(Math.abs(pxW - pxH) / pxH < 0.35, `round at aspect ${aspect}: ${pxW} vs ${pxH}`)
  }
  assert.ok(heatmapGrid([{ x: 2, y: 0.5 }, { x: NaN, y: 0 }], 1).values.every((v) => v === 0), 'points outside the image ignored')
  assert.throws(() => heatmapGrid([], 0), RangeError)
  assert.throws(() => heatmapGrid([], NaN), RangeError)
  assert.throws(() => heatmapGrid([], 1, 2), RangeError)
  assert.throws(() => heatmapGrid([], 1, 72, 0), RangeError)
})

test('heat colors: transparent when cold, warmer and more opaque as density rises', () => {
  assert.deepEqual(heatColor(0), [0, 0, 0, 0])
  assert.deepEqual(heatColor(NaN), [0, 0, 0, 0])
  const [, , , a1] = heatColor(0.2), [, , , a2] = heatColor(0.6), [r3, g3, , a3] = heatColor(1)
  assert.ok(a1 < a2 && a2 <= a3)
  assert.ok(r3 > g3 * 3, 'peak is red')
  assert.deepEqual(heatColor(5), heatColor(1), 'clamped')
})

test('miss patterns: clusters, areas and position relative to the target', () => {
  const pts = buildResults(SAMPLE).points
  const p = missPatterns(pts, TARGET, 1.6)
  assert.equal(p.length, 2)
  assert.equal(p[0].count, 3)
  assert.equal(p[0].area, 'near the bottom left of the screenshot')
  assert.equal(p[0].relation, 'below and to the left of the target')
  assert.equal(p[0].near, false)
  assert.equal(p[1].count, 1)
  assert.equal(p[1].near, true)
  assert.equal(p[1].relation, 'just to the left of the target')
  assert.deepEqual(missPatterns(pts.filter((q) => q.hit), TARGET, 1.6), [], 'no misses, no patterns')
  assert.throws(() => missPatterns(pts, TARGET, 0), RangeError)

  assert.equal(areaName(0.5, 0.5), 'near the center of the screenshot')
  assert.equal(areaName(0.9, 0.5), 'on the right side of the screenshot')
  assert.equal(distanceToRect(0.8, 0.15, TARGET, 1.6), 0, 'inside is zero')
  assert.equal(relationTo(0.8, 0.5, TARGET, false), 'below the target')
  assert.equal(relationTo(0.8, 0.15, TARGET, true), 'right around the edges of the target')
})

test('feedback: built from the observed misses, with real numbers and no outcome claims', () => {
  const r = buildResults(SAMPLE)
  const f = feedback(TASK, r, TARGET, 1.6)
  assert.equal(f.headline, '10 responses: 6 on target, 4 missed (60% success). Median time to first click: 2.3 s.')
  assert.deepEqual(f.observations, [
    '3 of 4 misses landed near the bottom left of the screenshot, below and to the left of the target.',
    '1 other miss landed elsewhere.',
  ])
  assert.match(f.suggestions.join(' '), /Check what sits near the bottom left of the screenshot\. 3 participants chose it first/)
  assert.match(f.prompt, /"Find where to export this invoice"/)
  assert.match(f.prompt, /4 of 10 participants clicked somewhere else first; the most common miss area was near the bottom left/)
  assert.match(f.caveat, /10 responses from people who chose to answer/)
  assert.ok(f.text.includes(f.headline) && f.text.includes(f.prompt) && f.text.includes(f.caveat))
  assert.doesNotMatch(f.text, CLAIMS)
})

test('feedback: near misses, scattered misses, all hits, a single miss and slow answers', () => {
  const near = feedback(TASK, buildResults([hit(), miss(0.68, 0.14), miss(0.69, 0.16), miss(0.685, 0.12)]), TARGET, 1.6)
  assert.equal(near.observations[0], 'All 3 misses landed near the top right of the screenshot, just to the left of the target.')
  assert.match(near.suggestions[0], /larger hit area/)
  assert.match(near.prompt, /larger clickable area/)

  const scattered = feedback(TASK, buildResults([hit(), miss(0.05, 0.05), miss(0.5, 0.9), miss(0.95, 0.95), miss(0.3, 0.5)]), TARGET, 1.6)
  assert.match(scattered.observations[0], /4 misses were spread across the screenshot with no clear cluster/)
  assert.match(scattered.suggestions[0], /does not stand out/)
  assert.match(scattered.prompt, /scattered with no clear cluster/)

  const allHits = feedback(TASK, buildResults([hit(), hit(0.75, 0.12)]), TARGET, 1.6)
  assert.equal(allHits.observations[0], 'Nobody missed. Every first click landed on the target.')
  assert.equal(allHits.prompt, null, 'no revision prompt when nobody missed')
  assert.match(allHits.caveat, /Only 2 responses so far/)

  const slowHits = feedback(TASK, buildResults([hit(0.8, 0.15, 9000), hit(0.8, 0.15, 12000)]), TARGET, 1.6)
  assert.match(slowHits.suggestions[0], /median first click took 10\.5 s/)

  const one = feedback(TASK, buildResults([miss(0.5, 0.5, 9500)]), TARGET, 1.6)
  assert.equal(one.headline, '1 response: 0 on target, 1 missed (0% success). Median time to first click: 9.5 s.')
  assert.equal(one.observations[0], 'The only miss landed near the center of the screenshot, below and to the left of the target.')
  assert.match(one.suggestions.join(' '), /A participant chose it first/)
  assert.match(one.suggestions.join(' '), /people may have searched before choosing/)
  assert.match(one.caveat, /Only 1 response so far/)

  for (const f of [near, scattered, allHits, slowHits, one]) assert.doesNotMatch(f.text, CLAIMS)
})

test('credit: optional, cleaned of hidden characters and length-limited', () => {
  assert.equal(cleanCredit(undefined), '')
  assert.equal(cleanCredit('   '), '', 'whitespace only means no credit')
  assert.equal(cleanCredit('  Research\n by\tSam  Rivera '), 'Research by Sam Rivera')
  assert.equal(cleanCredit('Sam\u202e reviR'), 'Sam reviR', 'direction override removed')
  assert.equal(cleanCredit('A\u0000B\u200bC'), 'A B C')
  assert.equal(creditProblem(''), null)
  assert.equal(creditProblem('x'.repeat(CREDIT_MAX)), null)
  assert.match(creditProblem('x'.repeat(CREDIT_MAX + 1)), /60 characters or fewer/)
  assert.equal(creditProblem('é'.repeat(CREDIT_MAX)), null, 'counts characters, not bytes')
})

test('export: file name and layout keep the screenshot aspect ratio inside the card', () => {
  assert.equal(reportFileName('AbC-_123xyzAbC123xyzAb', new Date('2026-12-17T21:00:00Z')), 'clickquest-results-AbC123-2026-12-17.png')
  assert.equal(reportFileName('__', new Date('x')), 'clickquest-results-export-undated.png')
  for (const [w, h] of [[1600, 1000], [390, 2400], [800, 800], [3000, 200]]) {
    const L = reportLayout(w, h)
    assert.equal(L.width, 1200)
    assert.ok(Math.abs(L.image.width / L.image.height / (w / h) - 1) < 0.01, `aspect kept for ${w}x${h}`)
    assert.ok(L.image.height <= 860, 'tall screenshots are capped')
    assert.ok(L.image.x >= L.card.x && L.image.x + L.image.width <= L.card.x + L.card.width, 'inside the card')
    assert.ok(L.footer.y + L.footer.height <= L.card.y + L.card.height && L.card.y + L.card.height <= L.height)
    assert.ok(L.stats.y > L.image.y + L.image.height && L.footer.y > L.stats.y, 'stacked without overlap')
  }
  assert.throws(() => reportLayout(0, 100), RangeError)
  assert.throws(() => reportLayout(100, NaN), RangeError)
})
