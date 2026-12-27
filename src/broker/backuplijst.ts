/** De back-ups van een Dienst in zijn opslag; ook de console kijkt hiernaar. */
import type { ObjectStore } from "../cluster/stores.js";

export const PREFIX = "dienst/";
/** "dienst/20261011T120000Z-ab12.enc" → tijdstip in ms (of NaN). */
export function backupTime(key: string) {
  const m = /^dienst\/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(key);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

/** De nieuwste, of null. */
export async function latestBackup(store: ObjectStore): Promise<{ key: string; at: number } | null> {
  const list = (await store.list(PREFIX)).map((o) => ({ key: o.key, at: backupTime(o.key) })).filter((o) => Number.isFinite(o.at));
  list.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  return list.at(-1) ?? null;
}
