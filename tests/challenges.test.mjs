// US-004: public challenges. Local store, rules and HTTP helpers, with credential-free fixtures.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalChallengeStore } from '../src/server/local-store.ts'
import {
  CHALLENGE_LIMITS, ChallengeError, isId, keyMatches, hashCreatorKey, newParticipantId, parseClick, parseTarget,
  parseTask, parseTtlDays, participantHash,
} from '../src/server/rules.ts'
import { assertSameOrigin, bearer, clientAddress, participantCookie, readCapped, readCookie } from '../src/server/http.ts'
import { keyFromHash } from '../src/app/owned.ts'
import { makePng, metaChunks } from './fixtures.mjs'

const T0 = new Date('2026-12-17T10:00:00Z')
const DAY = 86_400_000
const at = (ms) => new Date(T0.getTime() + ms)
// Distinctive target so a leak is easy to spot in serialized output.
const TARGET = { x: 0.6123, y: 0.1357, width: 0.2, height: 0.1 }
const png = makePng(320, 200, { before: [metaChunks.exif], after: [metaChunks.text], trailing: [...Buffer.from('PK Jordan')] })
const input = (over = {}) => ({ image: png, declaredType: 'image/png', task: '  Find where to   export this invoice ', target: TARGET, ...over })
const code = (c) => (e) => e instanceof ChallengeError && e.code === c
const inside = { x: 0.7, y: 0.18, ms: 1200 }
const outside = { x: 0.1, y: 0.9, ms: 800 }

let dir, store
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'cq-test-'))
  store = new LocalChallengeStore(dir)
})
after(() => rmSync(dir, { recursive: true, force: true }))
const who = (participantId = newParticipantId(), address = '203.0.113.7') => ({ participantId, address })

test('publishing gives an opaque id and a creator key; only hashes and a cleaned image are stored', async () => {
  const ids = new Set()
  for (let i = 0; i < 25; i++) ids.add((await store.create(input(), T0)).id)
  assert.equal(ids.size, 25, 'ids are unique')
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{22}$/)
  const c = await store.create(input({ ttlDays: '1' }), T0)
  assert.match(c.creatorKey, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(c.expiresAt, at(DAY).toISOString())
  const raw = readFileSync(path.join(dir, c.id + '.json'), 'utf8')
  assert.ok(!raw.includes(c.creatorKey), 'creator key is not stored in plain text')
  const rec = JSON.parse(raw)
  assert.equal(rec.creatorKeyHash, hashCreatorKey(c.creatorKey))
  assert.equal(rec.task, 'Find where to export this invoice', 'task whitespace normalized')
  const img = readFileSync(path.join(dir, c.id + '.bin')).toString('latin1')
  for (const s of ['Jordan', 'eXIf', 'tEXt', 'PK']) assert.ok(!img.includes(s), `server stripped ${s}`)
  assert.equal((await store.create(input({ ttlDays: undefined }), T0)).expiresAt, at(7 * DAY).toISOString(), 'default 7 days')
})

test('the public view never contains the target before this browser responds', async () => {
  const { id } = await store.create(input(), T0)
  for (const pid of [undefined, null, 'not-a-valid-id', newParticipantId()]) {
    const view = await store.getPublic(id, pid, T0)
    assert.equal(view.mine, null)
    const s = JSON.stringify(view)
    assert.ok(!s.includes('0.6123') && !s.includes('target') && !s.includes('salt') && !s.includes('Hash'), s)
    assert.deepEqual(Object.keys(view).sort(), ['expiresAt', 'id', 'image', 'mine', 'task'])
  }
  const image = await store.getImage(id, T0)
  assert.equal(image.mime, 'image/png')
})

test('two clients: each gets one scored response, repeats return the first result and are not stored', async () => {
  const { id, creatorKey } = await store.create(input(), T0)
  const a = who(), b = who(newParticipantId(), '198.51.100.4')
  const first = await store.respond(id, inside, a, T0)
  assert.equal(first.status, 'created')
  assert.equal(first.result.hit, true)
  assert.deepEqual(first.result.target, TARGET, 'target revealed with the response')
  const again = await store.respond(id, outside, a, at(5000))
  assert.equal(again.status, 'repeat')
  assert.deepEqual(again.result, first.result, 'repeat returns the original click')
  const second = await store.respond(id, outside, b, at(6000))
  assert.equal(second.status, 'created')
  assert.equal(second.result.hit, false)
  assert.equal((await store.manage(id, creatorKey, at(7000))).responses, 2)
  // Reload: each browser sees only its own result; a third browser still sees no target.
  assert.deepEqual((await store.getPublic(id, a.participantId, at(8000))).mine, first.result)
  assert.deepEqual((await store.getPublic(id, b.participantId, at(8000))).mine, second.result)
  assert.equal((await store.getPublic(id, newParticipantId(), at(8000))).mine, null)
})

test('simultaneous responses are neither lost nor duplicated', async () => {
  const { id, creatorKey } = await store.create(input(), T0)
  const many = await Promise.all(Array.from({ length: 15 }, (_, i) => store.respond(id, inside, who(newParticipantId(), `10.0.0.${i}`), T0)))
  assert.ok(many.every((r) => r.status === 'created'))
  const same = who()
  const burst = await Promise.all(Array.from({ length: 8 }, () => store.respond(id, inside, same, T0)))
  assert.equal(burst.filter((r) => r.status === 'created').length, 1, 'one created for a burst from one browser')
  assert.equal((await store.manage(id, creatorKey, T0)).responses, 16)
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no temp files left')
})

test('repeat limits: per-address cap and per-challenge cap; a returning browser still gets its result', async () => {
  const { id } = await store.create(input(), T0)
  const firstFromAddress = who()
  await store.respond(id, inside, firstFromAddress, T0)
  for (let i = 1; i < CHALLENGE_LIMITS.maxResponsesPerAddress; i++) await store.respond(id, inside, who(), T0)
  await assert.rejects(store.respond(id, inside, who(), T0), code('rate-limited'))
  assert.equal((await store.respond(id, outside, firstFromAddress, T0)).status, 'repeat')
  assert.equal((await store.respond(id, inside, who(newParticipantId(), 'other'), T0)).status, 'created', 'other address ok')

  const saved = CHALLENGE_LIMITS.maxResponses
  CHALLENGE_LIMITS.maxResponses = 2
  try {
    const small = await store.create(input(), T0)
    await store.respond(small.id, inside, who(newParticipantId(), 'a'), T0)
    await store.respond(small.id, inside, who(newParticipantId(), 'b'), T0)
    await assert.rejects(store.respond(small.id, inside, who(newParticipantId(), 'c'), T0), code('full'))
  } finally {
    CHALLENGE_LIMITS.maxResponses = saved
  }
})

test('participant hashes are salted per challenge, so browsers cannot be linked across challenges', async () => {
  const pid = newParticipantId()
  const c1 = await store.create(input(), T0)
  const c2 = await store.create(input(), T0)
  await store.respond(c1.id, inside, who(pid), T0)
  await store.respond(c2.id, inside, who(pid), T0)
  const h = (id) => JSON.parse(readFileSync(path.join(dir, id + '.json'), 'utf8')).responses[0]
  assert.notEqual(h(c1.id).participant, h(c2.id).participant)
  assert.notEqual(h(c1.id).address, h(c2.id).address)
  assert.ok(!JSON.stringify(h(c1.id)).includes('203.0.113.7'), 'raw address not stored')
  assert.ok(!JSON.stringify(h(c1.id)).includes(pid), 'raw cookie not stored')
})

test('expired challenges disappear everywhere and are purged from disk', async () => {
  const c = await store.create(input({ ttlDays: 1 }), T0)
  const justBefore = at(DAY - 1)
  assert.ok(await store.getPublic(c.id, null, justBefore))
  await store.respond(c.id, inside, who(), justBefore)
  const expired = at(DAY)
  assert.equal(await store.getPublic(c.id, null, expired), null)
  assert.equal(await store.getImage(c.id, expired), null)
  await assert.rejects(store.respond(c.id, inside, who(), expired), code('not-found'))
  await assert.rejects(store.manage(c.id, c.creatorKey, expired), code('not-found'))
  await assert.rejects(store.remove(c.id, c.creatorKey, expired), code('not-found'))
  assert.ok(!readdirSync(dir).some((f) => f.startsWith(c.id)), 'files removed')

  const other = await store.create(input({ ttlDays: 1 }), T0)
  const keep = await store.create(input({ ttlDays: 30 }), T0)
  assert.ok((await store.purgeExpired(at(2 * DAY))) >= 1)
  assert.ok(!readdirSync(dir).some((f) => f.startsWith(other.id)))
  assert.ok(await store.getPublic(keep.id, null, at(2 * DAY)))
})

test('only the creator key deletes; deletion removes the image and responses', async () => {
  const c = await store.create(input(), T0)
  const otherKey = (await store.create(input(), T0)).creatorKey
  await store.respond(c.id, inside, who(), T0)
  await assert.rejects(store.remove(c.id, null, T0), code('unauthorized'))
  await assert.rejects(store.remove(c.id, '', T0), code('unauthorized'))
  await assert.rejects(store.remove(c.id, 'short', T0), code('forbidden'))
  await assert.rejects(store.remove(c.id, otherKey, T0), code('forbidden'), "another challenge's key")
  await assert.rejects(store.manage(c.id, otherKey, T0), code('forbidden'))
  assert.ok(await store.getPublic(c.id, null, T0), 'still there after failed deletes')
  await store.remove(c.id, c.creatorKey, T0)
  assert.equal(await store.getPublic(c.id, null, T0), null)
  assert.equal(await store.getImage(c.id, T0), null)
  assert.ok(!readdirSync(dir).some((f) => f.startsWith(c.id)))
  await assert.rejects(store.remove(c.id, c.creatorKey, T0), code('not-found'))
  await assert.rejects(store.respond(c.id, inside, who(), T0), code('not-found'))
})

test('invalid ids are rejected before touching the disk', async () => {
  writeFileSync(path.join(dir, 'secret.json'), '{"version":1}')
  for (const id of ['../secret', 'secret', '..%2Fsecret', 'A'.repeat(21), 'A'.repeat(23), 'AAAAAAAAAAAAAAAAAAAA/.']) {
    assert.equal(isId(id), false, id)
    assert.equal(await store.getPublic(id, null, T0), null)
    assert.equal(await store.getImage(id, T0), null)
    await assert.rejects(store.respond(id, inside, who(), T0), code('not-found'))
    await assert.rejects(store.remove(id, 'x', T0), code('not-found'))
  }
  // A well-formed id that was never issued.
  assert.equal(await store.getPublic('Z'.repeat(22), null, T0), null)
})

test('publishing rejects bad tasks, targets, expiry and images', async () => {
  const bad = async (over, c, msg) => assert.rejects(store.create(input(over), T0), (e) => code(c)(e) && msg.test(e.message))
  await bad({ task: 'Find' }, 'invalid', /at least 8/)
  await bad({ task: '' }, 'invalid', /Write the task/)
  await bad({ task: 42 }, 'invalid', /Write the task/)
  await bad({ task: 'x'.repeat(141) }, 'invalid', /140/)
  await bad({ target: { x: 0.9, y: 0.1, width: 0.2, height: 0.1 } }, 'invalid', /inside the image/)
  await bad({ target: { x: -0.01, y: 0.1, width: 0.2, height: 0.1 } }, 'invalid', /inside the image/)
  await bad({ target: { x: 0.1, y: 0.1, width: 0.001, height: 0.1 } }, 'invalid', /inside the image/)
  await bad({ target: '{"x":0.1}' }, 'invalid', /inside the image/)
  await bad({ target: 'not json' }, 'invalid', /inside the image/)
  await bad({ target: null }, 'invalid', /inside the image/)
  await bad({ ttlDays: 3 }, 'invalid', /1, 7, 30/)
  await bad({ ttlDays: 'forever' }, 'invalid', /1, 7, 30/)
  await bad({ image: new TextEncoder().encode('<svg/>') }, 'invalid', /not a PNG or WebP/)
  await bad({ image: new Uint8Array(0) }, 'invalid', /empty/)
  await bad({ declaredType: 'image/webp' }, 'invalid', /contains PNG/)
  await bad({ image: makePng(96, 64, { ihdr: [9000, 100] }) }, 'invalid', /8192/)
  await bad({ image: makePng(96, 64, { before: [metaChunks.actl] }) }, 'invalid', /Animated/)
  await bad({ image: new Uint8Array(8 * 1024 * 1024 + 1) }, 'too-large', /limit/)
  assert.deepEqual(parseTarget(JSON.stringify(TARGET)), TARGET, 'JSON string target accepted')
  assert.equal(parseTtlDays('30'), 30)
  assert.equal(parseTask(' a  b  c  d e '), 'a b c d e')
})

test('click parsing rejects clicks outside the image and caps response time', () => {
  for (const c of [{ x: -0.001, y: 0.5, ms: 1 }, { x: 0.5, y: 1.01, ms: 1 }, { x: NaN, y: 0.5, ms: 1 },
    { x: '0.5', y: 0.5, ms: 1 }, { x: 0.5, y: 0.5, ms: -1 }, { x: 0.5, y: 0.5 }, null, 'click', []])
    assert.throws(() => parseClick(c), code('invalid'), JSON.stringify(c))
  assert.deepEqual(parseClick({ x: 0, y: 1, ms: 12.6 }), { x: 0, y: 1, ms: 13 }, 'edges are inside')
  assert.equal(parseClick({ x: 0.5, y: 0.5, ms: 1e12 }).ms, CHALLENGE_LIMITS.maxMs)
})

test('creator key checks are exact', () => {
  const key = 'k'.repeat(43)
  assert.equal(keyMatches(key, hashCreatorKey(key)), true)
  assert.equal(keyMatches('j'.repeat(43), hashCreatorKey(key)), false)
  assert.equal(keyMatches(key, 'abc'), false, 'malformed stored hash')
  assert.notEqual(participantHash('a', 'p'), participantHash('b', 'p'))
})

test('HTTP helpers: capped body, same-origin writes, bearer and address parsing', async () => {
  const big = new Request('http://x/api', { method: 'POST', body: new Uint8Array(2048) })
  await assert.rejects(readCapped(big, 1024), code('too-large'))
  const streamed = new Request('http://x/api', {
    method: 'POST', duplex: 'half',
    body: new ReadableStream({ start(c) { for (let i = 0; i < 4; i++) c.enqueue(new Uint8Array(400)); c.close() } }),
  })
  await assert.rejects(readCapped(streamed, 1024), code('too-large'), 'limit applies without content-length')
  const ok = await readCapped(new Request('http://x/api', { method: 'POST', body: 'hello' }), 1024)
  assert.equal(new TextDecoder().decode(ok), 'hello')

  const req = (h) => new Request('http://localhost:3000/api', { method: 'POST', headers: h })
  assert.doesNotThrow(() => assertSameOrigin(req({ host: 'localhost:3000' })), 'no Origin header (same-origin GET/curl)')
  assert.doesNotThrow(() => assertSameOrigin(req({ host: 'localhost:3000', origin: 'http://localhost:3000' })))
  assert.throws(() => assertSameOrigin(req({ host: 'localhost:3000', origin: 'https://evil.example' })), code('forbidden'))
  assert.throws(() => assertSameOrigin(req({ host: 'localhost:3000', origin: 'null' })), code('forbidden'))

  assert.equal(bearer(req({ authorization: 'Bearer abc' })), 'abc')
  assert.equal(bearer(req({ authorization: 'Basic abc' })), null)
  assert.equal(bearer(req({})), null)
  assert.equal(clientAddress(req({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })), '203.0.113.9')
  assert.equal(clientAddress(req({})), 'unknown')

  assert.equal(readCookie(req({ cookie: 'a=1; cq_pid=abc; b=2' }), 'cq_pid'), 'abc')
  assert.equal(readCookie(req({ cookie: 'xcq_pid=abc' }), 'cq_pid'), undefined, 'exact name only')
  assert.equal(readCookie(req({ cookie: 'cq_pid=%E0%A4%A' }), 'cq_pid'), undefined, 'malformed value')
  assert.equal(readCookie(req({}), 'cq_pid'), undefined)
  const set = participantCookie('abc', false)
  assert.match(set, /^cq_pid=abc; Path=\/; Max-Age=5184000; HttpOnly; SameSite=Lax$/)
  assert.match(participantCookie('abc', true), /; Secure$/)
})

test('manage link key is read from the URL fragment only when well formed', () => {
  const key = 'A'.repeat(43)
  assert.equal(keyFromHash('#key=' + key), key)
  assert.equal(keyFromHash('#x=1&key=' + key), key)
  assert.equal(keyFromHash('#key=short'), null)
  assert.equal(keyFromHash('#key=' + key + 'extra'), null)
  assert.equal(keyFromHash(''), null)
})
