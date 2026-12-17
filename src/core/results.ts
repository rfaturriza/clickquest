// Creator results (US-005): summary, normalized heatmap, observed miss patterns and follow-up text.
// Pure functions with no DOM or Node imports, so the browser, the server and node:test share them.
import { summarize } from "./click.ts";
import type { Rect } from "./target.ts";

export type ResultPoint = { x: number; y: number; hit: boolean };
export type ResultSummary = {
  total: number;
  hits: number;
  misses: number;
  rate: number | null;
  medianMs: number | null;
};
/** What the creator receives: real responses only, without hashes, addresses, times or order. */
export type CreatorResults = ResultSummary & { points: ResultPoint[] };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const inUnit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Summarizes stored responses. Invalid rows are skipped rather than trusted. Points are rounded and
 * sorted by position, so the payload does not reveal who answered when.
 */
export function buildResults(rows: readonly { x: number; y: number; hit: boolean; ms: number }[]): CreatorResults {
  const valid = rows.filter(
    (r) => inUnit(r.x) && inUnit(r.y) && typeof r.hit === "boolean" && Number.isFinite(r.ms) && r.ms >= 0
  );
  const s = summarize(valid);
  const points = valid
    .map((r) => ({ x: r4(r.x), y: r4(r.y), hit: r.hit }))
    .sort((a, b) => a.y - b.y || a.x - b.x || Number(a.hit) - Number(b.hit));
  return { total: s.total, hits: s.hits, misses: s.misses, rate: s.rate, medianMs: s.medianMs, points };
}

// ---------- heatmap ----------

export type HeatGrid = { cols: number; rows: number; values: Float32Array; peak: number };

/**
 * Kernel density of clicks on a grid laid over the image, normalized so the busiest cell is 1.
 * Coordinates are fractions of the image, so the grid is the same at every displayed size.
 * `radius` is a fraction of the image's longer side, which keeps blobs round for any aspect ratio.
 */
export function heatmapGrid(points: readonly { x: number; y: number }[], aspect: number, cols = 72, radius = 0.04): HeatGrid {
  if (!Number.isFinite(aspect) || aspect <= 0) throw new RangeError("Invalid aspect ratio");
  if (!Number.isInteger(cols) || cols < 4 || cols > 400) throw new RangeError("Invalid grid size");
  if (!Number.isFinite(radius) || radius <= 0) throw new RangeError("Invalid radius");
  const rows = Math.max(4, Math.min(400, Math.round(cols / aspect)));
  const values = new Float32Array(cols * rows);
  const long = Math.max(aspect, 1);
  const sx = (radius * long) / aspect; // sigma as a fraction of the width
  const sy = radius * long; // sigma as a fraction of the height
  for (const p of points) {
    if (!inUnit(p.x) || !inUnit(p.y)) continue;
    const i0 = Math.max(0, Math.floor((p.x - 3 * sx) * cols));
    const i1 = Math.min(cols - 1, Math.ceil((p.x + 3 * sx) * cols));
    const j0 = Math.max(0, Math.floor((p.y - 3 * sy) * rows));
    const j1 = Math.min(rows - 1, Math.ceil((p.y + 3 * sy) * rows));
    for (let j = j0; j <= j1; j++) {
      const dv = ((j + 0.5) / rows - p.y) / sy;
      for (let i = i0; i <= i1; i++) {
        const du = ((i + 0.5) / cols - p.x) / sx;
        values[j * cols + i] += Math.exp(-0.5 * (du * du + dv * dv));
      }
    }
  }
  let peak = 0;
  for (const v of values) if (v > peak) peak = v;
  if (peak > 0) for (let k = 0; k < values.length; k++) values[k] /= peak;
  return { cols, rows, values, peak };
}

/** Maps a normalized density (0..1) to RGBA bytes: transparent, then yellow, orange and red. */
export function heatColor(t: number): [number, number, number, number] {
  if (!Number.isFinite(t) || t <= 0.02) return [0, 0, 0, 0];
  const v = Math.min(1, t);
  const stops: [number, number, number][] = [
    [253, 224, 71],
    [249, 115, 22],
    [190, 18, 60],
  ];
  const k = v < 0.5 ? 0 : 1;
  const f = v < 0.5 ? v / 0.5 : (v - 0.5) / 0.5;
  const [a, b] = [stops[k], stops[k + 1]];
  const mix = (n: number) => Math.round(a[n] + (b[n] - a[n]) * f);
  return [mix(0), mix(1), mix(2), Math.round(255 * Math.min(0.8, 0.12 + v * 0.9))];
}

// ---------- observed miss patterns ----------

export type MissPattern = {
  count: number;
  x: number;
  y: number;
  /** For example "near the top right of the screenshot". */
  area: string;
  /** For example "above and to the left of the target". */
  relation: string;
  /** True when the misses sit just outside the target. */
  near: boolean;
};

const CLUSTER_RADIUS = 0.12; // fraction of the longer image side
const NEAR_DISTANCE = 0.06;

export function areaName(x: number, y: number): string {
  const col = x < 1 / 3 ? 0 : x > 2 / 3 ? 2 : 1;
  const row = y < 1 / 3 ? 0 : y > 2 / 3 ? 2 : 1;
  const names = [
    ["near the top left", "near the top", "near the top right"],
    ["on the left side", "near the center", "on the right side"],
    ["near the bottom left", "near the bottom", "near the bottom right"],
  ];
  return names[row][col] + " of the screenshot";
}

/** Distance from a point to a rectangle in units of the image's longer side (0 inside). */
export function distanceToRect(x: number, y: number, r: Rect, aspect: number) {
  const long = Math.max(aspect, 1);
  const dx = Math.max(r.x - x, 0, x - (r.x + r.width)) * aspect;
  const dy = Math.max(r.y - y, 0, y - (r.y + r.height));
  return Math.hypot(dx, dy) / long;
}

export function relationTo(x: number, y: number, r: Rect, near: boolean): string {
  const v = y < r.y ? "above" : y > r.y + r.height ? "below" : "";
  const h = x < r.x ? "to the left of" : x > r.x + r.width ? "to the right of" : "";
  const just = near ? "just " : "";
  if (v && h) return `${just}${v} and ${h} the target`;
  if (v || h) return `${just}${v || h} the target`;
  return near ? "right around the edges of the target" : "around the target";
}

/**
 * Groups misses into areas. Greedy: the miss with the most neighbors within the cluster radius
 * starts a group, which takes all those neighbors. Repeats until every miss is grouped.
 */
export function missPatterns(points: readonly ResultPoint[], target: Rect, aspect: number): MissPattern[] {
  if (!Number.isFinite(aspect) || aspect <= 0) throw new RangeError("Invalid aspect ratio");
  const long = Math.max(aspect, 1);
  const dist = (a: ResultPoint, b: ResultPoint) => Math.hypot((a.x - b.x) * aspect, a.y - b.y) / long;
  let left = points.filter((p) => !p.hit && inUnit(p.x) && inUnit(p.y));
  const out: MissPattern[] = [];
  while (left.length) {
    let best: ResultPoint[] = [];
    for (const p of left) {
      const group = left.filter((q) => dist(p, q) <= CLUSTER_RADIUS);
      if (group.length > best.length) best = group;
    }
    const x = best.reduce((s, p) => s + p.x, 0) / best.length;
    const y = best.reduce((s, p) => s + p.y, 0) / best.length;
    const near = distanceToRect(x, y, target, aspect) <= NEAR_DISTANCE;
    out.push({ count: best.length, x: r4(x), y: r4(y), area: areaName(x, y), relation: relationTo(x, y, target, near), near });
    left = left.filter((p) => !best.includes(p));
  }
  return out.sort((a, b) => b.count - a.count);
}

// ---------- follow-up text ----------

export type Feedback = {
  headline: string;
  observations: string[];
  suggestions: string[];
  /** A prompt the creator can paste into a design or coding assistant. Null when nobody missed. */
  prompt: string | null;
  caveat: string;
  text: string;
};

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const SLOW_MS = 8000;

/**
 * Plain-language follow-up based only on what was observed: where the misses landed and how long
 * people took. It never predicts business outcomes. Returns null when there are no responses.
 */
export function feedback(task: string, results: CreatorResults, target: Rect, aspect: number): Feedback | null {
  const { total, hits, misses, rate, medianMs } = results;
  if (!total || rate === null || medianMs === null) return null;
  const patterns = missPatterns(results.points, target, aspect);
  const headline =
    `${plural(total, "response")}: ${hits} on target, ${misses} missed (${percent(rate)} success). ` +
    `Median time to first click: ${seconds(medianMs)}.`;

  const observations: string[] = [];
  const suggestions: string[] = [];
  const clustered = patterns.filter((p) => p.count >= 2);
  const spread = misses >= 3 && clustered.length === 0;

  if (misses === 0) {
    observations.push(`Nobody missed. Every first click landed on the target.`);
    suggestions.push(
      medianMs > SLOW_MS
        ? `Everyone found the target, but the median first click took ${seconds(medianMs)}. It may be findable but not obvious, so check whether its label or position could be clearer.`
        : `This sample does not point to a problem with finding the target. Collect more responses if you want more certainty.`
    );
  } else if (spread) {
    observations.push(`The ${plural(misses, "miss", "misses")} were spread across the screenshot with no clear cluster.`);
    suggestions.push(
      `Scattered misses suggest the target does not stand out. Consider a clearer label, a familiar icon or stronger visual weight for it.`
    );
  } else {
    const listed = (misses <= 2 ? patterns : clustered).slice(0, 3);
    for (const p of listed)
      observations.push(
        `${p.count === misses ? (misses === 1 ? "The only miss" : `All ${misses} misses`) : `${p.count} of ${misses} misses`} landed ${p.area}, ${p.relation}.`
      );
    const rest = misses - listed.reduce((s, p) => s + p.count, 0);
    if (rest > 0) observations.push(`${plural(rest, "other miss", "other misses")} landed elsewhere.`);
    if (listed.some((p) => p.near))
      suggestions.push(
        `Clicks just outside the target suggest its clickable area or edges are unclear. Consider a larger hit area, more padding or a visible outline.`
      );
    const far = listed.find((p) => !p.near);
    if (far)
      suggestions.push(
        `Check what sits ${far.area}. ${far.count === 1 ? "A participant" : `${far.count} participants`} chose it first, so it may look like the right place for this task. Make it look less like the answer, or move or relabel the target so it is easier to recognize.`
      );
  }
  if (misses > 0 && medianMs > SLOW_MS)
    suggestions.push(`The median first click took ${seconds(medianMs)}, so people may have searched before choosing.`);

  let prompt: string | null = null;
  if (misses > 0) {
    const top = !spread && patterns[0] ? patterns[0] : null;
    const where = spread
      ? "; the misses were scattered with no clear cluster"
      : top
        ? `; the most common miss area was ${top.area}, ${top.relation}`
        : "";
    const fix = top?.near
      ? "Make the correct control easier to recognize and give it a larger clickable area"
      : "Make the correct control easier to recognize";
    prompt =
      `Revise this screen so people can find where to start the task "${task}" on their first click. ` +
      `In a first-click test, ${misses} of ${total} participants clicked somewhere else first${where}. ` +
      `${fix}, and make sure nothing else looks like the answer. Keep the existing content and features.`;
  }

  const caveat =
    total < 5
      ? `Only ${plural(total, "response")} so far, from people who chose to answer. Patterns may change as more people respond.`
      : `Based on ${total} responses from people who chose to answer. Treat this as a lead to investigate, not a measure of how all users behave.`;

  const text = [
    `First-click results: "${task}"`,
    headline,
    "",
    "What the misses show:",
    ...observations.map((o) => `- ${o}`),
    "",
    "Suggested follow-up:",
    ...suggestions.map((s) => `- ${s}`),
    ...(prompt ? ["", "Prompt for a UI revision:", prompt] : []),
    "",
    caveat,
  ].join("\n");
  return { headline, observations, suggestions, prompt, caveat, text };
}
