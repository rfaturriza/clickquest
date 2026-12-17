"use client";
// Creator keys saved in this browser, so the creator can manage challenges without the link.
export type Owned = { id: string; key: string; task: string; expiresAt: string };
const STORAGE = "clickquest:owned:v1";

export function loadOwned(): Owned[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(list) ? list.filter((o) => o && typeof o.id === "string" && typeof o.key === "string") : [];
  } catch {
    return [];
  }
}

function save(list: Owned[]) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function saveOwned(entry: Owned) {
  return save([entry, ...loadOwned().filter((o) => o.id !== entry.id)].slice(0, 50));
}
export const findOwned = (id: string) => loadOwned().find((o) => o.id === id) ?? null;
export const removeOwned = (id: string) => save(loadOwned().filter((o) => o.id !== id));

/** Reads `#key=...` from the manage link. The fragment never reaches the server or referrers. */
export function keyFromHash(hash: string) {
  const m = /(?:^#|&)key=([A-Za-z0-9_-]{43})(?:&|$)/.exec(hash);
  return m ? m[1] : null;
}
