// Normalized target rectangles (0..1 of the displayed image) for the creator editor.
// Values never depend on screen pixels, so a target survives any resize.

export type Rect = { x: number; y: number; width: number; height: number };
export type Handle = "nw" | "ne" | "sw" | "se";
export type Point = { x: number; y: number };
export type Box = { left: number; top: number; width: number; height: number };

export const MIN_SIZE = 0.02;
export const DEFAULT_TARGET: Rect = { x: 0.35, y: 0.35, width: 0.3, height: 0.2 };
const PRECISION = 1e4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * PRECISION) / PRECISION;

/** Forces a rectangle inside the unit square with a minimum size, rounded to 4 decimals. */
export function normalizeRect(r: Rect): Rect {
  if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) return { ...DEFAULT_TARGET };
  const width = round(clamp(r.width, MIN_SIZE, 1));
  const height = round(clamp(r.height, MIN_SIZE, 1));
  const x = round(clamp(r.x, 0, round(1 - width)));
  const y = round(clamp(r.y, 0, round(1 - height)));
  // Guard against floating point sums such as 0.7 + 0.3000000001 exceeding the image edge.
  const fit = (pos: number, size: number) => (pos + size > 1 ? round(size - 1 / PRECISION) : size);
  return { x, y, width: fit(x, width), height: fit(y, height) };
}

/** Converts a pointer position to normalized coordinates of the displayed image box. */
export function toNormalized(clientX: number, clientY: number, box: Box): Point {
  if (!(box.width > 0 && box.height > 0)) throw new RangeError("Image has no size");
  return {
    x: clamp((clientX - box.left) / box.width, 0, 1),
    y: clamp((clientY - box.top) / box.height, 0, 1),
  };
}

/** Converts a normalized rectangle to pixels for a given displayed size. */
export function toPixels(r: Rect, box: Pick<Box, "width" | "height">) {
  return { x: r.x * box.width, y: r.y * box.height, width: r.width * box.width, height: r.height * box.height };
}

export function rectFromPoints(a: Point, b: Point): Rect {
  const x1 = clamp(Math.min(a.x, b.x), 0, 1);
  const y1 = clamp(Math.min(a.y, b.y), 0, 1);
  const x2 = clamp(Math.max(a.x, b.x), 0, 1);
  const y2 = clamp(Math.max(a.y, b.y), 0, 1);
  // Keep the anchor fixed when the drag is smaller than the minimum size.
  const width = Math.max(x2 - x1, MIN_SIZE);
  const height = Math.max(y2 - y1, MIN_SIZE);
  return normalizeRect({
    x: b.x < a.x ? Math.min(x1, a.x - width) : x1,
    y: b.y < a.y ? Math.min(y1, a.y - height) : y1,
    width,
    height,
  });
}

export function moveRect(r: Rect, dx: number, dy: number): Rect {
  return normalizeRect({
    ...r,
    x: clamp(r.x + dx, 0, 1 - r.width),
    y: clamp(r.y + dy, 0, 1 - r.height),
  });
}

/** Drags one corner; the opposite corner stays fixed. */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number): Rect {
  let left = r.x;
  let top = r.y;
  let right = r.x + r.width;
  let bottom = r.y + r.height;
  if (handle === "nw" || handle === "sw") left = clamp(left + dx, 0, right - MIN_SIZE);
  else right = clamp(right + dx, left + MIN_SIZE, 1);
  if (handle === "nw" || handle === "ne") top = clamp(top + dy, 0, bottom - MIN_SIZE);
  else bottom = clamp(bottom + dy, top + MIN_SIZE, 1);
  return normalizeRect({ x: left, y: top, width: right - left, height: bottom - top });
}

/**
 * Keyboard editing. Arrow keys move, Shift+Arrow grows or shrinks from the bottom right corner.
 * Alt (Option) makes steps fine. Returns null for keys that are not handled.
 */
export function nudgeRect(
  r: Rect,
  key: string,
  opts: { resize?: boolean; fine?: boolean } = {}
): Rect | null {
  const step = opts.fine ? 0.005 : 0.02;
  const d: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const v = d[key];
  if (!v) return null;
  return opts.resize ? resizeRect(r, "se", v[0], v[1]) : moveRect(r, v[0], v[1]);
}

/** Parses a percentage field edit; invalid input keeps the current rectangle. */
export function setRectField(r: Rect, field: keyof Rect, percent: string): Rect {
  const value = Number(percent);
  if (percent.trim() === "" || !Number.isFinite(value)) return r;
  const v = value / 100;
  if (field === "width") return normalizeRect({ ...r, width: clamp(v, MIN_SIZE, 1 - r.x) });
  if (field === "height") return normalizeRect({ ...r, height: clamp(v, MIN_SIZE, 1 - r.y) });
  return normalizeRect({ ...r, [field]: v });
}

export const TASK_LIMITS = { min: 8, max: 140 };

/** Returns a user-facing problem with the task text, or null if it is usable. */
export function taskProblem(task: string): string | null {
  const t = task.trim();
  if (t.length === 0) return "Write the task participants should complete.";
  if (t.length < TASK_LIMITS.min) return `Use at least ${TASK_LIMITS.min} characters so the task is clear.`;
  if (t.length > TASK_LIMITS.max) return `Keep the task to ${TASK_LIMITS.max} characters or fewer.`;
  return null;
}
