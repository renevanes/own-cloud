import type { ObjectStore } from "../cluster/stores.js";
import { zetOver } from "./transferFile.js";

export interface CopyProgress { objects: number; bytes: number; done: number; doneBytes: number; skipped: number; verified: number }
/** Niet kopiëren: eenmalige opstartgegevens van servers, schrijftests, en wie er de leiding heeft (cluster/opslagstem): dat zet de nieuwe cloud er zelf neer. */
export const SKIP = ["bootstrap/", "test/", "stem.enc", "stemproef/"], skip = (key: string) => SKIP.some((p) => key.startsWith(p));
/** Content checks cover copied and skipped encrypted objects; file-size equality alone is insufficient. */
export async function copyStores(from: ObjectStore[], to: ObjectStore[], onProgress: (p: CopyProgress) => void = () => {}) {
  if (!from.length || !to.length) throw new Error("Kies een bron en doel voor je gegevens");
  const p: CopyProgress = { objects: 0, bytes: 0, done: 0, doneBytes: 0, skipped: 0, verified: 0 };
  for (const target of to) {
    const source = from.find((s) => s.purpose === target.purpose) ?? from.find((s) => s.purpose === "replica") ?? from[0];
    const objects = (await source.list("")).filter((o) => !skip(o.key));
    const existing = new Map((await target.list("")).map((o) => [o.key, o.size]));
    p.objects += objects.length; p.bytes += objects.reduce((n, o) => n + o.size, 0); onProgress({ ...p });
    const queue = [...objects];
    const worker = async () => {
      for (let object = queue.shift(); object; object = queue.shift()) {
        const fixed = /^(db|blobs)\//.test(object.key);
        if (await zetOver(source, target, object, fixed && existing.get(object.key) === object.size)) p.skipped++;
        p.done++; p.doneBytes += object.size; p.verified++; onProgress({ ...p });
      }
    };
    // Await every worker even on failure so retries cannot overlap a still-running copy.
    const results = await Promise.allSettled([worker(), worker()]);
    const failed = results.find((r) => r.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  return p;
}
