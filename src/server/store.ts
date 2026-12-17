import path from "node:path";
import { LocalChallengeStore } from "./local-store.ts";
import type { ChallengeStore } from "./local-store.ts";

const g = globalThis as { __clickquestStore?: ChallengeStore };

/**
 * Returns the configured store. Only the local disk store ships in this build.
 * CLICKQUEST_DATA_DIR moves its folder (default: .data/challenges in the project).
 */
export function getStore(): ChallengeStore {
  const kind = process.env.CLICKQUEST_STORE ?? "local";
  if (kind !== "local")
    throw new Error(
      `CLICKQUEST_STORE=${kind} is not available in this build. Use "local", or see docs/public-challenges.md.`
    );
  g.__clickquestStore ??= new LocalChallengeStore(
    process.env.CLICKQUEST_DATA_DIR ?? path.join(process.cwd(), ".data", "challenges")
  );
  return g.__clickquestStore;
}
