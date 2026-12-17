// Pure helpers for the branded results image (US-005). Drawing happens in the browser; the
// geometry and text rules live here so node:test can check them.

export const CREDIT_MAX = 60;
export const REPORT_WIDTH = 1200;

// Control characters and bidirectional overrides could hide or reorder text in the image.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Normalized credit text: no control or direction characters, single spaces, trimmed. */
export function cleanCredit(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFC").replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
}

/** Returns a message when the credit cannot be used, or null when it is fine (empty is fine). */
export function creditProblem(raw: unknown): string | null {
  const c = cleanCredit(raw);
  if ([...c].length > CREDIT_MAX) return `Keep the credit to ${CREDIT_MAX} characters or fewer.`;
  return null;
}

/** File name with a short id prefix and the date, safe on every file system. */
export function reportFileName(id: string, date: Date): string {
  const short = id.replace(/[^A-Za-z0-9]/g, "").slice(0, 6) || "export";
  const day = Number.isNaN(date.getTime()) ? "undated" : date.toISOString().slice(0, 10);
  return `clickquest-results-${short}-${day}.png`;
}

type Box = { x: number; y: number; width: number; height: number };
export type ReportLayout = {
  width: number;
  height: number;
  card: Box;
  header: Box;
  task: Box;
  image: Box;
  stats: Box;
  footer: Box;
};

/**
 * Lays out the export: header, task, screenshot (aspect ratio kept, height capped), a stats row
 * and a footer for the sample note and optional credit.
 */
export function reportLayout(imageWidth: number, imageHeight: number): ReportLayout {
  if (!(imageWidth > 0 && imageHeight > 0) || !Number.isFinite(imageWidth + imageHeight))
    throw new RangeError("Image has no size");
  const width = REPORT_WIDTH;
  const outer = 40;
  const pad = 40;
  const inner = width - 2 * (outer + pad);
  const maxImage = 860;
  let w = inner;
  let h = (inner * imageHeight) / imageWidth;
  if (h > maxImage) {
    h = maxImage;
    w = (maxImage * imageWidth) / imageHeight;
  }
  w = Math.round(w);
  h = Math.round(h);
  const left = outer + pad;
  const header: Box = { x: left, y: outer + pad, width: inner, height: 64 };
  const task: Box = { x: left, y: header.y + header.height + 20, width: inner, height: 84 };
  const image: Box = { x: left + Math.round((inner - w) / 2), y: task.y + task.height + 12, width: w, height: h };
  const stats: Box = { x: left, y: image.y + h + 28, width: inner, height: 104 };
  const footer: Box = { x: left, y: stats.y + stats.height + 20, width: inner, height: 56 };
  const cardBottom = footer.y + footer.height + pad;
  const card: Box = { x: outer, y: outer, width: width - 2 * outer, height: cardBottom - outer };
  return { width, height: cardBottom + outer, card, header, task, image, stats, footer };
}
