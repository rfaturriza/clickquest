// Draws the branded results image in the browser and returns a PNG blob.
// Contents: brand mark, task, screenshot with heatmap and target, real numbers, a sample note and
// an optional credit. No participant details and no claims beyond what was observed.
import { heatmapGrid, percent, seconds } from "../../../../core/results.ts";
import type { CreatorResults } from "../../../../core/results.ts";
import type { Rect } from "../../../../core/target.ts";
import { cleanCredit, reportLayout } from "../../../../core/report.ts";
import { drawHeat } from "../../../components/heatmap.ts";

const INK = "#201d35";
const MUTED = "#535064";
const ORANGE = "#ff772f";
const BLUE = "#2546d9";
const PAPER = "#fff7ed";
const HEAD = '"Avenir Next", "Trebuchet MS", ui-rounded, system-ui, sans-serif';
const BODY = '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';
// Lucide "mouse-pointer-2" outline, the same mark as the site header.
const POINTER = "M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z";

export type ReportInput = {
  image: HTMLImageElement;
  task: string;
  target: Rect;
  results: CreatorResults;
  credit?: string;
};

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const next = line ? line + " " + words[i] : words[i];
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = words[i];
    if (lines.length === maxLines) {
      line = "";
      break;
    }
  }
  if (line) lines.push(line);
  const clipped = lines.length === maxLines && lines.join(" ").length < words.join(" ").length;
  if (clipped) {
    let last = lines[maxLines - 1];
    while (last && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = last.trimEnd() + "…";
  }
  // A single very long word: shorten it to fit.
  return lines.map((l) => {
    let s = l;
    while (s.length > 1 && ctx.measureText(s).width > maxWidth) s = s.slice(0, -2) + "…";
    return s;
  });
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export async function renderReport({ image, task, target, results, credit }: ReportInput): Promise<Blob> {
  if (!image.complete || !image.naturalWidth) throw new Error("The screenshot is not loaded.");
  const L = reportLayout(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = L.width;
  canvas.height = L.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw images.");
  ctx.textBaseline = "alphabetic";

  // Warm dotted paper.
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, L.width, L.height);
  ctx.fillStyle = "#ddc9ae85";
  for (let y = 9; y < L.height; y += 17) for (let x = 9; x < L.width; x += 17) ctx.fillRect(x, y, 1.6, 1.6);

  // Card with the chunky offset shadow.
  const { card } = L;
  ctx.fillStyle = INK;
  rounded(ctx, card.x + 8, card.y + 9, card.width, card.height, 26);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  rounded(ctx, card.x, card.y, card.width, card.height, 26);
  ctx.fill();
  ctx.stroke();

  // Brand mark and name.
  const h = L.header;
  ctx.save();
  ctx.translate(h.x + 26, h.y + 30);
  ctx.rotate((-9 * Math.PI) / 180);
  ctx.fillStyle = INK;
  rounded(ctx, -22, -22, 50, 50, 13);
  ctx.fill();
  ctx.fillStyle = ORANGE;
  rounded(ctx, -25, -25, 50, 50, 13);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.translate(-16, -16);
  ctx.scale(1.35, 1.35);
  const p = new Path2D(POINTER);
  ctx.fillStyle = "#ffffff";
  ctx.fill(p);
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.strokeStyle = INK;
  ctx.stroke(p);
  ctx.restore();
  ctx.fillStyle = INK;
  ctx.font = `800 34px ${HEAD}`;
  ctx.fillText("ClickQuest", h.x + 68, h.y + 42);
  ctx.font = `700 15px ${BODY}`;
  ctx.fillStyle = "#983d0e";
  ctx.textAlign = "right";
  ctx.fillText("FIRST-CLICK RESULTS", h.x + h.width, h.y + 40);
  ctx.textAlign = "left";

  // Task.
  ctx.fillStyle = INK;
  ctx.font = `800 32px ${HEAD}`;
  wrap(ctx, task, L.task.width, 2).forEach((line, i) => ctx.fillText(line, L.task.x, L.task.y + 34 + i * 40));

  // Screenshot, heatmap and target, clipped to rounded corners.
  const im = L.image;
  ctx.save();
  rounded(ctx, im.x, im.y, im.width, im.height, 14);
  ctx.clip();
  ctx.drawImage(image, im.x, im.y, im.width, im.height);
  drawHeat(ctx, heatmapGrid(results.points, image.naturalWidth / image.naturalHeight), im.x, im.y, im.width, im.height);
  ctx.setLineDash([12, 8]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#1639ad";
  ctx.fillStyle = "#4b81ff19";
  rounded(ctx, im.x + target.x * im.width, im.y + target.y * im.height, target.width * im.width, target.height * im.height, 8);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  rounded(ctx, im.x, im.y, im.width, im.height, 14);
  ctx.stroke();

  // Numbers.
  const tiles: [string, string, boolean][] = [
    ["Responses", String(results.total), false],
    ["Success rate", results.rate === null ? "–" : percent(results.rate), true],
    ["Median time", results.medianMs === null ? "–" : seconds(results.medianMs), false],
    ["Missed", String(results.misses), false],
  ];
  const gap = 16;
  const tw = (L.stats.width - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value, accent], i) => {
    const x = L.stats.x + i * (tw + gap);
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    rounded(ctx, x, L.stats.y, tw, L.stats.height, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.font = `700 17px ${BODY}`;
    ctx.fillText(label, x + 20, L.stats.y + 34);
    ctx.fillStyle = accent ? BLUE : INK;
    ctx.font = `800 38px ${HEAD}`;
    ctx.fillText(value, x + 20, L.stats.y + 80);
  });

  // Sample note and optional credit.
  const f = L.footer;
  const who = cleanCredit(credit);
  // The note keeps a fixed column so the layout is the same with or without a credit.
  const noteWidth = f.width * 0.58;
  ctx.fillStyle = MUTED;
  ctx.font = `500 17px ${BODY}`;
  const note =
    `Heatmap of ${results.total} first ${results.total === 1 ? "click" : "clicks"} from people who chose to answer. ` +
    `Brighter areas got more clicks. Dashed box: target.`;
  wrap(ctx, note, noteWidth, 2).forEach((line, i) => ctx.fillText(line, f.x, f.y + 20 + i * 24));
  if (who) {
    ctx.fillStyle = INK;
    ctx.font = `700 18px ${BODY}`;
    ctx.textAlign = "right";
    wrap(ctx, who, f.width - noteWidth - 24, 2).forEach((line, i) => ctx.fillText(line, f.x + f.width, f.y + 20 + i * 24));
    ctx.textAlign = "left";
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The image could not be created."))), "image/png")
  );
}
