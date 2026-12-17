// Small helpers shared by the API route handlers.
// Framework-free (standard Request/Response only), so node:test can import them directly.
import { ChallengeError } from "./rules.ts";
import type { ErrorCode } from "./rules.ts";

export const PID_COOKIE = "cq_pid";
export const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const STATUS: Record<ErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  "not-found": 404,
  repeat: 409,
  full: 409,
  "too-large": 413,
  "rate-limited": 429,
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** Reads one cookie from the request. Returns undefined when absent or malformed. */
export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** The anonymous participant cookie: HttpOnly, SameSite=Lax, 60 days, Secure on HTTPS. */
export function participantCookie(value: string, secure: boolean) {
  return [
    `${PID_COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${60 * 60 * 24 * 60}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function errorResponse(e: unknown) {
  if (e instanceof ChallengeError) return json({ error: e.message, code: e.code }, STATUS[e.code]);
  console.error("[clickquest]", e);
  return json({ error: "Something went wrong. Please try again.", code: "server" }, 500);
}

/** Reads the body with a hard byte limit, so a large upload cannot exhaust memory. */
export async function readCapped(req: Request, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new ChallengeError("too-large", "The upload is too large.");
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw tooLarge();
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Rejects cross-site writes. Browsers always send Origin on POST and DELETE from scripts and forms. */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let ok = false;
  try {
    ok = new URL(origin).host === host;
  } catch {}
  if (!ok) throw new ChallengeError("forbidden", "Cross-site requests are not allowed.");
}

/** Best-effort network address. Only a salted hash is stored. */
export function clientAddress(req: Request) {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || req.headers.get("x-real-ip") || "unknown";
}

export function bearer(req: Request) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1] : null;
}

export const isHttps = (req: Request) =>
  (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";
