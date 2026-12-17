// Pure rules for public challenges. Shared by the local store and the Supabase migration docs.
// No file system or network access here, so everything runs in node:test.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { score } from "../core/click.ts";
import { DEFAULT_TTL_DAYS, TTL_DAYS } from "../core/challenge.ts";
import { MIN_SIZE, normalizeRect, taskProblem } from "../core/target.ts";
import type { Rect } from "../core/target.ts";
import { buildResults } from "../core/results.ts";
import type { CreatorResults } from "../core/results.ts";

export const CHALLENGE_LIMITS = {
  /** Allowed lifetimes in days. Challenges are unreachable after expiry and purged lazily. */
  ttlDays: TTL_DAYS,
  defaultTtlDays: DEFAULT_TTL_DAYS,
  /** Hard cap on stored responses for one challenge. */
  maxResponses: 500,
  /** Best-effort cap per network address and challenge, so clearing cookies does not allow unlimited repeats. */
  maxResponsesPerAddress: 20,
  /** Response times above this are stored as this value. */
  maxMs: 10 * 60 * 1000,
  /** Image limit plus room for the form fields. */
  maxCreateBodyBytes: 8 * 1024 * 1024 + 64 * 1024,
  maxResponseBodyBytes: 1024,
};

export type ErrorCode =
  | "invalid"
  | "not-found"
  | "unauthorized"
  | "forbidden"
  | "repeat"
  | "rate-limited"
  | "full"
  | "too-large";

export class ChallengeError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "ChallengeError";
    this.code = code;
  }
}

export const NOT_AVAILABLE = "This challenge is not available. It may have expired or been deleted.";
export const notFound = () => new ChallengeError("not-found", NOT_AVAILABLE);

// ---------- identifiers and secrets ----------

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** 128 random bits. Not guessable, not sequential and safe in URLs and file names. */
export const newId = () => randomBytes(16).toString("base64url");
/** 256 random bits. Only its hash is stored. */
export const newCreatorKey = () => randomBytes(32).toString("base64url");
export const newParticipantId = () => randomBytes(16).toString("base64url");
export const newSalt = () => randomBytes(16).toString("hex");
export const isId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);
export const isCreatorKey = (v: unknown): v is string => typeof v === "string" && KEY_RE.test(v);
export const isParticipantId = isId;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const hashCreatorKey = (key: string) => sha256("creator:" + key);

/** Constant-time check of a presented creator key against the stored hash. */
export function keyMatches(key: string, storedHash: string) {
  const a = Buffer.from(hashCreatorKey(key), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Per-challenge hashes so participants cannot be linked across challenges. */
export const participantHash = (salt: string, participantId: string) => sha256(`p:${salt}:${participantId}`);
export const addressHash = (salt: string, address: string) => sha256(`a:${salt}:${address}`);

// ---------- input validation ----------

export function parseTask(raw: unknown): string {
  if (typeof raw !== "string") throw new ChallengeError("invalid", "Write the task participants should complete.");
  const problem = taskProblem(raw);
  if (problem) throw new ChallengeError("invalid", problem);
  return raw.trim().replace(/\s+/g, " ");
}

/** Accepts only a rectangle that already lies inside the image. Nothing is silently moved. */
export function parseTarget(raw: unknown): Rect {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const r = v as Partial<Rect> | null;
  const nums = r && [r.x, r.y, r.width, r.height];
  const eps = 1e-6;
  if (
    !nums ||
    !nums.every((n) => typeof n === "number" && Number.isFinite(n)) ||
    r.x! < 0 ||
    r.y! < 0 ||
    r.width! < MIN_SIZE - eps ||
    r.height! < MIN_SIZE - eps ||
    r.x! + r.width! > 1 + eps ||
    r.y! + r.height! > 1 + eps
  )
    throw new ChallengeError("invalid", "The target must be a rectangle inside the image.");
  return normalizeRect(r as Rect);
}

export function parseTtlDays(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") return CHALLENGE_LIMITS.defaultTtlDays;
  const n = Number(raw);
  if (!(CHALLENGE_LIMITS.ttlDays as readonly number[]).includes(n))
    throw new ChallengeError("invalid", `Choose an expiry of ${CHALLENGE_LIMITS.ttlDays.join(", ")} days.`);
  return n;
}

export type Click = { x: number; y: number; ms: number };

/** A click in normalized image coordinates. Clicks outside the image are rejected, not clamped. */
export function parseClick(raw: unknown): Click {
  const c = raw as Partial<Click> | null;
  if (!c || typeof c !== "object") throw new ChallengeError("invalid", "Send one click.");
  const { x, y, ms } = c;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y))
    throw new ChallengeError("invalid", "The click position is missing.");
  if (x < 0 || x > 1 || y < 0 || y > 1) throw new ChallengeError("invalid", "The click must be inside the image.");
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0)
    throw new ChallengeError("invalid", "The response time is missing.");
  return { x, y, ms: Math.round(Math.min(ms, CHALLENGE_LIMITS.maxMs)) };
}

// ---------- records and views ----------

export type StoredResponse = {
  participant: string;
  address: string;
  x: number;
  y: number;
  hit: boolean;
  ms: number;
  at: string;
};

export type ChallengeRecord = {
  version: 1;
  id: string;
  task: string;
  target: Rect;
  image: { mime: string; width: number; height: number; bytes: number };
  createdAt: string;
  expiresAt: string;
  creatorKeyHash: string;
  salt: string;
  responses: StoredResponse[];
};

export type OwnResult = { x: number; y: number; hit: boolean; ms: number; target: Rect };

/** What anyone with the link may see. The target is included only after this participant has responded. */
export type PublicChallenge = {
  id: string;
  task: string;
  image: { url: string; width: number; height: number };
  expiresAt: string;
  mine: OwnResult | null;
};

export type CreatorView = {
  id: string;
  task: string;
  createdAt: string;
  expiresAt: string;
  responses: number;
  image: { url: string; width: number; height: number };
  /** The creator always sees the target. */
  target: Rect;
  /** Real responses only: positions, hit flags and summary numbers. No hashes, addresses or times. */
  results: CreatorResults;
};

export const imageUrl = (id: string) => `/api/challenges/${id}/image`;
export const isExpired = (rec: Pick<ChallengeRecord, "expiresAt">, now: Date) =>
  now.getTime() >= Date.parse(rec.expiresAt);

export function ownResult(rec: ChallengeRecord, r: StoredResponse): OwnResult {
  return { x: r.x, y: r.y, hit: r.hit, ms: r.ms, target: { ...rec.target } };
}

export function publicView(rec: ChallengeRecord, participantId?: string | null): PublicChallenge {
  const ph = participantId && isParticipantId(participantId) ? participantHash(rec.salt, participantId) : null;
  const mine = ph ? rec.responses.find((r) => r.participant === ph) : undefined;
  return {
    id: rec.id,
    task: rec.task,
    image: { url: imageUrl(rec.id), width: rec.image.width, height: rec.image.height },
    expiresAt: rec.expiresAt,
    mine: mine ? ownResult(rec, mine) : null,
  };
}

export function creatorView(rec: ChallengeRecord): CreatorView {
  return {
    id: rec.id,
    task: rec.task,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
    responses: rec.responses.length,
    image: { url: imageUrl(rec.id), width: rec.image.width, height: rec.image.height },
    target: { ...rec.target },
    results: buildResults(rec.responses),
  };
}

/**
 * Applies the repeat rules and scores the click. Mutates `rec.responses` only on success.
 * Order matters: a returning participant always gets their first result back.
 */
export function applyResponse(
  rec: ChallengeRecord,
  click: Click,
  who: { participantId: string; address: string },
  now: Date
): { status: "created" | "repeat"; result: OwnResult } {
  if (!isParticipantId(who.participantId)) throw new ChallengeError("invalid", "Missing participant.");
  const participant = participantHash(rec.salt, who.participantId);
  const earlier = rec.responses.find((r) => r.participant === participant);
  if (earlier) return { status: "repeat", result: ownResult(rec, earlier) };
  const address = addressHash(rec.salt, who.address || "unknown");
  if (rec.responses.filter((r) => r.address === address).length >= CHALLENGE_LIMITS.maxResponsesPerAddress)
    throw new ChallengeError("rate-limited", "Too many responses from this network for this challenge.");
  if (rec.responses.length >= CHALLENGE_LIMITS.maxResponses)
    throw new ChallengeError("full", "This challenge has reached its response limit.");
  const s = score(click.x, click.y, { x: 0, y: 0, width: 1, height: 1 }, rec.target, click.ms);
  const stored: StoredResponse = { participant, address, x: s.x, y: s.y, hit: s.hit, ms: s.ms, at: now.toISOString() };
  rec.responses.push(stored);
  return { status: "created", result: ownResult(rec, stored) };
}

export function authorize(rec: ChallengeRecord, key: string | null | undefined) {
  if (!key) throw new ChallengeError("unauthorized", "Use the private manage link to do this.");
  if (!isCreatorKey(key) || !keyMatches(key, rec.creatorKeyHash))
    throw new ChallengeError("forbidden", "This manage link is not valid for this challenge.");
}
