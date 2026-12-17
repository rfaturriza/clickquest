// Browser drawing for the normalized heatmap. The grid comes from src/core/results.ts; this only
// turns it into pixels, so the on-screen view and the exported image look the same.
import { heatColor } from "../../core/results.ts";
import type { HeatGrid } from "../../core/results.ts";

/** Paints the grid at its own resolution. Scale it up with CSS or drawImage for a smooth map. */
export function paintGrid(canvas: HTMLCanvasElement, grid: HeatGrid) {
  canvas.width = grid.cols;
  canvas.height = grid.rows;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const img = ctx.createImageData(grid.cols, grid.rows);
  for (let k = 0; k < grid.values.length; k++) img.data.set(heatColor(grid.values[k]), k * 4);
  ctx.putImageData(img, 0, 0);
  return true;
}

/** Draws the heatmap into a box of another canvas, smoothly scaled. */
export function drawHeat(ctx: CanvasRenderingContext2D, grid: HeatGrid, x: number, y: number, w: number, h: number) {
  const layer = document.createElement("canvas");
  if (!paintGrid(layer, grid)) return;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(layer, x, y, w, h);
  ctx.restore();
}
