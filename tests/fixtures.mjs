// Synthetic, credential-free image fixtures built in memory for tests.
import { deflateSync } from 'node:zlib'
import { crc32 } from '../src/core/image.ts'

const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u32le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
const u24le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255]
const text = (s) => [...Buffer.from(s, 'latin1')]

export function pngChunk(type, data = []) {
  const body = new Uint8Array([...text(type), ...data])
  return [...u32be(data.length), ...body, ...u32be(crc32(body))]
}

/** A real, decodable RGBA PNG with an orange/blue checker, plus optional extra chunks. */
export function makePng(w = 96, h = 64, { before = [], after = [], trailing = [], ihdr } = {}) {
  const raw = new Uint8Array((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4
      const on = ((x >> 3) + (y >> 3)) % 2
      raw.set(on ? [249, 115, 22, 255] : [37, 99, 235, 255], o)
    }
  }
  const head = ihdr ?? [w, h]
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...pngChunk('IHDR', [...u32be(head[0]), ...u32be(head[1]), 8, 6, 0, 0, 0]),
    ...before.flat(),
    ...pngChunk('IDAT', [...deflateSync(raw)]),
    ...after.flat(),
    ...pngChunk('IEND'),
    ...trailing,
  ])
}

export const metaChunks = {
  text: pngChunk('tEXt', text('Author\0Jordan Example')),
  itext: pngChunk('iTXt', text('Comment\0\0\0en\0\0https://intranet.example/secret')),
  exif: pngChunk('eXIf', text('MM\0*GPS 51.5N 0.1W')),
  time: pngChunk('tIME', [7, 234, 12, 17, 10, 30, 0]),
  srgb: pngChunk('sRGB', [0]),
  actl: pngChunk('acTL', [...u32be(2), ...u32be(0)]),
}

export function riffChunk(type, data) {
  const pad = data.length & 1 ? [0] : []
  return [...text(type), ...u32le(data.length), ...data, ...pad]
}
export function webp(chunks, trailing = []) {
  const body = [...text('WEBP'), ...chunks.flat()]
  return new Uint8Array([...text('RIFF'), ...u32le(body.length), ...body, ...trailing])
}
/** Header-only lossless bitstream (parser checks headers, not pixels). */
export const vp8l = (w, h) => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)
  return riffChunk('VP8L', [0x2f, ...u32le(bits), 0, 0, 0])
}
export const vp8 = (w, h) =>
  riffChunk('VP8 ', [0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, w & 255, w >> 8, h & 255, h >> 8, 0, 0])
export const vp8x = (w, h, flags = 0) => riffChunk('VP8X', [flags, 0, 0, 0, ...u24le(w - 1), ...u24le(h - 1)])
