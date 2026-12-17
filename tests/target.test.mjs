import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MIN_SIZE, DEFAULT_TARGET, normalizeRect, toNormalized, toPixels, rectFromPoints,
  moveRect, resizeRect, nudgeRect, setRectField, taskProblem,
} from '../src/core/target.ts'
import { score } from '../src/core/click.ts'

const inside = (r) =>
  r.x >= 0 && r.y >= 0 && r.width >= MIN_SIZE - 1e-9 && r.height >= MIN_SIZE - 1e-9 &&
  r.x + r.width <= 1 && r.y + r.height <= 1

test('normalized bounds stay identical when the displayed image is resized', () => {
  const desktop = { left: 100, top: 50, width: 1200, height: 750 }
  const phone = { left: 12, top: 300, width: 336, height: 210 }
  const r = rectFromPoints(toNormalized(400, 200, desktop), toNormalized(700, 425, desktop))
  assert.deepEqual(r, { x: 0.25, y: 0.2, width: 0.25, height: 0.3 })
  // Same rectangle drawn on a phone-sized display yields the same normalized target.
  const p = toPixels(r, phone)
  const again = rectFromPoints(
    toNormalized(phone.left + p.x, phone.top + p.y, phone),
    toNormalized(phone.left + p.x + p.width, phone.top + p.y + p.height, phone),
  )
  assert.deepEqual(again, r)
  assert.deepEqual(toPixels(r, { width: 1200, height: 750 }), { x: 300, y: 150, width: 300, height: 225 })
  // A click on the phone in the target center scores as a hit against the stored target.
  const phoneRect = { x: phone.left, y: phone.top, width: phone.width, height: phone.height }
  const hit = score(phone.left + p.x + p.width / 2, phone.top + p.y + p.height / 2, phoneRect, r, 10)
  assert.equal(hit.hit, true)
})

test('pointer positions outside the image clamp to its edges; zero-size images fail', () => {
  const box = { left: 0, top: 0, width: 200, height: 100 }
  assert.deepEqual(toNormalized(-50, 500, box), { x: 0, y: 1 })
  assert.throws(() => toNormalized(1, 1, { ...box, width: 0 }), RangeError)
  const r = rectFromPoints({ x: 0.9, y: 0.9 }, toNormalized(400, 400, box))
  assert.ok(inside(r))
})

test('drawing in any direction, and tiny drags, give a valid rectangle', () => {
  assert.deepEqual(rectFromPoints({ x: 0.6, y: 0.7 }, { x: 0.2, y: 0.1 }), { x: 0.2, y: 0.1, width: 0.4, height: 0.6 })
  const tap = rectFromPoints({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 })
  assert.deepEqual(tap, { x: 0.5, y: 0.5, width: MIN_SIZE, height: MIN_SIZE })
  const corner = rectFromPoints({ x: 1, y: 1 }, { x: 1, y: 1 })
  assert.ok(inside(corner))
  assert.equal(corner.x + corner.width, 1)
})

test('move and corner resize never leave the image or invert', () => {
  const r = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }
  assert.deepEqual(moveRect(r, 5, -5), { x: 0.8, y: 0, width: 0.2, height: 0.2 })
  assert.deepEqual(resizeRect(r, 'se', 0.1, 0.05), { x: 0.1, y: 0.1, width: 0.3, height: 0.25 })
  assert.deepEqual(resizeRect(r, 'nw', -1, -1), { x: 0, y: 0, width: 0.3, height: 0.3 })
  const crushed = resizeRect(r, 'ne', -1, 1)
  assert.deepEqual(crushed, { x: 0.1, y: 0.28, width: MIN_SIZE, height: MIN_SIZE }, 'opposite corner stays fixed')
  assert.deepEqual(resizeRect(r, 'sw', 0.5, 2), { x: 0.28, y: 0.1, width: MIN_SIZE, height: 0.9 })
})

test('keyboard: arrows move, Shift resizes, Alt is fine, others ignored', () => {
  const r = { x: 0.5, y: 0.5, width: 0.2, height: 0.2 }
  assert.deepEqual(nudgeRect(r, 'ArrowRight'), { ...r, x: 0.52 })
  assert.deepEqual(nudgeRect(r, 'ArrowUp', { fine: true }), { ...r, y: 0.495 })
  assert.deepEqual(nudgeRect(r, 'ArrowDown', { resize: true }), { ...r, height: 0.22 })
  assert.deepEqual(nudgeRect(r, 'ArrowLeft', { resize: true, fine: true }), { ...r, width: 0.195 })
  assert.equal(nudgeRect(r, 'Enter'), null)
  let edge = r
  for (let i = 0; i < 100; i++) edge = nudgeRect(edge, 'ArrowRight')
  assert.equal(edge.x + edge.width, 1)
  let small = r
  for (let i = 0; i < 100; i++) small = nudgeRect(small, 'ArrowUp', { resize: true })
  assert.equal(small.height, MIN_SIZE)
})

test('percentage fields accept valid numbers and ignore invalid input', () => {
  const r = { x: 0.5, y: 0.5, width: 0.2, height: 0.2 }
  assert.deepEqual(setRectField(r, 'x', '10'), { ...r, x: 0.1 })
  assert.deepEqual(setRectField(r, 'x', '95'), { ...r, x: 0.8 })
  assert.deepEqual(setRectField(r, 'width', '80'), { ...r, width: 0.5 })
  assert.deepEqual(setRectField(r, 'height', '0'), { ...r, height: MIN_SIZE })
  for (const bad of ['', '  ', 'abc', 'NaN', 'Infinity']) assert.equal(setRectField(r, 'y', bad), r, bad)
  assert.deepEqual(normalizeRect({ x: NaN, y: 0, width: 1, height: 1 }), DEFAULT_TARGET)
})

test('every normalized rectangle is accepted by the scoring core', () => {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 1.4 - 0.2
  for (let i = 0; i < 5000; i++) {
    const r = normalizeRect({ x: rnd(), y: rnd(), width: rnd(), height: rnd() })
    assert.ok(inside(r), JSON.stringify(r))
    assert.doesNotThrow(() => score(0, 0, { x: 0, y: 0, width: 1, height: 1 }, r, 0))
  }
})

test('task text validation', () => {
  assert.match(taskProblem('   '), /Write the task/)
  assert.match(taskProblem('Find'), /at least 8/)
  assert.match(taskProblem('x'.repeat(141)), /140/)
  assert.equal(taskProblem('  Find where to change your plan  '), null)
})
