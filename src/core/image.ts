// Pure, dependency-free checks for creator uploads. Runs in the browser and in node:test.
// Only header bytes are parsed, so oversized images are rejected before any pixel decode.

export const LIMITS = {
  maxFileBytes: 8 * 1024 * 1024,
  minSide: 64,
  maxSide: 8192,
  maxPixels: 16_777_216, // 64 MiB once decoded to RGBA
};

export type ImageFormat = "png" | "webp";
export type ImageInfo = {
  format: ImageFormat;
  width: number;
  height: number;
  animated: boolean;
  metadata: string[];
};
export type CandidateFile = { name: string; type: string; size: number };
export type PreparedImage = {
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
  format: ImageFormat;
  width: number;
  height: number;
  removed: string[];
  originalBytes: number;
};

export type ImageErrorCode =
  | "none"
  | "multiple"
  | "type"
  | "empty"
  | "too-large"
  | "signature"
  | "mismatch"
  | "corrupt"
  | "animated"
  | "too-small"
  | "dimensions"
  | "memory";

export class ImageError extends Error {
  code: ImageErrorCode;
  constructor(code: ImageErrorCode, message: string) {
    super(message);
    this.name = "ImageError";
    this.code = code;
  }
}

const MIME: Record<ImageFormat, string> = { png: "image/png", webp: "image/webp" };
const mb = (n: number) => (n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1) + " MB";
// Round the offending size up so it never displays as equal to the limit.
const mbUp = (n: number) => (Math.ceil((n / 1024 / 1024) * 10) / 10).toFixed(1) + " MB";

/** Checks the file list using only browser-provided facts, before reading any bytes. */
export function checkCandidates(files: readonly CandidateFile[]): CandidateFile {
  if (files.length === 0) throw new ImageError("none", "Choose a PNG or WebP screenshot.");
  if (files.length > 1)
    throw new ImageError("multiple", `Choose one image. You selected ${files.length}.`);
  const file = files[0];
  const type = file.type.toLowerCase();
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const typeOk = type === MIME.png || type === MIME.webp;
  const extOk = ext === "png" || ext === "webp";
  if (!typeOk && !(type === "" && extOk))
    throw new ImageError("type", "Only PNG or WebP screenshots are supported.");
  if (file.size === 0) throw new ImageError("empty", "This file is empty.");
  if (file.size > LIMITS.maxFileBytes)
    throw new ImageError(
      "too-large",
      `This file is ${mbUp(file.size)}. The limit is ${mb(LIMITS.maxFileBytes)}.`
    );
  return file;
}

export function detectFormat(b: Uint8Array): ImageFormat | null {
  if (b.length >= 8 && PNG_SIG.every((v, i) => b[i] === v)) return "png";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  return null;
}

export function readImageInfo(b: Uint8Array): ImageInfo {
  const format = detectFormat(b);
  if (format === "png") return pngInfo(b);
  if (format === "webp") return webpInfo(b);
  throw new ImageError("signature", "The file contents are not a PNG or WebP image.");
}

/** Rejects images whose decoded RGBA buffer would be unreasonably large. */
export function checkDimensions(width: number, height: number) {
  if (width < LIMITS.minSide || height < LIMITS.minSide)
    throw new ImageError(
      "too-small",
      `The image is ${width}×${height} px. Use at least ${LIMITS.minSide} px on each side.`
    );
  if (width > LIMITS.maxSide || height > LIMITS.maxSide)
    throw new ImageError(
      "dimensions",
      `The image is ${width}×${height} px. Keep each side at or below ${LIMITS.maxSide} px.`
    );
  if (width * height > LIMITS.maxPixels)
    throw new ImageError(
      "memory",
      `The image has ${(width * height / 1e6).toFixed(1)} megapixels. The limit is ${(LIMITS.maxPixels / 1e6).toFixed(1)} megapixels, so crop or scale it first.`
    );
}

/** Removes every chunk that is not needed to draw the pixels, plus trailing bytes. */
export function stripMetadata(b: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; removed: string[] } {
  const format = detectFormat(b);
  if (format === "png") return stripPng(b);
  if (format === "webp") return stripWebp(b);
  throw new ImageError("signature", "The file contents are not a PNG or WebP image.");
}

/** Full pipeline: detect, validate, guard memory, strip and verify the result. */
export function prepareImage(b: Uint8Array, declaredType: string): PreparedImage {
  if (b.length === 0) throw new ImageError("empty", "This file is empty.");
  if (b.length > LIMITS.maxFileBytes)
    throw new ImageError("too-large", `The limit is ${mb(LIMITS.maxFileBytes)}.`);
  const info = readImageInfo(b);
  const declared = declaredType.toLowerCase();
  if (declared && declared !== MIME[info.format])
    throw new ImageError(
      "mismatch",
      `The file says it is ${declared} but contains ${info.format.toUpperCase()} data.`
    );
  if (info.animated)
    throw new ImageError("animated", "Animated images are not supported. Use a still screenshot.");
  checkDimensions(info.width, info.height);
  const { bytes, removed } = stripMetadata(b);
  const check = readImageInfo(bytes);
  if (check.metadata.length || check.width !== info.width || check.height !== info.height)
    throw new ImageError("corrupt", "Metadata could not be removed safely.");
  return {
    bytes,
    removed,
    mime: MIME[info.format],
    format: info.format,
    width: info.width,
    height: info.height,
    originalBytes: b.length,
  };
}

// ---------- PNG ----------

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_KEEP = new Set(["IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "sBIT", "IDAT", "IEND"]);
const LABELS: Record<string, string> = {
  tEXt: "Text notes",
  zTXt: "Text notes",
  iTXt: "Text notes",
  eXIf: "EXIF data",
  EXIF: "EXIF data",
  XMP: "XMP data",
  tIME: "Edit timestamp",
  iCCP: "Color profile",
  ICCP: "Color profile",
  pHYs: "Pixel density",
};
const label = (type: string) => LABELS[type.trim()] ?? `Other data (${type.trim()})`;

type Chunk = { type: string; start: number; end: number };

function pngChunks(b: Uint8Array): { chunks: Chunk[]; trailing: number } {
  const chunks: Chunk[] = [];
  let p = 8;
  while (p < b.length) {
    if (p + 12 > b.length) throw corrupt();
    const len = u32be(b, p);
    const type = ascii(b, p + 4, 4);
    const end = p + 12 + len;
    if (!/^[A-Za-z]{4}$/.test(type) || end > b.length) throw corrupt();
    if (crc32(b, p + 4, p + 8 + len) !== u32be(b, p + 8 + len)) throw corrupt();
    chunks.push({ type, start: p, end });
    p = end;
    if (type === "IEND") break;
  }
  const first = chunks[0];
  if (!first || first.type !== "IHDR" || first.end - first.start !== 25) throw corrupt();
  if (chunks.at(-1)?.type !== "IEND" || !chunks.some((c) => c.type === "IDAT")) throw corrupt();
  return { chunks, trailing: b.length - p };
}

function pngInfo(b: Uint8Array): ImageInfo {
  const { chunks, trailing } = pngChunks(b);
  const metadata = chunks.filter((c) => !PNG_KEEP.has(c.type) && c.type !== "acTL").map((c) => c.type);
  if (trailing) metadata.push("trailing");
  return {
    format: "png",
    width: u32be(b, 16),
    height: u32be(b, 20),
    animated: chunks.some((c) => c.type === "acTL"),
    metadata,
  };
}

function stripPng(b: Uint8Array) {
  const { chunks, trailing } = pngChunks(b);
  const keep = chunks.filter((c) => PNG_KEEP.has(c.type));
  const removed = chunks.filter((c) => !PNG_KEEP.has(c.type)).map((c) => label(c.type));
  if (trailing) removed.push("Hidden trailing data");
  const out = new Uint8Array(8 + keep.reduce((n, c) => n + c.end - c.start, 0));
  out.set(b.subarray(0, 8));
  let o = 8;
  for (const c of keep) {
    out.set(b.subarray(c.start, c.end), o);
    o += c.end - c.start;
  }
  return { bytes: out, removed: unique(removed) };
}

// ---------- WebP ----------

const WEBP_KEEP = new Set(["VP8X", "ALPH", "VP8 ", "VP8L"]);

function webpChunks(b: Uint8Array): { chunks: Chunk[]; trailing: number } {
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length || riffEnd < 20) throw corrupt();
  const chunks: Chunk[] = [];
  let p = 12;
  while (p < riffEnd) {
    if (p + 8 > riffEnd) throw corrupt();
    const type = ascii(b, p, 4);
    const len = u32le(b, p + 4);
    const end = p + 8 + len + (len & 1);
    if (p + 8 + len > riffEnd) throw corrupt();
    chunks.push({ type, start: p, end: Math.min(end, riffEnd) });
    p = end;
  }
  return { chunks, trailing: b.length - riffEnd };
}

function webpInfo(b: Uint8Array): ImageInfo {
  const { chunks, trailing } = webpChunks(b);
  const first = chunks[0];
  if (!first) throw corrupt();
  let width = 0;
  let height = 0;
  let animated = false;
  const d = first.start + 8;
  if (first.type === "VP8X") {
    if (first.end - d < 10) throw corrupt();
    animated = (b[d] & 0x02) !== 0 || chunks.some((c) => c.type === "ANIM" || c.type === "ANMF");
    width = 1 + u24le(b, d + 4);
    height = 1 + u24le(b, d + 7);
  } else if (first.type === "VP8 ") {
    if (first.end - d < 10 || b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a)
      throw corrupt();
    width = (b[d + 6] | (b[d + 7] << 8)) & 0x3fff;
    height = (b[d + 8] | (b[d + 9] << 8)) & 0x3fff;
  } else if (first.type === "VP8L") {
    if (first.end - d < 5 || b[d] !== 0x2f) throw corrupt();
    const bits = b[d + 1] | (b[d + 2] << 8) | (b[d + 3] << 16) | (b[d + 4] << 24);
    width = 1 + (bits & 0x3fff);
    height = 1 + ((bits >>> 14) & 0x3fff);
  } else throw corrupt();
  if (!chunks.some((c) => c.type === "VP8 " || c.type === "VP8L")) throw corrupt();
  const metadata = chunks
    .filter((c) => !WEBP_KEEP.has(c.type) && c.type !== "ANIM" && c.type !== "ANMF")
    .map((c) => c.type.trim());
  if (first.type === "VP8X" && b[d] & 0x2c) metadata.push("flags");
  if (trailing) metadata.push("trailing");
  return { format: "webp", width, height, animated, metadata };
}

function stripWebp(b: Uint8Array) {
  const { chunks, trailing } = webpChunks(b);
  webpInfo(b);
  const keep = chunks.filter((c) => WEBP_KEEP.has(c.type));
  const removed = chunks.filter((c) => !WEBP_KEEP.has(c.type)).map((c) => label(c.type));
  if (trailing) removed.push("Hidden trailing data");
  const body = keep.reduce((n, c) => n + c.end - c.start, 0);
  const out = new Uint8Array(12 + body);
  out.set(b.subarray(0, 12));
  setU32le(out, 4, 4 + body);
  let o = 12;
  for (const c of keep) {
    out.set(b.subarray(c.start, c.end), o);
    // Clear ICC (0x20), EXIF (0x08) and XMP (0x04) flags since those chunks are gone.
    if (c.type === "VP8X") out[o + 8] &= ~0x2c;
    o += c.end - c.start;
  }
  return { bytes: out, removed: unique(removed) };
}

// ---------- helpers ----------

const corrupt = () => new ImageError("corrupt", "The image file is damaged or incomplete.");
const unique = (a: string[]) => [...new Set(a)];
const ascii = (b: Uint8Array, p: number, n: number) =>
  String.fromCharCode(...b.subarray(p, p + n));
const u32be = (b: Uint8Array, p: number) =>
  ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const u32le = (b: Uint8Array, p: number) =>
  (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const u24le = (b: Uint8Array, p: number) => b[p] | (b[p + 1] << 8) | (b[p + 2] << 16);
function setU32le(b: Uint8Array, p: number, v: number) {
  b[p] = v & 255;
  b[p + 1] = (v >>> 8) & 255;
  b[p + 2] = (v >>> 16) & 255;
  b[p + 3] = (v >>> 24) & 255;
}

let table: Uint32Array | undefined;
export function crc32(b: Uint8Array, start = 0, end = b.length) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
