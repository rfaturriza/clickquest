import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LIMITS, ImageError, checkCandidates, detectFormat, readImageInfo, prepareImage, stripMetadata,
} from '../src/core/image.ts'
import { makePng, metaChunks, webp, riffChunk, vp8, vp8l, vp8x } from './fixtures.mjs'

const code = (c) => (e) => e instanceof ImageError && e.code === c

test('candidate checks: one PNG/WebP within size, before any bytes are read', () => {
  const ok = { name: 'shot.png', type: 'image/png', size: 2048 }
  assert.equal(checkCandidates([ok]), ok)
  assert.ok(checkCandidates([{ name: 'a.webp', type: 'image/webp', size: 9 }]))
  assert.ok(checkCandidates([{ name: 'a.WEBP', type: '', size: 9 }]), 'empty MIME falls back to extension')
  assert.throws(() => checkCandidates([]), code('none'))
  assert.throws(() => checkCandidates([ok, ok]), code('multiple'))
  for (const f of [
    { name: 'a.jpg', type: 'image/jpeg', size: 9 },
    { name: 'a.gif', type: 'image/gif', size: 9 },
    { name: 'a.svg', type: 'image/svg+xml', size: 9 },
    { name: 'notes.txt', type: '', size: 9 },
  ]) assert.throws(() => checkCandidates([f]), code('type'), f.name)
  assert.throws(() => checkCandidates([{ ...ok, size: 0 }]), code('empty'))
  assert.throws(() => checkCandidates([{ ...ok, size: LIMITS.maxFileBytes + 1 }]), code('too-large'))
  assert.ok(checkCandidates([{ ...ok, size: LIMITS.maxFileBytes }]))
})

test('format is detected from content, not the name or MIME type', () => {
  assert.equal(detectFormat(makePng()), 'png')
  assert.equal(detectFormat(webp([vp8l(100, 80)])), 'webp')
  assert.equal(detectFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), null)
  const jpegAsPng = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(100).fill(0)])
  assert.throws(() => prepareImage(jpegAsPng, 'image/png'), code('signature'))
  assert.throws(() => prepareImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), ''), code('signature'))
  assert.throws(() => prepareImage(makePng(), 'image/webp'), code('mismatch'))
  assert.throws(() => prepareImage(new Uint8Array(), 'image/png'), code('empty'))
})

test('reads PNG and all three WebP header variants', () => {
  assert.deepEqual(readImageInfo(makePng(120, 70)), { format: 'png', width: 120, height: 70, animated: false, metadata: [] })
  assert.equal(readImageInfo(webp([vp8(321, 123)])).width, 321)
  assert.equal(readImageInfo(webp([vp8(321, 123)])).height, 123)
  assert.deepEqual(readImageInfo(webp([vp8l(640, 400)])), { format: 'webp', width: 640, height: 400, animated: false, metadata: [] })
  const ext = readImageInfo(webp([vp8x(1000, 700, 0x08), vp8l(1000, 700), riffChunk('EXIF', [1, 2, 3])]))
  assert.equal(ext.width, 1000)
  assert.deepEqual(ext.metadata, ['EXIF', 'flags'])
})

test('damaged files are rejected', () => {
  const png = makePng()
  assert.throws(() => prepareImage(png.subarray(0, png.length - 20), 'image/png'), code('corrupt'), 'truncated')
  const flipped = png.slice(); flipped[40] ^= 0xff
  assert.throws(() => prepareImage(flipped, 'image/png'), code('corrupt'), 'bad CRC')
  assert.throws(() => prepareImage(webp([riffChunk('EXIF', [1, 2])]), 'image/webp'), code('corrupt'), 'no image data')
  const short = webp([vp8l(100, 100)]); short[4] = 0xff
  assert.throws(() => prepareImage(short, 'image/webp'), code('corrupt'), 'RIFF size beyond file')
})

test('memory guard rejects oversized dimensions from headers before decoding', () => {
  // These files are tiny on disk but would decode to huge buffers.
  assert.throws(() => prepareImage(makePng(96, 64, { ihdr: [4097, 4097] }), 'image/png'), code('memory'))
  assert.throws(() => prepareImage(makePng(96, 64, { ihdr: [9000, 100] }), 'image/png'), code('dimensions'))
  assert.throws(() => prepareImage(makePng(96, 64, { ihdr: [2 ** 31, 2 ** 31] }), 'image/png'), code('dimensions'))
  assert.throws(() => prepareImage(webp([vp8x(8192, 8192), vp8l(8192, 8192)]), 'image/webp'), code('memory'))
  assert.throws(() => prepareImage(webp([vp8l(16000, 100)]), 'image/webp'), code('dimensions'))
  assert.throws(() => prepareImage(makePng(40, 64), 'image/png'), code('too-small'))
  assert.equal(prepareImage(makePng(96, 64, { ihdr: [4096, 4096] }), 'image/png').width, 4096, 'limit is inclusive')
  const big = new Uint8Array(LIMITS.maxFileBytes + 1); big.set(makePng())
  assert.throws(() => prepareImage(big, 'image/png'), code('too-large'))
})

test('animated images are rejected', () => {
  assert.throws(() => prepareImage(makePng(96, 64, { before: [metaChunks.actl] }), 'image/png'), code('animated'))
  assert.throws(() => prepareImage(webp([vp8x(100, 100, 0x02), riffChunk('ANIM', [0, 0, 0, 0, 0, 0]), vp8l(100, 100)]), 'image/webp'), code('animated'))
})

test('PNG metadata, private chunks and trailing bytes are stripped; pixels are kept', () => {
  const clean = makePng(96, 64, { before: [metaChunks.srgb] })
  const dirty = makePng(96, 64, {
    before: [metaChunks.srgb, metaChunks.exif, metaChunks.time],
    after: [metaChunks.text, metaChunks.itext],
    trailing: [...new TextEncoder().encode('PK hidden zip')],
  })
  assert.deepEqual(readImageInfo(dirty).metadata, ['eXIf', 'tIME', 'tEXt', 'iTXt', 'trailing'])
  const out = prepareImage(dirty, 'image/png')
  assert.deepEqual(out.bytes, clean, 'output equals the same image without metadata')
  assert.deepEqual(out.removed, ['EXIF data', 'Edit timestamp', 'Text notes', 'Hidden trailing data'])
  assert.deepEqual(readImageInfo(out.bytes).metadata, [])
  const s = Buffer.from(out.bytes).toString('latin1')
  for (const leak of ['Jordan', 'intranet', 'GPS', 'PK hidden']) assert.ok(!s.includes(leak), leak)
  assert.equal(out.originalBytes, dirty.length)
  assert.deepEqual(prepareImage(clean, '').removed, [], 'clean file reports nothing removed')
})

test('WebP EXIF, XMP, ICC and unknown chunks are stripped and flags/size fixed', () => {
  const dirty = webp([
    vp8x(800, 600, 0x10 | 0x20 | 0x08 | 0x04),
    riffChunk('ICCP', [9, 9, 9]),
    riffChunk('ALPH', [0, 1, 2, 3]),
    vp8(800, 600),
    riffChunk('EXIF', [...new TextEncoder().encode('GPS secret')]),
    riffChunk('XMP ', [...new TextEncoder().encode('<x:creator>Jordan</x:creator>')]),
    riffChunk('ZZZZ', [1]),
  ], [1, 2, 3])
  const out = prepareImage(dirty, 'image/webp')
  assert.deepEqual(out.removed, ['Color profile', 'EXIF data', 'XMP data', 'Other data (ZZZZ)', 'Hidden trailing data'])
  assert.equal(out.mime, 'image/webp')
  assert.deepEqual([out.width, out.height], [800, 600])
  const b = out.bytes
  assert.equal(b[20], 0x10, 'only the alpha flag remains')
  assert.equal(b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24), b.length - 8, 'RIFF size updated')
  assert.deepEqual(readImageInfo(b).metadata, [])
  const s = Buffer.from(b).toString('latin1')
  assert.ok(!s.includes('GPS') && !s.includes('Jordan') && s.includes('ALPH'))
  assert.deepEqual(stripMetadata(b).bytes, b, 'stripping is idempotent')
})
