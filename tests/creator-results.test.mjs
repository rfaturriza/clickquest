// US-005: creator results through the local store. Only the creator key sees them, and they never
// carry participant or network hashes. Credential-free, in a temporary folder.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalChallengeStore } from '../src/server/local-store.ts'
import { ChallengeError, newParticipantId } from '../src/server/rules.ts'
import { makePng } from './fixtures.mjs'

const T0 = new Date('2026-12-17T10:00:00Z')
const TARGET = { x: 0.6123, y: 0.1357, width: 0.2, height: 0.1 }
const input = { image: makePng(320, 200), declaredType: 'image/png', task: 'Find where to rename this project', target: TARGET }
const code = (c) => (e) => e instanceof ChallengeError && e.code === c
const who = (address = '198.51.100.4') => ({ participantId: newParticipantId(), address })

let dir, store
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'cq-results-'))
  store = new LocalChallengeStore(dir)
})
after(() => rmSync(dir, { recursive: true, force: true }))

test('a new challenge has an empty result set for the creator', async () => {
  const c = await store.create(input, T0)
  const v = await store.manage(c.id, c.creatorKey, T0)
  assert.deepEqual(v.results, { total: 0, hits: 0, misses: 0, rate: null, medianMs: null, points: [] })
  assert.deepEqual(v.target, TARGET, 'creator sees the target')
  assert.equal(v.responses, 0)
})

test('results reflect actual responses from separate participants, without identities', async () => {
  const c = await store.create(input, T0)
  await store.respond(c.id, { x: 0.7, y: 0.18, ms: 1200 }, who(), T0)
  await store.respond(c.id, { x: 0.1, y: 0.9, ms: 3400 }, who('203.0.113.9'), T0)
  await store.respond(c.id, { x: 0.65, y: 0.2, ms: 2000 }, who(), T0)
  const v = await store.manage(c.id, c.creatorKey, T0)
  assert.equal(v.results.total, 3)
  assert.equal(v.results.hits, 2)
  assert.equal(v.results.misses, 1)
  assert.equal(v.results.rate, 2 / 3)
  assert.equal(v.results.medianMs, 2000)
  assert.equal(v.responses, v.results.total, 'count and results agree')
  const s = JSON.stringify(v)
  for (const leak of ['participant', 'address', '"ms"', '"at"', 'salt', 'Hash', '198.51', '203.0'])
    assert.ok(!s.includes(leak), `no ${leak} in creator results`)
})

test('results are creator-only and never appear in the public view', async () => {
  const c = await store.create(input, T0)
  await store.respond(c.id, { x: 0.7, y: 0.18, ms: 900 }, who(), T0)
  await assert.rejects(store.manage(c.id, null, T0), code('unauthorized'))
  await assert.rejects(store.manage(c.id, 'A'.repeat(43), T0), code('forbidden'))
  const pub = JSON.stringify(await store.getPublic(c.id, newParticipantId(), T0))
  assert.ok(!pub.includes('results') && !pub.includes('points') && !pub.includes('0.6123'), pub)
  // After expiry the results are gone with the challenge.
  await assert.rejects(store.manage(c.id, c.creatorKey, new Date(T0.getTime() + 8 * 86_400_000)), code('not-found'))
})
