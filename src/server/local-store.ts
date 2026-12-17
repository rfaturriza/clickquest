// Development storage: one JSON record plus one image file per challenge on the local disk.
// Writes are atomic (temp file + rename) and serialized per challenge inside this process.
// For hosting, use the Supabase schema in supabase/migrations (see docs/public-challenges.md).
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { ImageError, prepareImage } from "../core/image.ts";
import {
  ChallengeError,
  applyResponse,
  authorize,
  creatorView,
  hashCreatorKey,
  isExpired,
  isId,
  newCreatorKey,
  newId,
  newSalt,
  notFound,
  parseTask,
  parseTarget,
  parseTtlDays,
  publicView,
} from "./rules.ts";
import type { ChallengeRecord, Click, CreatorView, OwnResult, PublicChallenge } from "./rules.ts";

export type CreateInput = {
  image: Uint8Array;
  declaredType: string;
  task: unknown;
  target: unknown;
  ttlDays?: unknown;
};
export type Created = { id: string; creatorKey: string; expiresAt: string };
export type Who = { participantId: string; address: string };

/** Storage contract used by the API routes. A hosted adapter implements the same methods. */
export interface ChallengeStore {
  create(input: CreateInput, now?: Date): Promise<Created>;
  getPublic(id: string, participantId?: string | null, now?: Date): Promise<PublicChallenge | null>;
  getImage(id: string, now?: Date): Promise<{ bytes: Uint8Array; mime: string } | null>;
  respond(id: string, click: Click, who: Who, now?: Date): Promise<{ status: "created" | "repeat"; result: OwnResult }>;
  manage(id: string, key: string | null | undefined, now?: Date): Promise<CreatorView>;
  remove(id: string, key: string | null | undefined, now?: Date): Promise<void>;
  purgeExpired(now?: Date): Promise<number>;
}

export class LocalChallengeStore implements ChallengeStore {
  readonly dir: string;
  private locks = new Map<string, Promise<unknown>>();

  constructor(dir: string) {
    this.dir = dir;
  }

  private json(id: string) {
    return path.join(this.dir, id + ".json");
  }
  private bin(id: string) {
    return path.join(this.dir, id + ".bin");
  }

  /** Runs `fn` after any earlier operation on the same challenge has finished. */
  private async locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    const tail = run.catch(() => {});
    this.locks.set(id, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(id) === tail) this.locks.delete(id);
    }
  }

  private async atomicWrite(file: string, data: string | Uint8Array) {
    const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, file);
  }

  private async read(id: string): Promise<ChallengeRecord | null> {
    if (!isId(id)) return null;
    try {
      const rec = JSON.parse(await readFile(this.json(id), "utf8")) as ChallengeRecord;
      return rec?.version === 1 && rec.id === id ? rec : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  private async destroy(id: string) {
    // Remove the record first so the challenge disappears even if the image delete fails.
    await rm(this.json(id), { force: true });
    await rm(this.bin(id), { force: true });
  }

  /** Reads a live record, deleting it if it has expired. */
  private async live(id: string, now: Date): Promise<ChallengeRecord | null> {
    const rec = await this.read(id);
    if (!rec) return null;
    if (isExpired(rec, now)) {
      await this.destroy(id);
      return null;
    }
    return rec;
  }

  async create(input: CreateInput, now = new Date()): Promise<Created> {
    const task = parseTask(input.task);
    const target = parseTarget(input.target);
    const ttlDays = parseTtlDays(input.ttlDays);
    let prepared;
    try {
      // Validate and strip again on the server. Never trust the browser's cleanup.
      prepared = prepareImage(input.image, input.declaredType);
    } catch (e) {
      if (e instanceof ImageError)
        throw new ChallengeError(e.code === "too-large" ? "too-large" : "invalid", e.message);
      throw e;
    }
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.purgeExpired(now).catch(() => 0);
    const id = newId();
    const creatorKey = newCreatorKey();
    const expiresAt = new Date(now.getTime() + ttlDays * 86_400_000).toISOString();
    const rec: ChallengeRecord = {
      version: 1,
      id,
      task,
      target,
      image: { mime: prepared.mime, width: prepared.width, height: prepared.height, bytes: prepared.bytes.length },
      createdAt: now.toISOString(),
      expiresAt,
      creatorKeyHash: hashCreatorKey(creatorKey),
      salt: newSalt(),
      responses: [],
    };
    await this.locked(id, async () => {
      await this.atomicWrite(this.bin(id), prepared.bytes);
      await this.atomicWrite(this.json(id), JSON.stringify(rec));
    });
    return { id, creatorKey, expiresAt };
  }

  async getPublic(id: string, participantId?: string | null, now = new Date()) {
    const rec = await this.live(id, now);
    return rec ? publicView(rec, participantId) : null;
  }

  async getImage(id: string, now = new Date()) {
    const rec = await this.live(id, now);
    if (!rec) return null;
    try {
      return { bytes: new Uint8Array(await readFile(this.bin(id))), mime: rec.image.mime };
    } catch {
      return null;
    }
  }

  async respond(id: string, click: Click, who: Who, now = new Date()) {
    if (!isId(id)) throw notFound();
    return this.locked(id, async () => {
      const rec = await this.live(id, now);
      if (!rec) throw notFound();
      const out = applyResponse(rec, click, who, now);
      if (out.status === "created") await this.atomicWrite(this.json(id), JSON.stringify(rec));
      return out;
    });
  }

  async manage(id: string, key: string | null | undefined, now = new Date()) {
    const rec = await this.live(id, now);
    if (!rec) throw notFound();
    authorize(rec, key);
    return creatorView(rec);
  }

  async remove(id: string, key: string | null | undefined, now = new Date()) {
    if (!isId(id)) throw notFound();
    await this.locked(id, async () => {
      const rec = await this.live(id, now);
      if (!rec) throw notFound();
      authorize(rec, key);
      await this.destroy(id);
    });
  }

  async purgeExpired(now = new Date()) {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return 0;
    }
    let purged = 0;
    for (const name of names) {
      const id = name.endsWith(".json") ? name.slice(0, -5) : null;
      if (!id || !isId(id)) continue;
      await this.locked(id, async () => {
        const rec = await this.read(id).catch(() => null);
        if (rec && isExpired(rec, now)) {
          await this.destroy(id);
          purged++;
        }
      });
    }
    return purged;
  }
}
